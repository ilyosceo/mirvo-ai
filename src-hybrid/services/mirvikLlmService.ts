import {
  DEFAULT_BOARD_CONFIG,
  type BoardChoreoAction,
  type ChatMessage,
  type MirvikBoardUpdatePayload,
  type MirvikLlmTurnResult,
  type MirvikMood,
  type StudentBoardSnapshot,
} from '../types/board';
import { compileMathExpression } from '../utils/mathEngine';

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

export interface RequestMirvikTurnParams {
  userText: string;
  audioBase64?: string;
  isCheckAction?: boolean;
  messages: ChatMessage[];
  boardState: StudentBoardSnapshot;
  currentChallenge: string;
}

/**
 * Calls the secure backend proxy `/api/chat` (`qwen3.8-omni-flash`, multimodal text + WAV audio).
 */
export async function requestMirvikLlmTurn(
  params: RequestMirvikTurnParams
): Promise<MirvikLlmTurnResult> {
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
        isCheckAction: Boolean(params.isCheckAction),
        messages: params.messages.slice(-8).map((m) => ({
          role: m.role,
          content: m.content,
        })),
        boardState: params.boardState,
        currentChallenge: params.currentChallenge,
      }),
    });
  } catch (err: unknown) {
    throw new MirvikApiError(
      'Internet yoki server bilan aloqa uzildi. Iltimos, qayta urinib ko‘ring.',
      err instanceof Error ? err.message : 'Network error calling /api/chat'
    );
  }

  let data: Record<string, unknown> | null = null;
  try {
    data = (await response.json()) as Record<string, unknown>;
  } catch {
    data = null;
  }

  if (!response.ok || !data || data.error) {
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

  const display_text = String(data.display_text || '').trim();
  const speech = String(data.speech || '').trim();
  if (!display_text) {
    throw new MirvikApiError(
      'Mirvik javobi bo‘sh keldi. Qayta urinib ko‘ring.',
      'Missing display_text in /api/chat response'
    );
  }

  const transcript =
    typeof data.transcript === 'string' && data.transcript.trim()
      ? data.transcript.trim()
      : undefined;

  const validMoods: MirvikMood[] = [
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
  const rawMood = String(data.mood || 'friendly').toLowerCase() as MirvikMood;
  const mood: MirvikMood = validMoods.includes(rawMood) ? rawMood : 'friendly';

  const rawDelta = Number(data.patience_delta);
  const patience_delta = Number.isFinite(rawDelta)
    ? Math.max(-35, Math.min(35, Math.round(rawDelta)))
    : 0;

  const rawBu =
    data.board_update && typeof data.board_update === 'object'
      ? (data.board_update as Record<string, unknown>)
      : {};

  const should_update = Boolean(rawBu.should_update === true);
  const candidateFn =
    typeof rawBu.fn === 'string' && rawBu.fn.trim()
      ? rawBu.fn.trim()
      : params.boardState.fn;
  const fnProbe = compileMathExpression(candidateFn);
  const safeFn = fnProbe.ok ? fnProbe.normalizedExpr : params.boardState.fn;

  const rawMode = String(rawBu.mode || 'derivative');
  const safeMode: MirvikBoardUpdatePayload['mode'] =
    rawMode === 'integral' || rawMode === 'hybrid' || rawMode === 'derivative'
      ? rawMode
      : 'derivative';

  const safeX = Number.isFinite(Number(rawBu.x))
    ? Math.max(-4.8, Math.min(4.8, Number(rawBu.x)))
    : params.boardState.x;

  let safeBounds: [number, number] = [...DEFAULT_BOARD_CONFIG.bounds];
  if (Array.isArray(rawBu.bounds) && rawBu.bounds.length === 2) {
    const b0 = Number(rawBu.bounds[0]);
    const b1 = Number(rawBu.bounds[1]);
    if (Number.isFinite(b0) && Number.isFinite(b1)) {
      safeBounds = [Math.max(-4.8, Math.min(4.8, b0)), Math.max(-4.8, Math.min(4.8, b1))];
    }
  }

  const rawLayers =
    rawBu.layers && typeof rawBu.layers === 'object'
      ? (rawBu.layers as Record<string, unknown>)
      : {};

  const safeLayers = {
    derivative:
      typeof rawLayers.derivative === 'boolean'
        ? rawLayers.derivative
        : safeMode === 'hybrid',
    tangent:
      typeof rawLayers.tangent === 'boolean'
        ? rawLayers.tangent
        : safeMode !== 'integral',
    integral:
      typeof rawLayers.integral === 'boolean'
        ? rawLayers.integral
        : safeMode === 'integral' || safeMode === 'hybrid',
    riemann:
      typeof rawLayers.riemann === 'boolean' ? rawLayers.riemann : false,
    riemannN: Number.isFinite(Number(rawLayers.riemannN))
      ? Math.max(4, Math.min(60, Math.round(Number(rawLayers.riemannN))))
      : 20,
  };

  const challenge =
    typeof rawBu.challenge === 'string' && rawBu.challenge.trim()
      ? rawBu.challenge.trim()
      : params.currentChallenge;

  const rawActions = Array.isArray(data.actions) ? data.actions : [];
  const actions: BoardChoreoAction[] = rawActions
    .slice(0, 5)
    .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
    .map((item) => {
      const actionMoodRaw = String(item.mood || '').toLowerCase() as MirvikMood;
      return {
        delay: Math.max(0, Math.min(12, Number(item.delay) || 0)),
        move_x: Number.isFinite(Number(item.move_x))
          ? Math.max(-4.8, Math.min(4.8, Number(item.move_x)))
          : undefined,
        move_b: Number.isFinite(Number(item.move_b))
          ? Math.max(-4.8, Math.min(4.8, Number(item.move_b)))
          : undefined,
        move_a: Number.isFinite(Number(item.move_a))
          ? Math.max(-4.8, Math.min(4.8, Number(item.move_a)))
          : undefined,
        mood: validMoods.includes(actionMoodRaw) ? actionMoodRaw : undefined,
      };
    });

  return {
    transcript,
    speech,
    display_text,
    mood,
    patience_delta,
    board_update: {
      should_update,
      fn: safeFn,
      mode: safeMode,
      x: safeX,
      bounds: safeBounds,
      layers: safeLayers,
      challenge,
    },
    actions,
  };
}
