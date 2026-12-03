import {
  DEFAULT_BOARD_CONFIG,
  type BoardChoreoAction,
  type ChalkboardStep,
  type ChatMessage,
  type FunctionPlotItem,
  type MirvikBoardUpdatePayload,
  type MirvikLlmTurnResult,
  type MirvikMood,
  type SceneType,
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

const VALID_SCENE_TYPES: readonly SceneType[] = [
  'pythagoras',
  'unit_circle',
  'vectors',
  'functions',
  'derivative',
  'integral',
  'chalkboard',
];

const FUNCTION_PALETTE = ['#2563EB', '#EA580C', '#7C3AED'] as const;

function clampNum(v: unknown, min: number, max: number, fallback: number): number {
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

/**
 * Calls `/api/chat` and validates all 7 `scene_type` payloads cleanly.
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

  const rawScene = String(rawBu.scene_type || '').toLowerCase() as SceneType;
  const rawMode = String(rawBu.mode || 'derivative');
  const safeScene: SceneType = VALID_SCENE_TYPES.includes(rawScene)
    ? rawScene
    : rawMode === 'integral'
      ? 'integral'
      : rawMode === 'derivative'
        ? 'derivative'
        : params.boardState.scene_type || 'functions';

  const safeMode: MirvikBoardUpdatePayload['mode'] =
    safeScene === 'integral' ? 'integral' : safeScene === 'derivative' ? 'derivative' : 'hybrid';

  const fallbackFn = params.boardState.fn || 'sin(x)';
  const candidateFn =
    typeof rawBu.fn === 'string' && rawBu.fn.trim() ? rawBu.fn.trim() : fallbackFn;
  const fnProbe = compileMathExpression(candidateFn);
  const safeFn = fnProbe.ok ? fnProbe.normalizedExpr : fallbackFn;

  const safeX = clampNum(rawBu.x, -4.8, 4.8, params.boardState.x ?? 1.0);

  let safeBounds: [number, number] = [...DEFAULT_BOARD_CONFIG.bounds];
  if (Array.isArray(rawBu.bounds) && rawBu.bounds.length === 2) {
    safeBounds = [
      clampNum(rawBu.bounds[0], -4.8, 4.8, 0),
      clampNum(rawBu.bounds[1], -4.8, 4.8, 3.14),
    ];
  }

  // 1. Pythagoras payload
  const rawPyth =
    rawBu.pythagoras && typeof rawBu.pythagoras === 'object'
      ? (rawBu.pythagoras as Record<string, unknown>)
      : {};
  const pythagoras = {
    a: clampNum(rawPyth.a ?? rawBu.a, 1.0, 6.2, 3.0),
    b: clampNum(rawPyth.b ?? rawBu.b, 1.0, 5.0, 4.0),
  };

  // 2. Unit circle payload
  const theta_deg = clampNum(rawBu.theta_deg ?? rawBu.deg, -360, 360, 45);

  // 3. Vectors payload
  const rawVec =
    rawBu.vectors && typeof rawBu.vectors === 'object'
      ? (rawBu.vectors as Record<string, unknown>)
      : {};
  const parseVec2 = (val: unknown, fb: [number, number]): [number, number] => {
    if (Array.isArray(val) && val.length >= 2) {
      return [clampNum(val[0], -4.5, 4.5, fb[0]), clampNum(val[1], -3.2, 3.2, fb[1])];
    }
    return fb;
  };
  const vectors = {
    v1: parseVec2(rawVec.v1 ?? rawBu.v1, [2.5, 1.0]),
    v2: parseVec2(rawVec.v2 ?? rawBu.v2, [1.0, 2.2]),
  };

  // 4. Multi-function plot payload (1 to 3 functions)
  const rawFunctions = Array.isArray(rawBu.functions) ? rawBu.functions : [];
  const functions: FunctionPlotItem[] = [];
  for (let i = 0; i < Math.min(3, rawFunctions.length); i++) {
    const item = rawFunctions[i];
    const exprStr =
      typeof item === 'string'
        ? item.trim()
        : item && typeof item === 'object' && typeof (item as { fn?: unknown }).fn === 'string'
          ? String((item as { fn: string }).fn).trim()
          : '';
    if (!exprStr) continue;
    const probe = compileMathExpression(exprStr);
    if (!probe.ok) continue;
    const customColor =
      item && typeof item === 'object' && typeof (item as { color?: unknown }).color === 'string'
        ? String((item as { color: string }).color).trim()
        : '';
    functions.push({
      fn: probe.normalizedExpr,
      color: /^#[0-9a-fA-F]{3,8}$/.test(customColor)
        ? customColor
        : FUNCTION_PALETTE[functions.length % FUNCTION_PALETTE.length],
    });
  }
  if (functions.length === 0) {
    functions.push({ fn: safeFn, color: FUNCTION_PALETTE[0] });
  }

  // 5. Chalkboard steps payload
  const rawSteps = Array.isArray(rawBu.steps) ? rawBu.steps : [];
  const steps: ChalkboardStep[] = rawSteps
    .slice(0, 6)
    .filter((s): s is Record<string, unknown> => Boolean(s && typeof s === 'object'))
    .map((s, idx) => ({
      title:
        typeof s.title === 'string' && s.title.trim()
          ? s.title.trim()
          : `${idx + 1}-qadam`,
      formula: typeof s.formula === 'string' && s.formula.trim() ? s.formula.trim() : undefined,
      note: typeof s.note === 'string' && s.note.trim() ? s.note.trim() : undefined,
    }));

  const rawLayers =
    rawBu.layers && typeof rawBu.layers === 'object'
      ? (rawBu.layers as Record<string, unknown>)
      : {};

  const safeLayers = {
    derivative:
      safeScene === 'derivative' && typeof rawLayers.derivative === 'boolean'
        ? rawLayers.derivative
        : false,
    tangent: safeScene === 'derivative',
    integral: safeScene === 'integral',
    riemann:
      safeScene === 'integral' && typeof rawLayers.riemann === 'boolean'
        ? rawLayers.riemann
        : false,
    riemannN: clampNum(rawLayers.riemannN, 4, 60, 16),
  };

  // IMPORTANT: On `should_update === true` (new topic/scene), NEVER carry over stale parabola challenges!
  // If `challenge` is empty or scene is `chalkboard`, keep `""` so "Tekshirish" bar stays hidden!
  const rawChallenge = typeof rawBu.challenge === 'string' ? rawBu.challenge.trim() : '';
  const challenge = should_update
    ? safeScene === 'chalkboard'
      ? ''
      : rawChallenge
    : rawChallenge || params.currentChallenge;

  const rawActions = Array.isArray(data.actions) ? data.actions : [];
  const actions: BoardChoreoAction[] = rawActions
    .slice(0, 5)
    .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
    .map((item) => {
      const actionMoodRaw = String(item.mood || '').toLowerCase() as MirvikMood;
      return {
        delay: clampNum(item.delay, 0, 12, 0),
        move_x: Number.isFinite(Number(item.move_x))
          ? clampNum(item.move_x, -4.8, 4.8, 0)
          : undefined,
        move_b: Number.isFinite(Number(item.move_b))
          ? clampNum(item.move_b, -4.8, 6.2, 0)
          : undefined,
        move_a: Number.isFinite(Number(item.move_a))
          ? clampNum(item.move_a, -4.8, 6.2, 0)
          : undefined,
        move_deg: Number.isFinite(Number(item.move_deg))
          ? clampNum(item.move_deg, -360, 360, 45)
          : undefined,
        move_v2: Array.isArray(item.move_v2) && item.move_v2.length >= 2
          ? [clampNum(item.move_v2[0], -4.5, 4.5, 1), clampNum(item.move_v2[1], -3.2, 3.2, 2)]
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
      scene_type: safeScene,
      fn: safeFn,
      mode: safeMode,
      x: safeX,
      bounds: safeBounds,
      layers: safeLayers,
      pythagoras,
      theta_deg,
      vectors,
      functions,
      steps,
      challenge,
    },
    actions,
  };
}
