import type {
  ChatMessage,
  ExamQuestion,
  MirvikMood,
  MirvikStreamEvent,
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

function parseNdjsonEventSafe(rawLine: string): MirvikStreamEvent | null {
  const trimmed = rawLine.trim();
  if (!trimmed || !trimmed.startsWith('{')) return null;

  let obj: Record<string, unknown>;
  try {
    obj = JSON.parse(trimmed) as Record<string, unknown>;
  } catch {
    return null;
  }

  const rawType = String(obj.type || '').toLowerCase();

  if (rawType === 'hook') {
    const text = String(obj.text || '').trim();
    if (!text) return null;
    const rawMood = String(obj.mood || 'eureka').toLowerCase() as MirvikMood;
    const mood: MirvikMood = VALID_MOODS.includes(rawMood) ? rawMood : 'eureka';

    return {
      type: 'hook',
      mood,
      text,
      speech: String(obj.speech || text).trim(),
      transcript:
        typeof obj.transcript === 'string' && obj.transcript.trim()
          ? obj.transcript.trim()
          : undefined,
    };
  }

  if (rawType === 'sandbox') {
    const html = String(obj.html || '').trim();
    if (!html) return null;
    return {
      type: 'sandbox',
      title: String(obj.title || 'Interaktiv simulyatsiya').trim(),
      html,
    };
  }

  if (rawType === 'exam') {
    const rawQs = Array.isArray(obj.questions) ? obj.questions : [];
    const questions: ExamQuestion[] = [];

    for (let i = 0; i < rawQs.length; i++) {
      const q = rawQs[i];
      if (!q || typeof q !== 'object') continue;
      const rec = q as Record<string, unknown>;
      const id =
        typeof rec.id === 'string' && rec.id.trim() ? rec.id.trim() : `q-${i + 1}`;
      const prompt = String(rec.prompt || `${i + 1}-savolni yeching.`).trim();
      const answer = String(rec.answer ?? rec.expected_answer ?? '0').trim();
      const accepted = Array.isArray(rec.accepted_answers)
        ? rec.accepted_answers.map((v) => String(v).trim()).filter(Boolean)
        : [answer];
      const hint = String(
        rec.hint || 'Yuqoridagi simulyatsiyada slayder va ko‘rsatkichlarni sinab ko‘ring!'
      ).trim();

      questions.push({
        id,
        prompt,
        answer,
        accepted_answers: accepted.length > 0 ? accepted : [answer],
        hint,
      });
    }

    if (questions.length === 0) return null;
    return { type: 'exam', questions };
  }

  return null;
}

/**
 * Streams 3-stage NDJSON (`hook` -> `sandbox` -> `exam`) from `/api/chat`
 * with strict per-line `try/catch` fault isolation.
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
        messages: params.messages.slice(-4).map((m) => ({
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
  let emittedCount = 0;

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

        try {
          const ev = parseNdjsonEventSafe(rawLine);
          if (ev) {
            emittedCount += 1;
            params.onEvent(ev);
          }
        } catch {
          // Safely skip malformed line
        }
      }
    }

    if (buffer.trim()) {
      try {
        const ev = parseNdjsonEventSafe(buffer);
        if (ev) {
          emittedCount += 1;
          params.onEvent(ev);
        }
      } catch {
        // Safely skip trailing broken line
      }
    }
  } catch (err: unknown) {
    if (params.signal?.aborted) return;
    if (emittedCount === 0) {
      throw new MirvikApiError(
        'Oqim uzilib qoldi. Iltimos, qayta urinib ko‘ring.',
        err instanceof Error ? err.message : 'Stream read interrupted'
      );
    }
  }
}

/**
 * 1-time Auto-Fix call when `<iframe sandbox="allow-scripts">` reports a JS runtime error.
 */
export async function requestSandboxAutoFix(params: {
  html: string;
  error: string;
  topicPrompt: string;
}): Promise<string | null> {
  try {
    const resp = await fetch('/api/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        mode: 'fix_code',
        html: params.html,
        error: params.error,
        topicPrompt: params.topicPrompt,
      }),
    });
    if (!resp.ok) return null;
    const data = (await resp.json()) as { ok?: boolean; html?: string };
    return data.ok && typeof data.html === 'string' && data.html.includes('<html')
      ? data.html
      : null;
  } catch {
    return null;
  }
}
