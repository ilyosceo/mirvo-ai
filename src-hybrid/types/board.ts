export type BoardMode = 'hybrid' | 'derivative' | 'integral' | 'json';

export type MirvikMood =
  | 'friendly'
  | 'angry'
  | 'teasing'
  | 'thinking'
  | 'celebrate'
  | 'deadpan'
  | 'shocked'
  | 'eureka'
  | 'sleepy'
  | 'teacher'
  | 'calm';

export const MIRVIK_TEN_MOODS: ReadonlyArray<Exclude<MirvikMood, 'calm'>> = [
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
];

export interface BoardLayersConfig {
  derivative: boolean;
  tangent: boolean;
  integral: boolean;
  riemann: boolean;
  riemannN: number;
}

/**
 * Universal 15-Line JSON Engine Schema
 */
export interface BoardConfig {
  engine: 'mafs_calculus';
  fn: string;
  mode: BoardMode;
  x: number;
  bounds: [number, number];
  layers: BoardLayersConfig;
}

export interface RiemannRect {
  x0: number;
  x1: number;
  xm: number;
  height: number;
  points: Array<[number, number]>;
}

export interface BoardTelemetry {
  fn: string;
  fnLatex: string;
  derivativeLatex: string;
  isSymbolicDerivative: boolean;
  mode: BoardMode;
  x: number;
  fx: number;
  dfx: number;
  tangentLatex: string;
  slopeStepDx: number;
  slopeStepDy: number;
  bounds: [number, number];
  integral: number;
  riemannSum: number;
  riemannN: number;
  riemannError: number;
  isNearExtremum: boolean;
}

/**
 * Live state snapshot stored in a `useRef` (zero App re-renders on drag) and sent to LLM on turn submit
 */
export interface StudentBoardSnapshot {
  fn: string;
  mode?: BoardMode;
  x: number;
  y: number;
  derivative: number;
  a?: number;
  b?: number;
  integral: number;
  isNearExtremum?: boolean;
  attempts: number;
  patience: number;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
}

export interface MirvikBoardUpdatePayload {
  should_update: boolean;
  fn: string;
  mode: 'derivative' | 'integral' | 'hybrid';
  x: number;
  bounds: [number, number];
  layers: BoardLayersConfig;
  challenge: string;
}

/**
 * Autonomous teaching step executed by Mirvik on the Mafs board while speaking
 */
export interface BoardChoreoAction {
  delay: number;
  move_x?: number;
  move_b?: number;
  move_a?: number;
  mood?: MirvikMood;
}

export interface MirvikLlmTurnResult {
  transcript?: string;
  speech: string;
  display_text: string;
  mood: MirvikMood;
  patience_delta: number;
  board_update: MirvikBoardUpdatePayload;
  actions: BoardChoreoAction[];
}

export interface FormulaPresetItem {
  label: string;
  fn: string;
  x: number;
  bounds: [number, number];
}

export const FORMULA_PRESETS: FormulaPresetItem[] = [
  { label: 'sin(x)', fn: 'sin(x)', x: 0.8, bounds: [0, 3.14] },
  { label: '0.25 * x^2', fn: '0.25 * x^2', x: 1.6, bounds: [0, 3] },
  { label: 'x^3 - 3*x', fn: 'x^3 - 3*x', x: 0.6, bounds: [-2, 2] },
  { label: 'exp(-0.3 * x^2)', fn: 'exp(-0.3 * x^2)', x: 0.8, bounds: [-2.5, 2.5] },
  { label: 'log(abs(x) + 1)', fn: 'log(abs(x) + 1)', x: 1.2, bounds: [-2, 3] },
];

export const INTRO_GREETING_TITLE = 'Bugun qaysi mavzuni yorib tashlaymiz?';

export const INTRO_TOPIC_CHIPS = [
  'Hosila nima?',
  'Integral siri',
  'Parabola uchi',
  'x^3 - 3x grafigi',
] as const;

export const INITIAL_LESSON_CHALLENGE =
  "Pushti P nuqtani to‘lqinning eng baland cho‘qqisiga ($f'(x) = 0$) olib bor!";

export const INITIAL_MIRVIK_GREETING =
  "Salom polvon! Doskadagi ko‘k $\\sin(x)$ to‘lqinini ko‘ryapsanmi? Pushti P nuqtani barmog‘ing bilan eng baland cho‘qqiga surib ko‘r — yoki pastdan istalgan savolingni so‘ra!";

export const DEFAULT_BOARD_CONFIG: BoardConfig = {
  engine: 'mafs_calculus',
  fn: 'sin(x)',
  mode: 'derivative',
  x: 0.8,
  bounds: [0, 3.14],
  layers: {
    derivative: false,
    tangent: true,
    integral: false,
    riemann: false,
    riemannN: 20,
  },
};
