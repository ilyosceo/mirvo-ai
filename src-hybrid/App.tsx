import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import 'mafs/core.css';
import 'katex/dist/katex.min.css';
import './index.css';
import {
  AlertTriangle,
  Flame,
  Loader2,
  Mic,
  MicOff,
  Send,
  Sparkles,
  Square,
  Volume2,
  VolumeX,
  Wrench,
  X,
} from 'lucide-react';
import {
  DEFAULT_BOARD_CONFIG,
  INITIAL_LESSON_CHALLENGE,
  INITIAL_MIRVIK_GREETING,
  type BoardConfig,
  type BoardLayersConfig,
  type BoardMode,
  type ChatMessage,
  type MirvikMood,
  type StudentBoardSnapshot,
} from './types/board';
import {
  compileMathExpression,
  computeBoardTelemetry,
  parseAndValidateBoardJson,
} from './utils/mathEngine';
import { MirvikApiError, requestMirvikLlmTurn } from './services/mirvikLlmService';
import { modalTtsPlayer } from './services/modalTtsService';
import { startUzbekStt, type SttHandle } from './services/uzbekSttService';
import { DevInspectorModal } from './components/DevInspectorModal';
import { InlineMathText } from './components/Latex';
import { MathBoard } from './components/MathBoard';
import { MirvikMascot } from './components/MirvikMascot';

const STARTER_QUESTION_CHIPS = [
  'Integral nima?',
  'x^3 - 3x ni chiz',
  'Hosilani sodda tushuntir',
] as const;

export const App: React.FC = () => {
  const isDevQueryEnabled = useMemo(() => {
    if (typeof window === 'undefined') return false;
    return new URLSearchParams(window.location.search).get('dev') === '1';
  }, []);

  const [config, setConfig] = useState<BoardConfig>(DEFAULT_BOARD_CONFIG);
  const [challengeText, setChallengeText] = useState<string>(INITIAL_LESSON_CHALLENGE);
  const [mood, setMood] = useState<MirvikMood>('friendly');
  const [reactionNonce, setReactionNonce] = useState<number>(0);

  const [patience, setPatience] = useState<number>(85);
  const [attempts, setAttempts] = useState<number>(0);

  const [messages, setMessages] = useState<ChatMessage[]>([
    {
      id: 'welcome-0',
      role: 'assistant',
      content: INITIAL_MIRVIK_GREETING,
    },
  ]);
  const [inputText, setInputText] = useState<string>('');
  const [isLoadingLlm, setIsLoadingLlm] = useState<boolean>(false);
  const [errorState, setErrorState] = useState<{
    studentMessage: string;
    devMessage: string;
  } | null>(null);

  const [isSpeaking, setIsSpeaking] = useState<boolean>(false);
  const [mouthLevel, setMouthLevel] = useState<number>(0);
  const [isMuted, setIsMuted] = useState<boolean>(false);
  const [isListeningStt, setIsListeningStt] = useState<boolean>(false);
  const [devOpen, setDevOpen] = useState<boolean>(false);

  const chatScrollRef = useRef<HTMLDivElement | null>(null);
  const sttHandleRef = useRef<SttHandle | null>(null);
  const mutedRef = useRef<boolean>(isMuted);
  mutedRef.current = isMuted;

  const model = useMemo(() => compileMathExpression(config.fn), [config.fn]);
  const telemetry = useMemo(() => computeBoardTelemetry(config, model), [config, model]);

  useEffect(() => {
    modalTtsPlayer.setListener((speaking, level) => {
      setIsSpeaking(speaking);
      setMouthLevel(level);
    });
    modalTtsPlayer.warmupModalGpu();
    return () => {
      modalTtsPlayer.stop();
      modalTtsPlayer.setListener(null);
      sttHandleRef.current?.stop();
    };
  }, []);

  useEffect(() => {
    const el = chatScrollRef.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
    }
  }, [messages, isLoadingLlm, errorState]);

  const applyBoardJson = useCallback(
    (input: string | BoardConfig): { ok: boolean; errorUz?: string } => {
      if (typeof input === 'string') {
        const res = parseAndValidateBoardJson(input);
        if (!res.ok || !res.config) {
          return { ok: false, errorUz: res.errorUz };
        }
        setConfig(res.config);
        return { ok: true };
      }
      const probe = compileMathExpression(input.fn);
      if (!probe.ok) {
        return { ok: false, errorUz: probe.errorUz || 'Formula xatosi.' };
      }
      setConfig({
        ...input,
        engine: 'mafs_calculus',
        fn: probe.normalizedExpr,
      });
      return { ok: true };
    },
    []
  );

  const handleStopAudio = useCallback(() => {
    modalTtsPlayer.stop();
  }, []);

  const handleToggleMute = useCallback(() => {
    setIsMuted((prev) => {
      const next = !prev;
      if (next) {
        modalTtsPlayer.stop();
      }
      return next;
    });
  }, []);

  const executeStudentTurn = useCallback(
    async (opts: { text?: string; isCheckAction?: boolean }) => {
      if (isLoadingLlm) return;

      modalTtsPlayer.stop();
      modalTtsPlayer.unlockAudio();
      sttHandleRef.current?.stop();
      setIsListeningStt(false);
      setErrorState(null);

      const cleanUserText = (opts.text || '').trim();
      if (!opts.isCheckAction && !cleanUserText) return;

      const isCheck = Boolean(opts.isCheckAction);
      const nextAttempts = isCheck
        ? telemetry.isNearExtremum
          ? attempts
          : attempts + 1
        : attempts;

      const userBubbleText = isCheck
        ? `Tekshirish: x = ${telemetry.x.toFixed(2)}, f'(x) = ${
            Number.isFinite(telemetry.dfx) ? telemetry.dfx.toFixed(2) : '—'
          }`
        : cleanUserText;

      const userMsg: ChatMessage = {
        id: `u-${Date.now()}`,
        role: 'user',
        content: userBubbleText,
      };

      const priorHistory = messages.filter((m) => m.id !== 'welcome-0');
      setMessages((prev) => [...prev, userMsg]);
      setIsLoadingLlm(true);

      // 0.1s instant alive thinking reaction ("Hmm, qani ko‘raylik...") while LLM runs
      modalTtsPlayer.playQuickThinkReaction(mutedRef.current);

      const snapshot: StudentBoardSnapshot = {
        fn: telemetry.fn,
        x: telemetry.x,
        y: telemetry.fx,
        derivative: Number.isFinite(telemetry.dfx) ? telemetry.dfx : 0,
        integral: telemetry.integral,
        attempts: nextAttempts,
        patience,
      };

      try {
        const result = await requestMirvikLlmTurn({
          userText: cleanUserText || userBubbleText,
          isCheckAction: isCheck,
          messages: priorHistory,
          boardState: snapshot,
          currentChallenge: challengeText,
        });

        setPatience((prev) => Math.max(5, Math.min(100, prev + result.patience_delta)));
        if (result.mood === 'celebrate' || result.mood === 'calm') {
          setAttempts(0);
        } else if (isCheck) {
          setAttempts(nextAttempts);
        }

        setMood(result.mood);
        setReactionNonce((n) => n + 1);

        if (result.board_update.should_update) {
          setConfig({
            engine: 'mafs_calculus',
            fn: result.board_update.fn,
            mode: result.board_update.mode,
            x: result.board_update.x,
            bounds: result.board_update.bounds,
            layers: result.board_update.layers,
          });
          setChallengeText(result.board_update.challenge);
        } else if (
          result.board_update.challenge &&
          result.board_update.challenge !== challengeText
        ) {
          setChallengeText(result.board_update.challenge);
        }

        const assistantMsg: ChatMessage = {
          id: `a-${Date.now()}`,
          role: 'assistant',
          content: result.display_text,
        };
        setMessages((prev) => [...prev, assistantMsg]);
        setIsLoadingLlm(false);

        void modalTtsPlayer.speak(result.speech, result.mood, mutedRef.current);
      } catch (err: unknown) {
        setIsLoadingLlm(false);
        modalTtsPlayer.stop();
        if (err instanceof MirvikApiError) {
          setErrorState({
            studentMessage: err.studentMessage,
            devMessage: err.devMessage,
          });
        } else {
          const fallbackMsg = 'Mirvik bilan aloqa o‘rnatishda xatolik yuz berdi. Qayta urinib ko‘ring.';
          setErrorState({
            studentMessage: fallbackMsg,
            devMessage: err instanceof Error ? err.message : fallbackMsg,
          });
        }
      }
    },
    [attempts, challengeText, isLoadingLlm, messages, patience, telemetry]
  );

  const handleToggleSttMic = useCallback(() => {
    modalTtsPlayer.stop();
    modalTtsPlayer.unlockAudio();

    if (isListeningStt && sttHandleRef.current) {
      sttHandleRef.current.stop();
      sttHandleRef.current = null;
      setIsListeningStt(false);
      return;
    }

    setErrorState(null);
    const handle = startUzbekStt({
      onInterim: (txt) => {
        setInputText(txt);
      },
      onFinal: (finalTxt) => {
        setInputText('');
        void executeStudentTurn({ text: finalTxt });
      },
      onError: (errUz) => {
        setErrorState({ studentMessage: errUz, devMessage: errUz });
      },
      onEnd: () => {
        sttHandleRef.current = null;
        setIsListeningStt(false);
      },
    });

    if (handle) {
      sttHandleRef.current = handle;
      setIsListeningStt(true);
    }
  }, [executeStudentTurn, isListeningStt]);

  const handleDevFormula = useCallback(
    (nextFn: string, presetPatch?: { x: number; bounds: [number, number] }): string | null => {
      const compiled = compileMathExpression(nextFn);
      if (!compiled.ok) return compiled.errorUz || 'Formula xato.';
      setConfig((prev) => ({
        ...prev,
        fn: compiled.normalizedExpr,
        x: presetPatch ? presetPatch.x : prev.x,
        bounds: presetPatch ? presetPatch.bounds : prev.bounds,
      }));
      return null;
    },
    []
  );

  const handleDevMode = useCallback((nextMode: BoardMode) => {
    setConfig((prev) => {
      if (nextMode === 'hybrid') {
        return {
          ...prev,
          mode: 'hybrid',
          layers: { ...prev.layers, derivative: true, tangent: true, integral: true },
        };
      }
      if (nextMode === 'derivative') {
        return {
          ...prev,
          mode: 'derivative',
          layers: {
            ...prev.layers,
            derivative: true,
            tangent: true,
            integral: false,
            riemann: false,
          },
        };
      }
      if (nextMode === 'integral') {
        return {
          ...prev,
          mode: 'integral',
          layers: {
            ...prev.layers,
            derivative: false,
            tangent: false,
            integral: true,
            riemann: true,
          },
        };
      }
      return { ...prev, mode: nextMode };
    });
  }, []);

  const handleDevLayers = useCallback((patch: Partial<BoardLayersConfig>) => {
    setConfig((prev) => ({ ...prev, layers: { ...prev.layers, ...patch } }));
  }, []);

  const patienceBarColor =
    patience >= 70 ? 'bg-[#22C55E]' : patience >= 40 ? 'bg-[#F59E0B]' : 'bg-[#F43F5E]';

  const showTechnicalErrors = isDevQueryEnabled || devOpen;

  return (
    <div className="h-[100dvh] w-full bg-[#F7F8FC] text-[#0F172A] flex flex-col overflow-hidden mirvo-hybrid-root">
      {/* Crisp Apple / Brilliant Top Bar */}
      <header className="h-14 shrink-0 px-3.5 sm:px-5 border-b border-[#E5E7EB] bg-white/95 backdrop-blur-md flex items-center justify-between gap-2 z-20">
        <div className="flex items-center gap-2.5">
          <span className="w-8 h-8 rounded-xl bg-gradient-to-br from-[#2563EB] to-[#38BDF8] shadow-[0_4px_12px_rgba(37,99,235,0.28)] flex items-center justify-center text-white">
            <Sparkles className="w-4 h-4" />
          </span>
          <div className="flex items-center gap-2">
            <span className="font-display text-base font-extrabold tracking-tight text-[#0F172A]">
              Mirvo
            </span>
            <span className="px-2.5 py-0.5 rounded-full bg-[#EFF6FF] border border-[#DBEAFE] text-[#1D4ED8] text-[11px] font-bold">
              Mirvik AI Dars
            </span>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handleToggleMute}
            className={`h-9 px-3 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 border transition-all cursor-pointer ${
              isMuted
                ? 'bg-[#FFF1F2] border-[#FECDD3] text-[#BE123C] hover:bg-[#FFE4E6]'
                : 'bg-[#F1F5F9] border-[#E2E8F0] text-[#334155] hover:bg-[#E2E8F0]'
            }`}
            title={isMuted ? 'Ovozni yoqish' : 'Ovozni o‘chirish'}
            aria-label={isMuted ? 'Ovozni yoqish' : 'Ovozni o‘chirish'}
          >
            {isMuted ? (
              <>
                <VolumeX className="w-4 h-4 text-[#E11D48]" />
                <span className="hidden sm:inline">Ovoz o‘chiq</span>
              </>
            ) : (
              <>
                <Volume2 className="w-4 h-4 text-[#2563EB]" />
                <span className="hidden sm:inline">Ovoz</span>
              </>
            )}
          </button>

          {isDevQueryEnabled && (
            <button
              type="button"
              onClick={() => setDevOpen((v) => !v)}
              className={`h-9 px-3 rounded-xl text-xs font-mono font-semibold inline-flex items-center gap-1.5 border transition-colors cursor-pointer ${
                devOpen
                  ? 'bg-[#EFF6FF] border-[#2563EB] text-[#1D4ED8]'
                  : 'bg-[#F8FAFC] border-[#E2E8F0] text-[#64748B] hover:text-[#0F172A]'
              }`}
              title="Dasturchi paneli"
            >
              <Wrench className="w-3.5 h-3.5" />
              <span>Dev</span>
            </button>
          )}
        </div>
      </header>

      {/* MAIN BRIGHT STUDIO WORKSPACE (3 Clean Blocks, 100dvh Responsive) */}
      <main className="flex-1 min-h-0 p-3 sm:p-4 flex flex-col lg:flex-row gap-3 sm:gap-4 overflow-hidden">
        {/* BLOCK 1: Brilliant.org Crisp White Interactive Mafs Board + Challenge & "Tekshirish" */}
        <section className="flex-[54] lg:flex-[62] min-h-0 min-w-0">
          <MathBoard
            config={config}
            model={model}
            telemetry={telemetry}
            challengeText={challengeText}
            isChecking={isLoadingLlm}
            onCheckChallenge={() => void executeStudentTurn({ isCheckAction: true })}
            onPointChange={(nx) => setConfig((prev) => (prev.x === nx ? prev : { ...prev, x: nx }))}
            onBoundsChange={(nb) => setConfig((prev) => ({ ...prev, bounds: nb }))}
          />
        </section>

        {/* RIGHT / BOTTOM COLUMN: BLOCK 2 (Hero Mirvik + Patience + Live Chat) & BLOCK 3 (Chat Input) */}
        <section className="flex-[46] lg:flex-[38] min-h-0 min-w-0 bg-white border border-[#E2E8F0] rounded-[24px] shadow-[0_10px_32px_rgba(15,23,42,0.06)] flex flex-col overflow-hidden">
          {/* Warm Daylight Companion Header: Glossy Mirvik + Sabr Shkalasi */}
          <div className="shrink-0 px-4 py-3.5 bg-gradient-to-r from-[#F0F9FF] via-[#FFFFFF] to-[#FFFBEB] border-b border-[#F1F5F9] flex items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <MirvikMascot
                mood={mood}
                reactionNonce={reactionNonce}
                isSpeaking={isSpeaking}
                mouthLevel={mouthLevel}
                telemetry={telemetry}
                size={76}
              />
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="font-display text-base font-extrabold text-[#0F172A]">
                    Mirvik
                  </span>
                  {isSpeaking ? (
                    <button
                      type="button"
                      onClick={handleStopAudio}
                      className="h-6 px-2.5 rounded-full bg-[#FEF3C7] hover:bg-[#FDE68A] border border-[#F59E0B] text-[#B45309] text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer transition-colors"
                      title="Ovozni darhol to‘xtatish"
                    >
                      <Square className="w-2.5 h-2.5 fill-current" />
                      <span>To‘xta</span>
                    </button>
                  ) : (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#ECFDF5] border border-[#A7F3D0] text-[#047857] text-[10.5px] font-bold">
                      <span className="w-1.5 h-1.5 rounded-full bg-[#10B981]" />
                      Jonli ustoz
                    </span>
                  )}
                </div>
                <p className="text-xs text-[#64748B] truncate mt-0.5">
                  Savol bering yoki nuqtani surib sinab ko‘ring
                </p>
              </div>
            </div>

            {/* Warm Duolingo-Style Sabr Shkalasi Meter */}
            <div
              title={`Sabr shkalasi: ${patience}%`}
              className="shrink-0 flex flex-col items-end gap-1.5 bg-white border border-[#E2E8F0] shadow-xs rounded-2xl px-3 py-2"
            >
              <div className="flex items-center gap-1 text-[11px] font-extrabold text-[#334155]">
                <Flame
                  className={`w-3.5 h-3.5 ${
                    patience < 40 ? 'text-[#F43F5E] animate-pulse' : 'text-[#F59E0B]'
                  }`}
                />
                <span>Sabr {patience}%</span>
              </div>
              <div className="w-20 h-2 rounded-full bg-[#E2E8F0] overflow-hidden">
                <div
                  className={`h-full rounded-full transition-all duration-300 ${patienceBarColor}`}
                  style={{ width: `${patience}%` }}
                />
              </div>
            </div>
          </div>

          {/* Airy Light Conversation Feed */}
          <div
            ref={chatScrollRef}
            className="flex-1 min-h-0 overflow-y-auto px-4 py-3.5 bg-[#F8FAFC]/75 flex flex-col gap-2.5"
          >
            {messages.map((msg) => (
              <React.Fragment key={msg.id}>
                <div
                  className={`max-w-[90%] rounded-2xl px-3.5 py-2.5 text-[13px] sm:text-[13.5px] leading-relaxed overflow-visible ${
                    msg.role === 'user'
                      ? 'self-end bg-[#2563EB] text-white shadow-[0_4px_14px_rgba(37,99,235,0.22)] rounded-br-sm font-medium'
                      : 'self-start bg-white border border-[#E2E8F0] text-[#1E293B] shadow-[0_2px_10px_rgba(15,23,42,0.04)] rounded-tl-sm'
                  }`}
                >
                  <InlineMathText
                    text={msg.content}
                    mathTone={msg.role === 'user' ? 'white' : 'cyan'}
                  />
                </div>

                {/* 3 Tactile Starter Question Chips below the welcome message */}
                {msg.id === 'welcome-0' && (
                  <div className="flex flex-wrap items-center gap-2 pt-0.5">
                    {STARTER_QUESTION_CHIPS.map((chip) => (
                      <button
                        key={chip}
                        type="button"
                        disabled={isLoadingLlm}
                        onClick={() => void executeStudentTurn({ text: chip })}
                        className="px-3 py-1.5 rounded-full bg-white hover:bg-[#EFF6FF] border border-[#CBD5E1] hover:border-[#3B82F6] text-[#1D4ED8] text-xs font-semibold shadow-xs transition-all hover:-translate-y-[1px] active:translate-y-0 cursor-pointer disabled:opacity-50"
                      >
                        {chip}
                      </button>
                    ))}
                  </div>
                )}
              </React.Fragment>
            ))}

            {isLoadingLlm && (
              <div className="self-start bg-white border border-[#DBEAFE] shadow-xs rounded-2xl rounded-tl-sm px-3.5 py-2.5 text-xs font-semibold text-[#2563EB] inline-flex items-center gap-2">
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                <span>Mirvik javob tayyorlayapti...</span>
              </div>
            )}

            {/* Clean Soft-Rose Error Box (Friendly for students, technical details ONLY in ?dev=1) */}
            {errorState && (
              <div
                role="alert"
                className="rounded-2xl bg-[#FEF2F2] border border-[#FECACA] p-3 text-xs text-[#991B1B] flex items-start justify-between gap-2 shadow-xs"
              >
                <div className="flex items-start gap-2 min-w-0">
                  <AlertTriangle className="w-4 h-4 text-[#DC2626] shrink-0 mt-0.5" />
                  <div className="leading-relaxed break-words">
                    <div className="font-medium">{errorState.studentMessage}</div>
                    {showTechnicalErrors &&
                      errorState.devMessage !== errorState.studentMessage && (
                        <div className="mt-1.5 pt-1.5 border-t border-[#FECACA] font-mono text-[11px] text-[#B91C1C]">
                          [Dev]: {errorState.devMessage}
                        </div>
                      )}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setErrorState(null)}
                  className="shrink-0 w-6 h-6 rounded-lg bg-[#FEE2E2] hover:bg-[#FECACA] flex items-center justify-center text-[#991B1B] cursor-pointer"
                  aria-label="Yopish"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}
          </div>

          {/* BLOCK 3: Expanded Daylight Chat Input Bar (Wide Input + Mic + Tactile Send) */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const q = inputText.trim();
              if (!q || isLoadingLlm) return;
              setInputText('');
              void executeStudentTurn({ text: q });
            }}
            className="shrink-0 bg-white border-t border-[#E5E7EB] p-3 flex items-center gap-2"
          >
            <input
              type="text"
              value={inputText}
              onChange={(e) => setInputText(e.target.value)}
              disabled={isLoadingLlm}
              placeholder={
                isListeningStt
                  ? 'Tinglayapman (uz-UZ)...'
                  : 'Mirvikdan savol so‘rang...'
              }
              className="flex-1 min-w-0 h-11 px-4 rounded-2xl bg-[#F1F5F9] focus:bg-white border border-[#E2E8F0] focus:border-[#2563EB] focus:ring-2 focus:ring-[#2563EB]/15 focus:outline-none text-xs sm:text-[13.5px] text-[#0F172A] placeholder:text-[#64748B] transition-all disabled:opacity-50"
            />

            <button
              type="button"
              disabled={isLoadingLlm}
              onClick={handleToggleSttMic}
              className={`h-11 px-3.5 rounded-2xl text-xs font-bold inline-flex items-center gap-1.5 shrink-0 border transition-all cursor-pointer ${
                isListeningStt
                  ? 'bg-[#F43F5E] border-[#E11D48] text-white shadow-[0_4px_14px_rgba(244,63,94,0.3)] animate-pulse'
                  : 'bg-[#F8FAFC] border-[#CBD5E1] text-[#334155] hover:bg-[#EFF6FF] hover:border-[#3B82F6] hover:text-[#1D4ED8]'
              }`}
              title="Ovozli savol berish (uz-UZ)"
              aria-label="Mikrofon"
            >
              {isListeningStt ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
              <span className="hidden sm:inline">{isListeningStt ? 'Tinglayapti' : 'Mikrofon'}</span>
            </button>

            <button
              type="submit"
              disabled={!inputText.trim() || isLoadingLlm}
              className="w-11 h-11 rounded-2xl bg-[#2563EB] hover:bg-[#1D4ED8] border-b-[3px] border-[#1E40AF] active:border-b-0 active:translate-y-[2px] disabled:opacity-40 disabled:border-b-0 text-white flex items-center justify-center shrink-0 cursor-pointer transition-all shadow-[0_4px_14px_rgba(37,99,235,0.28)]"
              title="Savolni yuborish"
              aria-label="Yuborish"
            >
              <Send className="w-4 h-4" />
            </button>
          </form>
        </section>
      </main>

      {isDevQueryEnabled && (
        <DevInspectorModal
          open={devOpen}
          config={config}
          telemetry={telemetry}
          mood={mood}
          onClose={() => setDevOpen(false)}
          onApplyFormula={handleDevFormula}
          onModeChange={handleDevMode}
          onLayersChange={handleDevLayers}
          onMoodSelect={(m) => {
            setMood(m);
            setReactionNonce((n) => n + 1);
          }}
          onApplyJson={applyBoardJson}
        />
      )}
    </div>
  );
};

export default App;
