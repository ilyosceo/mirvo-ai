import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  HelpCircle,
  Loader2,
  MessageCircle,
  Mic,
  Send,
  Sparkles,
  Square,
  X,
  Zap,
} from 'lucide-react';
import type { MirvoLessonStep, MirvoPartMeta } from '../data/htmlModelsLibrary';
import type { TokenUsageInfo } from '../types/tutor';
import { startMirvikMicRecording, type ActiveMicRecording } from '../lib/audioWavRecorder';
import type {
  MirvikBanterLevel,
  MirvikBoardAction,
  MirvikMood,
  MirvikReaction,
  MirvikTurnHistoryItem,
  MirvikTurnResponse,
} from '../lib/mirvikTutorEngine';
import { safeParseJsonOrNull } from '../lib/safeFetchJson';
import { MirvikMascot } from './MirvikMascot';

export interface MirvikBuddyDockProps {
  topicTitle: string;
  currentStepIdx: number;
  steps: MirvoLessonStep[];
  parts: MirvoPartMeta[];
  isLessonSpeaking: boolean;
  muted: boolean;
  playbackRate: number;
  lastClickedPart?: { id: string; nameUz: string; nonce: number } | null;
  onSpeakMirvik: (speechUz: string, subtitleUz: string, onDone?: () => void) => void;
  onStopLessonAudio: () => void;
  onBoardActions: (actions: MirvikBoardAction[]) => void;
  onTokenUsage?: (usage: TokenUsageInfo, modelUsed: string) => void;
}

const BANTER_OPTIONS: Array<{ id: MirvikBanterLevel; label: string }> = [
  { id: 'soft', label: 'Muloyim' },
  { id: 'friend', label: 'Do‘stona' },
  { id: 'hard', label: 'Trener' },
];

const BANTER_STORAGE_KEY = 'mirvo_mirvik_banter_level_v1';

export const MirvikBuddyDock: React.FC<MirvikBuddyDockProps> = ({
  topicTitle,
  currentStepIdx,
  steps,
  parts,
  isLessonSpeaking,
  lastClickedPart,
  onSpeakMirvik,
  onStopLessonAudio,
  onBoardActions,
  onTokenUsage,
}) => {
  const [expanded, setExpanded] = useState(false);
  const [banterLevel, setBanterLevel] = useState<MirvikBanterLevel>(() => {
    try {
      const saved = window.localStorage.getItem(BANTER_STORAGE_KEY);
      if (saved === 'soft' || saved === 'friend' || saved === 'hard') return saved;
    } catch {
      // ignore
    }
    return 'friend';
  });
  const [mood, setMood] = useState<MirvikMood>('idle');
  const [pointTo, setPointTo] = useState<'none' | 'left' | 'right' | 'up'>('none');
  const [reaction, setReaction] = useState<MirvikReaction>(null);
  const [mirvikSpeaking, setMirvikSpeaking] = useState(false);

  const [busy, setBusy] = useState(false);
  const [recording, setRecording] = useState(false);
  const [recordSec, setRecordSec] = useState(0);
  const [inputText, setInputText] = useState('');
  const [errorStreak, setErrorStreak] = useState(0);
  const [history, setHistory] = useState<MirvikTurnHistoryItem[]>([]);
  const [lastReply, setLastReply] = useState<{
    studentTranscript?: string;
    subtitle: string;
    question?: string;
  } | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const micRef = useRef<ActiveMicRecording | null>(null);
  const recTimerRef = useRef<number | null>(null);
  const handledPartNonceRef = useRef<number>(0);

  // Sync passive mascot expression when lesson narration plays
  useEffect(() => {
    if (!busy && !mirvikSpeaking) {
      if (isLessonSpeaking) {
        setMood('explaining');
        setPointTo('left');
      } else {
        setMood((prev) => (prev === 'explaining' ? 'idle' : prev));
        setPointTo('none');
      }
    }
  }, [busy, isLessonSpeaking, mirvikSpeaking]);

  // Cleanup active mic on unmount
  useEffect(() => {
    return () => {
      micRef.current?.cancel();
      if (recTimerRef.current !== null) window.clearInterval(recTimerRef.current);
    };
  }, []);

  const callMirvikApi = useCallback(
    async (params: {
      intent: 'chat' | 'confused' | 'part_click' | 'summary' | 'challenge';
      studentMessage?: string;
      audioBase64?: string;
      clickedPart?: { id: string; nameUz: string } | null;
    }) => {
      setBusy(true);
      setErrorMsg(null);
      onStopLessonAudio();
      setMood('thinking');
      setPointTo('none');
      setReaction(null);

      try {
        const res = await fetch('/api/tutor/mirvik-turn', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            topicTitle,
            studentMessage: params.studentMessage,
            audioBase64: params.audioBase64,
            audioFormat: params.audioBase64 ? 'wav' : undefined,
            intent: params.intent,
            clickedPart: params.clickedPart,
            banterLevel,
            errorStreak,
            currentStepIdx,
            steps,
            parts,
            history,
          }),
        });

        const data = await safeParseJsonOrNull<MirvikTurnResponse & { error?: string }>(res);
        if (!res.ok || !data || data.error) {
          throw new Error(data?.error || `Mirvik javob bera olmadi (HTTP ${res.status})`);
        }

        if (data.tokenUsage && onTokenUsage) {
          onTokenUsage(data.tokenUsage, data.modelUsed);
        }

        if (data.isCorrect === false) {
          setErrorStreak((prev) => prev + 1);
        } else if (data.isCorrect === true || params.intent === 'confused') {
          setErrorStreak(0);
        }

        const studentShown =
          data.studentTranscriptUz ||
          params.studentMessage ||
          (params.intent === 'confused'
            ? 'Tushunmadim, boshqa misolda tushuntir!'
            : params.clickedPart
              ? `${params.clickedPart.nameUz} nima vazifa bajaradi?`
              : '');

        setHistory((prev) => {
          const next = [...prev];
          if (studentShown) next.push({ role: 'student', text: studentShown });
          next.push({ role: 'mirvik', text: data.subtitle });
          return next.slice(-10);
        });

        setLastReply({
          studentTranscript: data.studentTranscriptUz || undefined,
          subtitle: data.subtitle,
          question: data.userPrompt?.question || undefined,
        });

        setMood(data.mirvik.mood || 'explaining');
        setPointTo(data.mirvik.pointTo || 'left');
        setReaction(data.mirvik.reaction || null);
        setExpanded(true);

        if (Array.isArray(data.board) && data.board.length > 0) {
          onBoardActions(data.board);
        }

        setMirvikSpeaking(true);
        onSpeakMirvik(data.speech, data.subtitle, () => {
          setMirvikSpeaking(false);
          setPointTo('none');
          setReaction(null);
        });
      } catch (err: unknown) {
        setMood('oops');
        setErrorMsg(err instanceof Error ? err.message : 'Mirvik bilan aloqa uzildi.');
      } finally {
        setBusy(false);
      }
    },
    [
      banterLevel,
      currentStepIdx,
      errorStreak,
      history,
      onBoardActions,
      onSpeakMirvik,
      onStopLessonAudio,
      onTokenUsage,
      parts,
      steps,
      topicTitle,
    ]
  );

  // React playfully when the student clicks a part on the 3D/2D board while Mirvik dock is open
  useEffect(() => {
    if (!lastClickedPart || lastClickedPart.nonce === handledPartNonceRef.current) return;
    handledPartNonceRef.current = lastClickedPart.nonce;
    if (expanded && !busy) {
      void callMirvikApi({
        intent: 'part_click',
        clickedPart: { id: lastClickedPart.id, nameUz: lastClickedPart.nameUz },
      });
    } else {
      setMood('curious');
      setPointTo('left');
      setReaction('blink');
    }
  }, [busy, callMirvikApi, expanded, lastClickedPart]);

  const handleToggleMic = async () => {
    if (busy) return;
    if (recording && micRef.current) {
      setRecording(false);
      if (recTimerRef.current !== null) {
        window.clearInterval(recTimerRef.current);
        recTimerRef.current = null;
      }
      const activeMic = micRef.current;
      micRef.current = null;
      try {
        const { wavBase64, durationSec } = await activeMic.stop();
        if (durationSec < 0.35) {
          setErrorMsg('Ovoz juda qisqa bo‘ldi — tugmani bosib savolingizni ayting.');
          return;
        }
        await callMirvikApi({ intent: 'chat', audioBase64: wavBase64 });
      } catch (err: unknown) {
        setErrorMsg(err instanceof Error ? err.message : 'Mikrofon xatosi.');
      }
      return;
    }

    setErrorMsg(null);
    onStopLessonAudio();
    try {
      const rec = await startMirvikMicRecording();
      micRef.current = rec;
      setRecording(true);
      setRecordSec(0);
      setMood('curious');
      recTimerRef.current = window.setInterval(() => {
        setRecordSec((s) => s + 1);
      }, 1000);
    } catch (err: unknown) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Mikrofonga ruxsat berilmadi.'
      );
    }
  };

  const handleSendText = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = inputText.trim();
    if (!trimmed || busy) return;
    setInputText('');
    void callMirvikApi({ intent: 'chat', studentMessage: trimmed });
  };

  const isAnySpeaking = mirvikSpeaking || isLessonSpeaking;

  return (
    <div className="pointer-events-auto fixed bottom-24 sm:bottom-4 right-3 sm:right-5 z-30 flex flex-col items-end gap-2">
      {expanded && (
        <div className="w-[330px] sm:w-[360px] bg-white/96 backdrop-blur-xl border border-[#E2E8F0] rounded-3xl shadow-[0_18px_48px_rgba(15,23,42,0.16)] overflow-hidden flex flex-col">
          {/* Header */}
          <div className="px-3.5 py-2.5 bg-gradient-to-r from-[#EFF6FF] via-white to-[#F8FAFC] border-b border-[#E5E7EB] flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <MirvikMascot
                mood={mood}
                speaking={isAnySpeaking}
                pointTo={pointTo}
                reaction={reaction}
                size={42}
                onExternalControl={(patch) => {
                  if (patch.mood) setMood(patch.mood);
                  if (typeof patch.speaking === 'boolean') setMirvikSpeaking(patch.speaking);
                  if (patch.pointTo) setPointTo(patch.pointTo);
                  if (patch.reaction !== undefined) setReaction(patch.reaction);
                }}
              />
              <div>
                <div className="flex items-center gap-1.5">
                  <span className="text-[13px] font-bold text-[#0F172A]">Mirvik AI</span>
                  <span className="px-1.5 py-0.5 rounded-full bg-[#DBEAFE] text-[#1D4ED8] text-[10px] font-semibold">
                    OmniVoice
                  </span>
                </div>
                <p className="m-0 text-[10.5px] text-[#64748B]">
                  Jonli STEM do‘st-ustoz · Qwen 3.8 Omni
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={() => setExpanded(false)}
              className="w-7 h-7 rounded-full hover:bg-[#F1F5F9] flex items-center justify-center text-[#64748B] cursor-pointer"
              aria-label="Yopish"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {/* Banter mode pills */}
          <div className="px-3.5 pt-2.5 pb-1.5 flex items-center justify-between gap-1.5">
            <span className="text-[10.5px] font-medium text-[#64748B]">Uslub:</span>
            <div className="inline-flex rounded-full bg-[#F1F5F9] p-0.5 border border-[#E2E8F0]">
              {BANTER_OPTIONS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => {
                    setBanterLevel(opt.id);
                    try {
                      window.localStorage.setItem(BANTER_STORAGE_KEY, opt.id);
                    } catch {
                      // ignore
                    }
                  }}
                  className={`px-2.5 py-0.5 rounded-full text-[10.5px] font-semibold transition-colors cursor-pointer ${
                    banterLevel === opt.id
                      ? 'bg-white text-[#2563EB] shadow-xs'
                      : 'text-[#64748B] hover:text-[#0F172A]'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          {/* Conversation / Active Bubble */}
          <div className="px-3.5 py-2 max-h-48 overflow-y-auto flex flex-col gap-2">
            {lastReply?.studentTranscript && (
              <div className="self-end max-w-[85%] px-3 py-1.5 rounded-2xl rounded-br-sm bg-[#EFF6FF] text-[#1E3A8A] text-[11.5px]">
                🎤 {lastReply.studentTranscript}
              </div>
            )}

            <div className="px-3.5 py-2.5 rounded-2xl rounded-tl-sm bg-[#0F172A] text-white text-[12.5px] leading-relaxed">
              {busy ? (
                <span className="inline-flex items-center gap-2 text-[#93C5FD]">
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  Mirvik o‘ylamoqda...
                </span>
              ) : lastReply ? (
                <>
                  <p className="m-0">{lastReply.subtitle}</p>
                  {lastReply.question && (
                    <div className="mt-2 pt-2 border-t border-white/15 text-[11.5px] text-[#FDE047] font-medium">
                      💡 {lastReply.question}
                    </div>
                  )}
                </>
              ) : (
                <p className="m-0 text-[#E2E8F0]">
                  Hoy, shoshma! Doskadagi istalgan qismni bos, mikrofonda savol ber yoki{' '}
                  <strong className="text-[#93C5FD]">«Tushunmadim»</strong> tugmasini bos — ma’nosini birga topamiz!
                </p>
              )}
            </div>

            {errorMsg && (
              <p className="m-0 text-[11px] text-red-600 bg-red-50 border border-red-200 rounded-xl px-2.5 py-1.5">
                {errorMsg}
              </p>
            )}
          </div>

          {/* Quick Pedagogical Action Pills */}
          <div className="px-3.5 py-1.5 flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              disabled={busy}
              onClick={() => void callMirvikApi({ intent: 'confused' })}
              className="px-2.5 py-1 rounded-full bg-[#FEF3C7] hover:bg-[#FDE68A] text-[#92400E] text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
            >
              <HelpCircle className="w-3 h-3" />
              Tushunmadim!
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => void callMirvikApi({ intent: 'challenge' })}
              className="px-2.5 py-1 rounded-full bg-[#DBEAFE] hover:bg-[#BFDBFE] text-[#1E40AF] text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
            >
              <Zap className="w-3 h-3" />
              Meni sina!
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => void callMirvikApi({ intent: 'summary' })}
              className="px-2.5 py-1 rounded-full bg-[#F1F5F9] hover:bg-[#E2E8F0] text-[#334155] text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
            >
              <Sparkles className="w-3 h-3" />
              Xulosa
            </button>
          </div>

          {/* Voice Mic + Text Input Footer */}
          <form
            onSubmit={handleSendText}
            className="p-2.5 border-t border-[#E5E7EB] bg-[#F8FAFC] flex items-center gap-1.5"
          >
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleToggleMic()}
              title={recording ? 'Yozuvni yakunlab Mirvikka yuborish' : 'Ovozda so‘rash (STT)'}
              className={`h-9 px-3 rounded-full font-semibold text-[11.5px] inline-flex items-center gap-1.5 shrink-0 transition-all cursor-pointer ${
                recording
                  ? 'bg-red-600 text-white animate-pulse shadow-md'
                  : 'bg-[#EFF6FF] hover:bg-[#DBEAFE] text-[#1D4ED8] border border-[#BFDBFE]'
              }`}
            >
              {recording ? (
                <>
                  <Square className="w-3.5 h-3.5 fill-current" />
                  <span>0:{String(recordSec).padStart(2, '0')}</span>
                </>
              ) : (
                <Mic className="w-4 h-4" />
              )}
            </button>

            <input
              type="text"
              value={inputText}
              onChange={(e) => setInputText(e.target.value)}
              disabled={busy || recording}
              placeholder={recording ? 'Gapiring, eshityapman...' : 'Mirvikdan so‘rang...'}
              className="flex-1 min-w-0 h-9 px-3 rounded-full bg-white border border-[#CBD5E1] text-[12px] text-[#0F172A] placeholder:text-[#94A3B8] focus:outline-none focus:border-[#2563EB]"
            />

            <button
              type="submit"
              disabled={busy || recording || !inputText.trim()}
              aria-label="Yuborish"
              className="w-9 h-9 rounded-full bg-[#2563EB] hover:bg-[#1D4ED8] disabled:bg-[#CBD5E1] text-white flex items-center justify-center shrink-0 cursor-pointer transition-colors"
            >
              <Send className="w-3.5 h-3.5" />
            </button>
          </form>
        </div>
      )}

      {/* Floating Mirvik Mascot Launcher Pill */}
      {!expanded && (
        <button
          type="button"
          onClick={() => setExpanded(true)}
          className="group bg-white/95 hover:bg-white border border-[#CBD5E1] rounded-full pl-1.5 pr-3.5 py-1 shadow-[0_10px_28px_rgba(37,99,235,0.18)] flex items-center gap-2 cursor-pointer transition-all hover:-translate-y-0.5"
        >
          <MirvikMascot
            mood={mood}
            speaking={isAnySpeaking}
            pointTo={pointTo}
            reaction={reaction}
            size={44}
            onExternalControl={(patch) => {
              if (patch.mood) setMood(patch.mood);
              if (typeof patch.speaking === 'boolean') setMirvikSpeaking(patch.speaking);
              if (patch.pointTo) setPointTo(patch.pointTo);
              if (patch.reaction !== undefined) setReaction(patch.reaction);
            }}
          />
          <div className="text-left">
            <div className="text-[12px] font-bold text-[#0F172A] flex items-center gap-1">
              <span>Mirvik AI</span>
              <MessageCircle className="w-3.5 h-3.5 text-[#2563EB]" />
            </div>
            <div className="text-[10px] font-medium text-[#2563EB]">
              Ovozda so‘rash · Tushunmadim
            </div>
          </div>
        </button>
      )}
    </div>
  );
};
