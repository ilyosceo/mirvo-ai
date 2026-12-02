import React, {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import gsap from 'gsap';
import 'mafs/core.css';
import 'katex/dist/katex.min.css';
import './index.css';
import {
  AlertTriangle,
  Loader2,
  Mic,
  PlusCircle,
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
  INTRO_GREETING_TITLE,
  INTRO_TOPIC_CHIPS,
  type BoardChoreoAction,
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
import { mirvikReflexEngine, useMirvikReflex } from './utils/reflexEngine';
import { MirvikApiError, requestMirvikLlmTurn } from './services/mirvikLlmService';
import { modalTtsPlayer } from './services/modalTtsService';
import { startWavVoiceRecorder, type WavVoiceRecorderHandle } from './services/uzbekSttService';
import { DevInspectorModal } from './components/DevInspectorModal';
import { InlineMathText } from './components/Latex';
import {
  MathBoard,
  type LiveBoardCoordinatesRef,
  type MathBoardHandle,
} from './components/MathBoard';
import { MirvikMascot, type MirvikLookAt } from './components/MirvikMascot';

type ViewStage = 'intro' | 'studio';

const VOICE_TEXT_SYNC_TIMEOUT_MS = 2400;

interface CompanionHeaderHandle {
  showInstantReflex: (mood: MirvikMood, bubbleHintUz?: string) => void;
  setBaseMood: (mood: MirvikMood) => void;
}

/**
 * Isolated Hero Mirvik Header (`88-94px` Hero Mascot + Instant 50ms Reflex Pill):
 * Self-contained state so 50ms reflex mood/bubble updates NEVER re-render `App`, `MathBoard`, or `StudioChatFeed`!
 */
const StudioMirvikHeader = forwardRef<
  CompanionHeaderHandle,
  {
    isLoadingLlm: boolean;
    isSpeaking: boolean;
    mouthLevel: number;
    isAutoTeaching: boolean;
    lookAtRef: React.MutableRefObject<MirvikLookAt>;
    onStopAudio: () => void;
  }
>(({ isLoadingLlm, isSpeaking, mouthLevel, isAutoTeaching, lookAtRef, onStopAudio }, ref) => {
  const [mood, setMood] = useState<MirvikMood>('teacher');
  const [reactionNonce, setReactionNonce] = useState<number>(0);
  const [reflexBubble, setReflexBubble] = useState<string | null>(null);
  const bubbleTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (bubbleTimerRef.current !== null) {
        window.clearTimeout(bubbleTimerRef.current);
      }
    };
  }, []);

  useImperativeHandle(ref, () => ({
    showInstantReflex: (nextMood: MirvikMood, bubbleHintUz?: string) => {
      setMood(nextMood);
      setReactionNonce((n) => n + 1);
      if (bubbleTimerRef.current !== null) {
        window.clearTimeout(bubbleTimerRef.current);
        bubbleTimerRef.current = null;
      }
      if (bubbleHintUz) {
        setReflexBubble(bubbleHintUz);
        bubbleTimerRef.current = window.setTimeout(() => {
          setReflexBubble(null);
          bubbleTimerRef.current = null;
        }, 2300);
      }
    },
    setBaseMood: (nextMood: MirvikMood) => {
      if (bubbleTimerRef.current !== null) {
        window.clearTimeout(bubbleTimerRef.current);
        bubbleTimerRef.current = null;
      }
      setReflexBubble(null);
      setMood(nextMood);
      setReactionNonce((n) => n + 1);
    },
  }));

  const effectiveMood: MirvikMood = isLoadingLlm ? 'thinking' : mood;

  return (
    <div className="shrink-0 px-4 py-3 bg-gradient-to-r from-[#F0F9FF] via-[#FFFFFF] to-[#FFFBEB] border-b border-[#F1F5F9] flex items-center justify-between gap-3">
      <div className="flex items-center gap-3.5 min-w-0">
        <MirvikMascot
          mood={effectiveMood}
          reactionNonce={reactionNonce}
          isSpeaking={isSpeaking}
          mouthLevel={mouthLevel}
          lookAtRef={lookAtRef}
          size={90}
        />

        <div className="min-w-0 flex flex-col items-start gap-1">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="font-display text-lg font-extrabold tracking-tight text-[#0F172A]">
              Mirvik
            </span>
            {isSpeaking && (
              <button
                type="button"
                onClick={onStopAudio}
                className="h-6 px-2.5 rounded-full bg-[#FEF3C7] hover:bg-[#FDE68A] border border-[#F59E0B] text-[#B45309] text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer transition-colors"
                title="Ovozni darhol to‘xtatish"
              >
                <Square className="w-2.5 h-2.5 fill-current" />
                <span>To‘xta</span>
              </button>
            )}
            {!isSpeaking && isAutoTeaching && (
              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-[#EFF6FF] border border-[#BFDBFE] text-[#1D4ED8] text-[11px] font-bold">
                <span className="w-1.5 h-1.5 rounded-full bg-[#2563EB] animate-ping" />
                Doskada ko‘rsatyapti
              </span>
            )}
          </div>

          {/* 50ms Instant Reflex Speech Bubble OR clean subtle subtitle */}
          {reflexBubble ? (
            <div className="px-3 py-1 rounded-2xl rounded-tl-xs bg-[#EFF6FF] border border-[#93C5FD] text-[#1D4ED8] text-xs font-extrabold shadow-xs">
              {reflexBubble}
            </div>
          ) : (
            <p className="text-xs text-[#64748B] leading-snug">
              Savol bering yoki doskadagi nuqtani surib sinab ko‘ring
            </p>
          )}
        </div>
      </div>
    </div>
  );
});
StudioMirvikHeader.displayName = 'StudioMirvikHeader';

/**
 * Memoized Chat & KaTeX Feed:
 * Strictly isolated from board dragging and mouth-level ticks — 0 re-renders while moving P, a, b!
 */
const StudioChatFeed = React.memo<{
  messages: ChatMessage[];
  isLoadingLlm: boolean;
  errorState: { studentMessage: string; devMessage: string } | null;
  showTechnicalErrors: boolean;
  onDismissError: () => void;
}>(({ messages, isLoadingLlm, errorState, showTechnicalErrors, onDismissError }) => {
  const chatScrollRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const el = chatScrollRef.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
    }
  }, [messages, isLoadingLlm, errorState]);

  return (
    <div
      ref={chatScrollRef}
      className="flex-1 min-h-0 overflow-y-auto px-4 py-3.5 bg-[#F8FAFC]/75 flex flex-col gap-2.5"
    >
      {messages.map((msg) => (
        <div
          key={msg.id}
          className={`max-w-[92%] rounded-2xl px-3.5 py-2.5 text-[13.5px] leading-relaxed overflow-visible ${
            msg.role === 'user'
              ? 'self-end bg-[#2563EB] text-white shadow-[0_4px_14px_rgba(37,99,235,0.20)] rounded-br-sm font-medium'
              : 'self-start bg-white border border-[#E2E8F0] text-[#1E293B] shadow-[0_2px_10px_rgba(15,23,42,0.04)] rounded-tl-sm'
          }`}
        >
          <InlineMathText
            text={msg.content}
            mathTone={msg.role === 'user' ? 'white' : 'cyan'}
          />
        </div>
      ))}

      {isLoadingLlm && (
        <div className="self-start bg-white border border-[#DBEAFE] shadow-xs rounded-2xl rounded-tl-sm px-3.5 py-2.5 text-xs font-semibold text-[#2563EB] inline-flex items-center gap-2">
          <Loader2 className="w-3.5 h-3.5 animate-spin" />
          <span>Mirvik o‘ylayapti...</span>
        </div>
      )}

      {errorState && (
        <div
          role="alert"
          className="rounded-2xl bg-[#FEF2F2] border border-[#FECACA] p-3 text-xs text-[#991B1B] flex items-start justify-between gap-2 shadow-xs"
        >
          <div className="flex items-start gap-2 min-w-0">
            <AlertTriangle className="w-4 h-4 text-[#DC2626] shrink-0 mt-0.5" />
            <div className="leading-relaxed break-words">
              <div className="font-medium">{errorState.studentMessage}</div>
              {showTechnicalErrors && errorState.devMessage !== errorState.studentMessage && (
                <div className="mt-1.5 pt-1.5 border-t border-[#FECACA] font-mono text-[11px] text-[#B91C1C]">
                  [Dev]: {errorState.devMessage}
                </div>
              )}
            </div>
          </div>
          <button
            type="button"
            onClick={onDismissError}
            className="shrink-0 w-6 h-6 rounded-lg bg-[#FEE2E2] hover:bg-[#FECACA] flex items-center justify-center text-[#991B1B] cursor-pointer"
            aria-label="Yopish"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}
    </div>
  );
});
StudioChatFeed.displayName = 'StudioChatFeed';

export const App: React.FC = () => {
  const isDevQueryEnabled = useMemo(() => {
    if (typeof window === 'undefined') return false;
    return new URLSearchParams(window.location.search).get('dev') === '1';
  }, []);

  const [viewStage, setViewStage] = useState<ViewStage>('intro');
  const [studioTransitionNonce, setStudioTransitionNonce] = useState<number>(0);

  const [config, setConfig] = useState<BoardConfig>(DEFAULT_BOARD_CONFIG);
  const [challengeText, setChallengeText] = useState<string>(INITIAL_LESSON_CHALLENGE);
  const [introMood, setIntroMood] = useState<MirvikMood>('friendly');
  const [introReactionNonce, setIntroReactionNonce] = useState<number>(0);

  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [inputText, setInputText] = useState<string>('');
  const [isLoadingLlm, setIsLoadingLlm] = useState<boolean>(false);
  const [errorState, setErrorState] = useState<{
    studentMessage: string;
    devMessage: string;
  } | null>(null);

  const [isSpeaking, setIsSpeaking] = useState<boolean>(false);
  const [mouthLevel, setMouthLevel] = useState<number>(0);
  const [isMuted, setIsMuted] = useState<boolean>(false);
  const [isRecordingVoice, setIsRecordingVoice] = useState<boolean>(false);
  const [devOpen, setDevOpen] = useState<boolean>(false);

  // Autonomous teaching choreography state
  const [isAutoTeaching, setIsAutoTeaching] = useState<boolean>(false);
  const [autoTeachingTarget, setAutoTeachingTarget] = useState<'x' | 'b' | 'a'>('x');
  const [autoTeachingMood, setAutoTeachingMood] = useState<MirvikMood>('teacher');

  // Refs that track live coordinates at 60-120 FPS WITHOUT re-rendering App.tsx!
  const liveBoardRef = useRef<LiveBoardCoordinatesRef>({
    fn: DEFAULT_BOARD_CONFIG.fn,
    mode: DEFAULT_BOARD_CONFIG.mode,
    x: DEFAULT_BOARD_CONFIG.x,
    y: 0.72,
    derivative: 0.7,
    a: DEFAULT_BOARD_CONFIG.bounds[0],
    b: DEFAULT_BOARD_CONFIG.bounds[1],
    integral: 2.0,
    isNearExtremum: false,
  });
  const lookAtRef = useRef<MirvikLookAt>({ x: DEFAULT_BOARD_CONFIG.x, y: 0.72 });
  const mathBoardRef = useRef<MathBoardHandle | null>(null);
  const studioHeaderRef = useRef<CompanionHeaderHandle | null>(null);
  const activeMoodRef = useRef<MirvikMood>('friendly');

  const patienceRef = useRef<number>(85);
  const attemptsRef = useRef<number>(0);

  const studioBoardPanelRef = useRef<HTMLElement | null>(null);
  const studioChatPanelRef = useRef<HTMLElement | null>(null);
  const introCardRef = useRef<HTMLDivElement | null>(null);
  const wavRecorderRef = useRef<WavVoiceRecorderHandle | null>(null);
  const choreoTimelineRef = useRef<gsap.core.Timeline | null>(null);
  const pendingRevealTimerRef = useRef<number | null>(null);
  const turnSeqRef = useRef<number>(0);
  const mutedRef = useRef<boolean>(isMuted);
  mutedRef.current = isMuted;

  const model = useMemo(() => compileMathExpression(config.fn), [config.fn]);

  const clearPendingRevealTimer = useCallback(() => {
    if (pendingRevealTimerRef.current !== null) {
      window.clearTimeout(pendingRevealTimerRef.current);
      pendingRevealTimerRef.current = null;
    }
  }, []);

  const stopChoreography = useCallback(() => {
    if (choreoTimelineRef.current) {
      choreoTimelineRef.current.kill();
      choreoTimelineRef.current = null;
    }
    setIsAutoTeaching(false);
  }, []);

  const handleReflexMood = useCallback(
    (nextMood: MirvikMood, bubbleHintUz?: string) => {
      activeMoodRef.current = nextMood;
      if (viewStage === 'studio') {
        studioHeaderRef.current?.showInstantReflex(nextMood, bubbleHintUz);
      } else {
        setIntroMood(nextMood);
        setIntroReactionNonce((n) => n + 1);
      }
    },
    [viewStage]
  );

  const {
    triggerThinkingReflex,
    handleStudentPointDrag,
    resetReflexZonesForNewBoard,
  } = useMirvikReflex({
    enabled: viewStage === 'studio',
    mode: config.mode,
    currentMood: activeMoodRef.current,
    isMainSpeaking: isSpeaking,
    isMuted,
    isAutoTeaching,
    isLoadingLlm,
    isRecordingVoice,
    onReflexMood: handleReflexMood,
  });

  useEffect(() => {
    modalTtsPlayer.setListener((speaking, level) => {
      setIsSpeaking(speaking);
      setMouthLevel(level);
    });
    return () => {
      clearPendingRevealTimer();
      stopChoreography();
      modalTtsPlayer.stop();
      mirvikReflexEngine.stopActiveClip();
      modalTtsPlayer.setListener(null);
      wavRecorderRef.current?.cancel();
    };
  }, [clearPendingRevealTimer, stopChoreography]);

  // 0.4s GPU-only GSAP Split Studio entrance animation
  useLayoutEffect(() => {
    if (viewStage !== 'studio' || studioTransitionNonce === 0) return;
    const ctx = gsap.context(() => {
      if (studioBoardPanelRef.current) {
        gsap.fromTo(
          studioBoardPanelRef.current,
          { opacity: 0, x: -28, scale: 0.975 },
          {
            opacity: 1,
            x: 0,
            scale: 1,
            duration: 0.4,
            ease: 'power2.out',
            clearProps: 'transform',
          }
        );
      }
      if (studioChatPanelRef.current) {
        gsap.fromTo(
          studioChatPanelRef.current,
          { opacity: 0, x: 28, scale: 0.98 },
          {
            opacity: 1,
            x: 0,
            scale: 1,
            duration: 0.4,
            ease: 'power2.out',
            clearProps: 'transform',
          }
        );
      }
    });
    return () => ctx.revert();
  }, [viewStage, studioTransitionNonce]);

  useLayoutEffect(() => {
    if (viewStage !== 'intro' || !introCardRef.current) return;
    const ctx = gsap.context(() => {
      gsap.fromTo(
        introCardRef.current,
        { opacity: 0, y: 14, scale: 0.985 },
        {
          opacity: 1,
          y: 0,
          scale: 1,
          duration: 0.34,
          ease: 'power2.out',
          clearProps: 'transform',
        }
      );
    });
    return () => ctx.revert();
  }, [viewStage]);

  /**
   * Autonomous GSAP choreography driving `mathBoardRef.current.setInteractivePosition(...)`
   * directly at 60 FPS with ZERO `App.tsx` or `StudioChatFeed` re-renders!
   */
  const runBoardChoreography = useCallback(
    (
      actions: BoardChoreoAction[],
      startX: number,
      startBounds: [number, number],
      baseMood: MirvikMood
    ) => {
      stopChoreography();

      const validSteps = actions.filter(
        (a) =>
          typeof a.move_x === 'number' ||
          typeof a.move_b === 'number' ||
          typeof a.move_a === 'number'
      );
      if (validSteps.length === 0) return;

      const proxy = {
        x: startX,
        a: startBounds[0],
        b: startBounds[1],
      };

      setIsAutoTeaching(true);
      setAutoTeachingMood(baseMood);

      const tl = gsap.timeline({
        onComplete: () => {
          choreoTimelineRef.current = null;
          setIsAutoTeaching(false);
        },
      });
      choreoTimelineRef.current = tl;

      let cursorSec = 0;
      validSteps.forEach((step, idx) => {
        const rawDelay = Math.max(0, Number(step.delay) || 0);
        const startAt =
          idx === 0
            ? Math.min(1.2, rawDelay)
            : rawDelay > cursorSec
              ? Math.min(cursorSec + 1.8, rawDelay)
              : cursorSec + Math.max(0.18, Math.min(1.2, rawDelay));

        const targetHandle: 'x' | 'b' | 'a' =
          typeof step.move_b === 'number'
            ? 'b'
            : typeof step.move_a === 'number'
              ? 'a'
              : 'x';

        tl.call(
          () => {
            setAutoTeachingTarget(targetHandle);
            if (step.mood) {
              setAutoTeachingMood(step.mood);
              activeMoodRef.current = step.mood;
              studioHeaderRef.current?.setBaseMood(step.mood);
            }
          },
          [],
          startAt
        );

        const duration = 0.95;
        tl.to(
          proxy,
          {
            x: typeof step.move_x === 'number' ? step.move_x : proxy.x,
            a: typeof step.move_a === 'number' ? step.move_a : proxy.a,
            b: typeof step.move_b === 'number' ? step.move_b : proxy.b,
            duration,
            ease: 'sine.inOut',
            onUpdate: () => {
              mathBoardRef.current?.setInteractivePosition({
                x: proxy.x,
                a: proxy.a,
                b: proxy.b,
              });
            },
          },
          startAt
        );

        cursorSec = startAt + duration;
      });

      tl.to({}, { duration: 0.45 });
    },
    [stopChoreography]
  );

  const applyBoardJson = useCallback(
    (input: string | BoardConfig): { ok: boolean; errorUz?: string } => {
      stopChoreography();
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
    [stopChoreography]
  );

  const handleStopAudio = useCallback(() => {
    modalTtsPlayer.stop();
  }, []);

  const handleToggleMute = useCallback(() => {
    setIsMuted((prev) => {
      const next = !prev;
      if (next) {
        modalTtsPlayer.stop();
        mirvikReflexEngine.stopActiveClip();
      }
      return next;
    });
  }, []);

  const handleDismissError = useCallback(() => {
    setErrorState(null);
  }, []);

  const handleResetToNewTopic = useCallback(() => {
    turnSeqRef.current += 1;
    clearPendingRevealTimer();
    stopChoreography();
    modalTtsPlayer.stop();
    mirvikReflexEngine.stopActiveClip();
    wavRecorderRef.current?.cancel();
    wavRecorderRef.current = null;
    setIsRecordingVoice(false);
    setIsLoadingLlm(false);
    setErrorState(null);
    setMessages([]);
    setInputText('');
    activeMoodRef.current = 'friendly';
    setIntroMood('friendly');
    attemptsRef.current = 0;
    setViewStage('intro');
  }, [clearPendingRevealTimer, stopChoreography]);

  const executeStudentTurn = useCallback(
    async (opts: { text?: string; audioBase64?: string; isCheckAction?: boolean }) => {
      if (isLoadingLlm) return;

      clearPendingRevealTimer();
      stopChoreography();
      modalTtsPlayer.stop();
      modalTtsPlayer.unlockAudio();
      modalTtsPlayer.triggerIntentPrewarm();
      setErrorState(null);

      const cleanUserText = (opts.text || '').trim();
      const hasAudio = Boolean(opts.audioBase64 && opts.audioBase64.length > 64);
      if (!opts.isCheckAction && !cleanUserText && !hasAudio) return;

      const myTurnId = ++turnSeqRef.current;

      // 0ms Thinking Reflex (`thinking` face + `hmm_1` / `hmm_2` SFX)
      triggerThinkingReflex();

      // Read live coordinates from `liveBoardRef.current` ONLY on submit (zero drag re-renders!)
      const live = liveBoardRef.current;
      const isCheck = Boolean(opts.isCheckAction);
      const nextAttempts = isCheck
        ? live.isNearExtremum
          ? attemptsRef.current
          : attemptsRef.current + 1
        : attemptsRef.current;

      // Clean student bubble (no raw technical `x = ..., f'(x) = ...` log shown to learner!)
      const userBubbleText = isCheck
        ? 'Tekshirib ko‘r-chi!'
        : hasAudio && !cleanUserText
          ? '🎤 Ovozli savol tinglanmoqda...'
          : cleanUserText;

      const userMsgId = `u-${Date.now()}`;
      const userMsg: ChatMessage = {
        id: userMsgId,
        role: 'user',
        content: userBubbleText,
      };

      const priorHistory = messages;
      setMessages((prev) => [...prev, userMsg]);
      setIsLoadingLlm(true);

      const snapshot: StudentBoardSnapshot = {
        fn: live.fn,
        mode: live.mode,
        x: live.x,
        y: live.y,
        derivative: live.derivative,
        a: live.a,
        b: live.b,
        integral: live.integral,
        isNearExtremum: live.isNearExtremum,
        attempts: nextAttempts,
        patience: patienceRef.current,
      };

      try {
        const result = await requestMirvikLlmTurn({
          userText: cleanUserText || (isCheck ? 'Tekshirib ko‘r-chi!' : ''),
          audioBase64: opts.audioBase64,
          isCheckAction: isCheck,
          messages: priorHistory,
          boardState: snapshot,
          currentChallenge: challengeText,
        });

        if (myTurnId !== turnSeqRef.current) return;

        // Always resolve temporary `🎤 Ovozli savol tinglanmoqda...` so it NEVER hangs!
        if (hasAudio && !cleanUserText) {
          const resolvedVoiceLabel = result.transcript
            ? `🎤 ${result.transcript}`
            : '🎤 Ovozli savol';
          setMessages((prev) =>
            prev.map((m) => (m.id === userMsgId ? { ...m, content: resolvedVoiceLabel } : m))
          );
        }

        patienceRef.current = Math.max(
          5,
          Math.min(100, patienceRef.current + result.patience_delta)
        );
        if (result.mood === 'celebrate' || result.mood === 'teacher' || result.mood === 'calm') {
          attemptsRef.current = 0;
        } else if (isCheck) {
          attemptsRef.current = nextAttempts;
        }

        const nextX = result.board_update.should_update ? result.board_update.x : live.x;
        const nextBounds: [number, number] = result.board_update.should_update
          ? result.board_update.bounds
          : [live.a, live.b];

        // 1. Update Mafs board immediately when LLM responds
        if (result.board_update.should_update) {
          const nextCompiled = compileMathExpression(result.board_update.fn);
          resetReflexZonesForNewBoard(nextX, nextCompiled.derivAt(nextX));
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

        if (viewStage === 'intro') {
          setViewStage('studio');
          setStudioTransitionNonce((n) => n + 1);
        }

        const assistantMsg: ChatMessage = {
          id: `a-${Date.now()}`,
          role: 'assistant',
          content: result.display_text,
        };

        let revealed = false;
        const revealTurnTextAndChoreo = () => {
          if (revealed || myTurnId !== turnSeqRef.current) return;
          revealed = true;
          clearPendingRevealTimer();
          mirvikReflexEngine.stopActiveClip();
          activeMoodRef.current = result.mood;
          studioHeaderRef.current?.setBaseMood(result.mood);
          setIntroMood(result.mood);
          setMessages((prev) => [...prev, assistantMsg]);
          setIsLoadingLlm(false);
          if (result.actions.length > 0) {
            runBoardChoreography(result.actions, nextX, nextBounds, result.mood);
          }
        };

        // 2. Sync chat text reveal with voice start when Mute is OFF
        if (mutedRef.current || !result.speech.trim()) {
          revealTurnTextAndChoreo();
        } else {
          pendingRevealTimerRef.current = window.setTimeout(
            revealTurnTextAndChoreo,
            VOICE_TEXT_SYNC_TIMEOUT_MS
          );
          void modalTtsPlayer.speak(
            result.speech,
            result.mood,
            false,
            revealTurnTextAndChoreo
          );
        }
      } catch (err: unknown) {
        if (myTurnId !== turnSeqRef.current) return;
        clearPendingRevealTimer();
        setIsLoadingLlm(false);
        activeMoodRef.current = 'friendly';
        studioHeaderRef.current?.setBaseMood('friendly');
        setIntroMood('friendly');
        modalTtsPlayer.stop();
        if (hasAudio && !cleanUserText) {
          setMessages((prev) =>
            prev.map((m) => (m.id === userMsgId ? { ...m, content: '🎤 Ovozli savol' } : m))
          );
        }
        if (err instanceof MirvikApiError) {
          setErrorState({
            studentMessage: err.studentMessage,
            devMessage: err.devMessage,
          });
        } else {
          const fallbackMsg =
            'Mirvik bilan aloqa o‘rnatishda xatolik yuz berdi. Qayta urinib ko‘ring.';
          setErrorState({
            studentMessage: fallbackMsg,
            devMessage: err instanceof Error ? err.message : fallbackMsg,
          });
        }
      }
    },
    [
      challengeText,
      clearPendingRevealTimer,
      isLoadingLlm,
      messages,
      resetReflexZonesForNewBoard,
      runBoardChoreography,
      stopChoreography,
      triggerThinkingReflex,
      viewStage,
    ]
  );

  const stopVoiceAndSend = useCallback(async () => {
    const active = wavRecorderRef.current;
    if (!active) return;
    wavRecorderRef.current = null;
    setIsRecordingVoice(false);
    const wavBase64 = await active.stopAndEncodeWav();
    if (wavBase64) {
      void executeStudentTurn({ audioBase64: wavBase64 });
    }
  }, [executeStudentTurn]);

  const handleToggleVoiceMic = useCallback(async () => {
    if (isLoadingLlm) return;

    modalTtsPlayer.stop();
    mirvikReflexEngine.stopActiveClip();
    mirvikReflexEngine.unlockAndPreload();
    modalTtsPlayer.unlockAudio();
    modalTtsPlayer.triggerIntentPrewarm();

    if (isRecordingVoice && wavRecorderRef.current) {
      await stopVoiceAndSend();
      return;
    }

    setErrorState(null);
    const handle = await startWavVoiceRecorder({
      onError: (errUz) => {
        wavRecorderRef.current = null;
        setIsRecordingVoice(false);
        setErrorState({ studentMessage: errUz, devMessage: errUz });
      },
      onAutoStop: (wavBase64) => {
        wavRecorderRef.current = null;
        setIsRecordingVoice(false);
        void executeStudentTurn({ audioBase64: wavBase64 });
      },
    });

    if (handle) {
      wavRecorderRef.current = handle;
      setIsRecordingVoice(true);
    }
  }, [executeStudentTurn, isLoadingLlm, isRecordingVoice, stopVoiceAndSend]);

  const handleInputChange = useCallback((val: string) => {
    setInputText(val);
    if (val.trim().length >= 3) {
      modalTtsPlayer.triggerIntentPrewarm();
    }
  }, []);

  const handleFormSubmit = useCallback(
    (e: React.FormEvent) => {
      e.preventDefault();
      if (isLoadingLlm) return;
      if (isRecordingVoice && wavRecorderRef.current) {
        void stopVoiceAndSend();
        return;
      }
      const q = inputText.trim();
      if (!q) return;
      setInputText('');
      void executeStudentTurn({ text: q });
    },
    [executeStudentTurn, inputText, isLoadingLlm, isRecordingVoice, stopVoiceAndSend]
  );

  const handleCheckChallenge = useCallback(() => {
    void executeStudentTurn({ isCheckAction: true });
  }, [executeStudentTurn]);

  const handleDevFormula = useCallback(
    (nextFn: string, presetPatch?: { x: number; bounds: [number, number] }): string | null => {
      stopChoreography();
      const compiled = compileMathExpression(nextFn);
      if (!compiled.ok) return compiled.errorUz || 'Formula xato.';
      const targetX = presetPatch ? presetPatch.x : liveBoardRef.current.x;
      resetReflexZonesForNewBoard(targetX, compiled.derivAt(targetX));
      setConfig((prev) => ({
        ...prev,
        fn: compiled.normalizedExpr,
        x: presetPatch ? presetPatch.x : liveBoardRef.current.x,
        bounds: presetPatch
          ? presetPatch.bounds
          : [liveBoardRef.current.a, liveBoardRef.current.b],
      }));
      if (viewStage === 'intro') {
        setViewStage('studio');
        setStudioTransitionNonce((n) => n + 1);
      }
      return null;
    },
    [resetReflexZonesForNewBoard, stopChoreography, viewStage]
  );

  const handleDevMode = useCallback(
    (nextMode: BoardMode) => {
      stopChoreography();
      setConfig((prev) => {
        const synced = {
          ...prev,
          x: liveBoardRef.current.x,
          bounds: [liveBoardRef.current.a, liveBoardRef.current.b] as [number, number],
        };
        if (nextMode === 'hybrid') {
          return {
            ...synced,
            mode: 'hybrid',
            layers: { ...synced.layers, derivative: true, tangent: true, integral: true },
          };
        }
        if (nextMode === 'derivative') {
          return {
            ...synced,
            mode: 'derivative',
            layers: {
              ...synced.layers,
              derivative: false,
              tangent: true,
              integral: false,
              riemann: false,
            },
          };
        }
        if (nextMode === 'integral') {
          return {
            ...synced,
            mode: 'integral',
            layers: {
              ...synced.layers,
              derivative: false,
              tangent: false,
              integral: true,
              riemann: true,
            },
          };
        }
        return { ...synced, mode: nextMode };
      });
    },
    [stopChoreography]
  );

  const handleDevLayers = useCallback(
    (patch: Partial<BoardLayersConfig>) => {
      stopChoreography();
      setConfig((prev) => ({
        ...prev,
        x: liveBoardRef.current.x,
        bounds: [liveBoardRef.current.a, liveBoardRef.current.b],
        layers: { ...prev.layers, ...patch },
      }));
    },
    [stopChoreography]
  );

  // Computed ONLY when `?dev=1` modal is actually open (0 cost during normal student usage!)
  const devTelemetry = useMemo(() => {
    if (!devOpen) return computeBoardTelemetry(DEFAULT_BOARD_CONFIG, model);
    return computeBoardTelemetry(
      {
        ...config,
        x: liveBoardRef.current.x,
        bounds: [liveBoardRef.current.a, liveBoardRef.current.b],
      },
      model
    );
  }, [config, devOpen, model]);

  const showTechnicalErrors = isDevQueryEnabled || devOpen;

  return (
    <div className="h-[100dvh] w-full bg-[#F7F8FC] text-[#0F172A] flex flex-col overflow-hidden mirvo-hybrid-root">
      {/* Crisp Apple / Brilliant Daylight Top Bar */}
      <header className="h-14 shrink-0 px-3.5 sm:px-5 border-b border-[#E5E7EB] bg-white/95 backdrop-blur-md flex items-center justify-between gap-2 z-20">
        <div className="flex items-center gap-2.5">
          <span className="w-8 h-8 rounded-xl bg-gradient-to-br from-[#2563EB] to-[#38BDF8] shadow-[0_4px_12px_rgba(37,99,235,0.25)] flex items-center justify-center text-white">
            <Sparkles className="w-4 h-4" />
          </span>
          <div className="flex items-center gap-2">
            <span className="font-display text-base font-extrabold tracking-tight text-[#0F172A]">
              Mirvo
            </span>
            <span className="px-2.5 py-0.5 rounded-full bg-[#EFF6FF] border border-[#DBEAFE] text-[#1D4ED8] text-[11px] font-bold">
              Mirvik Studio
            </span>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {viewStage === 'studio' && (
            <button
              type="button"
              onClick={handleResetToNewTopic}
              className="h-9 px-3 rounded-xl bg-[#EFF6FF] hover:bg-[#DBEAFE] border border-[#BFDBFE] text-[#1D4ED8] text-xs font-extrabold inline-flex items-center gap-1.5 transition-colors cursor-pointer"
              title="Yangi mavzu boshlash"
            >
              <PlusCircle className="w-4 h-4" />
              <span>Yangi mavzu</span>
            </button>
          )}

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

      {viewStage === 'intro' ? (
        /* =====================================================================
           STAGE 1: CHAT-FIRST INTRO SCREEN ("Issiq Daftar" Clean Light Entry)
           ===================================================================== */
        <main className="flex-1 min-h-0 px-4 py-6 flex items-center justify-center overflow-y-auto">
          <div
            ref={introCardRef}
            className="w-full max-w-2xl bg-white border border-[#E2E8F0] rounded-[32px] shadow-[0_18px_48px_rgba(15,23,42,0.06)] px-5 sm:px-9 py-8 sm:py-10 flex flex-col items-center text-center gap-6"
          >
            <MirvikMascot
              mood={isLoadingLlm ? 'thinking' : introMood}
              reactionNonce={introReactionNonce}
              isSpeaking={isSpeaking}
              mouthLevel={mouthLevel}
              size={108}
            />

            <div className="space-y-2 max-w-lg">
              <h1 className="font-display text-2xl sm:text-[28px] font-extrabold tracking-tight text-[#0F172A]">
                {INTRO_GREETING_TITLE}
              </h1>
              <p className="text-xs sm:text-sm text-[#64748B] leading-relaxed">
                {isLoadingLlm
                  ? 'Mirvik jonli doska va tushuntirishni tayyorlayapti...'
                  : 'Mavzu yozing yoki ovozli so‘rang — Mirvik doskada nuqtalarni o‘zi yurgizib tushuntirib beradi.'}
              </p>
            </div>

            <form onSubmit={handleFormSubmit} className="w-full flex flex-col gap-3">
              <div className="w-full flex items-center gap-2 p-2 rounded-[22px] bg-[#F8FAFC] border-2 border-[#E2E8F0] focus-within:bg-white focus-within:border-[#2563EB] transition-colors">
                <input
                  type="text"
                  value={inputText}
                  onChange={(e) => handleInputChange(e.target.value)}
                  disabled={isLoadingLlm || isRecordingVoice}
                  placeholder={
                    isRecordingVoice
                      ? 'Ovoz yozilyapti... Yuborish uchun mikrofonni bosing'
                      : 'Masalan: Hosila nima? yoki x^2 - 2x grafigi...'
                  }
                  className="flex-1 min-w-0 h-11 px-3 bg-transparent text-sm sm:text-[15px] text-[#0F172A] placeholder:text-[#64748B] focus:outline-none disabled:opacity-60"
                />

                <button
                  type="button"
                  disabled={isLoadingLlm}
                  onClick={() => void handleToggleVoiceMic()}
                  className={`h-11 px-3.5 rounded-2xl text-xs font-extrabold inline-flex items-center gap-1.5 shrink-0 border transition-all cursor-pointer ${
                    isRecordingVoice
                      ? 'bg-[#F43F5E] border-[#E11D48] text-white animate-pulse'
                      : 'bg-white border-[#CBD5E1] text-[#334155] hover:bg-[#EFF6FF] hover:border-[#3B82F6] hover:text-[#1D4ED8]'
                  }`}
                  title={
                    isRecordingVoice
                      ? 'Yozishni tugatib Mirvikka yuborish'
                      : 'Ovozli savol yuborish (WAV)'
                  }
                  aria-label="Mikrofon"
                >
                  {isRecordingVoice ? (
                    <>
                      <Square className="w-3.5 h-3.5 fill-current" />
                      <span>Yuborish</span>
                    </>
                  ) : (
                    <>
                      <Mic className="w-4 h-4" />
                      <span className="hidden sm:inline">Mikrofon</span>
                    </>
                  )}
                </button>

                <button
                  type="submit"
                  disabled={(!inputText.trim() && !isRecordingVoice) || isLoadingLlm}
                  className="w-11 h-11 rounded-2xl bg-[#2563EB] hover:bg-[#1D4ED8] border-b-[3px] border-[#1E40AF] active:border-b-0 active:translate-y-[2px] disabled:opacity-40 disabled:border-b-0 text-white flex items-center justify-center shrink-0 cursor-pointer transition-all"
                  title="Boshlash"
                  aria-label="Yuborish"
                >
                  {isLoadingLlm ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Send className="w-4 h-4" />
                  )}
                </button>
              </div>

              <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                {INTRO_TOPIC_CHIPS.map((chip) => (
                  <button
                    key={chip}
                    type="button"
                    disabled={isLoadingLlm || isRecordingVoice}
                    onPointerEnter={() => modalTtsPlayer.triggerIntentPrewarm()}
                    onTouchStart={() => modalTtsPlayer.triggerIntentPrewarm()}
                    onClick={() => void executeStudentTurn({ text: chip })}
                    className="px-4 py-2 rounded-full bg-[#F8FAFC] hover:bg-[#EFF6FF] border border-[#CBD5E1] hover:border-[#3B82F6] text-[#1E293B] hover:text-[#1D4ED8] text-xs sm:text-[13px] font-bold transition-all hover:-translate-y-[1px] active:translate-y-0 cursor-pointer disabled:opacity-50"
                  >
                    {chip}
                  </button>
                ))}
              </div>
            </form>

            {errorState && (
              <div
                role="alert"
                className="w-full text-left rounded-2xl bg-[#FEF2F2] border border-[#FECACA] p-3.5 text-xs text-[#991B1B] flex items-start justify-between gap-2"
              >
                <div className="flex items-start gap-2 min-w-0">
                  <AlertTriangle className="w-4 h-4 text-[#DC2626] shrink-0 mt-0.5" />
                  <div className="leading-relaxed break-words">
                    <div className="font-semibold">{errorState.studentMessage}</div>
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
                  onClick={handleDismissError}
                  className="shrink-0 w-6 h-6 rounded-lg bg-[#FEE2E2] hover:bg-[#FECACA] flex items-center justify-center text-[#991B1B] cursor-pointer"
                  aria-label="Yopish"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}
          </div>
        </main>
      ) : (
        /* =====================================================================
           STAGE 2: ZERO-JANK 60 FPS SPLIT STUDIO (Big Clean Board + Big Hero Mirvik)
           ===================================================================== */
        <main className="flex-1 min-h-0 p-3 sm:p-4 flex flex-col lg:flex-row gap-3 sm:gap-4 overflow-hidden">
          {/* LEFT: 60 FPS Mafs Board (Dragging updates liveBoardRef & lookAtRef with 0 App re-renders!) */}
          <section ref={studioBoardPanelRef} className="flex-[55] lg:flex-[63] min-h-0 min-w-0">
            <MathBoard
              ref={mathBoardRef}
              config={config}
              model={model}
              challengeText={challengeText}
              isChecking={isLoadingLlm}
              autoTeachingActive={isAutoTeaching}
              autoTeachingTarget={autoTeachingTarget}
              autoTeachingMood={autoTeachingMood}
              liveBoardRef={liveBoardRef}
              lookAtRef={lookAtRef}
              onUserPointerInterrupt={stopChoreography}
              onStudentPointDrag={handleStudentPointDrag}
              onCheckChallenge={handleCheckChallenge}
            />
          </section>

          {/* RIGHT: 90px Hero Mirvik + Memoized Socratic Chat + WAV Input */}
          <section
            ref={studioChatPanelRef}
            className="flex-[45] lg:flex-[37] min-h-0 min-w-0 bg-white border border-[#E2E8F0] rounded-[24px] shadow-[0_10px_32px_rgba(15,23,42,0.06)] flex flex-col overflow-hidden"
          >
            <StudioMirvikHeader
              ref={studioHeaderRef}
              isLoadingLlm={isLoadingLlm}
              isSpeaking={isSpeaking}
              mouthLevel={mouthLevel}
              isAutoTeaching={isAutoTeaching}
              lookAtRef={lookAtRef}
              onStopAudio={handleStopAudio}
            />

            <StudioChatFeed
              messages={messages}
              isLoadingLlm={isLoadingLlm}
              errorState={errorState}
              showTechnicalErrors={showTechnicalErrors}
              onDismissError={handleDismissError}
            />

            <form
              onSubmit={handleFormSubmit}
              className="shrink-0 bg-white border-t border-[#E5E7EB] p-3 flex items-center gap-2"
            >
              <input
                type="text"
                value={inputText}
                onChange={(e) => handleInputChange(e.target.value)}
                disabled={isLoadingLlm || isRecordingVoice}
                placeholder={
                  isRecordingVoice
                    ? 'Ovoz yozilyapti... Yuborish uchun bosing'
                    : 'Mirvikdan savol so‘rang...'
                }
                className="flex-1 min-w-0 h-11 px-4 rounded-2xl bg-[#F1F5F9] focus:bg-white border border-[#E2E8F0] focus:border-[#2563EB] focus:ring-2 focus:ring-[#2563EB]/15 focus:outline-none text-xs sm:text-[13.5px] text-[#0F172A] placeholder:text-[#64748B] transition-all disabled:opacity-50"
              />

              <button
                type="button"
                disabled={isLoadingLlm}
                onClick={() => void handleToggleVoiceMic()}
                className={`h-11 px-3.5 rounded-2xl text-xs font-extrabold inline-flex items-center gap-1.5 shrink-0 border transition-all cursor-pointer ${
                  isRecordingVoice
                    ? 'bg-[#F43F5E] border-[#E11D48] text-white animate-pulse'
                    : 'bg-[#F8FAFC] border-[#CBD5E1] text-[#334155] hover:bg-[#EFF6FF] hover:border-[#3B82F6] hover:text-[#1D4ED8]'
                }`}
                title={
                  isRecordingVoice
                    ? 'Yozishni tugatib yuborish'
                    : 'Ovozli savol berish (WAV)'
                }
                aria-label="Mikrofon"
              >
                {isRecordingVoice ? (
                  <>
                    <Square className="w-3.5 h-3.5 fill-current" />
                    <span className="hidden sm:inline">Yuborish</span>
                  </>
                ) : (
                  <>
                    <Mic className="w-4 h-4" />
                    <span className="hidden sm:inline">Mikrofon</span>
                  </>
                )}
              </button>

              <button
                type="submit"
                disabled={(!inputText.trim() && !isRecordingVoice) || isLoadingLlm}
                className="w-11 h-11 rounded-2xl bg-[#2563EB] hover:bg-[#1D4ED8] border-b-[3px] border-[#1E40AF] active:border-b-0 active:translate-y-[2px] disabled:opacity-40 disabled:border-b-0 text-white flex items-center justify-center shrink-0 cursor-pointer transition-all shadow-[0_4px_14px_rgba(37,99,235,0.25)]"
                title="Savolni yuborish"
                aria-label="Yuborish"
              >
                <Send className="w-4 h-4" />
              </button>
            </form>
          </section>
        </main>
      )}

      {isDevQueryEnabled && (
        <DevInspectorModal
          open={devOpen}
          config={config}
          telemetry={devTelemetry}
          mood={activeMoodRef.current}
          onClose={() => setDevOpen(false)}
          onApplyFormula={handleDevFormula}
          onModeChange={handleDevMode}
          onLayersChange={handleDevLayers}
          onMoodSelect={(m) => {
            activeMoodRef.current = m;
            studioHeaderRef.current?.setBaseMood(m);
            setIntroMood(m);
            setIntroReactionNonce((n) => n + 1);
          }}
          onApplyJson={applyBoardJson}
        />
      )}
    </div>
  );
};

export default App;
