export type SceneType =
  | 'pythagoras'
  | 'unit_circle'
  | 'vectors'
  | 'functions'
  | 'derivative'
  | 'integral'
  | 'chalkboard';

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

export interface FunctionPlotItem {
  fn: string;
  color?: string;
  label?: string;
}

export interface ChalkboardStep {
  title: string;
  formula?: string;
  note?: string;
}

export interface PythagorasState {
  a: number;
  b: number;
}

export interface VectorsState {
  v1: [number, number];
  v2: [number, number];
}

export interface BoardLayersConfig {
  derivative: boolean;
  tangent: boolean;
  integral: boolean;
  riemann: boolean;
  riemannN: number;
}

/**
 * Multi-Scene STEM Board Configuration (Supports all 7 interactive scenes)
 */
export interface BoardConfig {
  engine: 'mafs_calculus';
  scene_type: SceneType;
  fn: string;
  mode: BoardMode;
  x: number;
  bounds: [number, number];
  layers: BoardLayersConfig;
  pythagoras: PythagorasState;
  theta_deg: number;
  vectors: VectorsState;
  functions: FunctionPlotItem[];
  steps: ChalkboardStep[];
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
 * Scene-aware live state snapshot stored in `useRef` (zero App re-renders on drag)
 */
export interface StudentBoardSnapshot {
  scene_type: SceneType;
  fn?: string;
  mode?: BoardMode;
  x?: number;
  y?: number;
  derivative?: number;
  a?: number;
  b?: number;
  c?: number;
  integral?: number;
  deg?: number;
  sin?: number;
  cos?: number;
  v1?: [number, number];
  v2?: [number, number];
  sum?: [number, number];
  functions?: string[];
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
  scene_type: SceneType;
  fn: string;
  mode: 'derivative' | 'integral' | 'hybrid';
  x: number;
  bounds: [number, number];
  layers: BoardLayersConfig;
  pythagoras: PythagorasState;
  theta_deg: number;
  vectors: VectorsState;
  functions: FunctionPlotItem[];
  steps: ChalkboardStep[];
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
  move_deg?: number;
  move_v2?: [number, number];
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
  'Pifagor teoremasi',
  'Trigonometriya (sin va cos)',
  'Vektorlar qo‘shish',
  'Hosila nima?',
  'Kvadrat tenglama diskriminanti',
] as const;

export const INITIAL_LESSON_CHALLENGE = '';

export const DEFAULT_BOARD_CONFIG: BoardConfig = {
  engine: 'mafs_calculus',
  scene_type: 'functions',
  fn: 'sin(x)',
  mode: 'derivative',
  x: 0.8,
  bounds: [0, 3.14],
  layers: {
    derivative: false,
    tangent: false,
    integral: false,
    riemann: false,
    riemannN: 16,
  },
  pythagoras: { a: 3, b: 4 },
  theta_deg: 45,
  vectors: { v1: [2.5, 1.0], v2: [1.0, 2.2] },
  functions: [{ fn: 'sin(x)', color: '#2563EB' }],
  steps: [],
};
