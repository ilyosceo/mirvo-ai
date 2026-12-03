import type {
  ChatMessage,
  DrawPrimitiveKind,
  ExamMetricKind,
  ExamQuestion,
  MirvikMood,
  MirvikStreamEvent,
  SkillKind,
} from '../types/board';

export class MirvikApiError extends Error {
  studentMessage: string;
  devMessage: string;

  constructor(studentMessage: string, devMessage?: string) {
    super(studentMessage);
    this.name = 'MirvikApiError';
    this.studentMessage = studentMessage;
    this.devMessage = devMessage || studentMessage;
  }
}

export interface StreamMirvikLessonParams {
  userText: string;
  audioBase64?: string;
  messages: ChatMessage[];
  signal?: AbortSignal;
  onEvent: (event: MirvikStreamEvent) => void;
}

const VALID_SKILLS: readonly SkillKind[] = [
  'graph',
  'number_line',
  'geometry',
  'motion',
  'algebra',
];

const VALID_MOODS: readonly MirvikMood[] = [
  'friendly',
  'angry',
  'teasing',
  'thinking',
  'celebrate',
  'deadpan',
  'shocked',
  'eureka',
  'sleepy',
  'teacher',
  'calm',
];

const VALID_PRIMITIVES: readonly DrawPrimitiveKind[] = [
  'curve',
  'movable_point',
  'tangent',
  'area',
  'number_line',
  'vector',
  'triangle',
  'note_card',
];

const VALID_METRICS: readonly ExamMetricKind[] = [
  'x',
  'y',
  'slope',
  'area',
  'number',
  'hypotenuse',
  'leg_a',
  'leg_b',
  'vec_sum_x',
  'vec_sum_y',
  'angle_deg',
];

function clampNum(v: unknown, min: number, max: number, fallback: number): number {
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

function parseNdjsonEventSafe(rawLine: string, fallbackIdx: number): MirvikStreamEvent | null {
  const trimmed = rawLine.trim();
  if (!trimmed || !trimmed.startsWith('{')) return null;

  let obj: Record<string, unknown>;
  try {
    obj = JSON.parse(trimmed) as Record<string, unknown>;
  } catch {
    // Safely skip corrupted/incomplete NDJSON line without crashing stream
    return null;
  }

  const rawType = String(obj.type || '').toLowerCase();

  if (rawType === 'hook') {
    const text = String(obj.text || '').trim();
    if (!text) return null;
    const rawMood = String(obj.mood || 'eureka').toLowerCase() as MirvikMood;
    const mood: MirvikMood = VALID_MOODS.includes(rawMood) ? rawMood : 'eureka';
    const rawSkill = String(obj.skill || 'graph').toLowerCase() as SkillKind;
    const skill: SkillKind = VALID_SKILLS.includes(rawSkill) ? rawSkill : 'graph';

    return {
      type: 'hook',
      skill,
      mood,
      text,
      speech: String(obj.speech || text).trim(),
      transcript:
        typeof obj.transcript === 'string' && obj.transcript.trim()
          ? obj.transcript.trim()
          : undefined,
    };
  }

  if (rawType === 'draw') {
    const rawPrim = String(obj.primitive || 'note_card').toLowerCase() as DrawPrimitiveKind;
    const primitive: DrawPrimitiveKind = VALID_PRIMITIVES.includes(rawPrim)
      ? rawPrim
      : 'note_card';
    const rawFocus = Array.isArray(obj.focus) ? obj.focus : [0, 0];
    const focus: [number, number] = [
      clampNum(rawFocus[0], -6, 6, 0),
      clampNum(rawFocus[1], -4, 4, 0),
    ];
    const params =
      obj.params && typeof obj.params === 'object' && !Array.isArray(obj.params)
        ? (obj.params as Record<string, unknown>)
        : {};
    const narration = String(obj.narration || '').trim();

    return {
      type: 'draw',
      id:
        typeof obj.id === 'string' && obj.id.trim()
          ? obj.id.trim()
          : `draw-${fallbackIdx}`,
      primitive,
      params,
      focus,
      narration,
      speech: String(obj.speech || narration).trim(),
    };
  }

  if (rawType === 'exam') {
    const rawQs = Array.isArray(obj.questions) ? obj.questions : [];
    const questions: ExamQuestion[] = [];

    for (let i = 0; i < rawQs.length; i++) {
      const q = rawQs[i];
      if (!q || typeof q !== 'object') continue;
      const rec = q as Record<string, unknown>;
      const kind = String(rec.kind || '').toLowerCase();
      const id =
        typeof rec.id === 'string' && rec.id.trim() ? rec.id.trim() : `q-${i + 1}`;
      const prompt = String(rec.prompt || `${i + 1}-topshiriqni bajaring.`).trim();
      const hint = String(
        rec.hint || 'Doskadagi chizma va sonlarga qarab yana bir urinib ko‘ring!'
      ).trim();

      if (kind === 'board_task') {
        const rawTarget =
          rec.target && typeof rec.target === 'object'
            ? (rec.target as Record<string, unknown>)
            : {};
        const rawMetric = String(rawTarget.metric || 'x').toLowerCase() as ExamMetricKind;
        const metric: ExamMetricKind = VALID_METRICS.includes(rawMetric) ? rawMetric : 'x';
        const expected = clampNum(rawTarget.expected, -500, 500, 0);
        const tolerance = clampNum(
          rawTarget.tolerance,
          0.05,
          25,
          metric === 'angle_deg' ? 6 : 0.28
        );
        questions.push({
          id,
          kind: 'board_task',
          prompt,
          target: { metric, expected, tolerance },
          hint,
        });
      } else {
        const expectedAnswer = String(rec.expected_answer ?? '0').trim();
        const accepted = Array.isArray(rec.accepted_answers)
          ? rec.accepted_answers.map((v) => String(v).trim()).filter(Boolean)
          : [expectedAnswer];
        questions.push({
          id,
          kind: 'short_answer',
          prompt,
          expected_answer: expectedAnswer,
          accepted_answers: accepted.length > 0 ? accepted : [expectedAnswer],
          hint,
        });
      }
    }

    if (questions.length === 0) return null;
    return { type: 'exam', questions };
  }

  return null;
}

/**
 * Streams progressive NDJSON (`hook` -> `draw`... -> `exam`) from `/api/chat`
 * with strict per-line `try/catch` fault isolation so broken chunks or interrupted streams never crash UI.
 */
export async function streamMirvikLessonTurn(params: StreamMirvikLessonParams): Promise<void> {
  let response: Response;
  try {
    response = await fetch('/api/chat', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        userText: params.userText,
        audioBase64: params.audioBase64 || undefined,
        messages: params.messages.slice(-6).map((m) => ({
          role: m.role,
          content: m.content,
        })),
      }),
      signal: params.signal,
    });
  } catch (err: unknown) {
    if (params.signal?.aborted) return;
    throw new MirvikApiError(
      'Internet yoki server bilan aloqa uzildi. Iltimos, qayta urinib ko‘ring.',
      err instanceof Error ? err.message : 'Network error calling /api/chat'
    );
  }

  if (!response.ok) {
    let data: Record<string, unknown> | null = null;
    try {
      data = (await response.json()) as Record<string, unknown>;
    } catch {
      data = null;
    }
    const studentMsg =
      typeof data?.studentMessage === 'string' && data.studentMessage.trim()
        ? data.studentMessage.trim()
        : 'Mirvik ustozi hozircha javob bera olmadi. Birozdan so‘ng qayta urinib ko‘ring.';
    const devMsg =
      typeof data?.devMessage === 'string' && data.devMessage.trim()
        ? data.devMessage.trim()
        : `POST /api/chat HTTP ${response.status}`;
    throw new MirvikApiError(studentMsg, devMsg);
  }

  if (!response.body) {
    throw new MirvikApiError(
      'Mirvik oqimi bo‘sh keldi. Qayta urinib ko‘ring.',
      'Missing ReadableStream body in /api/chat'
    );
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder('utf-8');
  let buffer = '';
  let lineCounter = 0;

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });

      let nl = buffer.indexOf('\n');
      while (nl !== -1) {
        const rawLine = buffer.slice(0, nl);
        buffer = buffer.slice(nl + 1);
        nl = buffer.indexOf('\n');

        lineCounter += 1;
        try {
          const ev = parseNdjsonEventSafe(rawLine, lineCounter);
          if (ev) {
            params.onEvent(ev);
          }
        } catch {
          // Safely ignore any unexpected callback/line error
        }
      }
    }

    if (buffer.trim()) {
      lineCounter += 1;
      try {
        const ev = parseNdjsonEventSafe(buffer, lineCounter);
        if (ev) {
          params.onEvent(ev);
        }
      } catch {
        // Safely ignore trailing malformed fragment
      }
    }
  } catch (err: unknown) {
    if (params.signal?.aborted) return;
    // If stream broke before ANY event arrived, surface error; if partial lesson arrived, keep what rendered!
    if (lineCounter === 0) {
      throw new MirvikApiError(
        'Oqim uzilib qoldi. Iltimos, qayta urinib ko‘ring.',
        err instanceof Error ? err.message : 'Stream read interrupted'
      );
    }
  }
}
