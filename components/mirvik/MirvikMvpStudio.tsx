import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Coins,
  Flame,
  Hand,
  HelpCircle,
  Loader2,
  Mic,
  Play,
  RotateCcw,
  Send,
  Square,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { HOSILA_RADAR_STEPS } from '../../data/hosilaLessons';
import {
  mirvikAudio,
  startMirvikVadRecorder,
  type VadRecordingHandle,
} from '../../lib/mirvikAudioLipsync';
import {
  runMirvikMafsTurn,
  type ChatTurnMessage,
  type LiveBoardTelemetry,
  type MirvikMafsTurnRequest,
  type MirvikMafsTurnResponse,
} from '../../lib/mirvikMafsOrchestrator';
import type { MirvikMood, MirvikReaction } from '../../lib/mirvikTutorEngine';
import {
  applyPatienceOutcome,
  createInitialSessionState,
  type MirvikSessionState,
} from '../../lib/patienceEngine';
import { safeParseJsonOrNull } from '../../lib/safeFetchJson';
import {
  formatCostUsd,
  formatCostUzsApprox,
  formatTokenCount,
  mergeTokenUsage,
  ZERO_TOKEN_USAGE,
} from '../../lib/tokenUsage';
import type { MathBoardSpec } from '../../types/mathBoard';
import type { TokenUsageInfo } from '../../types/tutor';
import { KaTeXBlock } from '../KaTeXBlock';
import { MirvikMascot } from '../MirvikMascot';
import { MathBoard, type BoardInteractionEvent } from './MathBoard';

export type TurnStage = 'IDLE_START' | 'SPEAKING' | 'LISTENING' | 'THINKING' | 'REACTING';

function readViteLlmEnv(): { apiKey?: string; baseUrl?: string; model?: string } {
  const env = (import.meta as unknown as { env?: Record<string, string | undefined> }).env;
  const apiKey = env?.VITE_LLM_API_KEY?.trim() || undefined;
  const baseUrl = env?.VITE_LLM_BASE_URL?.trim() || undefined;
  const model = env?.VITE_LLM_MODEL?.trim() || undefined;
  return { apiKey, baseUrl, model };
}

function renderSpeechWithInlineMath(text: string): React.ReactNode {
  if (!text.includes('$')) return text;
  const parts = text.split(/(\$[^$]+\$)/g);
  return parts.map((part, i) => {
    if (part.startsWith('$') && part.endsWith('$') && part.length > 2) {
      return (
        <span
          key={i}
          className="inline-block mx-0.5 align-middle text-[#38BDF8] font-semibold mirvik-inline-math"
        >
          <KaTeXBlock latex={part.slice(1, -1)} className="text-[#38BDF8]" />
        </span>
      );
    }
    return <React.Fragment key={i}>{part}</React.Fragment>;
  });
}

export const MirvikMvpStudio: React.FC = () => {
  const [isDesktop, setIsDesktop] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 1024 : true
  );
  const [turnStage, setTurnStage] = useState<TurnStage>('IDLE_START');
  const [stepIdx, setStepIdx] = useState<number>(0);
  const [boardSpec, setBoardSpec] = useState<MathBoardSpec>(HOSILA_RADAR_STEPS[0].board);
  const [speechDisplay, setSpeechDisplay] = useState<string>(
    HOSILA_RADAR_STEPS[0].speechDisplay
  );
  const [quickReplies, setQuickReplies] = useState<string[]>([
    'Integral nima, mashina misolida tushuntir',
    'x kub minus 3x grafigini chizib ber',
    'sin(x) grafigini ko‘rsat',
  ]);
  const [studentTranscript, setStudentTranscript] = useState<string | null>(null);
  const [apiError, setApiError] = useState<string | null>(null);

  const [sessionState, setSessionState] = useState<MirvikSessionState>(() =>
    createInitialSessionState('friend')
  );
  const [mirvikMood, setMirvikMood] = useState<MirvikMood>('idle');
  const [mirvikReaction, setMirvikReaction] = useState<MirvikReaction>('wave');
  const [isSpeakingAudio, setIsSpeakingAudio] = useState<boolean>(false);
  const [mouthIntensity, setMouthIntensity] = useState<number>(0);
  const [muted, setMuted] = useState<boolean>(false);

  const [vadActive, setVadActive] = useState<boolean>(false);
  const [micRms, setMicRms] = useState<number>(0);
  const [textInput, setTextInput] = useState<string>('');
  const [messagesHistory, setMessagesHistory] = useState<ChatTurnMessage[]>([]);

  const [tokenUsage, setTokenUsage] = useState<TokenUsageInfo>(ZERO_TOKEN_USAGE);
  const [lastModel, setLastModel] = useState<string>('qwen4-max');
  const [showReceipt, setShowReceipt] = useState<boolean>(false);

  const liveCoordsRef = useRef<{ x: number; a: number; b: number }>({
    x: HOSILA_RADAR_STEPS[0].board.anchorX,
    a: HOSILA_RADAR_STEPS[0].board.integralRange?.[0] ?? 0,
    b: HOSILA_RADAR_STEPS[0].board.integralRange?.[1] ?? 3,
  });

  const vadRef = useRef<VadRecordingHandle | null>(null);
  const lastActivityAtRef = useRef<number>(Date.now());
  const nudgedForIdleRef = useRef<boolean>(false);
  const mutedRef = useRef<boolean>(muted);
  mutedRef.current = muted;

  useEffect(() => {
    const onResize = () => setIsDesktop(window.innerWidth >= 1024);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  useEffect(() => {
    mirvikAudio.setLipSyncListener((speaking, intensity) => {
      setIsSpeakingAudio(speaking);
      setMouthIntensity(intensity);
    });
    return () => {
      mirvikAudio.stop();
      mirvikAudio.setLipSyncListener(null);
      vadRef.current?.cancel();
    };
  }, []);

  const markUserActivity = useCallback(() => {
    lastActivityAtRef.current = Date.now();
    nudgedForIdleRef.current = false;
  }, []);

  const handleBoundsChange = useCallback((x: number, a: number, b: number) => {
    liveCoordsRef.current = { x, a, b };
  }, []);

  // 20-second idle nudge detector (active ONLY during LISTENING when there is no error)
  useEffect(() => {
    if (turnStage !== 'LISTENING' || apiError) return;
    const id = window.setInterval(() => {
      const idleSec = (Date.now() - lastActivityAtRef.current) / 1000;
      if (idleSec >= 20 && !nudgedForIdleRef.current && !vadActive) {
        nudgedForIdleRef.current = true;
        const tr = applyPatienceOutcome(sessionState, 'idle_timeout');
        setSessionState(tr.state);
        setMirvikMood(tr.mirvikMood);
        setMirvikReaction(tr.reaction);
        setSpeechDisplay('Uxlab qoldingmi, polvon? Barmog‘ingni qimirlat — nuqtani surib ko‘r yoki savolingni yoz!');
        void mirvikAudio.playInstantReaction('nudge', mutedRef.current);
      }
    }, 2000);
    return () => window.clearInterval(id);
  }, [apiError, sessionState, turnStage, vadActive]);

  const playHosilaStep = useCallback(
    (idx: number) => {
      const clamped = Math.max(0, Math.min(HOSILA_RADAR_STEPS.length - 1, idx));
      const step = HOSILA_RADAR_STEPS[clamped];
      vadRef.current?.cancel();
      setVadActive(false);
      setApiError(null);
      markUserActivity();

      setStepIdx(clamped);
      setBoardSpec(step.board);
      setSpeechDisplay(step.speechDisplay);
      setQuickReplies(step.quickReplies);
      setStudentTranscript(null);
      setMirvikMood(step.mirvikMood);
      setMirvikReaction(step.reaction || null);
      setTurnStage('SPEAKING');

      void mirvikAudio.speakMirvikTurn({
        speechTts: step.speechTts,
        ttsMood: step.ttsMood,
        cachedAudioUrl: step.cachedAudioUrl,
        muted: mutedRef.current,
        onDone: () => {
          setTurnStage('LISTENING');
          setMirvikMood('curious');
          setMirvikReaction(null);
          markUserActivity();
        },
      });
    },
    [markUserActivity]
  );

  const sendOrchestratorTurn = useCallback(
    async (opts: {
      studentText?: string;
      audioBase64?: string;
      boardEvent?: BoardInteractionEvent | null;
      confused?: boolean;
    }) => {
      vadRef.current?.cancel();
      setVadActive(false);
      mirvikAudio.stop();
      markUserActivity();
      setApiError(null);

      if (opts.studentText) {
        setStudentTranscript(opts.studentText);
      } else if (opts.confused) {
        setStudentTranscript('Tushunmadim, boshqa hayotiy misolda tushuntir');
      }

      setTurnStage('THINKING');
      setMirvikMood('thinking');
      setMirvikReaction(null);

      if (opts.boardEvent) {
        const previewTr = applyPatienceOutcome(
          sessionState,
          opts.boardEvent.isCorrect ? 'correct' : 'wrong'
        );
        setSessionState(previewTr.state);
        setMirvikMood(previewTr.mirvikMood);
        setMirvikReaction(previewTr.reaction);
        void mirvikAudio.playInstantReaction(previewTr.instantReaction, mutedRef.current);
      } else {
        void mirvikAudio.playInstantReaction('think', mutedRef.current);
      }

      const viteLlm = readViteLlmEnv();
      const liveTelemetry: LiveBoardTelemetry = {
        title: boardSpec.titleUz,
        fn: boardSpec.fn,
        mode:
          boardSpec.mode ||
          (boardSpec.showArea ? 'integral' : boardSpec.showTangent ? 'derivative' : 'function'),
        x: liveCoordsRef.current.x,
        a: liveCoordsRef.current.a,
        b: liveCoordsRef.current.b,
        show_tangent: Boolean(boardSpec.showTangent),
        show_area: Boolean(boardSpec.showArea),
        slope: opts.boardEvent?.currentSlope,
        area: opts.boardEvent?.currentArea,
      };

      const reqPayload: MirvikMafsTurnRequest = {
        apiKey: viteLlm.apiKey,
        baseUrl: viteLlm.baseUrl,
        model: viteLlm.model,
        studentText: opts.studentText,
        audioBase64: opts.audioBase64,
        boardEvent: opts.boardEvent || null,
        confused: opts.confused || false,
        sessionState,
        currentBoard: boardSpec,
        liveTelemetry,
        messagesHistory,
      };

      try {
        let data: (MirvikMafsTurnResponse & { error?: string }) | null = null;

        // 1) Call server /api/tutor/mirvik-mafs (works in `npm run dev` & Vercel)
        const res = await fetch('/api/tutor/mirvik-mafs', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(reqPayload),
        });

        if (res.status === 404) {
          // Pure `npx vite` without Express backend -> run real LLM orchestrator directly in client!
          data = await runMirvikMafsTurn(reqPayload);
        } else {
          data = await safeParseJsonOrNull<MirvikMafsTurnResponse & { error?: string }>(res);
          if (!res.ok || !data || data.error) {
            throw new Error(
              data?.error ||
                `LLM API javob qaytarmadi (HTTP ${res.status}). .env dagi VITE_LLM_API_KEY va VITE_LLM_BASE_URL ni tekshiring.`
            );
          }
        }

        if (data.tokenUsage) {
          setTokenUsage((prev) => mergeTokenUsage(prev, data!.tokenUsage));
        }
        if (data.modelUsed) {
          setLastModel(data.modelUsed);
        }

        setSessionState(data.state);
        if (data.studentTranscriptUz) {
          setStudentTranscript(data.studentTranscriptUz);
        }

        const userMsgText =
          data.studentTranscriptUz ||
          opts.studentText ||
          (opts.confused
            ? 'Tushunmadim! Boshqa hayotiy misolda tushuntir.'
            : opts.boardEvent
              ? `[Doskada tekshirish: x=${opts.boardEvent.currentX.toFixed(2)}]`
              : '');

        setMessagesHistory((prev) => {
          const next = [...prev];
          if (userMsgText) {
            next.push({ role: 'user', content: userMsgText });
          }
          next.push({ role: 'assistant', content: data!.display_text });
          return next.slice(-10);
        });

        if (data.board) {
          setBoardSpec(data.board);
        }
        setSpeechDisplay(data.display_text);
        setQuickReplies(data.quickReplies);
        setMirvikMood(data.mirvik.mood);
        setMirvikReaction(data.mirvik.reaction);
        setTurnStage('REACTING');

        // Send normalized Uzbek `speech` + `mood` to Modal.com /speak and sync Mirvik mouth via WebAudio RMS!
        await mirvikAudio.speakMirvikTurn({
          speechTts: data.speechTts,
          ttsMood: data.ttsMood,
          muted: mutedRef.current,
          onDone: () => {
            setTurnStage('LISTENING');
            setMirvikMood('curious');
            setMirvikReaction(null);
            markUserActivity();
          },
        });
      } catch (err: unknown) {
        // ZERO FAKE FALLBACK: Never return preset text! Display explicit red API error banner!
        const msg =
          err instanceof Error && err.message
            ? err.message
            : 'LLM API bilan ulanishda xatolik yuz berdi. .env dagi VITE_LLM_API_KEY ni tekshiring.';
        setApiError(msg);
        setTurnStage('LISTENING');
        setMirvikMood('oops');
        setMirvikReaction(null);
      }
    },
    [boardSpec, markUserActivity, messagesHistory, sessionState]
  );

  const handleBoardAction = useCallback(
    (ev: BoardInteractionEvent) => {
      markUserActivity();
      if (ev.action === 'drag_aha' && ev.isCorrect && boardSpec.id === 'hosila-radar-1') {
        const tr = applyPatienceOutcome(sessionState, 'correct');
        setSessionState(tr.state);
        playHosilaStep(2);
        return;
      }
      void sendOrchestratorTurn({ boardEvent: ev });
    },
    [boardSpec.id, markUserActivity, playHosilaStep, sendOrchestratorTurn, sessionState]
  );

  const handleInterruptToListen = () => {
    mirvikAudio.stop();
    setTurnStage('LISTENING');
    setMirvikMood('curious');
    setMirvikReaction(null);
    markUserActivity();
  };

  const handleToggleVadMic = async () => {
    // STRICT RULE: Never open microphone while Mirvik is speaking (first stop speech to prevent echo)
    if (turnStage === 'SPEAKING' || turnStage === 'REACTING') {
      handleInterruptToListen();
      return;
    }
    if (turnStage === 'THINKING') return;

    if (vadActive && vadRef.current) {
      setVadActive(false);
      const handle = vadRef.current;
      vadRef.current = null;
      const b64 = await handle.stopNow();
      if (b64) {
        await sendOrchestratorTurn({ audioBase64: b64 });
      }
      return;
    }

    mirvikAudio.unlockFromGesture();
    markUserActivity();
    try {
      const vad = await startMirvikVadRecorder({
        silenceMs: 900,
        onLevel: (rms) => setMicRms(rms),
        onAutoSilenceStop: (wavB64) => {
          setVadActive(false);
          vadRef.current = null;
          void sendOrchestratorTurn({ audioBase64: wavB64 });
        },
      });
      vadRef.current = vad;
      setVadActive(true);
      setMirvikMood('curious');
    } catch {
      setApiError('Mikrofonga ruxsat berilmadi — savolingizni pastdagi maydonga yozib yuboring.');
    }
  };

  const handleQuickReply = (label: string) => {
    mirvikAudio.unlockFromGesture();
    markUserActivity();
    if (label.includes('Keyingi qadam')) {
      playHosilaStep(stepIdx + 1);
      return;
    }
    if (label.includes('Sinov masalasiga')) {
      playHosilaStep(3);
      return;
    }
    if (label.toLowerCase().includes('tushunmadim')) {
      void sendOrchestratorTurn({ confused: true });
      return;
    }
    void sendOrchestratorTurn({ studentText: label });
  };

  const patienceColor = useMemo(() => {
    if (sessionState.patience >= 70) return 'bg-emerald-500';
    if (sessionState.patience >= 40) return 'bg-amber-500';
    return 'bg-rose-500';
  }, [sessionState.patience]);

  const effectivePointTo: 'right' | 'up' | 'none' =
    turnStage === 'SPEAKING' || turnStage === 'REACTING'
      ? isDesktop
        ? 'right'
        : 'up'
      : 'none';

  return (
    <div className="h-[100dvh] w-full flex flex-col bg-[#060A12] text-[#F8FAFC] overflow-hidden select-none mirvik-studio-root">
      {/* High-Contrast Dark Mode KaTeX Fix (prevents black-on-black formulas everywhere) */}
      <style>{`
        .mirvik-studio-root .katex,
        .mirvik-studio-root .katex * {
          color: #F8FAFC !important;
        }
        .mirvik-studio-root .mirvik-inline-math .katex,
        .mirvik-studio-root .mirvik-inline-math .katex * {
          color: #38BDF8 !important;
        }
      `}</style>

      {/* Compact Top Bar (Zero Preset Mock Buttons, Mobile-First) */}
      <header className="h-11 shrink-0 px-3 sm:px-4 bg-[#0B1120] border-b border-white/10 flex items-center justify-between gap-2 z-20">
        <div className="flex items-center gap-2.5 min-w-0">
          <span className="inline-flex items-center gap-1.5 font-extrabold text-[13px] tracking-tight text-white shrink-0">
            <span className="w-2.5 h-2.5 rounded-full bg-[#38BDF8] shadow-[0_0_10px_#38BDF8]" />
            Mirvik STEM
          </span>

          {/* 4-Step Hosila Walkthrough Dots */}
          <div className="flex items-center gap-1 bg-white/5 px-2 py-1 rounded-full border border-white/10">
            {HOSILA_RADAR_STEPS.map((s, idx) => (
              <button
                key={s.stepIndex}
                type="button"
                onClick={() => {
                  mirvikAudio.unlockFromGesture();
                  playHosilaStep(idx);
                }}
                title={s.titleUz}
                className={`h-2 rounded-full transition-all cursor-pointer ${
                  boardSpec.id === s.board.id
                    ? 'w-5 bg-[#38BDF8]'
                    : 'w-2 bg-white/25 hover:bg-white/50'
                }`}
              />
            ))}
          </div>

          <span className="hidden md:inline-block text-[11px] text-[#94A3B8] truncate">
            Jonli AI doska · istalgan funksiya yoki savolni pastga yozing
          </span>
        </div>

        {/* Right Controls: Patience Gauge + Cost Receipt + Mute */}
        <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
          <div
            title={`Mirvik sabr shkalasi: ${sessionState.patience}% | Ketma-ket to‘g‘ri: ${sessionState.streakCorrect}`}
            className="flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-white/5 border border-white/10"
          >
            <Flame
              className={`w-3.5 h-3.5 ${
                sessionState.patience < 40 ? 'text-rose-400 animate-pulse' : 'text-amber-400'
              }`}
            />
            <div className="w-10 sm:w-14 h-1.5 rounded-full bg-white/10 overflow-hidden">
              <div
                className={`h-full transition-all duration-300 ${patienceColor}`}
                style={{ width: `${sessionState.patience}%` }}
              />
            </div>
            <span className="text-[10.5px] font-mono text-[#CBD5E1]">
              {sessionState.patience}%
            </span>
          </div>

          <div className="relative">
            <button
              type="button"
              onClick={() => setShowReceipt((v) => !v)}
              className="h-7 px-2 rounded-full bg-white/5 hover:bg-white/10 border border-white/10 text-[10.5px] font-mono text-emerald-300 inline-flex items-center gap-1 cursor-pointer"
            >
              <Coins className="w-3 h-3 text-amber-400" />
              <span>{formatCostUsd(tokenUsage.cost_usd)}</span>
            </button>
            {showReceipt && (
              <div className="absolute right-0 top-9 w-64 bg-[#0F172A] border border-white/15 rounded-2xl p-3 shadow-2xl z-40 text-[11px]">
                <div className="font-bold text-white mb-1.5 flex items-center justify-between">
                  <span>Mirvik Xarajat Cheki</span>
                  <span className="text-[10px] text-[#38BDF8]">{lastModel}</span>
                </div>
                <div className="space-y-1 text-[#CBD5E1] font-mono">
                  <div className="flex justify-between">
                    <span>Jonli AI so‘rovlar:</span>
                    <span>{tokenUsage.llm_calls} ta</span>
                  </div>
                  <div className="flex justify-between">
                    <span>Jami tokenlar:</span>
                    <span>{formatTokenCount(tokenUsage.total_tokens)} tok</span>
                  </div>
                  <div className="flex justify-between pt-1 border-t border-white/10 font-bold text-white">
                    <span>Jami:</span>
                    <span className="text-emerald-400">
                      {formatCostUsd(tokenUsage.cost_usd)} ({formatCostUzsApprox(tokenUsage.cost_usd)})
                    </span>
                  </div>
                </div>
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={() => {
              const next = !muted;
              setMuted(next);
              if (next) mirvikAudio.stop();
            }}
            className="w-7 h-7 rounded-full bg-white/5 hover:bg-white/10 flex items-center justify-center text-[#CBD5E1] cursor-pointer"
            aria-label="Ovoz"
          >
            {muted ? (
              <VolumeX className="w-3.5 h-3.5 text-rose-400" />
            ) : (
              <Volume2 className="w-3.5 h-3.5" />
            )}
          </button>
        </div>
      </header>

      {/* EXPLICIT RED ERROR BANNER (Shown whenever LLM API key is missing or API returns error) */}
      {apiError && (
        <div
          role="alert"
          className="shrink-0 px-3.5 py-2.5 bg-red-950/95 border-b-2 border-red-500 text-red-100 flex items-start justify-between gap-3 z-30 shadow-lg"
        >
          <div className="flex items-start gap-2 min-w-0">
            <AlertTriangle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
            <div className="text-xs leading-snug">
              <span className="font-extrabold text-red-300 mr-1.5">LLM API XATOSI:</span>
              <span className="select-text break-words">{apiError}</span>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setApiError(null)}
            className="shrink-0 w-6 h-6 rounded-full bg-red-900/60 hover:bg-red-800 flex items-center justify-center text-red-200 cursor-pointer"
            aria-label="Yopish"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* MAIN ZERO-SCROLL SPLIT WORKSPACE:
          Mobile (<1024px): flex-col -> Top 58% MathBoard, Bottom 42% Mirvik
          Desktop (>=1024px): flex-row-reverse -> Left 36% Mirvik, Right 64% MathBoard */}
      <div className="flex-1 min-h-0 flex flex-col lg:flex-row-reverse overflow-hidden">
        {/* Interactive 60 FPS Mafs + mathjs MathBoard */}
        <section className="flex-[58] lg:flex-[64] min-h-0 min-w-0 relative border-b lg:border-b-0 lg:border-l border-white/10">
          <MathBoard
            spec={boardSpec}
            disabled={turnStage === 'THINKING'}
            onBoundsChange={handleBoundsChange}
            onUserActivity={markUserActivity}
            onBoardAction={handleBoardAction}
          />
        </section>

        {/* Mirvik Character + Live Chat + Voice/Text Turn Manager */}
        <section className="flex-[42] lg:flex-[36] min-h-0 min-w-0 bg-gradient-to-b from-[#0B1222] to-[#070B14] px-3.5 py-2.5 sm:p-4 flex flex-col justify-between gap-2 overflow-hidden">
          <div className="flex items-start gap-3 min-h-0 flex-1">
            <div className="flex flex-col items-center gap-1 shrink-0">
              <MirvikMascot
                mood={mirvikMood}
                speaking={isSpeakingAudio}
                mouthIntensity={mouthIntensity}
                lookAt={isDesktop ? [0.7, 0.05] : [0, 0.65]}
                pointTo={effectivePointTo}
                reaction={mirvikReaction}
                size={isDesktop ? 76 : 58}
                onClick={() => {
                  mirvikAudio.unlockFromGesture();
                  if (turnStage === 'IDLE_START') {
                    playHosilaStep(0);
                  } else if (turnStage === 'SPEAKING' || turnStage === 'REACTING') {
                    handleInterruptToListen();
                  }
                }}
              />
              <span
                className={`px-2 py-0.5 rounded-full text-[9.5px] font-bold uppercase tracking-wider ${
                  turnStage === 'SPEAKING' || turnStage === 'REACTING'
                    ? 'bg-[#2563EB]/25 text-[#93C5FD] border border-[#3B82F6]/40'
                    : turnStage === 'THINKING'
                      ? 'bg-amber-500/20 text-amber-300 border border-amber-400/40'
                      : vadActive
                        ? 'bg-rose-500/25 text-rose-300 border border-rose-400/50 animate-pulse'
                        : apiError
                          ? 'bg-red-500/25 text-red-300 border border-red-400/40'
                          : 'bg-emerald-500/20 text-emerald-300 border border-emerald-400/30'
                }`}
              >
                {turnStage === 'IDLE_START'
                  ? 'Tayyor'
                  : turnStage === 'SPEAKING' || turnStage === 'REACTING'
                    ? 'Gapiryapti'
                    : turnStage === 'THINKING'
                      ? 'O‘ylayapti'
                      : vadActive
                        ? 'Eshityapti'
                        : apiError
                          ? 'API Xato'
                          : 'Navbat sizda'}
              </span>
            </div>

            {/* Live Speech Bubble */}
            <div className="flex-1 min-w-0 max-h-full overflow-y-auto bg-white/[0.05] border border-white/10 rounded-2xl rounded-tl-sm px-3.5 py-2.5 select-text">
              {studentTranscript && (
                <div className="mb-1.5 text-[11px] text-[#38BDF8] font-semibold">
                  🎤 Siz: “{studentTranscript}”
                </div>
              )}
              {turnStage === 'THINKING' ? (
                <div className="flex items-center gap-2 text-xs text-[#93C5FD] py-1">
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Mirvik doskani va javobni tayyorlayapti...</span>
                </div>
              ) : apiError ? (
                <div className="p-2 rounded-xl bg-red-950/80 border border-red-500/70 text-red-200 text-xs leading-relaxed">
                  <strong className="text-red-300">Soxta javob berilmadi.</strong> Savolingizga javob
                  olish uchun <code className="text-red-100">.env</code> fayliga haqiqiy{' '}
                  <code className="text-red-100">VITE_LLM_API_KEY</code> kiriting:
                  <div className="mt-1 font-mono text-[11px] text-red-300 break-words">
                    {apiError}
                  </div>
                </div>
              ) : (
                <p className="m-0 text-[12.5px] sm:text-[13.5px] leading-relaxed text-[#F8FAFC]">
                  {renderSpeechWithInlineMath(speechDisplay)}
                </p>
              )}
            </div>
          </div>

          {/* Quick Replies / Controls */}
          <div className="flex items-center gap-1.5 overflow-x-auto py-0.5 no-scrollbar shrink-0">
            {turnStage === 'IDLE_START' && !studentTranscript ? (
              <button
                type="button"
                onClick={() => {
                  mirvikAudio.unlockFromGesture();
                  playHosilaStep(0);
                }}
                className="w-full h-9 rounded-2xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white font-bold text-[12.5px] inline-flex items-center justify-center gap-2 shadow-[0_6px_20px_rgba(37,99,235,0.35)] cursor-pointer"
              >
                <Play className="w-3.5 h-3.5 fill-current" />
                <span>Mirvik bilan darsni boshlash (yoki pastga istalgan savol yozing!)</span>
              </button>
            ) : turnStage === 'SPEAKING' || turnStage === 'REACTING' ? (
              <button
                type="button"
                onClick={handleInterruptToListen}
                className="w-full h-9 rounded-full bg-white/10 hover:bg-white/15 border border-white/15 text-xs font-semibold text-white inline-flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Hand className="w-3.5 h-3.5 text-[#FACC15]" />
                <span>To‘xta / Savolim bor</span>
              </button>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => void sendOrchestratorTurn({ confused: true })}
                  className="shrink-0 px-3 py-1.5 rounded-full bg-amber-500/20 hover:bg-amber-500/30 border border-amber-400/40 text-amber-200 text-[11.5px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                >
                  <HelpCircle className="w-3.5 h-3.5" />
                  <span>Tushunmadim</span>
                </button>
                {quickReplies.map((qr) => (
                  <button
                    key={qr}
                    type="button"
                    onClick={() => handleQuickReply(qr)}
                    className="shrink-0 px-3 py-1.5 rounded-full bg-white/[0.07] hover:bg-white/[0.14] border border-white/10 text-[#E2E8F0] text-[11.5px] font-medium cursor-pointer"
                  >
                    {qr}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => playHosilaStep(stepIdx)}
                  title="Dars qadamini qayta eshitish"
                  className="shrink-0 w-7 h-7 rounded-full bg-white/5 hover:bg-white/10 flex items-center justify-center text-[#94A3B8] cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                </button>
              </>
            )}
          </div>

          {/* Unified Live AI Question / Function Input + Echo-Safe VAD Mic */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const t = textInput.trim();
              if (!t || turnStage === 'THINKING') return;
              setTextInput('');
              mirvikAudio.unlockFromGesture();
              void sendOrchestratorTurn({ studentText: t });
            }}
            className="flex items-center gap-2 shrink-0"
          >
            <button
              type="button"
              disabled={turnStage === 'THINKING'}
              onClick={() => void handleToggleVadMic()}
              className={`h-10 px-3.5 rounded-full font-bold text-xs inline-flex items-center gap-1.5 shrink-0 transition-all cursor-pointer ${
                vadActive
                  ? 'bg-rose-600 text-white shadow-[0_0_20px_rgba(225,29,72,0.5)]'
                  : turnStage === 'SPEAKING' || turnStage === 'REACTING'
                    ? 'bg-white/5 text-[#94A3B8] border border-white/10'
                    : 'bg-[#2563EB] hover:bg-[#1D4ED8] text-white shadow-sm'
              }`}
            >
              {vadActive ? (
                <>
                  <Square className="w-3.5 h-3.5 fill-current" />
                  <span>Tinglayapman ({Math.min(99, Math.round(micRms * 400))}%)</span>
                </>
              ) : (
                <>
                  <Mic className="w-4 h-4" />
                  <span>Gapir</span>
                </>
              )}
            </button>

            <input
              type="text"
              value={textInput}
              onChange={(e) => setTextInput(e.target.value)}
              disabled={turnStage === 'THINKING' || vadActive}
              placeholder={
                vadActive
                  ? 'Gapiring — 0.9s jim qolsangiz o‘zi yuboradi...'
                  : 'Savol yoki funksiya yozing (masalan: Integral nima? yoki x^3 - 3x)...'
              }
              className="flex-1 min-w-0 h-10 px-3.5 rounded-full bg-white/[0.07] border border-white/15 text-xs text-white placeholder:text-[#94A3B8] focus:outline-none focus:border-[#38BDF8] disabled:opacity-55"
            />

            <button
              type="submit"
              disabled={!textInput.trim() || turnStage === 'THINKING'}
              className="w-10 h-10 rounded-full bg-[#38BDF8] hover:bg-[#0EA5E9] disabled:opacity-35 text-[#060A12] flex items-center justify-center shrink-0 cursor-pointer transition-transform active:scale-95"
              aria-label="Yuborish"
            >
              <Send className="w-4 h-4" />
            </button>
          </form>
        </section>
      </div>
    </div>
  );
};
