import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import 'mafs/core.css';
import 'katex/dist/katex.min.css';
import './index.css';
import {
  AlertTriangle,
  BookOpen,
  Loader2,
  Mic,
  PlusCircle,
  Send,
  Sparkles,
  Square,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import {
  DEFAULT_SESSION_METRICS,
  INTRO_GREETING_TITLE,
  INTRO_TOPIC_CHIPS,
  MIRVIK_TEN_MOODS,
  type ChatMessage,
  type ExamProgressState,
  type LessonSession,
  type MirvikMood,
  type MirvikStreamEvent,
  type SessionBoardMetrics,
  type SkillKind,
} from './types/board';
import { mirvikReflexEngine } from './utils/reflexEngine';
import { MirvikApiError, streamMirvikLessonTurn } from './services/mirvikLlmService';
import { modalTtsPlayer } from './services/modalTtsService';
import { startWavVoiceRecorder, type WavVoiceRecorderHandle } from './services/uzbekSttService';
import { ExamPanel } from './components/ExamPanel';
import { InlineMathText } from './components/Latex';
import { MathBoard } from './components/MathBoard';
import { MirvikMascot, type MirvikLookAt } from './components/MirvikMascot';

const STORAGE_KEY = 'mirvo_timeline_sessions_v1';

const SKILL_LABELS_UZ: Record<SkillKind, string> = {
  graph: 'Grafik va Analiz',
  number_line: 'Son o‘qi va Ishoralar',
  geometry: 'Geometriya va Vektorlar',
  motion: 'Harakat va Jarayon',
  algebra: 'Algebra va Tenglamalar',
};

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
      .filter((item): item is LessonSession => Boolean(item && typeof item === 'object' && 'id' in item))
      .map((s) => ({
        ...s,
        draws: Array.isArray(s.draws) ? s.draws : [],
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
    // If localStorage hits browser quota after dozens of lessons, trim oldest serialized copy only in storage
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(sessions.slice(-20)));
    } catch {
      // ignore storage restriction
    }
  }
}

interface LessonBlockProps {
  index: number;
  session: LessonSession;
  isActiveStreaming: boolean;
  isSpeaking: boolean;
  mouthLevel: number;
  isMuted: boolean;
  onUpdateSession: (sessionId: string, updater: (prev: LessonSession) => LessonSession) => void;
}

/**
 * Isolated Append-Only Lesson Block:
 * - Owns its own 60 FPS `metricsRef`, `lookAtRef`, `MirvikMascot` mood, `MathBoard`, and `ExamPanel`!
 * - Never erased when new topics are added below!
 */
const LessonSessionBlock: React.FC<LessonBlockProps> = React.memo(
  ({
    index,
    session,
    isActiveStreaming,
    isSpeaking,
    mouthLevel,
    isMuted,
    onUpdateSession,
  }) => {
    const metricsRef = useRef<SessionBoardMetrics>({
      ...DEFAULT_SESSION_METRICS,
      ...session.lastMetrics,
    });
    const lookAtRef = useRef<MirvikLookAt>({ x: 0, y: 0 });

    const [blockMood, setBlockMood] = useState<MirvikMood>(
      session.hook?.mood || (isActiveStreaming ? 'thinking' : 'friendly')
    );
    const [reactionNonce, setReactionNonce] = useState<number>(1);
    const [liveHintUz, setLiveHintUz] = useState<string | null>(null);
    const [drawsFinished, setDrawsFinished] = useState<boolean>(!isActiveStreaming);
    const pokeIdxRef = useRef<number>(0);

    // Update mascot immediately when `hook` arrives on stream!
    useEffect(() => {
      if (session.hook?.mood) {
        setBlockMood(session.hook.mood);
        setReactionNonce((n) => n + 1);
      }
    }, [session.hook?.mood]);

    useEffect(() => {
      if (!isActiveStreaming) {
        setDrawsFinished(true);
      }
    }, [isActiveStreaming]);

    const handleMetricsCommit = useCallback(
      (committed: SessionBoardMetrics) => {
        onUpdateSession(session.id, (prev) => ({
          ...prev,
          lastMetrics: committed,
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

    const showExam =
      session.exam.length > 0 && (drawsFinished || session.status === 'ready');

    return (
      <section
        id={`session-${session.id}`}
        className="w-full rounded-[28px] bg-[#FDFEFE] border border-[#E2E8F0] shadow-[0_12px_36px_rgba(15,23,42,0.05)] p-3.5 sm:p-5 flex flex-col gap-3.5"
      >
        {/* Top Row: Lesson Number + Topic + Hook Bubble + Live 10-Pose Mirvik */}
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
          <div className="flex flex-col gap-2 min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="px-2.5 py-0.5 rounded-full bg-[#2563EB] text-white text-[11px] font-extrabold tracking-wide">
                {`${index + 1}-dars`}
              </span>
              <span className="px-2.5 py-0.5 rounded-full bg-[#EFF6FF] border border-[#BFDBFE] text-[#1D4ED8] text-[11px] font-bold">
                {SKILL_LABELS_UZ[session.skill] || 'Matematika'}
              </span>
              {session.examProgress.completed && (
                <span className="px-2.5 py-0.5 rounded-full bg-[#DCFCE7] border border-[#86EFAC] text-[#15803D] text-[11px] font-extrabold">
                  {`Baho: ${session.examProgress.score}/100`}
                </span>
              )}
            </div>

            <h2 className="font-display text-base sm:text-lg font-extrabold text-[#0F172A] leading-snug">
              {session.topicPrompt}
            </h2>

            {/* Hook / Live Mirvik Speech Bubble */}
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
                  <span>Mirvik hayotiy misol va chizmani tayyorlayapti...</span>
                </div>
              )}
            </div>
          </div>

          {/* Interactive 10-Pose Mirvik Companion for this Lesson */}
          <button
            type="button"
            onClick={handlePoke}
            title="Mirvik (bosib qiyofalarini ko‘ring)"
            className="self-end sm:self-start shrink-0 rounded-full p-1 bg-white border border-[#E2E8F0] shadow-[0_8px_22px_rgba(37,99,235,0.10)] hover:scale-105 active:scale-95 transition-transform cursor-pointer"
          >
            <MirvikMascot
              mood={isActiveStreaming && !session.hook ? 'thinking' : blockMood}
              reactionNonce={reactionNonce}
              isSpeaking={isActiveStreaming && isSpeaking}
              mouthLevel={isActiveStreaming ? mouthLevel : 0}
              lookAtRef={lookAtRef}
              size={84}
            />
          </button>
        </div>

        {/* Progressive Generative Mafs Board */}
        {session.draws.length > 0 ? (
          <MathBoard
            sessionId={session.id}
            draws={session.draws}
            animateNewDraws={isActiveStreaming}
            artistMood={blockMood === 'angry' ? 'teacher' : blockMood}
            initialMetrics={session.lastMetrics}
            metricsRef={metricsRef}
            lookAtRef={lookAtRef}
            onMetricsCommit={handleMetricsCommit}
            onAllDrawsRevealed={() => setDrawsFinished(true)}
          />
        ) : (
          isActiveStreaming && (
            <div className="h-[240px] rounded-[22px] border border-dashed border-[#CBD5E1] bg-white/70 flex flex-col items-center justify-center gap-2 text-xs font-bold text-[#64748B]">
              <Loader2 className="w-5 h-5 animate-spin text-[#2563EB]" />
              <span>Doska chizilmoqda...</span>
            </div>
          )
        )}

        {/* Sequential Exam Panel + 0-100 Final Grade Card */}
        {showExam && (
          <ExamPanel
            questions={session.exam}
            progress={session.examProgress}
            metricsRef={metricsRef}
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

  const [inputText, setInputText] = useState<string>('');
  const [errorState, setErrorState] = useState<{
    studentMessage: string;
    devMessage: string;
  } | null>(null);

  const [isSpeaking, setIsSpeaking] = useState<boolean>(false);
  const [mouthLevel, setMouthLevel] = useState<number>(0);
  const [isMuted, setIsMuted] = useState<boolean>(false);
  const [isRecordingVoice, setIsRecordingVoice] = useState<boolean>(false);

  const timelineScrollRef = useRef<HTMLElement | null>(null);
  const bottomInputRef = useRef<HTMLInputElement | null>(null);
  const wavRecorderRef = useRef<WavVoiceRecorderHandle | null>(null);
  const streamAbortRef = useRef<AbortController | null>(null);
  const mutedRef = useRef<boolean>(isMuted);
  mutedRef.current = isMuted;

  // Persist append-only `sessions[]` into `localStorage` on every change
  useEffect(() => {
    savePersistedSessions(sessions);
  }, [sessions]);

  useEffect(() => {
    mirvikReflexEngine.installGlobalUnlock();
    void mirvikReflexEngine.preloadAll();

    modalTtsPlayer.setListener((speaking, level) => {
      setIsSpeaking(speaking);
      setMouthLevel(level);
    });

    return () => {
      streamAbortRef.current?.abort();
      modalTtsPlayer.stop();
      mirvikReflexEngine.stopActiveClip();
      modalTtsPlayer.setListener(null);
      wavRecorderRef.current?.cancel();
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
   * Starts a brand-new lesson block APPENDED below all previous lessons (NEVER deletes history!).
   */
  const startNewStreamingLesson = useCallback(
    async (opts: { text?: string; audioBase64?: string }) => {
      if (activeStreamingId) return;

      const cleanText = (opts.text || '').trim();
      const hasAudio = Boolean(opts.audioBase64 && opts.audioBase64.length > 64);
      if (!cleanText && !hasAudio) return;

      setErrorState(null);
      mirvikReflexEngine.stopActiveClip();
      mirvikReflexEngine.unlockAndPreload();
      modalTtsPlayer.unlockAudio();
      modalTtsPlayer.triggerIntentPrewarm();
      modalTtsPlayer.startStreamQueue(mutedRef.current);

      const newSessionId = `les-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const initialTitle = cleanText || 'Ovozli savol...';

      // Build compact prior context from previous sessions without mutating them
      const priorHistory: ChatMessage[] = sessions.slice(-4).flatMap((s) => [
        { id: `u-${s.id}`, role: 'user' as const, content: s.topicPrompt },
        {
          id: `a-${s.id}`,
          role: 'assistant' as const,
          content: s.hook?.text || s.topicPrompt,
        },
      ]);

      const freshSession: LessonSession = {
        id: newSessionId,
        createdAt: Date.now(),
        topicPrompt: initialTitle,
        skill: 'graph',
        hook: null,
        draws: [],
        exam: [],
        examProgress: createEmptyExamProgress(),
        status: 'streaming',
      };

      // STRICT APPEND-ONLY: `[...prev, freshSession]` — never clears previous lessons!
      setSessions((prev) => [...prev, freshSession]);
      setActiveStreamingId(newSessionId);
      scrollToSession(newSessionId);

      const abortController = new AbortController();
      streamAbortRef.current = abortController;

      const handleStreamEvent = (ev: MirvikStreamEvent) => {
        if (ev.type === 'hook') {
          updateSessionById(newSessionId, (prev) => ({
            ...prev,
            skill: ev.skill,
            topicPrompt: !cleanText && ev.transcript ? ev.transcript : prev.topicPrompt,
            hook: {
              mood: ev.mood,
              text: ev.text,
              speech: ev.speech,
            },
          }));
          if (!mutedRef.current && ev.speech) {
            modalTtsPlayer.enqueueStreamSpeech(ev.speech, ev.mood);
          }
          return;
        }

        if (ev.type === 'draw') {
          updateSessionById(newSessionId, (prev) => {
            if (prev.draws.some((d) => d.id === ev.id)) return prev;
            return {
              ...prev,
              draws: [...prev.draws, ev],
            };
          });
          if (!mutedRef.current && ev.speech) {
            modalTtsPlayer.enqueueStreamSpeech(ev.speech, 'teacher');
          }
          return;
        }

        if (ev.type === 'exam') {
          updateSessionById(newSessionId, (prev) => ({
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

        updateSessionById(newSessionId, (prev) => ({
          ...prev,
          status: 'ready',
        }));
      } catch (err: unknown) {
        updateSessionById(newSessionId, (prev) =>
          prev.draws.length > 0 || prev.hook
            ? { ...prev, status: 'ready' }
            : { ...prev, status: 'error' }
        );
        // Remove empty errored stub only if zero content arrived
        setSessions((prev) =>
          prev.filter((s) => !(s.id === newSessionId && !s.hook && s.draws.length === 0))
        );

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
      void startNewStreamingLesson({ text: q });
    },
    [activeStreamingId, inputText, isRecordingVoice, startNewStreamingLesson, stopVoiceAndSend]
  );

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
          <span className="w-7 h-7 rounded-xl bg-gradient-to-br from-[#2563EB] to-[#38BDF8] flex items-center justify-center text-white">
            <Sparkles className="w-3.5 h-3.5" />
          </span>
          <span className="font-display text-base font-extrabold tracking-tight text-[#0F172A]">
            Mirvo
          </span>
          {sessions.length > 0 && (
            <span className="hidden sm:inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-[#F1F5F9] border border-[#E2E8F0] text-[11px] font-bold text-[#475569]">
              <BookOpen className="w-3 h-3 text-[#2563EB]" />
              <span>{`${sessions.length} ta dars saqlangan`}</span>
            </span>
          )}
        </div>

        <div className="flex items-center gap-2">
          {isSpeaking && (
            <button
              type="button"
              onClick={() => modalTtsPlayer.stop()}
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
              <span>Yangi dars</span>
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
        </div>
      </header>

      {sessions.length === 0 ? (
        /* =====================================================================
           INITIAL EMPTY NOTEBOOK WELCOME CARD
           ===================================================================== */
        <main className="flex-1 min-h-0 px-4 py-6 flex items-center justify-center overflow-y-auto">
          <div className="w-full max-w-2xl bg-white border border-[#E2E8F0] rounded-[32px] shadow-[0_18px_48px_rgba(15,23,42,0.06)] px-5 sm:px-9 py-8 sm:py-10 flex flex-col items-center text-center gap-6">
            <MirvikMascot
              mood={isBusy ? 'thinking' : 'friendly'}
              reactionNonce={1}
              isSpeaking={isSpeaking}
              mouthLevel={mouthLevel}
              size={120}
            />

            <div className="space-y-2 max-w-lg">
              <h1 className="font-display text-2xl sm:text-[28px] font-extrabold tracking-tight text-[#0F172A]">
                {INTRO_GREETING_TITLE}
              </h1>
              <p className="text-xs sm:text-sm text-[#64748B] leading-relaxed">
                Mavzu yoki misol yozing — Mirvik doskada o‘zi qadamma-qadam chizib tushuntiradi va
                oxirida amaliy imtihon olib baholaydi.
              </p>
            </div>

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
                      : 'Masalan: 5 + (-3) yig‘indisi, Pifagor, quvur hovuz masalasi yoki hosila...'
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
                    onPointerEnter={() => modalTtsPlayer.triggerIntentPrewarm()}
                    onTouchStart={() => modalTtsPlayer.triggerIntentPrewarm()}
                    onClick={() => void startNewStreamingLesson({ text: chip })}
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
           APPEND-ONLY PERSISTENT LESSON TIMELINE (`sessions[]`) + BOTTOM DOCK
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
                  isSpeaking={isSpeaking}
                  mouthLevel={mouthLevel}
                  isMuted={isMuted}
                  onUpdateSession={updateSessionById}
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

          {/* Sticky Bottom Dock: Appends a New Interactive Lesson Block Below Without Deleting History */}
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
                      ? 'Mirvik hozirgi doskani chizyapti...'
                      : 'Keyingi mavzu yoki yangi misolni yozing (oldingi darslar o‘chmaydi)...'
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
