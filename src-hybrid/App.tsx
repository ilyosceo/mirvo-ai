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
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Loader2,
  Mic,
  PlusCircle,
  Send,
  Sparkles,
  Square,
  Target,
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
  MIRVIK_TEN_MOODS,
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

/**
 * Picks natural multi-pose progression across sentences so Mirvik never looks frozen in 1 pose!
 */
function resolveSentencePose(
  baseMood: MirvikMood,
  sentenceIdx: number,
  totalSentences: number
): MirvikMood {
  if (sentenceIdx === 0 || totalSentences <= 1) {
    return baseMood;
  }
  if (sentenceIdx === 1) {
    if (baseMood === 'angry') return 'teasing';
    if (baseMood === 'celebrate') return 'eureka';
    if (baseMood === 'shocked') return 'eureka';
    if (baseMood === 'calm') return 'teacher';
    if (baseMood === 'eureka') return 'teacher';
    return 'eureka';
  }
  // Closing challenge sentence
  if (baseMood === 'celebrate') return 'friendly';
  if (baseMood === 'angry') return 'deadpan';
  return 'teasing';
}

interface FloatingMirvikStageHandle {
  showInstantReflex: (mood: MirvikMood, bubbleHintUz?: string) => void;
  setPoseOnly: (mood: MirvikMood) => void;
  setSubtitleAndPose: (mood: MirvikMood, subtitleText: string) => void;
}

/**
 * Floating Live Mirvik Stage Overlay (Top-Right of the 88% Interactive Board):
 * - Replaces the distracting 40% chat history wall with ONE focused floating companion + live subtitle card!
 * - Self-contained state so 50ms reflex changes NEVER re-render `App` or `MathBoard`!
 * - Clicking Mirvik lets the learner playfully cycle poses / poke Mirvik!
 */
const FloatingMirvikHud = forwardRef<
  FloatingMirvikStageHandle,
  {
    isLoadingLlm: boolean;
    isSpeaking: boolean;
    mouthLevel: number;
    lookAtRef: React.MutableRefObject<MirvikLookAt>;
    onStopAudio: () => void;
  }
>(({ isLoadingLlm, isSpeaking, mouthLevel, lookAtRef, onStopAudio }, ref) => {
  const [mood, setMood] = useState<MirvikMood>('friendly');
  const [reactionNonce, setReactionNonce] = useState<number>(0);
  const [subtitleText, setSubtitleText] = useState<string>('');
  const [reflexHint, setReflexHint] = useState<string | null>(null);
  const [minimizedText, setMinimizedText] = useState<boolean>(false);
  const hintTimerRef = useRef<number | null>(null);
  const pokeIndexRef = useRef<number>(0);

  useEffect(() => {
    return () => {
      if (hintTimerRef.current !== null) {
        window.clearTimeout(hintTimerRef.current);
      }
    };
  }, []);

  useImperativeHandle(ref, () => ({
    showInstantReflex: (nextMood: MirvikMood, bubbleHintUz?: string) => {
      setMood(nextMood);
      setReactionNonce((n) => n + 1);
      if (hintTimerRef.current !== null) {
        window.clearTimeout(hintTimerRef.current);
        hintTimerRef.current = null;
      }
      if (bubbleHintUz) {
        setReflexHint(bubbleHintUz);
        hintTimerRef.current = window.setTimeout(() => {
          setReflexHint(null);
          hintTimerRef.current = null;
        }, 2300);
      }
    },
    setPoseOnly: (nextMood: MirvikMood) => {
      setMood(nextMood);
      setReactionNonce((n) => n + 1);
    },
    setSubtitleAndPose: (nextMood: MirvikMood, nextSubtitle: string) => {
      if (hintTimerRef.current !== null) {
        window.clearTimeout(hintTimerRef.current);
        hintTimerRef.current = null;
      }
      setReflexHint(null);
      setMinimizedText(false);
      setMood(nextMood);
      setReactionNonce((n) => n + 1);
      setSubtitleText(nextSubtitle);
    },
  }));

  const effectiveMood: MirvikMood = isLoadingLlm ? 'thinking' : mood;

  const handlePokeMascot = () => {
    if (isLoadingLlm) return;
    pokeIndexRef.current = (pokeIndexRef.current + 1) % MIRVIK_TEN_MOODS.length;
    const nextPose = MIRVIK_TEN_MOODS[pokeIndexRef.current];
    setMood(nextPose);
    setReactionNonce((n) => n + 1);
  };

  return (
    <div className="pointer-events-none absolute top-3 right-3 z-20 flex items-start justify-end gap-2.5 max-w-[calc(100%-1.5rem)] sm:max-w-[460px]">
      {/* Live Crisp Subtitle Bubble (Only current explanation — ZERO chat-wall clutter!) */}
      {(isLoadingLlm || reflexHint || subtitleText) && (
        <div className="pointer-events-auto min-w-0 rounded-2xl bg-white/95 backdrop-blur-md border border-[#DBEAFE] shadow-[0_10px_30px_rgba(15,23,42,0.09)] px-3.5 py-2.5 text-xs sm:text-[13.5px] text-[#0F172A] leading-relaxed">
          {isLoadingLlm ? (
            <div className="inline-flex items-center gap-2 font-bold text-[#2563EB]">
              <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
              <span>Mirvik o‘ylayapti...</span>
            </div>
          ) : reflexHint ? (
            <div className="font-extrabold text-[#1D4ED8]">{reflexHint}</div>
          ) : minimizedText ? (
            <button
              type="button"
              onClick={() => setMinimizedText(false)}
              className="inline-flex items-center gap-1 text-xs font-bold text-[#2563EB] cursor-pointer"
            >
              <span>Izohni ochish</span>
              <ChevronDown className="w-3.5 h-3.5" />
            </button>
          ) : (
            <div className="flex flex-col gap-1.5">
              <InlineMathText text={subtitleText} mathTone="cyan" />
              <div className="flex items-center justify-end gap-2 pt-0.5">
                {isSpeaking && (
                  <button
                    type="button"
                    onClick={onStopAudio}
                    className="h-6 px-2.5 rounded-full bg-[#FEF3C7] hover:bg-[#FDE68A] border border-[#F59E0B] text-[#B45309] text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer"
                  >
                    <Square className="w-2.5 h-2.5 fill-current" />
                    <span>To‘xta</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setMinimizedText(true)}
                  className="h-6 px-2 rounded-full bg-[#F1F5F9] hover:bg-[#E2E8F0] text-[#64748B] text-[11px] font-semibold inline-flex items-center gap-0.5 cursor-pointer"
                  title="Matnni yig‘ish"
                >
                  <ChevronUp className="w-3 h-3" />
                  <span>Yig‘ish</span>
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Hero 10-Pose Mirvik Companion (Click to poke & preview expressions!) */}
      <button
        type="button"
        onClick={handlePokeMascot}
        title="Mirvik (bosib turli holatlarini ko‘ring!)"
        className="pointer-events-auto shrink-0 rounded-full p-1 bg-white/85 backdrop-blur-md border border-[#E2E8F0] shadow-[0_8px_24px_rgba(37,99,235,0.12)] hover:scale-105 active:scale-95 transition-transform cursor-pointer"
      >
        <MirvikMascot
          mood={effectiveMood}
          reactionNonce={reactionNonce}
          isSpeaking={isSpeaking}
          mouthLevel={mouthLevel}
          lookAtRef={lookAtRef}
          size={92}
        />
      </button>
    </div>
  );
});
FloatingMirvikHud.displayName = 'FloatingMirvikHud';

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

  // Kept in ref/memory for 8-turn LLM context without rendering a distracting chat history wall!
  const historyRef = useRef<ChatMessage[]>([]);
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
  const [autoTeachingTarget, setAutoTeachingTarget] = useState<
    'x' | 'b' | 'a' | 'deg' | 'v2'
  >('x');
  const [autoTeachingMood, setAutoTeachingMood] = useState<MirvikMood>('teacher');

  const liveBoardRef = useRef<LiveBoardCoordinatesRef>({
    scene_type: DEFAULT_BOARD_CONFIG.scene_type,
    fn: DEFAULT_BOARD_CONFIG.fn,
    mode: DEFAULT_BOARD_CONFIG.mode,
    x: DEFAULT_BOARD_CONFIG.x,
    y: 0.72,
    derivative: 0.7,
    a: DEFAULT_BOARD_CONFIG.pythagoras.a,
    b: DEFAULT_BOARD_CONFIG.pythagoras.b,
    c: 5.0,
    integral: 2.0,
    deg: DEFAULT_BOARD_CONFIG.theta_deg,
    sin: 0.707,
    cos: 0.707,
    v1: DEFAULT_BOARD_CONFIG.vectors.v1,
    v2: DEFAULT_BOARD_CONFIG.vectors.v2,
    sum: [3.5, 3.2],
    functions: ['sin(x)'],
    isNearExtremum: false,
  });
  const lookAtRef = useRef<MirvikLookAt>({ x: DEFAULT_BOARD_CONFIG.x, y: 0.72 });
  const mathBoardRef = useRef<MathBoardHandle | null>(null);
  const floatingHudRef = useRef<FloatingMirvikStageHandle | null>(null);
  const activeMoodRef = useRef<MirvikMood>('friendly');

  const patienceRef = useRef<number>(85);
  const attemptsRef = useRef<number>(0);

  const studioStageRef = useRef<HTMLElement | null>(null);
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
        floatingHudRef.current?.showInstantReflex(nextMood, bubbleHintUz);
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
    sceneType: config.scene_type,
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

  // 0.4s GPU-only GSAP Full-Focus Studio entrance
  useLayoutEffect(() => {
    if (viewStage !== 'studio' || studioTransitionNonce === 0) return;
    const ctx = gsap.context(() => {
      if (studioStageRef.current) {
        gsap.fromTo(
          studioStageRef.current,
          { opacity: 0, scale: 0.975 },
          {
            opacity: 1,
            scale: 1,
            duration: 0.38,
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

  const runBoardChoreography = useCallback(
    (
      actions: BoardChoreoAction[],
      sceneType: BoardConfig['scene_type'],
      startState: {
        x: number;
        a: number;
        b: number;
        deg: number;
        v2: [number, number];
      },
      baseMood: MirvikMood
    ) => {
      stopChoreography();
      if (sceneType === 'chalkboard') return;

      const validSteps = actions.filter(
        (a) =>
          typeof a.move_x === 'number' ||
          typeof a.move_b === 'number' ||
          typeof a.move_a === 'number' ||
          typeof a.move_deg === 'number' ||
          Array.isArray(a.move_v2)
      );
      if (validSteps.length === 0) return;

      const proxy = {
        x: startState.x,
        a: startState.a,
        b: startState.b,
        deg: startState.deg,
        v2x: startState.v2[0],
        v2y: startState.v2[1],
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

        const targetHandle: 'x' | 'b' | 'a' | 'deg' | 'v2' =
          typeof step.move_deg === 'number'
            ? 'deg'
            : Array.isArray(step.move_v2)
              ? 'v2'
              : typeof step.move_b === 'number'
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
              floatingHudRef.current?.setPoseOnly(step.mood);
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
            deg: typeof step.move_deg === 'number' ? step.move_deg : proxy.deg,
            v2x: Array.isArray(step.move_v2) ? step.move_v2[0] : proxy.v2x,
            v2y: Array.isArray(step.move_v2) ? step.move_v2[1] : proxy.v2y,
            duration,
            ease: 'sine.inOut',
            onUpdate: () => {
              if (sceneType === 'unit_circle') {
                mathBoardRef.current?.setInteractivePosition({ deg: proxy.deg });
              } else if (sceneType === 'vectors') {
                mathBoardRef.current?.setInteractivePosition({ v2: [proxy.v2x, proxy.v2y] });
              } else if (sceneType === 'pythagoras' || sceneType === 'integral') {
                mathBoardRef.current?.setInteractivePosition({ a: proxy.a, b: proxy.b });
              } else {
                mathBoardRef.current?.setInteractivePosition({ x: proxy.x });
              }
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
    historyRef.current = [];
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

      // 0ms visual switch to `thinking` pose
      triggerThinkingReflex();

      const live = liveBoardRef.current;
      const isCheck = Boolean(opts.isCheckAction);
      const nextAttempts = isCheck
        ? live.isNearExtremum
          ? attemptsRef.current
          : attemptsRef.current + 1
        : attemptsRef.current;

      const priorHistory = historyRef.current.slice(-8);
      setIsLoadingLlm(true);

      let snapshot: StudentBoardSnapshot;
      if (live.scene_type === 'pythagoras') {
        snapshot = {
          scene_type: 'pythagoras',
          a: live.a,
          b: live.b,
          c: live.c,
          attempts: nextAttempts,
          patience: patienceRef.current,
        };
      } else if (live.scene_type === 'unit_circle') {
        snapshot = {
          scene_type: 'unit_circle',
          deg: live.deg,
          sin: live.sin,
          cos: live.cos,
          attempts: nextAttempts,
          patience: patienceRef.current,
        };
      } else if (live.scene_type === 'vectors') {
        snapshot = {
          scene_type: 'vectors',
          v1: live.v1,
          v2: live.v2,
          sum: live.sum,
          attempts: nextAttempts,
          patience: patienceRef.current,
        };
      } else if (live.scene_type === 'functions') {
        snapshot = {
          scene_type: 'functions',
          fn: live.fn,
          x: live.x,
          y: live.y,
          functions: live.functions,
          attempts: nextAttempts,
          patience: patienceRef.current,
        };
      } else if (live.scene_type === 'integral') {
        snapshot = {
          scene_type: 'integral',
          fn: live.fn,
          mode: 'integral',
          a: live.a,
          b: live.b,
          integral: live.integral,
          attempts: nextAttempts,
          patience: patienceRef.current,
        };
      } else if (live.scene_type === 'chalkboard') {
        snapshot = {
          scene_type: 'chalkboard',
          attempts: nextAttempts,
          patience: patienceRef.current,
        };
      } else {
        snapshot = {
          scene_type: 'derivative',
          fn: live.fn,
          mode: 'derivative',
          x: live.x,
          y: live.y,
          derivative: live.derivative,
          isNearExtremum: live.isNearExtremum,
          attempts: nextAttempts,
          patience: patienceRef.current,
        };
      }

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

        // Record full 8-turn memory in ref so LLM never repeats itself
        const recordedUserText =
          cleanUserText || result.transcript || (isCheck ? 'Tekshirib ko‘r-chi!' : 'Ovozli savol');
        historyRef.current = [
          ...historyRef.current.slice(-7),
          { id: `u-${Date.now()}`, role: 'user', content: recordedUserText },
          { id: `a-${Date.now()}`, role: 'assistant', content: result.display_text },
        ];

        patienceRef.current = Math.max(
          5,
          Math.min(100, patienceRef.current + result.patience_delta)
        );
        if (result.mood === 'celebrate' || result.mood === 'teacher' || result.mood === 'calm') {
          attemptsRef.current = 0;
        } else if (isCheck) {
          attemptsRef.current = nextAttempts;
        }

        const targetScene = result.board_update.should_update
          ? result.board_update.scene_type
          : config.scene_type;

        const nextX = result.board_update.should_update ? result.board_update.x : live.x;
        const nextA = result.board_update.should_update
          ? targetScene === 'pythagoras'
            ? result.board_update.pythagoras.a
            : result.board_update.bounds[0]
          : live.a;
        const nextB = result.board_update.should_update
          ? targetScene === 'pythagoras'
            ? result.board_update.pythagoras.b
            : result.board_update.bounds[1]
          : live.b;
        const nextDeg = result.board_update.should_update
          ? result.board_update.theta_deg
          : live.deg;
        const nextV2: [number, number] = result.board_update.should_update
          ? result.board_update.vectors.v2
          : live.v2;

        // 1. Update board immediately — clearing any stale parabola/challenge on topic switch!
        if (result.board_update.should_update) {
          const nextCompiled = compileMathExpression(result.board_update.fn);
          resetReflexZonesForNewBoard(nextX, nextCompiled.derivAt(nextX));
          setConfig({
            engine: 'mafs_calculus',
            scene_type: result.board_update.scene_type,
            fn: result.board_update.fn,
            mode: result.board_update.mode,
            x: result.board_update.x,
            bounds: result.board_update.bounds,
            layers: result.board_update.layers,
            pythagoras: result.board_update.pythagoras,
            theta_deg: result.board_update.theta_deg,
            vectors: result.board_update.vectors,
            functions: result.board_update.functions,
            steps: result.board_update.steps,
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

        let revealed = false;
        const revealTurnTextAndChoreo = () => {
          if (revealed || myTurnId !== turnSeqRef.current) return;
          revealed = true;
          clearPendingRevealTimer();
          mirvikReflexEngine.stopActiveClip();
          activeMoodRef.current = result.mood;
          setIntroMood(result.mood);
          setIsLoadingLlm(false);
          requestAnimationFrame(() => {
            floatingHudRef.current?.setSubtitleAndPose(result.mood, result.display_text);
          });
          if (result.actions.length > 0) {
            runBoardChoreography(
              result.actions,
              targetScene,
              { x: nextX, a: nextA, b: nextB, deg: nextDeg, v2: nextV2 },
              result.mood
            );
          }
        };

        // 2. Sync subtitle reveal + multi-pose sentence progression with voice playback!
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
            revealTurnTextAndChoreo,
            (sentIdx, totalSents) => {
              if (myTurnId !== turnSeqRef.current) return;
              const poseForSentence = resolveSentencePose(result.mood, sentIdx, totalSents);
              activeMoodRef.current = poseForSentence;
              floatingHudRef.current?.setPoseOnly(poseForSentence);
            }
          );
        }
      } catch (err: unknown) {
        if (myTurnId !== turnSeqRef.current) return;
        clearPendingRevealTimer();
        setIsLoadingLlm(false);
        activeMoodRef.current = 'friendly';
        floatingHudRef.current?.setPoseOnly('friendly');
        setIntroMood('friendly');
        modalTtsPlayer.stop();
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
      config.scene_type,
      isLoadingLlm,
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
        scene_type:
          prev.scene_type === 'integral' || prev.scene_type === 'derivative'
            ? prev.scene_type
            : 'functions',
        fn: compiled.normalizedExpr,
        functions: [{ fn: compiled.normalizedExpr, color: '#2563EB' }],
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
            scene_type: 'functions',
            mode: 'hybrid',
            layers: { ...synced.layers, derivative: false, tangent: false, integral: false },
          };
        }
        if (nextMode === 'derivative') {
          return {
            ...synced,
            scene_type: 'derivative',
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
            scene_type: 'integral',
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
      {/* Compact 48px Top Bar */}
      <header className="h-12 shrink-0 px-3.5 sm:px-5 border-b border-[#E5E7EB] bg-white/95 backdrop-blur-md flex items-center justify-between gap-2 z-30">
        <div className="flex items-center gap-2">
          <span className="w-7 h-7 rounded-xl bg-gradient-to-br from-[#2563EB] to-[#38BDF8] flex items-center justify-center text-white">
            <Sparkles className="w-3.5 h-3.5" />
          </span>
          <span className="font-display text-base font-extrabold tracking-tight text-[#0F172A]">
            Mirvo
          </span>
        </div>

        <div className="flex items-center gap-2">
          {viewStage === 'studio' && (
            <button
              type="button"
              onClick={handleResetToNewTopic}
              className="h-8 px-3 rounded-xl bg-[#EFF6FF] hover:bg-[#DBEAFE] border border-[#BFDBFE] text-[#1D4ED8] text-xs font-extrabold inline-flex items-center gap-1.5 transition-colors cursor-pointer"
            >
              <PlusCircle className="w-3.5 h-3.5" />
              <span>Yangi mavzu</span>
            </button>
          )}

          <button
            type="button"
            onClick={handleToggleMute}
            className={`h-8 px-3 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 border transition-all cursor-pointer ${
              isMuted
                ? 'bg-[#FFF1F2] border-[#FECDD3] text-[#BE123C]'
                : 'bg-[#F1F5F9] border-[#E2E8F0] text-[#334155] hover:bg-[#E2E8F0]'
            }`}
            aria-label={isMuted ? 'Ovozni yoqish' : 'Ovozni o‘chirish'}
          >
            {isMuted ? (
              <>
                <VolumeX className="w-3.5 h-3.5 text-[#E11D48]" />
                <span className="hidden sm:inline">Ovoz o‘chiq</span>
              </>
            ) : (
              <>
                <Volume2 className="w-3.5 h-3.5 text-[#2563EB]" />
                <span className="hidden sm:inline">Ovoz</span>
              </>
            )}
          </button>

          {isDevQueryEnabled && (
            <button
              type="button"
              onClick={() => setDevOpen((v) => !v)}
              className={`h-8 px-2.5 rounded-xl text-xs font-mono font-semibold inline-flex items-center gap-1 border cursor-pointer ${
                devOpen
                  ? 'bg-[#EFF6FF] border-[#2563EB] text-[#1D4ED8]'
                  : 'bg-[#F8FAFC] border-[#E2E8F0] text-[#64748B]'
              }`}
            >
              <Wrench className="w-3.5 h-3.5" />
              <span>Dev</span>
            </button>
          )}
        </div>
      </header>

      {viewStage === 'intro' ? (
        /* =====================================================================
           STAGE 1: CHAT-FIRST INTRO SCREEN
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
              size={124}
            />

            <div className="space-y-2 max-w-lg">
              <h1 className="font-display text-2xl sm:text-[28px] font-extrabold tracking-tight text-[#0F172A]">
                {INTRO_GREETING_TITLE}
              </h1>
              <p className="text-xs sm:text-sm text-[#64748B] leading-relaxed">
                {isLoadingLlm
                  ? 'Mirvik jonli doskani tayyorlayapti...'
                  : 'Mavzu yozing yoki ovozli so‘rang — Mirvik katta interaktiv doskada jonli ko‘rsatib tushuntiradi.'}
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
                      : 'Masalan: Pifagor teoremasi, sin va cos, vektorlar, hosila yoki diskriminant...'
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
                    className="px-4 py-2 rounded-full bg-[#F8FAFC] hover:bg-[#EFF6FF] border border-[#CBD5E1] hover:border-[#3B82F6] text-[#1E293B] hover:text-[#1D4ED8] text-xs sm:text-[13px] font-bold transition-all hover:-translate-y-[1px] cursor-pointer disabled:opacity-50"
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
                  onClick={() => setErrorState(null)}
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
           STAGE 2: 88% FULL-FOCUS INTERACTIVE BOARD + FLOATING MIRVIK + BOTTOM DOCK
           ===================================================================== */
        <main
          ref={studioStageRef}
          className="flex-1 min-h-0 px-2.5 sm:px-4 pt-2.5 pb-2.5 flex flex-col gap-2.5 overflow-hidden"
        >
          {/* 88% FULL-VIEWPORT INTERACTIVE BOARD + FLOATING 10-POSE MIRVIK OVERLAY */}
          <div className="relative flex-1 min-h-0 w-full">
            <MathBoard
              ref={mathBoardRef}
              config={config}
              model={model}
              autoTeachingActive={isAutoTeaching}
              autoTeachingTarget={autoTeachingTarget}
              autoTeachingMood={autoTeachingMood}
              liveBoardRef={liveBoardRef}
              lookAtRef={lookAtRef}
              onUserPointerInterrupt={stopChoreography}
              onStudentPointDrag={handleStudentPointDrag}
            />

            <FloatingMirvikHud
              ref={floatingHudRef}
              isLoadingLlm={isLoadingLlm}
              isSpeaking={isSpeaking}
              mouthLevel={mouthLevel}
              lookAtRef={lookAtRef}
              onStopAudio={handleStopAudio}
            />

            {errorState && (
              <div
                role="alert"
                className="absolute bottom-3 left-3 right-3 sm:right-auto sm:max-w-md z-20 rounded-2xl bg-[#FEF2F2]/95 backdrop-blur-md border border-[#FECACA] p-3 text-xs text-[#991B1B] flex items-start justify-between gap-2 shadow-md"
              >
                <div className="flex items-start gap-2 min-w-0">
                  <AlertTriangle className="w-4 h-4 text-[#DC2626] shrink-0 mt-0.5" />
                  <div className="leading-relaxed break-words">
                    <div className="font-semibold">{errorState.studentMessage}</div>
                    {showTechnicalErrors &&
                      errorState.devMessage !== errorState.studentMessage && (
                        <div className="mt-1 pt-1 border-t border-[#FECACA] font-mono text-[11px] text-[#B91C1C]">
                          [Dev]: {errorState.devMessage}
                        </div>
                      )}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setErrorState(null)}
                  className="shrink-0 w-6 h-6 rounded-lg bg-[#FEE2E2] flex items-center justify-center text-[#991B1B] cursor-pointer"
                  aria-label="Yopish"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}
          </div>

          {/* COMPACT UNIFIED BOTTOM DOCK (~10% Height: Conditional Mission/Tekshirish + Ask/Mic) */}
          <div className="shrink-0 rounded-2xl bg-white border border-[#E2E8F0] shadow-[0_6px_24px_rgba(15,23,42,0.05)] px-3 py-2 flex flex-col md:flex-row items-stretch md:items-center justify-between gap-2">
            {Boolean(challengeText.trim()) && config.scene_type !== 'chalkboard' && (
              <div className="flex items-center justify-between md:justify-start gap-2.5 min-w-0">
                <div className="flex items-center gap-2 min-w-0 overflow-visible">
                  <span className="w-7 h-7 rounded-xl bg-[#FFF1F2] border border-[#FECDD3] flex items-center justify-center shrink-0">
                    <Target className="w-4 h-4 text-[#F43F5E]" />
                  </span>
                  <InlineMathText
                    text={challengeText}
                    mathTone="green"
                    className="text-xs sm:text-[13px] font-semibold text-[#1E293B] truncate sm:whitespace-normal overflow-visible"
                  />
                </div>

                <button
                  type="button"
                  disabled={isLoadingLlm}
                  onClick={handleCheckChallenge}
                  className="h-9 px-4 rounded-xl bg-[#22C55E] hover:bg-[#16A34A] border-b-[3px] border-[#15803D] active:border-b-0 active:translate-y-[2px] disabled:opacity-50 text-white font-extrabold text-xs tracking-wide inline-flex items-center gap-1.5 shrink-0 cursor-pointer transition-all"
                >
                  <CheckCircle2 className="w-4 h-4" />
                  <span>Tekshirish</span>
                </button>
              </div>
            )}

            {/* Sleek Ask Input + WAV Mic + Send (centers cleanly when there is no active mission!) */}
            <form
              onSubmit={handleFormSubmit}
              className={`flex items-center gap-1.5 shrink-0 ${
                Boolean(challengeText.trim()) && config.scene_type !== 'chalkboard'
                  ? 'md:w-[360px] lg:w-[420px]'
                  : 'w-full max-w-2xl mx-auto'
              }`}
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
                className="flex-1 min-w-0 h-9 px-3.5 rounded-xl bg-[#F1F5F9] focus:bg-white border border-[#E2E8F0] focus:border-[#2563EB] focus:outline-none text-xs sm:text-[13px] text-[#0F172A] placeholder:text-[#64748B] disabled:opacity-50"
              />

              <button
                type="button"
                disabled={isLoadingLlm}
                onClick={() => void handleToggleVoiceMic()}
                className={`h-9 px-3 rounded-xl text-xs font-extrabold inline-flex items-center gap-1 shrink-0 border transition-all cursor-pointer ${
                  isRecordingVoice
                    ? 'bg-[#F43F5E] border-[#E11D48] text-white animate-pulse'
                    : 'bg-[#F8FAFC] border-[#CBD5E1] text-[#334155] hover:bg-[#EFF6FF] hover:border-[#3B82F6] hover:text-[#1D4ED8]'
                }`}
                aria-label="Mikrofon"
              >
                {isRecordingVoice ? (
                  <>
                    <Square className="w-3 h-3 fill-current" />
                    <span>Yuborish</span>
                  </>
                ) : (
                  <Mic className="w-4 h-4" />
                )}
              </button>

              <button
                type="submit"
                disabled={(!inputText.trim() && !isRecordingVoice) || isLoadingLlm}
                className="w-9 h-9 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] border-b-[2px] border-[#1E40AF] active:border-b-0 active:translate-y-[1px] disabled:opacity-40 text-white flex items-center justify-center shrink-0 cursor-pointer"
                aria-label="Yuborish"
              >
                <Send className="w-3.5 h-3.5" />
              </button>
            </form>
          </div>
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
          onSceneChange={(sc) => {
            stopChoreography();
            setConfig((prev) => ({
              ...prev,
              scene_type: sc,
              mode: sc === 'integral' ? 'integral' : sc === 'derivative' ? 'derivative' : prev.mode,
            }));
            if (viewStage === 'intro') {
              setViewStage('studio');
              setStudioTransitionNonce((n) => n + 1);
            }
          }}
          onLayersChange={handleDevLayers}
          onMoodSelect={(m) => {
            activeMoodRef.current = m;
            floatingHudRef.current?.setPoseOnly(m);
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
