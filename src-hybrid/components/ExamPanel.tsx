import React, { useState } from 'react';
import {
  Award,
  CheckCircle2,
  HelpCircle,
  Send,
  SlidersHorizontal,
  Sparkles,
  Target,
} from 'lucide-react';
import type {
  ExamMetricKind,
  ExamProgressState,
  ExamQuestion,
  MirvikMood,
  SessionBoardMetrics,
} from '../types/board';
import { InlineMathText } from './Latex';
import { MirvikMascot } from './MirvikMascot';

export interface ExamPanelProps {
  questions: ExamQuestion[];
  progress: ExamProgressState;
  metricsRef: React.MutableRefObject<SessionBoardMetrics>;
  isSpeaking: boolean;
  mouthLevel: number;
  onProgressChange: (next: ExamProgressState) => void;
  onMirvikFeedback: (mood: MirvikMood, hintOrPraiseUz: string, isCorrect: boolean, isExamDone?: boolean) => void;
}

const METRIC_LABELS_UZ: Record<ExamMetricKind, string> = {
  x: 'x koordinatasi',
  y: 'y qiymati',
  slope: 'qiyalik',
  area: 'bo‘yalgan yuza',
  number: 'son o‘qidagi M nuqta',
  hypotenuse: 'gipotenuza c',
  leg_a: 'a katet',
  leg_b: 'b katet',
  vec_sum_x: 'yig‘indi vektor x',
  vec_sum_y: 'yig‘indi vektor y',
  angle_deg: 'burchak θ (°)',
};

function parseFlexibleNumber(raw: string): number | null {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/^(?:[a-z]\s*=\s*)/i, '')
    .replace(/^minus\s+/, '-')
    .replace(/^plyus\s+/, '+')
    .replace(/,/g, '.')
    .replace(/°|%|ta\b|soat\b|sm\b|m\b/gi, '')
    .trim();

  if (!cleaned) return null;

  // Support fractions like `-3/4` or `1/2`
  const fracMatch = cleaned.match(/^([+-]?\d+(?:\.\d+)?)\s*\/\s*([+-]?\d+(?:\.\d+)?)$/);
  if (fracMatch) {
    const num = Number(fracMatch[1]);
    const den = Number(fracMatch[2]);
    if (Number.isFinite(num) && Number.isFinite(den) && Math.abs(den) > 1e-9) {
      return num / den;
    }
  }

  const n = Number(cleaned);
  return Number.isFinite(n) ? n : null;
}

function normalizeAnswerText(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/^(?:[a-z]\s*=\s*)/i, '')
    .replace(/[‘’ʻ`]/g, "'")
    .replace(/\s+/g, ' ');
}

function isShortAnswerCorrect(
  studentInput: string,
  expected: string,
  acceptedList: string[]
): boolean {
  const normUser = normalizeAnswerText(studentInput);
  if (!normUser) return false;

  const candidates = [expected, ...acceptedList].filter(Boolean);
  for (const cand of candidates) {
    if (normalizeAnswerText(cand) === normUser) {
      return true;
    }
  }

  const userNum = parseFlexibleNumber(studentInput);
  if (userNum !== null) {
    for (const cand of candidates) {
      const candNum = parseFlexibleNumber(cand);
      if (candNum !== null && Math.abs(userNum - candNum) <= 0.03) {
        return true;
      }
    }
  }

  return false;
}

function isBoardMetricMatch(
  metric: ExamMetricKind,
  actual: number,
  expected: number,
  tolerance: number
): { ok: boolean; directionUz: string } {
  if (metric === 'angle_deg') {
    const normA = ((actual % 360) + 360) % 360;
    const normE = ((expected % 360) + 360) % 360;
    const diff = Math.min(Math.abs(normA - normE), 360 - Math.abs(normA - normE));
    return {
      ok: diff <= tolerance,
      directionUz: normA < normE ? 'burchakni kattaroq qilib ko‘r' : 'burchakni kichikroq qilib ko‘r',
    };
  }

  const diff = Math.abs(actual - expected);
  return {
    ok: diff <= tolerance,
    directionUz:
      actual < expected
        ? 'qiymatni sal kattalashtirib (o‘ngga/tepaga) ko‘r'
        : 'qiymatni sal kichraytirib (chapga/pastga) ko‘r',
  };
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
      ? 'Qoyilmaqom! Doskadagi amaliy topshiriqni ham, hisoblash savollarini ham bir zarbada yorib tashlading!'
      : score >= 72
        ? 'Juda yaxshi natija! Kichik ikkilanishlardan so‘ng qonuniyatni o‘z kuching bilan topding!'
        : 'Oxirigacha taslim bo‘lmasdan barcha topshiriqlarni yechding — endi bu mavzu esingdan chiqmaydi!';

  return { score, summaryUz };
}

export const ExamPanel: React.FC<ExamPanelProps> = ({
  questions,
  progress,
  metricsRef,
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

  const advanceOrFinish = (
    questionId: string,
    nextAttemptsMap: Record<string, number>,
    nextWrongs: number
  ) => {
    const nextSolved = progress.solvedIds.includes(questionId)
      ? progress.solvedIds
      : [...progress.solvedIds, questionId];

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
        wrongAttempts: nextWrongs,
        completed: true,
        score,
        summaryUz,
      });
      onMirvikFeedback('celebrate', summaryUz, true, true);
    } else {
      setFeedbackBanner({
        mood: 'celebrate',
        text: 'To‘ppa-to‘g‘ri! Endi keyingi topshiriqqa o‘tamiz!',
      });
      onProgressChange({
        ...progress,
        currentIndex: nextIdx,
        solvedIds: nextSolved,
        attemptsByQuestion: nextAttemptsMap,
        wrongAttempts: nextWrongs,
      });
      onMirvikFeedback('eureka', 'Barakalla, topding! Endi keyingi savolga qara!', true, false);
    }
  };

  const handleCheckBoardTask = () => {
    if (!activeQuestion || activeQuestion.kind !== 'board_task') return;
    const { metric, expected, tolerance } = activeQuestion.target;
    const actual = Number(metricsRef.current[metric] ?? 0);

    const prevTries = progress.attemptsByQuestion[activeQuestion.id] || 0;
    const nextAttemptsMap = {
      ...progress.attemptsByQuestion,
      [activeQuestion.id]: prevTries + 1,
    };

    const check = isBoardMetricMatch(metric, actual, expected, tolerance);
    if (check.ok) {
      advanceOrFinish(activeQuestion.id, nextAttemptsMap, progress.wrongAttempts);
      return;
    }

    const nextWrongs = progress.wrongAttempts + 1;
    const failMood: 'teasing' | 'angry' = prevTries >= 1 ? 'angry' : 'teasing';
    const hintMsg = `Hozir ${METRIC_LABELS_UZ[metric]} = ${actual.toFixed(2)} — ${check.directionUz}. Maslahat: ${activeQuestion.hint}`;

    setFeedbackBanner({ mood: failMood, text: hintMsg });
    onProgressChange({
      ...progress,
      attemptsByQuestion: nextAttemptsMap,
      wrongAttempts: nextWrongs,
    });
    onMirvikFeedback(failMood, activeQuestion.hint, false, false);
  };

  const handleShortAnswerSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeQuestion || activeQuestion.kind !== 'short_answer') return;
    const trimmed = answerDraft.trim();
    if (!trimmed) return;

    const prevTries = progress.attemptsByQuestion[activeQuestion.id] || 0;
    const nextAttemptsMap = {
      ...progress.attemptsByQuestion,
      [activeQuestion.id]: prevTries + 1,
    };

    if (
      isShortAnswerCorrect(
        trimmed,
        activeQuestion.expected_answer,
        activeQuestion.accepted_answers
      )
    ) {
      setAnswerDraft('');
      advanceOrFinish(activeQuestion.id, nextAttemptsMap, progress.wrongAttempts);
      return;
    }

    const nextWrongs = progress.wrongAttempts + 1;
    const failMood: 'teasing' | 'angry' = prevTries >= 1 ? 'angry' : 'teasing';
    const socraticHint =
      prevTries === 0
        ? `Yaxshi urinish, lekin «${trimmed}» emas! O‘ylab ko‘r: ${activeQuestion.hint}`
        : `Shoshmasdan hisobla! Yo‘naltiruvchi ishora: ${activeQuestion.hint}`;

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
      {/* Header + Sequential Step Pills */}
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

      {/* Solved Questions History inside this Block */}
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

      {/* Active Question (`board_task` OR `short_answer`) */}
      {activeQuestion && (
        <div className="rounded-2xl bg-[#F8FAFC] border border-[#E2E8F0] p-3.5 sm:p-4 flex flex-col gap-3">
          <div className="flex items-start gap-2.5">
            <span className="mt-0.5 w-6 h-6 rounded-lg bg-white border border-[#CBD5E1] flex items-center justify-center shrink-0 text-[#2563EB]">
              {activeQuestion.kind === 'board_task' ? (
                <SlidersHorizontal className="w-3.5 h-3.5" />
              ) : (
                <HelpCircle className="w-3.5 h-3.5" />
              )}
            </span>
            <div className="text-xs sm:text-[14px] font-bold text-[#0F172A] leading-relaxed">
              <InlineMathText text={activeQuestion.prompt} mathTone="cyan" />
            </div>
          </div>

          {activeQuestion.kind === 'board_task' ? (
            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <span className="text-[11.5px] font-semibold text-[#64748B]">
                Yuqoridagi doskada nuqta/strelkani surib, tayyor bo‘lgach tekshiring (0 ms):
              </span>
              <button
                type="button"
                onClick={handleCheckBoardTask}
                className="h-9 px-4 rounded-xl bg-[#22C55E] hover:bg-[#16A34A] border-b-[3px] border-[#15803D] active:border-b-0 active:translate-y-[2px] text-white font-extrabold text-xs inline-flex items-center gap-1.5 cursor-pointer transition-all"
              >
                <CheckCircle2 className="w-4 h-4" />
                <span>Tekshirish</span>
              </button>
            </div>
          ) : (
            <form onSubmit={handleShortAnswerSubmit} className="flex items-center gap-2">
              <input
                type="text"
                value={answerDraft}
                onChange={(e) => setAnswerDraft(e.target.value)}
                placeholder="Qisqa javobingizni kiriting (masalan: 2 yoki -8)..."
                className="flex-1 min-w-0 h-9 px-3.5 rounded-xl bg-white border border-[#CBD5E1] focus:border-[#2563EB] focus:outline-none text-xs sm:text-[13.5px] font-semibold text-[#0F172A] placeholder:text-[#94A3B8]"
              />
              <button
                type="submit"
                disabled={!answerDraft.trim()}
                className="h-9 px-4 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] border-b-[3px] border-[#1E40AF] active:border-b-0 active:translate-y-[2px] disabled:opacity-40 text-white font-extrabold text-xs inline-flex items-center gap-1.5 shrink-0 cursor-pointer transition-all"
              >
                <Send className="w-3.5 h-3.5" />
                <span>Javob berish</span>
              </button>
            </form>
          )}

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

      {/* FINAL GRADE CARD (`Yakuniy Baho` — 0..100 Score + Celebrate Mirvik!) */}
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
