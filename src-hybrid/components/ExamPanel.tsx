import React, { useState } from 'react';
import {
  Award,
  CheckCircle2,
  HelpCircle,
  Send,
  Sparkles,
  Target,
} from 'lucide-react';
import type { ExamProgressState, ExamQuestion, MirvikMood } from '../types/board';
import { InlineMathText } from './Latex';
import { MirvikMascot } from './MirvikMascot';

export interface ExamPanelProps {
  questions: ExamQuestion[];
  progress: ExamProgressState;
  isSpeaking: boolean;
  mouthLevel: number;
  onProgressChange: (next: ExamProgressState) => void;
  onMirvikFeedback: (
    mood: MirvikMood,
    hintOrPraiseUz: string,
    isCorrect: boolean,
    isExamDone?: boolean
  ) => void;
}

function parseLeadingNumber(raw: string): number | null {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/^(?:[a-z_]+\s*=\s*)/i, '')
    .replace(/^minus\s+/, '-')
    .replace(/^plyus\s+/, '+')
    .replace(/,/g, '.')
    .trim();

  if (!cleaned) return null;

  // Fraction e.g. `3/4` or `-1/2`
  const fracMatch = cleaned.match(/^([+-]?\d+(?:\.\d+)?)\s*\/\s*([+-]?\d+(?:\.\d+)?)/);
  if (fracMatch) {
    const num = Number(fracMatch[1]);
    const den = Number(fracMatch[2]);
    if (Number.isFinite(num) && Number.isFinite(den) && Math.abs(den) > 1e-9) {
      return num / den;
    }
  }

  // Number optionally followed by Uzbek units (`12 soat`, `3.5 km`, `60 %`, `45°`)
  const numMatch = cleaned.match(/^([+-]?\d+(?:\.\d+)?)(?:\s*(?:°|%|ta|soat|sek|s|min|daqiqa|km|m|sm|l|litr|amper|a|volt|v|vt|w|kg|n))?$/i);
  if (numMatch) {
    const n = Number(numMatch[1]);
    return Number.isFinite(n) ? n : null;
  }

  return null;
}

function normalizeAnswerText(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/^(?:[a-z_]+\s*=\s*)/i, '')
    .replace(/[‘’ʻ`]/g, "'")
    .replace(/\s+/g, ' ');
}

function isAnswerMatch(studentInput: string, expected: string, acceptedList: string[]): boolean {
  const normUser = normalizeAnswerText(studentInput);
  if (!normUser) return false;

  const candidates = [expected, ...acceptedList].filter(Boolean);
  for (const cand of candidates) {
    const normCand = normalizeAnswerText(cand);
    if (normCand === normUser) {
      return true;
    }
  }

  const userNum = parseLeadingNumber(studentInput);
  if (userNum !== null) {
    for (const cand of candidates) {
      const candNum = parseLeadingNumber(cand);
      if (candNum !== null) {
        const tol = Math.max(0.05, Math.abs(candNum) * 0.02);
        if (Math.abs(userNum - candNum) <= tol) {
          return true;
        }
      }
    }
  }

  return false;
}

function computeFinalExamScore(
  questions: ExamQuestion[],
  attemptsByQuestion: Record<string, number>
): { score: number; summaryUz: string } {
  if (questions.length === 0) {
    return { score: 100, summaryUz: 'Mavzu muvaffaqiyatli yakunlandi!' };
  }

  const weight = 100 / questions.length;
  let total = 0;

  for (const q of questions) {
    const wrongs = Math.max(0, (attemptsByQuestion[q.id] || 1) - 1);
    const factor = wrongs === 0 ? 1.0 : wrongs === 1 ? 0.78 : wrongs === 2 ? 0.62 : 0.48;
    total += weight * factor;
  }

  const score = Math.max(45, Math.min(100, Math.round(total)));
  const summaryUz =
    score >= 90
      ? 'Qoyilmaqom! Simulyatsiyani mustaqil sinab ko‘rib, barcha imtihon savollarini a’lo darajada yechding!'
      : score >= 72
        ? 'Juda yaxshi natija! Kichik ikkilanishlardan so‘ng jarayon mantiqini o‘z qo‘ling bilan topding!'
        : 'Oxirigacha taslim bo‘lmasdan barcha savollarni yechding — amalda sinalgan bilim hech qachon unutilmaydi!';

  return { score, summaryUz };
}

export const ExamPanel: React.FC<ExamPanelProps> = ({
  questions,
  progress,
  isSpeaking,
  mouthLevel,
  onProgressChange,
  onMirvikFeedback,
}) => {
  const [answerDraft, setAnswerDraft] = useState<string>('');
  const [feedbackBanner, setFeedbackBanner] = useState<{
    mood: 'angry' | 'teasing' | 'celebrate';
    text: string;
  } | null>(null);
  const [celebrateNonce, setCelebrateNonce] = useState<number>(1);

  if (questions.length === 0) return null;

  const activeIdx = Math.min(progress.currentIndex, questions.length - 1);
  const activeQuestion = progress.completed ? null : questions[activeIdx];

  const handleAnswerSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeQuestion) return;
    const trimmed = answerDraft.trim();
    if (!trimmed) return;

    const prevTries = progress.attemptsByQuestion[activeQuestion.id] || 0;
    const nextAttemptsMap = {
      ...progress.attemptsByQuestion,
      [activeQuestion.id]: prevTries + 1,
    };

    if (isAnswerMatch(trimmed, activeQuestion.answer, activeQuestion.accepted_answers)) {
      setAnswerDraft('');
      const nextSolved = progress.solvedIds.includes(activeQuestion.id)
        ? progress.solvedIds
        : [...progress.solvedIds, activeQuestion.id];
      const nextIdx = progress.currentIndex + 1;
      const isAllDone = nextIdx >= questions.length;

      if (isAllDone) {
        const { score, summaryUz } = computeFinalExamScore(questions, nextAttemptsMap);
        setFeedbackBanner(null);
        setCelebrateNonce((n) => n + 1);
        onProgressChange({
          currentIndex: questions.length,
          solvedIds: nextSolved,
          attemptsByQuestion: nextAttemptsMap,
          wrongAttempts: progress.wrongAttempts,
          completed: true,
          score,
          summaryUz,
        });
        onMirvikFeedback('celebrate', summaryUz, true, true);
      } else {
        setFeedbackBanner({
          mood: 'celebrate',
          text: 'To‘ppa-to‘g‘ri! Endi keyingi savolni simulyatsiyada sinab ko‘r!',
        });
        onProgressChange({
          ...progress,
          currentIndex: nextIdx,
          solvedIds: nextSolved,
          attemptsByQuestion: nextAttemptsMap,
        });
        onMirvikFeedback('eureka', 'Barakalla, topding! Keyingi savolga o‘tamiz!', true, false);
      }
      return;
    }

    const nextWrongs = progress.wrongAttempts + 1;
    const failMood: 'teasing' | 'angry' = prevTries >= 1 ? 'angry' : 'teasing';
    const socraticHint =
      prevTries === 0
        ? `«${trimmed}» emas! Yuqoridagi simulyatsiyada sinab ko‘r: ${activeQuestion.hint}`
        : `Shoshmasdan tekshir! Ishora: ${activeQuestion.hint}`;

    setFeedbackBanner({ mood: failMood, text: socraticHint });
    onProgressChange({
      ...progress,
      attemptsByQuestion: nextAttemptsMap,
      wrongAttempts: nextWrongs,
    });
    onMirvikFeedback(failMood, activeQuestion.hint, false, false);
  };

  return (
    <div className="rounded-[22px] bg-white border border-[#E2E8F0] shadow-[0_6px_24px_rgba(15,23,42,0.04)] p-4 sm:p-5 flex flex-col gap-3.5">
      {/* Header + Question Progress Badges */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="inline-flex items-center gap-2">
          <span className="w-7 h-7 rounded-xl bg-[#EFF6FF] border border-[#BFDBFE] flex items-center justify-center text-[#2563EB]">
            <Target className="w-4 h-4" />
          </span>
          <span className="text-xs sm:text-sm font-extrabold text-[#0F172A]">
            Amaliy Imtihon ({progress.solvedIds.length}/{questions.length})
          </span>
        </div>

        <div className="flex items-center gap-1.5">
          {questions.map((q, idx) => {
            const solved = progress.solvedIds.includes(q.id);
            const isCurrent = !progress.completed && idx === activeIdx;
            return (
              <span
                key={q.id}
                className={`px-2.5 py-1 rounded-full text-[11px] font-extrabold border transition-all ${
                  solved
                    ? 'bg-[#DCFCE7] border-[#86EFAC] text-[#15803D]'
                    : isCurrent
                      ? 'bg-[#2563EB] border-[#2563EB] text-white'
                      : 'bg-[#F8FAFC] border-[#E2E8F0] text-[#94A3B8]'
                }`}
              >
                {solved ? `✓ ${idx + 1}` : `${idx + 1}-savol`}
              </span>
            );
          })}
        </div>
      </div>

      {/* Solved Questions Trail */}
      {progress.solvedIds.length > 0 && !progress.completed && (
        <div className="flex flex-col gap-1.5">
          {questions
            .filter((q) => progress.solvedIds.includes(q.id))
            .map((q, idx) => (
              <div
                key={q.id}
                className="px-3 py-2 rounded-xl bg-[#F0FDF4] border border-[#BBF7D0] text-xs text-[#166534] flex items-center gap-2"
              >
                <CheckCircle2 className="w-4 h-4 text-[#16A34A] shrink-0" />
                <span className="font-semibold">
                  {idx + 1}. <InlineMathText text={q.prompt} mathTone="green" />
                </span>
              </div>
            ))}
        </div>
      )}

      {/* Active Question */}
      {activeQuestion && (
        <div className="rounded-2xl bg-[#F8FAFC] border border-[#E2E8F0] p-3.5 sm:p-4 flex flex-col gap-3">
          <div className="flex items-start gap-2.5">
            <span className="mt-0.5 w-6 h-6 rounded-lg bg-white border border-[#CBD5E1] flex items-center justify-center shrink-0 text-[#2563EB]">
              <HelpCircle className="w-3.5 h-3.5" />
            </span>
            <div className="text-xs sm:text-[14px] font-bold text-[#0F172A] leading-relaxed">
              <InlineMathText text={activeQuestion.prompt} mathTone="cyan" />
            </div>
          </div>

          <form onSubmit={handleAnswerSubmit} className="flex items-center gap-2">
            <input
              type="text"
              value={answerDraft}
              onChange={(e) => setAnswerDraft(e.target.value)}
              placeholder="Simulyatsiyada sinab topgan javobingizni kiriting..."
              className="flex-1 min-w-0 h-10 px-3.5 rounded-xl bg-white border border-[#CBD5E1] focus:border-[#2563EB] focus:outline-none text-xs sm:text-[13.5px] font-semibold text-[#0F172A] placeholder:text-[#94A3B8]"
            />
            <button
              type="submit"
              disabled={!answerDraft.trim()}
              className="h-10 px-4 rounded-xl bg-[#22C55E] hover:bg-[#16A34A] border-b-[3px] border-[#15803D] active:border-b-0 active:translate-y-[2px] disabled:opacity-40 text-white font-extrabold text-xs inline-flex items-center gap-1.5 shrink-0 cursor-pointer transition-all"
            >
              <Send className="w-3.5 h-3.5" />
              <span>Tekshirish</span>
            </button>
          </form>

          {feedbackBanner && (
            <div
              className={`rounded-xl px-3.5 py-2.5 text-xs font-semibold leading-relaxed border ${
                feedbackBanner.mood === 'celebrate'
                  ? 'bg-[#DCFCE7] border-[#86EFAC] text-[#15803D]'
                  : feedbackBanner.mood === 'angry'
                    ? 'bg-[#FFF1F2] border-[#FECDD3] text-[#BE123C]'
                    : 'bg-[#FFFBEB] border-[#FDE68A] text-[#B45309]'
              }`}
            >
              <InlineMathText text={feedbackBanner.text} mathTone="cyan" />
            </div>
          )}
        </div>
      )}

      {/* FINAL GRADE CARD (`Yakuniy Baho` — 0..100 Score + Celebrate Mirvik) */}
      {progress.completed && (
        <div className="rounded-2xl bg-gradient-to-br from-[#F0FDF4] via-white to-[#EFF6FF] border-2 border-[#86EFAC] p-4 sm:p-5 flex flex-col sm:flex-row items-center justify-between gap-4">
          <div className="flex items-center gap-3.5">
            <div className="shrink-0 rounded-full bg-white p-1.5 border border-[#BBF7D0] shadow-sm">
              <MirvikMascot
                mood="celebrate"
                reactionNonce={celebrateNonce}
                isSpeaking={isSpeaking}
                mouthLevel={mouthLevel}
                size={76}
              />
            </div>

            <div className="flex flex-col gap-1">
              <div className="inline-flex items-center gap-1.5 text-xs font-extrabold uppercase tracking-wider text-[#15803D]">
                <Sparkles className="w-3.5 h-3.5" />
                <span>Yakuniy Baho Kartochkasi</span>
              </div>
              <p className="text-xs sm:text-[13.5px] font-bold text-[#0F172A] leading-relaxed">
                {progress.summaryUz}
              </p>
              <div className="flex flex-wrap items-center gap-2 pt-1 text-[11.5px] font-bold">
                <span className="px-2.5 py-0.5 rounded-lg bg-[#DCFCE7] text-[#166534]">
                  To‘g‘ri yechimlar: {questions.length}/{questions.length}
                </span>
                <span className="px-2.5 py-0.5 rounded-lg bg-[#FEF3C7] text-[#92400E]">
                  Xato urinishlar: {progress.wrongAttempts}
                </span>
              </div>
            </div>
          </div>

          <div className="shrink-0 px-5 py-3 rounded-2xl bg-white border border-[#86EFAC] shadow-xs flex flex-col items-center justify-center min-w-[118px]">
            <div className="inline-flex items-center gap-1 text-[11px] font-extrabold text-[#16A34A] uppercase">
              <Award className="w-3.5 h-3.5" />
              <span>Ball</span>
            </div>
            <div className="font-display text-2xl sm:text-3xl font-extrabold text-[#0F172A]">
              {progress.score}
              <span className="text-sm font-bold text-[#64748B]">/100</span>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
