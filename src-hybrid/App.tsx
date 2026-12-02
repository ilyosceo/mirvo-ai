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
    // Silently pre-warm Modal GPU container on page load so cold-start finishes in background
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

      // 0.1s instant alive thinking reaction ("Hmm, qani ko‘raylik...") while LLM runs in parallel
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
    <div className="h-[100dvh] w-full bg-[#070B14] text-[#F8FAFC] flex flex-col overflow-hidden mirvo-hybrid-root">
      {/* Top Bar: Title + Mute/Unmute + (?dev=1 only) Dev Toggle */}
      <header className="h-11 shrink-0 px-3 sm:px-4 border-b border-slate-800/80 bg-[#070B14] flex items-center justify-between gap-2 z-20">
        <div className="flex items-center gap-2">
          <span className="w-2.5 h-2.5 rounded-full bg-[#38BDF8] shadow-[0_0_10px_#38BDF8]" />
          <span className="text-sm font-extrabold tracking-tight text-white">
            Mirvo — Mirvik AI Dars
          </span>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handleToggleMute}
            className={`h-7 px-2.5 rounded-lg text-[11px] font-semibold inline-flex items-center gap-1.5 border transition-colors cursor-pointer ${
              isMuted
                ? 'bg-rose-500/15 border-rose-500/40 text-rose-300 hover:bg-rose-500/25'
                : 'bg-slate-900/80 border-slate-800 text-slate-200 hover:border-slate-600'
            }`}
            title={isMuted ? 'Ovozni yoqish' : 'Ovozni o‘chirish'}
            aria-label={isMuted ? 'Ovozni yoqish' : 'Ovozni o‘chirish'}
          >
            {isMuted ? (
              <>
                <VolumeX className="w-3.5 h-3.5 text-rose-400" />
                <span className="hidden sm:inline">Ovoz o‘chiq</span>
              </>
            ) : (
              <>
                <Volume2 className="w-3.5 h-3.5 text-[#38BDF8]" />
                <span className="hidden sm:inline">Ovoz</span>
              </>
            )}
          </button>

          {isDevQueryEnabled && (
            <button
              type="button"
              onClick={() => setDevOpen((v) => !v)}
              className={`h-7 px-2.5 rounded-lg text-[11px] font-mono inline-flex items-center gap-1 border transition-colors cursor-pointer ${
                devOpen
                  ? 'bg-[#38BDF8]/20 border-[#38BDF8] text-[#38BDF8]'
                  : 'bg-slate-900/70 border-slate-800 text-slate-400 hover:text-slate-200'
              }`}
              title="Dasturchi paneli"
            >
              <Wrench className="w-3 h-3" />
              <span>Dev</span>
            </button>
          )}
        </div>
      </header>

      {/* MAIN STUDENT WORKSPACE (3 Clean Blocks, 100dvh Responsive) */}
      <main className="flex-1 min-h-0 p-2.5 sm:p-3.5 flex flex-col lg:flex-row gap-2.5 sm:gap-3.5 overflow-hidden">
        {/* BLOCK 1: Large Clean Interactive Mafs Board + Challenge & "Tekshirish" */}
        <section className="flex-[54] lg:flex-[64] min-h-0 min-w-0">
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

        {/* RIGHT / BOTTOM COLUMN: BLOCK 2 (Mirvik + Patience + Live Chat) & BLOCK 3 (Wide Chat Bar) */}
        <section className="flex-[46] lg:flex-[36] min-h-0 min-w-0 flex flex-col gap-2.5 overflow-hidden">
          {/* BLOCK 2: Mirvik GSAP Mascot + Small Patience Meter + Live Chat Feed */}
          <div className="flex-1 min-h-0 bg-[#0F172A] border border-slate-800/90 rounded-2xl p-3 flex flex-col gap-2.5 overflow-hidden shadow-xl">
            <div className="shrink-0 flex items-center justify-between gap-3 pb-2 border-b border-slate-800/80">
              <div className="flex items-center gap-2.5 min-w-0">
                <MirvikMascot
                  mood={mood}
                  reactionNonce={reactionNonce}
                  isSpeaking={isSpeaking}
                  mouthLevel={mouthLevel}
                  telemetry={telemetry}
                  size={64}
                />
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="text-xs sm:text-sm font-extrabold text-white">Mirvik</span>
                    {isSpeaking && (
                      <button
                        type="button"
                        onClick={handleStopAudio}
                        className="h-6 px-2 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 border border-amber-400/70 text-amber-200 text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer transition-colors"
                        title="Ovozni darhol to‘xtatish"
                      >
                        <Square className="w-2.5 h-2.5 fill-current" />
                        <span>To‘xta</span>
                      </button>
                    )}
                  </div>
                  <p className="text-[11px] text-slate-400 truncate">
                    Savol bering yoki nuqtani surib tekshiring
                  </p>
                </div>
              </div>

              {/* Compact "Sabr shkalasi" Indicator */}
              <div
                title={`Sabr shkalasi: ${patience}%`}
                className="shrink-0 flex flex-col items-end gap-1 bg-[#070B14] border border-slate-800 rounded-xl px-2.5 py-1.5"
              >
                <div className="flex items-center gap-1 text-[10.5px] font-semibold text-slate-300">
                  <Flame
                    className={`w-3 h-3 ${
                      patience < 40 ? 'text-[#F43F5E] animate-pulse' : 'text-[#F59E0B]'
                    }`}
                  />
                  <span>Sabr: {patience}%</span>
                </div>
                <div className="w-20 h-1.5 rounded-full bg-slate-800 overflow-hidden">
                  <div
                    className={`h-full transition-all duration-300 ${patienceBarColor}`}
                    style={{ width: `${patience}%` }}
                  />
                </div>
              </div>
            </div>

            {/* Live Conversation Feed */}
            <div
              ref={chatScrollRef}
              className="flex-1 min-h-0 overflow-y-auto pr-1 flex flex-col gap-2"
            >
              {messages.map((msg) => (
                <React.Fragment key={msg.id}>
                  <div
                    className={`max-w-[92%] rounded-2xl px-3 py-2 text-xs sm:text-[13px] leading-relaxed overflow-visible ${
                      msg.role === 'user'
                        ? 'self-end bg-[#38BDF8]/20 border border-[#38BDF8]/40 text-[#E0F2FE] rounded-br-sm'
                        : 'self-start bg-[#070B14] border border-slate-800 text-[#F8FAFC] rounded-tl-sm'
                    }`}
                  >
                    <InlineMathText text={msg.content} mathTone="cyan" />
                  </div>

                  {/* 3 Quick Starter Question Chips right below the first greeting */}
                  {msg.id === 'welcome-0' && (
                    <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                      {STARTER_QUESTION_CHIPS.map((chip) => (
                        <button
                          key={chip}
                          type="button"
                          disabled={isLoadingLlm}
                          onClick={() => void executeStudentTurn({ text: chip })}
                          className="px-2.5 py-1 rounded-full bg-[#070B14] hover:bg-[#38BDF8]/15 border border-[#38BDF8]/35 hover:border-[#38BDF8] text-[#BAE6FD] hover:text-white text-[11px] font-medium transition-colors cursor-pointer disabled:opacity-50"
                        >
                          {chip}
                        </button>
                      ))}
                    </div>
                  )}
                </React.Fragment>
              ))}

              {isLoadingLlm && (
                <div className="self-start bg-[#070B14] border border-slate-800 rounded-2xl rounded-tl-sm px-3 py-2 text-xs text-[#38BDF8] inline-flex items-center gap-2">
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  <span>Mirvik o‘ylayapti...</span>
                </div>
              )}

              {/* Clean Error Box (Friendly for students, technical details ONLY in ?dev=1) */}
              {errorState && (
                <div
                  role="alert"
                  className="rounded-xl bg-red-950/90 border border-red-500/80 p-3 text-xs text-red-100 flex items-start justify-between gap-2 shadow-lg"
                >
                  <div className="flex items-start gap-2 min-w-0">
                    <AlertTriangle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
                    <div className="leading-relaxed break-words">
                      <div>{errorState.studentMessage}</div>
                      {showTechnicalErrors &&
                        errorState.devMessage !== errorState.studentMessage && (
                          <div className="mt-1.5 pt-1.5 border-t border-red-500/40 font-mono text-[11px] text-red-300">
                            [Dev]: {errorState.devMessage}
                          </div>
                        )}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setErrorState(null)}
                    className="shrink-0 w-5 h-5 rounded bg-red-900/60 hover:bg-red-800 flex items-center justify-center text-red-200 cursor-pointer"
                    aria-label="Yopish"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </div>
              )}
            </div>
          </div>

          {/* BLOCK 3: Expanded Bottom Chat Bar (Strictly Wide Input + Mic + Send) */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const q = inputText.trim();
              if (!q || isLoadingLlm) return;
              setInputText('');
              void executeStudentTurn({ text: q });
            }}
            className="shrink-0 bg-[#0F172A] border border-slate-800/90 rounded-2xl p-2 sm:p-2.5 flex items-center gap-2 shadow-xl"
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
              className="flex-1 min-w-0 h-10 px-3.5 rounded-xl bg-[#070B14] border border-slate-800 focus:border-[#38BDF8] focus:outline-none text-xs sm:text-[13px] text-white placeholder:text-slate-400 disabled:opacity-50"
            />

            <button
              type="button"
              disabled={isLoadingLlm}
              onClick={handleToggleSttMic}
              className={`h-10 px-3 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 shrink-0 border transition-all cursor-pointer ${
                isListeningStt
                  ? 'bg-[#F43F5E] border-[#F43F5E] text-white animate-pulse'
                  : 'bg-[#070B14] border-slate-700 text-slate-200 hover:border-[#38BDF8]'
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
              className="w-10 h-10 rounded-xl bg-[#38BDF8] hover:bg-[#0EA5E9] disabled:opacity-35 text-[#070B14] flex items-center justify-center shrink-0 cursor-pointer transition-transform active:scale-95"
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
