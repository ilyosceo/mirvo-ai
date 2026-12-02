import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import 'mafs/core.css';
import 'katex/dist/katex.min.css';
import './index.css';
import {
  AlertTriangle,
  CheckCircle2,
  Flame,
  Loader2,
  Mic,
  MicOff,
  Send,
  Square,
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
import { requestMirvikLlmTurn } from './services/mirvikLlmService';
import { modalTtsPlayer } from './services/modalTtsService';
import { startUzbekStt, type SttHandle } from './services/uzbekSttService';
import { DevInspectorModal } from './components/DevInspectorModal';
import { InlineMathText } from './components/Latex';
import { MathBoard } from './components/MathBoard';
import { MirvikMascot } from './components/MirvikMascot';

export const App: React.FC = () => {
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
  const [apiError, setApiError] = useState<string | null>(null);

  const [isSpeaking, setIsSpeaking] = useState<boolean>(false);
  const [mouthLevel, setMouthLevel] = useState<number>(0);
  const [isListeningStt, setIsListeningStt] = useState<boolean>(false);
  const [devOpen, setDevOpen] = useState<boolean>(false);

  const chatScrollRef = useRef<HTMLDivElement | null>(null);
  const sttHandleRef = useRef<SttHandle | null>(null);

  const model = useMemo(() => compileMathExpression(config.fn), [config.fn]);
  const telemetry = useMemo(() => computeBoardTelemetry(config, model), [config, model]);

  // Connect Modal OmniVoice speaking/lip-sync listener
  useEffect(() => {
    modalTtsPlayer.setListener((speaking, level) => {
      setIsSpeaking(speaking);
      setMouthLevel(level);
    });
    return () => {
      modalTtsPlayer.stop();
      modalTtsPlayer.setListener(null);
      sttHandleRef.current?.stop();
    };
  }, []);

  // Auto-scroll chat feed on new messages or errors
  useEffect(() => {
    const el = chatScrollRef.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
    }
  }, [messages, isLoadingLlm, apiError]);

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

  /**
   * Sends student question or "Tekshirish" action to the REAL OpenAI-compatible LLM,
   * updates Patience, GSAP Mirvik mood, Mafs board (if should_update === true),
   * and triggers Modal.com /speak OmniVoice audio with barge-in support.
   */
  const executeStudentTurn = useCallback(
    async (opts: { text?: string; isCheckAction?: boolean }) => {
      if (isLoadingLlm) return;

      // Instant barge-in: stop any playing Modal audio immediately
      modalTtsPlayer.stop();
      modalTtsPlayer.unlockAudio();
      sttHandleRef.current?.stop();
      setIsListeningStt(false);
      setApiError(null);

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

        // Update Patience meter & attempts counter per Sabr shkalasi rules
        setPatience((prev) => Math.max(5, Math.min(100, prev + result.patience_delta)));
        if (result.mood === 'celebrate' || result.mood === 'calm') {
          setAttempts(0);
        } else if (isCheck) {
          setAttempts(nextAttempts);
        }

        setMood(result.mood);
        setReactionNonce((n) => n + 1);

        // Dynamically update Mafs + Math.js board when board_update.should_update === true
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

        // Speak via Modal.com OmniVoice (/speak) if VITE_MODAL_TTS_URL is set (silent otherwise)
        void modalTtsPlayer.speak(result.speech, result.mood);
      } catch (err: unknown) {
        setIsLoadingLlm(false);
        const message =
          err instanceof Error && err.message
            ? err.message
            : 'LLM API bilan bog‘lanishda xatolik yuz berdi.';
        // STRICT RULE: Never invent fake text! Show explicit red error message on screen.
        setApiError(message);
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

    setApiError(null);
    const handle = startUzbekStt({
      onInterim: (txt) => {
        setInputText(txt);
      },
      onFinal: (finalTxt) => {
        setInputText('');
        void executeStudentTurn({ text: finalTxt });
      },
      onError: (errUz) => {
        setApiError(errUz);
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

  // Developer drawer handlers (only reachable when Dev toggle is ON)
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

  return (
    <div className="h-[100dvh] w-full bg-[#070B14] text-[#F8FAFC] flex flex-col overflow-hidden mirvo-hybrid-root">
      {/* Clean Minimal Student Header + Corner "Dev" Toggle (Default: OFF) */}
      <header className="h-11 shrink-0 px-3 sm:px-4 border-b border-slate-800/80 bg-[#070B14] flex items-center justify-between gap-2 z-20">
        <div className="flex items-center gap-2">
          <span className="w-2.5 h-2.5 rounded-full bg-[#38BDF8] shadow-[0_0_10px_#38BDF8]" />
          <span className="text-sm font-extrabold tracking-tight text-white">Mirvo Dars</span>
        </div>

        <button
          type="button"
          onClick={() => setDevOpen((v) => !v)}
          className={`h-7 px-2.5 rounded-lg text-[11px] font-mono inline-flex items-center gap-1 border transition-colors cursor-pointer ${
            devOpen
              ? 'bg-[#38BDF8]/20 border-[#38BDF8] text-[#38BDF8]'
              : 'bg-slate-900/70 border-slate-800 text-slate-400 hover:text-slate-200'
          }`}
          title="Dasturchi panelini ochish/yopish"
        >
          <Wrench className="w-3 h-3" />
          <span>Dev</span>
        </button>
      </header>

      {/* MAIN STUDENT WORKSPACE (Strictly 3 Clean Blocks, 100dvh Responsive) */}
      <main className="flex-1 min-h-0 p-2.5 sm:p-3.5 flex flex-col lg:flex-row gap-2.5 sm:gap-3.5 overflow-hidden">
        {/* BLOCK 1: Large Clean Interactive Mafs Board */}
        <section className="flex-[54] lg:flex-[64] min-h-0 min-w-0">
          <MathBoard
            config={config}
            model={model}
            telemetry={telemetry}
            challengeText={challengeText}
            onPointChange={(nx) => setConfig((prev) => (prev.x === nx ? prev : { ...prev, x: nx }))}
            onBoundsChange={(nb) => setConfig((prev) => ({ ...prev, bounds: nb }))}
          />
        </section>

        {/* RIGHT / BOTTOM COLUMN: BLOCK 2 (Mirvik + Patience + Live Chat) & BLOCK 3 (Controls) */}
        <section className="flex-[46] lg:flex-[36] min-h-0 min-w-0 flex flex-col gap-2.5 overflow-hidden">
          {/* BLOCK 2: Mirvik GSAP Mascot + Small Patience Meter + Live Chat Feed */}
          <div className="flex-1 min-h-0 bg-[#0F172A] border border-slate-800/90 rounded-2xl p-3 flex flex-col gap-2.5 overflow-hidden shadow-xl">
            {/* Mascot + Sabr Shkalasi Header */}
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
                  <div className="flex items-center gap-1.5">
                    <span className="text-xs sm:text-sm font-extrabold text-white">Mirvik</span>
                    {isSpeaking && (
                      <span className="px-1.5 py-0.5 rounded bg-[#38BDF8]/20 text-[#38BDF8] text-[10px] font-semibold animate-pulse">
                        ovozda
                      </span>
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
                <div
                  key={msg.id}
                  className={`max-w-[92%] rounded-2xl px-3 py-2 text-xs sm:text-[13px] leading-relaxed overflow-visible ${
                    msg.role === 'user'
                      ? 'self-end bg-[#38BDF8]/20 border border-[#38BDF8]/40 text-[#E0F2FE] rounded-br-sm'
                      : 'self-start bg-[#070B14] border border-slate-800 text-[#F8FAFC] rounded-tl-sm'
                  }`}
                >
                  <InlineMathText text={msg.content} mathTone="cyan" />
                </div>
              ))}

              {isLoadingLlm && (
                <div className="self-start bg-[#070B14] border border-slate-800 rounded-2xl rounded-tl-sm px-3 py-2 text-xs text-[#38BDF8] inline-flex items-center gap-2">
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  <span>Mirvik o‘ylayapti...</span>
                </div>
              )}

              {/* Explicit Red API Error Box (Zero Fake Fallback!) */}
              {apiError && (
                <div
                  role="alert"
                  className="rounded-xl bg-red-950/90 border-2 border-red-500 p-3 text-xs text-red-100 flex items-start justify-between gap-2 shadow-lg"
                >
                  <div className="flex items-start gap-2 min-w-0">
                    <AlertTriangle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
                    <div className="leading-relaxed break-words">
                      <strong className="text-red-300 block mb-0.5">Xatolik (soxta javob berilmadi):</strong>
                      {apiError}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setApiError(null)}
                    className="shrink-0 w-5 h-5 rounded bg-red-900/60 hover:bg-red-800 flex items-center justify-center text-red-200 cursor-pointer"
                    aria-label="Xatoni yopish"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </div>
              )}
            </div>
          </div>

          {/* BLOCK 3: Bottom Student Controls (Tekshirish + Text Input + STT Mic uz-UZ + To‘xta) */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const q = inputText.trim();
              if (!q || isLoadingLlm) return;
              setInputText('');
              void executeStudentTurn({ text: q });
            }}
            className="shrink-0 bg-[#0F172A] border border-slate-800/90 rounded-2xl p-2 sm:p-2.5 flex flex-wrap sm:flex-nowrap items-center gap-1.5 sm:gap-2 shadow-xl"
          >
            <button
              type="button"
              disabled={isLoadingLlm}
              onClick={() => void executeStudentTurn({ isCheckAction: true })}
              className="h-9 sm:h-10 px-3 sm:px-3.5 rounded-xl bg-[#22C55E] hover:bg-[#16A34A] disabled:opacity-50 active:scale-[0.98] text-[#070B14] font-extrabold text-xs inline-flex items-center gap-1.5 shrink-0 cursor-pointer transition-all shadow-[0_0_14px_rgba(34,197,94,0.25)]"
            >
              <CheckCircle2 className="w-3.5 h-3.5" />
              <span>Tekshirish</span>
            </button>

            <input
              type="text"
              value={inputText}
              onChange={(e) => setInputText(e.target.value)}
              disabled={isLoadingLlm}
              placeholder={
                isListeningStt
                  ? 'Tinglayapman (uz-UZ)...'
                  : 'Mirvikdan so‘rang (masalan: Integral nima? yoki x kub chiz)...'
              }
              className="flex-1 min-w-[140px] h-9 sm:h-10 px-3 rounded-xl bg-[#070B14] border border-slate-800 focus:border-[#38BDF8] focus:outline-none text-xs text-white placeholder:text-slate-500 disabled:opacity-50"
            />

            <button
              type="submit"
              disabled={!inputText.trim() || isLoadingLlm}
              className="w-9 h-9 sm:w-10 sm:h-10 rounded-xl bg-[#38BDF8] hover:bg-[#0EA5E9] disabled:opacity-35 text-[#070B14] flex items-center justify-center shrink-0 cursor-pointer transition-transform active:scale-95"
              title="Savolni yuborish"
              aria-label="Yuborish"
            >
              <Send className="w-4 h-4" />
            </button>

            <button
              type="button"
              disabled={isLoadingLlm}
              onClick={handleToggleSttMic}
              className={`h-9 sm:h-10 px-2.5 sm:px-3 rounded-xl text-xs font-bold inline-flex items-center gap-1 shrink-0 border transition-all cursor-pointer ${
                isListeningStt
                  ? 'bg-[#F43F5E] border-[#F43F5E] text-white animate-pulse'
                  : 'bg-[#070B14] border-slate-700 text-slate-200 hover:border-[#38BDF8]'
              }`}
              title="Ovozli savol berish (uz-UZ)"
            >
              {isListeningStt ? <MicOff className="w-3.5 h-3.5" /> : <Mic className="w-3.5 h-3.5" />}
              <span className="hidden xl:inline">{isListeningStt ? 'Tinglayapti' : 'Mikrofon'}</span>
            </button>

            <button
              type="button"
              onClick={handleStopAudio}
              disabled={!isSpeaking}
              className={`h-9 sm:h-10 px-2.5 sm:px-3 rounded-xl text-xs font-bold inline-flex items-center gap-1 shrink-0 border transition-all cursor-pointer ${
                isSpeaking
                  ? 'bg-amber-500/20 border-amber-400 text-amber-200 hover:bg-amber-500/30'
                  : 'bg-[#070B14] border-slate-800 text-slate-500 opacity-55 cursor-not-allowed'
              }`}
              title="Mirvik ovozini darhol to‘xtatish"
            >
              <Square className="w-3 h-3 fill-current" />
              <span>To‘xta</span>
            </button>
          </form>
        </section>
      </main>

      {/* Hidden Developer Drawer (Only visible when corner "Dev" button is toggled ON) */}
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
    </div>
  );
};

export default App;
