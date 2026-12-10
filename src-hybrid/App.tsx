import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import 'katex/dist/katex.min.css';
import './index.css';
import {
  AlertTriangle,
  BookOpen,
  FlaskConical,
  Loader2,
  Mic,
  MicOff,
  PhoneCall,
  PhoneOff,
  PlusCircle,
  Radio,
  Send,
  Square,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import {
  INTRO_GREETING_TITLE,
  INTRO_TOPIC_CHIPS,
  MIRVIK_TEN_MOODS,
  type ChatMessage,
  type ExamProgressState,
  type LessonSession,
  type MirvikMood,
  type MirvikStreamEvent,
} from './types/board';
import { mirvikReflexEngine } from './utils/reflexEngine';
import {
  geminiLiveController,
  type GeminiLiveConnectionState,
} from './services/geminiLiveService';
import { MirvikApiError, streamMirvikLessonTurn } from './services/mirvikLlmService';
import { modalTtsPlayer } from './services/modalTtsService';
import { startWavVoiceRecorder, type WavVoiceRecorderHandle } from './services/uzbekSttService';
import { ExamPanel } from './components/ExamPanel';
import { InlineMathText } from './components/Latex';
import { LiveSandbox } from './components/LiveSandbox';
import { MirvikMascot, type MirvikLookAt } from './components/MirvikMascot';
import { MirvoPocStage } from './components/MirvoPocStage';

const STORAGE_KEY = 'mirvo_live_sandbox_sessions_v1';

function createEmptyExamProgress(): ExamProgressState {
  return {
    currentIndex: 0,
    solvedIds: [],
    attemptsByQuestion: {},
    wrongAttempts: 0,
    completed: false,
    score: 0,
    summaryUz: '',
  };
}

function loadPersistedSessions(): LessonSession[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (item): item is LessonSession =>
          Boolean(item && typeof item === 'object' && 'id' in item && 'topicPrompt' in item)
      )
      .map((s) => ({
        ...s,
        sandbox: s.sandbox && typeof s.sandbox.html === 'string' ? s.sandbox : null,
        exam: Array.isArray(s.exam) ? s.exam : [],
        examProgress: s.examProgress || createEmptyExamProgress(),
        status: s.status === 'streaming' ? 'ready' : s.status,
      }));
  } catch {
    return [];
  }
}

function savePersistedSessions(sessions: LessonSession[]) {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(sessions));
  } catch {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(sessions.slice(-15)));
    } catch {
      // ignore storage quota errors
    }
  }
}

interface LessonBlockProps {
  index: number;
  session: LessonSession;
  isActiveStreaming: boolean;
  isLatestSession: boolean;
  isSpeaking: boolean;
  mouthLevel: number;
  isMuted: boolean;
  onUpdateSession: (sessionId: string, updater: (prev: LessonSession) => LessonSession) => void;
  onRetryDrawSession: (sessionId: string, topicPrompt: string) => void;
  onBoardTelemetryLive?: (topic: string, payload: Record<string, unknown>) => void;
}

/**
 * Self-Contained Append-Only `LiveSandbox` Lesson Block:
 * - Renders Mirvik's hook speech + 10-pose mascot;
 * - Shows `MirvikSketchingCanvas` while `sandbox.html` is streaming, then hot-mounts `<iframe sandbox="allow-scripts" srcDoc={...}>`;
 * - Unlocks `ExamPanel` + permanent `0–100` Final Grade Card right underneath;
 * - Strictly NEVER deleted when new topics are asked!
 */
const LessonSessionBlock: React.FC<LessonBlockProps> = React.memo(
  ({
    index,
    session,
    isActiveStreaming,
    isLatestSession,
    isSpeaking,
    mouthLevel,
    isMuted,
    onUpdateSession,
    onRetryDrawSession,
    onBoardTelemetryLive,
  }) => {
    const lookAtRef = useRef<MirvikLookAt>({ x: 0, y: 0 });
    const [blockMood, setBlockMood] = useState<MirvikMood>(
      session.hook?.mood || (isActiveStreaming ? 'thinking' : 'friendly')
    );
    const [reactionNonce, setReactionNonce] = useState<number>(1);
    const [liveHintUz, setLiveHintUz] = useState<string | null>(null);
    const pokeIdxRef = useRef<number>(0);

    useEffect(() => {
      if (session.hook?.mood) {
        setBlockMood(session.hook.mood);
        setReactionNonce((n) => n + 1);
      }
    }, [session.hook?.mood]);

    const handleTelemetry = useCallback(
      (payload: Record<string, unknown>) => {
        onUpdateSession(session.id, (prev) => ({
          ...prev,
          lastTelemetry: payload,
        }));
        onBoardTelemetryLive?.(session.sandbox?.title || session.topicPrompt, payload);
      },
      [onBoardTelemetryLive, onUpdateSession, session.id, session.sandbox?.title, session.topicPrompt]
    );

    const handleHtmlRepaired = useCallback(
      (fixedHtml: string) => {
        onUpdateSession(session.id, (prev) => ({
          ...prev,
          sandbox: {
            title: prev.sandbox?.title || prev.topicPrompt,
            html: fixedHtml,
          },
        }));
      },
      [onUpdateSession, session.id]
    );

    const handleProgressChange = useCallback(
      (nextProgress: ExamProgressState) => {
        onUpdateSession(session.id, (prev) => ({
          ...prev,
          examProgress: nextProgress,
        }));
      },
      [onUpdateSession, session.id]
    );

    const handleMirvikExamFeedback = useCallback(
      (
        mood: MirvikMood,
        hintOrPraiseUz: string,
        isCorrect: boolean,
        isExamDone?: boolean
      ) => {
        setBlockMood(mood);
        setReactionNonce((n) => n + 1);
        setLiveHintUz(hintOrPraiseUz);

        if (isCorrect) {
          mirvikReflexEngine.playClip('bullseye', {
            bypassCooldown: true,
            isMuted,
            isMainSpeaking: isSpeaking,
          });
          if (isExamDone && !isMuted) {
            void modalTtsPlayer.speak(hintOrPraiseUz, 'celebrate', isMuted);
          }
        } else {
          mirvikReflexEngine.playClip(mood === 'angry' ? 'deadpan' : 'overshoot_1', {
            bypassCooldown: true,
            isMuted,
            isMainSpeaking: isSpeaking,
          });
        }
      },
      [isMuted, isSpeaking]
    );

    const handlePoke = () => {
      pokeIdxRef.current = (pokeIdxRef.current + 1) % MIRVIK_TEN_MOODS.length;
      setBlockMood(MIRVIK_TEN_MOODS[pokeIdxRef.current]);
      setReactionNonce((n) => n + 1);
    };

    const showExam = Boolean(session.sandbox?.html) && session.exam.length > 0;

    return (
      <section
        id={`session-${session.id}`}
        className="w-full rounded-[28px] bg-[#FDFEFE] border border-[#E2E8F0] shadow-[0_12px_36px_rgba(15,23,42,0.05)] p-3.5 sm:p-5 flex flex-col gap-4"
      >
        {/* Lesson Header + Hook Bubble + 10-Pose Mirvik */}
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
          <div className="flex flex-col gap-2 min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="px-2.5 py-0.5 rounded-full bg-[#2563EB] text-white text-[11px] font-extrabold tracking-wide">
                {`${index + 1}-dars`}
              </span>
              <span className="px-2.5 py-0.5 rounded-full bg-[#EFF6FF] border border-[#BFDBFE] text-[#1D4ED8] text-[11px] font-bold">
                Jonli Simulyator
              </span>
              {session.examProgress.completed && (
                <span className="px-2.5 py-0.5 rounded-full bg-[#DCFCE7] border border-[#86EFAC] text-[#15803D] text-[11px] font-extrabold">
                  {`Baho: ${session.examProgress.score}/100`}
                </span>
              )}
            </div>

            <h2 className="font-display text-base sm:text-lg font-extrabold text-[#0F172A] leading-snug">
              {session.sandbox?.title || session.topicPrompt}
            </h2>

            <div className="rounded-2xl bg-white border border-[#DBEAFE] px-3.5 py-2.5 text-xs sm:text-[13.5px] text-[#0F172A] leading-relaxed shadow-2xs">
              {session.hook ? (
                <div className="flex flex-col gap-1">
                  <InlineMathText text={session.hook.text} mathTone="cyan" />
                  {liveHintUz && (
                    <div className="mt-1 pt-1 border-t border-[#EFF6FF] text-xs font-bold text-[#1D4ED8]">
                      <InlineMathText text={liveHintUz} mathTone="green" />
                    </div>
                  )}
                </div>
              ) : (
                <div className="inline-flex items-center gap-2 font-bold text-[#2563EB]">
                  <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                  <span>Mirvik savolni tahlil qilib kirish so‘zini boshlayapti...</span>
                </div>
              )}
            </div>
          </div>

          <button
            type="button"
            onClick={handlePoke}
            title="Mirvik (bosib qiyofalarini ko‘ring)"
            className="self-end sm:self-start shrink-0 rounded-full p-1 bg-white border border-[#E2E8F0] shadow-[0_8px_22px_rgba(37,99,235,0.10)] hover:scale-105 active:scale-95 transition-transform cursor-pointer"
          >
            <MirvikMascot
              mood={isActiveStreaming && !session.hook ? 'thinking' : blockMood}
              reactionNonce={reactionNonce}
              isSpeaking={(isActiveStreaming || isLatestSession) && isSpeaking}
              mouthLevel={isActiveStreaming || isLatestSession ? mouthLevel : 0}
              lookAtRef={lookAtRef}
              size={84}
            />
          </button>
        </div>

        {/* Infinite-Domain `<iframe sandbox="allow-scripts" srcDoc={...}>` Simulation + Sketch Progress */}
        <LiveSandbox
          sessionId={session.id}
          topicPrompt={session.topicPrompt}
          title={session.sandbox?.title}
          html={session.sandbox?.html ?? null}
          isStreaming={isActiveStreaming}
          lookAtRef={lookAtRef}
          onTelemetry={handleTelemetry}
          onHtmlRepaired={handleHtmlRepaired}
          onRetryDraw={() => onRetryDrawSession(session.id, session.topicPrompt)}
        />

        {/* Sequential Exam + 0-100 Final Grade Card */}
        {showExam && (
          <ExamPanel
            questions={session.exam}
            progress={session.examProgress}
            isSpeaking={isSpeaking}
            mouthLevel={mouthLevel}
            onProgressChange={handleProgressChange}
            onMirvikFeedback={handleMirvikExamFeedback}
          />
        )}
      </section>
    );
  }
);
LessonSessionBlock.displayName = 'LessonSessionBlock';

export const App: React.FC = () => {
  const isDevQueryEnabled = useMemo(() => {
    if (typeof window === 'undefined') return false;
    return new URLSearchParams(window.location.search).get('dev') === '1';
  }, []);

  const [sessions, setSessions] = useState<LessonSession[]>(() => loadPersistedSessions());
  const [activeStreamingId, setActiveStreamingId] = useState<string | null>(null);
  const [showPocMode, setShowPocMode] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    const pocParam = new URLSearchParams(window.location.search).get('poc');
    return pocParam === '1' || pocParam === 'ohm-law';
  });

  const [inputText, setInputText] = useState<string>('');
  const [errorState, setErrorState] = useState<{
    studentMessage: string;
    devMessage: string;
  } | null>(null);

  const [isSpeaking, setIsSpeaking] = useState<boolean>(false);
  const [mouthLevel, setMouthLevel] = useState<number>(0);
  const [isMuted, setIsMuted] = useState<boolean>(false);
  const [isRecordingVoice, setIsRecordingVoice] = useState<boolean>(false);

  // Real-Time Full-Duplex `Gemini 4 Live` (`models/gemini-4-live`) state
  const [liveState, setLiveState] = useState<GeminiLiveConnectionState>('disconnected');
  const [liveMicMuted, setLiveMicMuted] = useState<boolean>(false);
  const [liveUserCaption, setLiveUserCaption] = useState<string>('');
  const [liveMirvikCaption, setLiveMirvikCaption] = useState<string>('');
  const [isLiveSpeaking, setIsLiveSpeaking] = useState<boolean>(false);
  const [liveMouthLevel, setLiveMouthLevel] = useState<number>(0);

  const timelineScrollRef = useRef<HTMLElement | null>(null);
  const bottomInputRef = useRef<HTMLInputElement | null>(null);
  const wavRecorderRef = useRef<WavVoiceRecorderHandle | null>(null);
  const streamAbortRef = useRef<AbortController | null>(null);
  const mutedRef = useRef<boolean>(isMuted);
  mutedRef.current = isMuted;
  const liveStateRef = useRef<GeminiLiveConnectionState>(liveState);
  liveStateRef.current = liveState;
  const lastTelemetrySentAtRef = useRef<number>(0);
  const startLessonRef = useRef<
    | ((opts: {
        text?: string;
        audioBase64?: string;
        skipModalTts?: boolean;
        targetSessionId?: string;
      }) => Promise<void>)
    | null
  >(null);

  const effectiveIsSpeaking = isLiveSpeaking || isSpeaking;
  const effectiveMouthLevel = isLiveSpeaking ? liveMouthLevel : mouthLevel;

  useEffect(() => {
    savePersistedSessions(sessions);
  }, [sessions]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const url = new URL(window.location.href);
    if (showPocMode) {
      url.searchParams.set('poc', '1');
    } else {
      url.searchParams.delete('poc');
    }
    const nextRelative = `${url.pathname}${url.search}${url.hash}`;
    const currRelative = `${window.location.pathname}${window.location.search}${window.location.hash}`;
    if (nextRelative !== currRelative) {
      window.history.replaceState({}, '', nextRelative);
    }
  }, [showPocMode]);

  useEffect(() => {
    mirvikReflexEngine.installGlobalUnlock();

    // Defer heavy 50-asset reflex preload to idle time so initial page paint stays lean
    let idleTimerId: number | null = null;
    const winWithIdle = window as Window & {
      requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
      cancelIdleCallback?: (id: number) => void;
    };
    const isInitialPoc =
      new URLSearchParams(window.location.search).get('poc') === '1' ||
      new URLSearchParams(window.location.search).get('poc') === 'ohm-law';
    let usedIdleCb = false;
    if (!isInitialPoc) {
      if (typeof winWithIdle.requestIdleCallback === 'function') {
        usedIdleCb = true;
        idleTimerId = winWithIdle.requestIdleCallback(
          () => {
            void mirvikReflexEngine.preloadAll();
          },
          { timeout: 3500 }
        );
      } else {
        idleTimerId = window.setTimeout(() => {
          void mirvikReflexEngine.preloadAll();
        }, 2500);
      }
    }

    modalTtsPlayer.setListener((speaking, level) => {
      setIsSpeaking(speaking);
      setMouthLevel(level);
    });

    geminiLiveController.setCallbacks({
      onStateChange: (nextState, errUz) => {
        liveStateRef.current = nextState;
        setLiveState(nextState);
        if (nextState === 'disconnected') {
          setIsLiveSpeaking(false);
          setLiveMouthLevel(0);
        }
        if (nextState === 'error' && errUz) {
          setErrorState({ studentMessage: errUz, devMessage: errUz });
        }
      },
      onSpeakingChange: (speaking, level) => {
        setIsLiveSpeaking(speaking);
        setLiveMouthLevel(level);
      },
      onMicStateChange: (muted) => {
        setLiveMicMuted(muted);
      },
      onUserTranscript: (text) => {
        setLiveUserCaption(text);
      },
      onMirvikTranscript: (text) => {
        setLiveMirvikCaption(text);
      },
      onRequestTopicBoard: (topic) => {
        void startLessonRef.current?.({ text: topic, skipModalTts: true });
      },
    });

    return () => {
      if (idleTimerId !== null) {
        if (usedIdleCb && typeof winWithIdle.cancelIdleCallback === 'function') {
          winWithIdle.cancelIdleCallback(idleTimerId);
        } else {
          window.clearTimeout(idleTimerId);
        }
      }
      streamAbortRef.current?.abort();
      modalTtsPlayer.stop();
      mirvikReflexEngine.stopActiveClip();
      modalTtsPlayer.setListener(null);
      wavRecorderRef.current?.cancel();
      geminiLiveController.disconnect();
    };
  }, []);

  const updateSessionById = useCallback(
    (sessionId: string, updater: (prev: LessonSession) => LessonSession) => {
      setSessions((prev) => prev.map((s) => (s.id === sessionId ? updater(s) : s)));
    },
    []
  );

  const scrollToSession = useCallback((sessionId: string) => {
    window.setTimeout(() => {
      const el = document.getElementById(`session-${sessionId}`);
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    }, 60);
  }, []);

  /**
   * Appends a new `LiveSandbox` lesson block below all previous lessons (`[...prev, freshSession]`),
   * or redraws an interrupted block in place when `targetSessionId` is provided.
   * Never deletes or overwrites previous simulations, exams, or scores!
   */
  const startNewStreamingLesson = useCallback(
    async (opts: {
      text?: string;
      audioBase64?: string;
      skipModalTts?: boolean;
      targetSessionId?: string;
    }) => {
      if (activeStreamingId) return;

      const cleanText = (opts.text || '').trim();
      const hasAudio = Boolean(opts.audioBase64 && opts.audioBase64.length > 64);
      if (!cleanText && !hasAudio) return;

      const suppressModalVoice = Boolean(opts.skipModalTts || liveStateRef.current === 'connected');

      setErrorState(null);
      mirvikReflexEngine.stopActiveClip();
      mirvikReflexEngine.unlockAndPreload();
      if (!suppressModalVoice) {
        modalTtsPlayer.unlockAudio();
        modalTtsPlayer.triggerIntentPrewarm();
        modalTtsPlayer.startStreamQueue(mutedRef.current);
      }

      const targetSessionId =
        opts.targetSessionId || `sbx-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const initialTitle = cleanText || 'Ovozli savol...';

      const priorHistory: ChatMessage[] = sessions
        .filter((s) => s.id !== opts.targetSessionId)
        .slice(-3)
        .flatMap((s) => [
          { id: `u-${s.id}`, role: 'user' as const, content: s.topicPrompt },
          {
            id: `a-${s.id}`,
            role: 'assistant' as const,
            content: s.hook?.text || s.topicPrompt,
          },
        ]);

      if (opts.targetSessionId) {
        updateSessionById(opts.targetSessionId, (prev) => ({
          ...prev,
          status: 'streaming',
        }));
      } else {
        const freshSession: LessonSession = {
          id: targetSessionId,
          createdAt: Date.now(),
          topicPrompt: initialTitle,
          hook: null,
          sandbox: null,
          exam: [],
          examProgress: createEmptyExamProgress(),
          status: 'streaming',
        };
        setSessions((prev) => [...prev, freshSession]);
      }

      setActiveStreamingId(targetSessionId);
      scrollToSession(targetSessionId);

      const abortController = new AbortController();
      streamAbortRef.current = abortController;

      const handleStreamEvent = (ev: MirvikStreamEvent) => {
        if (ev.type === 'hook') {
          updateSessionById(targetSessionId, (prev) => ({
            ...prev,
            topicPrompt: !cleanText && ev.transcript ? ev.transcript : prev.topicPrompt,
            hook: {
              mood: ev.mood,
              text: ev.text,
              speech: ev.speech,
            },
          }));
          if (!suppressModalVoice && !mutedRef.current && ev.speech) {
            modalTtsPlayer.enqueueStreamSpeech(ev.speech, ev.mood);
          }
          return;
        }

        if (ev.type === 'sandbox') {
          updateSessionById(targetSessionId, (prev) => ({
            ...prev,
            sandbox: {
              title: ev.title,
              html: ev.html,
            },
          }));
          return;
        }

        if (ev.type === 'exam') {
          updateSessionById(targetSessionId, (prev) => ({
            ...prev,
            exam: ev.questions,
          }));
        }
      };

      try {
        await streamMirvikLessonTurn({
          userText: cleanText,
          audioBase64: opts.audioBase64,
          messages: priorHistory,
          signal: abortController.signal,
          onEvent: handleStreamEvent,
        });

        updateSessionById(targetSessionId, (prev) => ({
          ...prev,
          status: 'ready',
        }));
      } catch (err: unknown) {
        updateSessionById(targetSessionId, (prev) =>
          prev.sandbox || prev.hook ? { ...prev, status: 'ready' } : { ...prev, status: 'error' }
        );
        if (!opts.targetSessionId) {
          setSessions((prev) =>
            prev.filter((s) => !(s.id === targetSessionId && !s.hook && !s.sandbox))
          );
        }

        if (err instanceof MirvikApiError) {
          setErrorState({
            studentMessage: err.studentMessage,
            devMessage: err.devMessage,
          });
        } else {
          const msg = 'Mirvik bilan aloqa uzildi. Iltimos, qayta urinib ko‘ring.';
          setErrorState({
            studentMessage: msg,
            devMessage: err instanceof Error ? err.message : msg,
          });
        }
      } finally {
        setActiveStreamingId(null);
        streamAbortRef.current = null;
      }
    },
    [activeStreamingId, scrollToSession, sessions, updateSessionById]
  );

  startLessonRef.current = startNewStreamingLesson;

  const handleRetryDrawSession = useCallback(
    (sessionId: string, topicPrompt: string) => {
      void startNewStreamingLesson({
        text: topicPrompt,
        targetSessionId: sessionId,
        skipModalTts: true,
      });
    },
    [startNewStreamingLesson]
  );

  const handleBoardTelemetryLive = useCallback(
    (topic: string, payload: Record<string, unknown>) => {
      if (liveStateRef.current !== 'connected') return;
      const now = Date.now();
      if (now - lastTelemetrySentAtRef.current < 1400) return;
      lastTelemetrySentAtRef.current = now;
      geminiLiveController.sendBoardTelemetryContext(topic, payload);
    },
    []
  );

  const handleToggleLiveCall = useCallback(async () => {
    if (liveState === 'connected' || liveState === 'connecting') {
      geminiLiveController.disconnect();
      return;
    }

    setErrorState(null);
    modalTtsPlayer.stop();
    mirvikReflexEngine.stopActiveClip();
    if (isRecordingVoice && wavRecorderRef.current) {
      wavRecorderRef.current.cancel();
      wavRecorderRef.current = null;
      setIsRecordingVoice(false);
    }
    setIsMuted(false);
    geminiLiveController.setSpeakerMuted(false);
    setLiveUserCaption('');
    setLiveMirvikCaption('');

    const latestTopic =
      sessions.length > 0
        ? sessions[sessions.length - 1].sandbox?.title || sessions[sessions.length - 1].topicPrompt
        : undefined;
    await geminiLiveController.connect(latestTopic);
  }, [isRecordingVoice, liveState, sessions]);

  const handleLaunchTopicPrompt = useCallback(
    (topicText: string) => {
      const q = topicText.trim();
      if (!q || activeStreamingId) return;
      if (liveStateRef.current === 'connected') {
        geminiLiveController.sendTextTurn(
          `O‘quvchi hozir «${q}» mavzusini yozdi — doskada jonli simulyatsiya chizilyapti. Shu mavzuni 1-2 qisqa gapda juda samimiy og‘zaki o‘zbek tilida boshlab savol ber!`,
          true
        );
        void startNewStreamingLesson({ text: q, skipModalTts: true });
      } else {
        void startNewStreamingLesson({ text: q });
      }
    },
    [activeStreamingId, startNewStreamingLesson]
  );

  const stopVoiceAndSend = useCallback(async () => {
    const active = wavRecorderRef.current;
    if (!active) return;
    wavRecorderRef.current = null;
    setIsRecordingVoice(false);
    const wavBase64 = await active.stopAndEncodeWav();
    if (wavBase64) {
      void startNewStreamingLesson({ audioBase64: wavBase64 });
    }
  }, [startNewStreamingLesson]);

  const handleToggleVoiceMic = useCallback(async () => {
    if (activeStreamingId) return;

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
        void startNewStreamingLesson({ audioBase64: wavBase64 });
      },
    });

    if (handle) {
      wavRecorderRef.current = handle;
      setIsRecordingVoice(true);
    }
  }, [activeStreamingId, isRecordingVoice, startNewStreamingLesson, stopVoiceAndSend]);

  const handleInputChange = useCallback((val: string) => {
    setInputText(val);
    if (val.trim().length >= 3) {
      modalTtsPlayer.triggerIntentPrewarm();
    }
  }, []);

  const handleFormSubmit = useCallback(
    (e: React.FormEvent) => {
      e.preventDefault();
      if (activeStreamingId) return;
      if (isRecordingVoice && wavRecorderRef.current) {
        void stopVoiceAndSend();
        return;
      }
      const q = inputText.trim();
      if (!q) return;
      setInputText('');
      handleLaunchTopicPrompt(q);
    },
    [activeStreamingId, handleLaunchTopicPrompt, inputText, isRecordingVoice, stopVoiceAndSend]
  );

  const handleToggleMute = useCallback(() => {
    setIsMuted((prev) => {
      const next = !prev;
      geminiLiveController.setSpeakerMuted(next);
      if (next) {
        modalTtsPlayer.stop();
        mirvikReflexEngine.stopActiveClip();
      }
      return next;
    });
  }, []);

  const handleJumpToNewPrompt = useCallback(() => {
    if (timelineScrollRef.current) {
      timelineScrollRef.current.scrollTo({
        top: timelineScrollRef.current.scrollHeight,
        behavior: 'smooth',
      });
    }
    bottomInputRef.current?.focus();
  }, []);

  const isBusy = Boolean(activeStreamingId);

  return (
    <div className="h-[100dvh] w-full bg-[#F7F8FC] text-[#0F172A] flex flex-col overflow-hidden mirvo-hybrid-root">
      {/* Compact 48px Top Header */}
      <header className="h-12 shrink-0 px-3.5 sm:px-5 border-b border-[#E5E7EB] bg-white/95 backdrop-blur-md flex items-center justify-between gap-2 z-30">
        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={() => {
              if (showPocMode) {
                geminiLiveController.disconnect();
                setShowPocMode(false);
              }
            }}
            className="inline-flex items-center gap-2.5 cursor-pointer"
            title="Mirvo asosiy sahifasi"
          >
            <svg
              width="28"
              height="28"
              viewBox="0 0 36 36"
              fill="none"
              xmlns="http://www.w3.org/2000/svg"
              aria-hidden="true"
              className="shrink-0"
            >
              <rect x="1" y="1" width="34" height="34" rx="9.5" fill="#161615" />
              <path
                d="M 9.2 24.8 L 13 13.4 L 18 20.2 L 23 13.4 L 26.8 24.8"
                stroke="#FAF8F5"
                strokeWidth="2.75"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
              <circle cx="18" cy="10.2" r="2.35" fill="#E0562B" />
            </svg>
            <span className="font-display text-base font-extrabold tracking-tight text-[#161615]">
              Mirvo
            </span>
          </button>
          {!showPocMode && sessions.length > 0 && (
            <span className="hidden sm:inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-[#F1F5F9] border border-[#E2E8F0] text-[11px] font-bold text-[#475569]">
              <BookOpen className="w-3 h-3 text-[#2563EB]" />
              <span>{`${sessions.length} ta dars saqlangan`}</span>
            </span>
          )}
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => {
              geminiLiveController.disconnect();
              modalTtsPlayer.stop();
              setShowPocMode((v) => !v);
            }}
            className={`h-8 px-3 rounded-xl text-xs font-extrabold inline-flex items-center gap-1.5 border transition-all cursor-pointer ${
              showPocMode
                ? 'bg-[#161615] border-[#161615] text-white'
                : 'bg-[#FFF7ED] hover:bg-[#FFEDD5] border-[#FDBA74] text-[#C2410C]'
            }`}
            title="Om qonuni interaktiv laboratoriyasi (kasbga moslash + jonli savol-javob)"
          >
            <FlaskConical className="w-3.5 h-3.5" />
            <span>Om qonuni · Jonli Lab</span>
          </button>

          {!showPocMode && (
            <>
              <button
                type="button"
                onClick={() => void handleToggleLiveCall()}
                className={`h-8 px-3 rounded-xl text-xs font-extrabold inline-flex items-center gap-1.5 border transition-all cursor-pointer ${
                  liveState === 'connected'
                    ? 'bg-[#DCFCE7] hover:bg-[#BBF7D0] border-[#22C55E] text-[#15803D] shadow-2xs'
                    : liveState === 'connecting'
                      ? 'bg-[#EFF6FF] border-[#93C5FD] text-[#1D4ED8]'
                      : 'bg-[#ECFDF5] hover:bg-[#D1FAE5] border-[#6EE7B7] text-[#047857]'
                }`}
                title="Mirvik bilan jonli o‘zbekcha ovozli suhbat"
              >
                {liveState === 'connecting' ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span>Ulanmoqda...</span>
                  </>
                ) : liveState === 'connected' ? (
                  <>
                    <Radio className="w-3.5 h-3.5 text-[#16A34A] animate-pulse" />
                    <span>Jonli Aloqada</span>
                  </>
                ) : (
                  <>
                    <PhoneCall className="w-3.5 h-3.5 text-[#059669]" />
                    <span>Jonli Suhbat</span>
                  </>
                )}
              </button>

              {effectiveIsSpeaking && (
                <button
                  type="button"
                  onClick={() => {
                    modalTtsPlayer.stop();
                    geminiLiveController.interruptPlayback();
                  }}
                  className="h-8 px-3 rounded-xl bg-[#FEF3C7] hover:bg-[#FDE68A] border border-[#F59E0B] text-[#B45309] text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Square className="w-2.5 h-2.5 fill-current" />
                  <span>To‘xta</span>
                </button>
              )}

              {sessions.length > 0 && (
                <button
                  type="button"
                  onClick={handleJumpToNewPrompt}
                  className="h-8 px-3 rounded-xl bg-[#EFF6FF] hover:bg-[#DBEAFE] border border-[#BFDBFE] text-[#1D4ED8] text-xs font-extrabold inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                >
                  <PlusCircle className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Yangi dars</span>
                </button>
              )}
            </>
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
        </div>
      </header>

      {/* Real-Time Full-Duplex Active Conversation Studio Strip (Main Sandbox Screen Only) */}
      {!showPocMode && (liveState === 'connecting' || liveState === 'connected') && (
        <div className="shrink-0 bg-gradient-to-r from-[#ECFDF5] via-[#F0FDF4] to-[#EFF6FF] border-b border-[#86EFAC] px-3.5 sm:px-5 py-2.5 z-20">
          <div className="max-w-5xl mx-auto flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
            <div className="flex items-start sm:items-center gap-2.5 min-w-0 flex-1">
              <span className="mt-0.5 sm:mt-0 w-2.5 h-2.5 rounded-full bg-[#16A34A] animate-ping shrink-0" />
              <div className="min-w-0 flex-1 text-xs leading-snug">
                <div className="font-extrabold text-[#065F46] flex flex-wrap items-center gap-1.5">
                  <span>Mirvik · Jonli Ovozli Muloqot</span>
                  <span className="px-2 py-0.5 rounded-full bg-white/90 border border-[#A7F3D0] text-[10px] font-bold text-[#047857]">
                    {liveMicMuted ? 'Mikrofon pauzada' : 'Bemalol gapiravering'}
                  </span>
                </div>
                <p className="text-[#1E293B] truncate mt-0.5">
                  {liveMirvikCaption
                    ? `Mirvik: «${liveMirvikCaption}»`
                    : liveUserCaption
                      ? `Siz: «${liveUserCaption}»`
                      : liveState === 'connecting'
                        ? 'Mirvik bilan jonli ovoz kanali ulanmoqda...'
                        : 'Xuddi telefonda gaplashgandek savol bering — gapini bo‘lsangiz darhol to‘xtaydi!'}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2 self-end sm:self-center shrink-0">
              {liveState === 'connected' && (
                <button
                  type="button"
                  onClick={() => geminiLiveController.toggleMicMute()}
                  className={`h-8 px-3 rounded-xl text-xs font-extrabold inline-flex items-center gap-1.5 border cursor-pointer transition-colors ${
                    liveMicMuted
                      ? 'bg-[#FEF2F2] border-[#FECACA] text-[#B91C1C]'
                      : 'bg-white hover:bg-[#F8FAFC] border-[#CBD5E1] text-[#0F172A]'
                  }`}
                >
                  {liveMicMuted ? (
                    <>
                      <MicOff className="w-3.5 h-3.5 text-[#DC2626]" />
                      <span>Mikrofon o‘chiq</span>
                    </>
                  ) : (
                    <>
                      <Mic className="w-3.5 h-3.5 text-[#16A34A]" />
                      <span>Mikrofon yoqiq</span>
                    </>
                  )}
                </button>
              )}

              <button
                type="button"
                onClick={() => geminiLiveController.disconnect()}
                className="h-8 px-3 rounded-xl bg-[#EF4444] hover:bg-[#DC2626] text-white text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer transition-colors"
              >
                <PhoneOff className="w-3.5 h-3.5" />
                <span>Uzish</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {showPocMode ? (
        <MirvoPocStage
          isDevMode={isDevQueryEnabled}
          onExitPoc={() => setShowPocMode(false)}
        />
      ) : sessions.length === 0 ? (
        /* =====================================================================
           INITIAL WELCOME SCREEN (Infinite-Domain LiveSandbox Studio)
           ===================================================================== */
        <main className="flex-1 min-h-0 px-4 py-6 flex items-center justify-center overflow-y-auto">
          <div className="w-full max-w-2xl bg-white border border-[#E2E8F0] rounded-[32px] shadow-[0_18px_48px_rgba(15,23,42,0.06)] px-5 sm:px-9 py-8 sm:py-10 flex flex-col items-center text-center gap-6">
            <MirvikMascot
              mood={isBusy ? 'thinking' : liveState === 'connected' ? 'eureka' : 'friendly'}
              reactionNonce={1}
              isSpeaking={effectiveIsSpeaking}
              mouthLevel={effectiveMouthLevel}
              size={120}
            />

            <div className="space-y-2 max-w-lg">
              <h1 className="font-display text-2xl sm:text-[28px] font-extrabold tracking-tight text-[#0F172A]">
                {INTRO_GREETING_TITLE}
              </h1>
              <p className="text-xs sm:text-sm text-[#64748B] leading-relaxed">
                Istalgan mavzuni yozing yoki{' '}
                <span className="font-bold text-[#047857]">Jonli Ovozli Suhbat</span> tugmasini
                bosib Mirvik bilan haqiqiy insondek jonli gaplashing — doskada esa interaktiv
                simulyatsiya chiziladi!
              </p>
            </div>

            {liveState === 'disconnected' && (
              <button
                type="button"
                onClick={() => void handleToggleLiveCall()}
                className="px-5 py-2.5 rounded-2xl bg-gradient-to-r from-[#059669] to-[#10B981] hover:from-[#047857] hover:to-[#059669] text-white text-xs sm:text-sm font-extrabold inline-flex items-center gap-2 shadow-[0_10px_24px_rgba(16,185,129,0.25)] hover:-translate-y-[1px] transition-all cursor-pointer"
              >
                <PhoneCall className="w-4 h-4" />
                <span>Mirvik bilan Jonli Ovozda Gaplashish</span>
              </button>
            )}

            <form onSubmit={handleFormSubmit} className="w-full flex flex-col gap-3">
              <div className="w-full flex items-center gap-2 p-2 rounded-[22px] bg-[#F8FAFC] border-2 border-[#E2E8F0] focus-within:bg-white focus-within:border-[#2563EB] transition-colors">
                <input
                  type="text"
                  value={inputText}
                  onChange={(e) => handleInputChange(e.target.value)}
                  disabled={isBusy || isRecordingVoice}
                  placeholder={
                    isRecordingVoice
                      ? 'Ovoz yozilyapti... Yuborish uchun mikrofonni bosing'
                      : 'Mavzu yozing: ikkita poyezd, suv idishi, Pifagor...'
                  }
                  className="flex-1 min-w-0 h-11 px-3 bg-transparent text-sm sm:text-[15px] text-[#0F172A] placeholder:text-[#64748B] focus:outline-none disabled:opacity-60"
                />

                <button
                  type="button"
                  disabled={isBusy}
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
                  disabled={(!inputText.trim() && !isRecordingVoice) || isBusy}
                  className="w-11 h-11 rounded-2xl bg-[#2563EB] hover:bg-[#1D4ED8] border-b-[3px] border-[#1E40AF] active:border-b-0 active:translate-y-[2px] disabled:opacity-40 text-white flex items-center justify-center shrink-0 cursor-pointer transition-all"
                  aria-label="Yuborish"
                >
                  {isBusy ? (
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
                    disabled={isBusy || isRecordingVoice}
                    onPointerEnter={() => {
                      if (liveState !== 'connected') modalTtsPlayer.triggerIntentPrewarm();
                    }}
                    onTouchStart={() => {
                      if (liveState !== 'connected') modalTtsPlayer.triggerIntentPrewarm();
                    }}
                    onClick={() => handleLaunchTopicPrompt(chip)}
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
                    {isDevQueryEnabled && errorState.devMessage !== errorState.studentMessage && (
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
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}
          </div>
        </main>
      ) : (
        /* =====================================================================
           APPEND-ONLY PERSISTENT LESSON TIMELINE (`sessions[]`) + STICKY DOCK
           ===================================================================== */
        <>
          <main
            ref={timelineScrollRef}
            className="flex-1 min-h-0 overflow-y-auto px-2.5 sm:px-5 py-4 scroll-smooth"
          >
            <div className="max-w-5xl mx-auto flex flex-col gap-6 pb-4">
              {sessions.map((session, idx) => (
                <LessonSessionBlock
                  key={session.id}
                  index={idx}
                  session={session}
                  isActiveStreaming={activeStreamingId === session.id}
                  isLatestSession={idx === sessions.length - 1}
                  isSpeaking={effectiveIsSpeaking}
                  mouthLevel={effectiveMouthLevel}
                  isMuted={isMuted}
                  onUpdateSession={updateSessionById}
                  onRetryDrawSession={handleRetryDrawSession}
                  onBoardTelemetryLive={handleBoardTelemetryLive}
                />
              ))}

              {errorState && (
                <div
                  role="alert"
                  className="rounded-2xl bg-[#FEF2F2] border border-[#FECACA] p-3.5 text-xs text-[#991B1B] flex items-start justify-between gap-2"
                >
                  <div className="flex items-start gap-2 min-w-0">
                    <AlertTriangle className="w-4 h-4 text-[#DC2626] shrink-0 mt-0.5" />
                    <div className="leading-relaxed break-words">
                      <div className="font-semibold">{errorState.studentMessage}</div>
                      {isDevQueryEnabled && errorState.devMessage !== errorState.studentMessage && (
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
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}
            </div>
          </main>

          {/* Sticky Bottom Dock: Appends New `LiveSandbox` Block Without Deleting History */}
          <div className="shrink-0 border-t border-[#E2E8F0] bg-white/95 backdrop-blur-md px-3 sm:px-5 py-2.5 z-20">
            <form
              onSubmit={handleFormSubmit}
              className="max-w-4xl mx-auto flex items-center gap-2"
            >
              <input
                ref={bottomInputRef}
                type="text"
                value={inputText}
                onChange={(e) => handleInputChange(e.target.value)}
                disabled={isBusy || isRecordingVoice}
                placeholder={
                  isRecordingVoice
                    ? 'Ovoz yozilyapti... Yuborish uchun bosing'
                    : isBusy
                      ? 'Mirvik hozirgi simulyatsiyani chizyapti...'
                      : 'Yangi mavzu yozing (avvalgi darslar saqlanadi)...'
                }
                className="flex-1 min-w-0 h-10 px-4 rounded-xl bg-[#F1F5F9] focus:bg-white border border-[#E2E8F0] focus:border-[#2563EB] focus:outline-none text-xs sm:text-[13.5px] text-[#0F172A] placeholder:text-[#64748B] disabled:opacity-60"
              />

              <button
                type="button"
                disabled={isBusy}
                onClick={() => void handleToggleVoiceMic()}
                className={`h-10 px-3.5 rounded-xl text-xs font-extrabold inline-flex items-center gap-1.5 shrink-0 border transition-all cursor-pointer ${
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
                disabled={(!inputText.trim() && !isRecordingVoice) || isBusy}
                className="h-10 px-4 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] border-b-[2px] border-[#1E40AF] active:border-b-0 active:translate-y-[1px] disabled:opacity-40 text-white font-extrabold text-xs inline-flex items-center gap-1.5 shrink-0 cursor-pointer"
                aria-label="Yuborish"
              >
                {isBusy ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <>
                    <Send className="w-3.5 h-3.5" />
                    <span className="hidden sm:inline">Boshlash</span>
                  </>
                )}
              </button>
            </form>
          </div>
        </>
      )}
    </div>
  );
};

export default App;
