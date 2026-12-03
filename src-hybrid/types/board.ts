export type SceneType =
  | 'pythagoras'
  | 'unit_circle'
  | 'vectors'
  | 'functions'
  | 'derivative'
  | 'integral'
  | 'chalkboard';

export type SkillKind = 'graph' | 'number_line' | 'geometry' | 'motion' | 'algebra';

export type DrawPrimitiveKind =
  | 'curve'
  | 'movable_point'
  | 'tangent'
  | 'area'
  | 'number_line'
  | 'vector'
  | 'triangle'
  | 'note_card';

export type ExamMetricKind =
  | 'x'
  | 'y'
  | 'slope'
  | 'area'
  | 'number'
  | 'hypotenuse'
  | 'leg_a'
  | 'leg_b'
  | 'vec_sum_x'
  | 'vec_sum_y'
  | 'angle_deg';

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

/* ============================================================================
   NDJSON STREAMING GENERATIVE BOARD + APPEND-ONLY EXAM TIMELINE TYPES
   ============================================================================ */

export interface StreamHookEvent {
  type: 'hook';
  skill: SkillKind;
  mood: MirvikMood;
  text: string;
  speech: string;
  transcript?: string;
}

export interface StreamDrawEvent {
  type: 'draw';
  id: string;
  primitive: DrawPrimitiveKind;
  params: Record<string, unknown>;
  focus: [number, number];
  narration: string;
  speech: string;
}

export interface ExamBoardTaskQuestion {
  id: string;
  kind: 'board_task';
  prompt: string;
  target: {
    metric: ExamMetricKind;
    expected: number;
    tolerance: number;
  };
  hint: string;
}

export interface ExamShortAnswerQuestion {
  id: string;
  kind: 'short_answer';
  prompt: string;
  expected_answer: string;
  accepted_answers: string[];
  hint: string;
}

export type ExamQuestion = ExamBoardTaskQuestion | ExamShortAnswerQuestion;

export interface StreamExamEvent {
  type: 'exam';
  questions: ExamQuestion[];
}

export type MirvikStreamEvent = StreamHookEvent | StreamDrawEvent | StreamExamEvent;

export interface SessionBoardMetrics {
  x: number;
  y: number;
  slope: number;
  area: number;
  number: number;
  hypotenuse: number;
  leg_a: number;
  leg_b: number;
  vec_sum_x: number;
  vec_sum_y: number;
  angle_deg: number;
}

export const DEFAULT_SESSION_METRICS: SessionBoardMetrics = {
  x: 1,
  y: 0.25,
  slope: 0.5,
  area: 2,
  number: 0,
  hypotenuse: 5,
  leg_a: 3,
  leg_b: 4,
  vec_sum_x: 3,
  vec_sum_y: 3,
  angle_deg: 45,
};

export interface ExamProgressState {
  currentIndex: number;
  solvedIds: string[];
  attemptsByQuestion: Record<string, number>;
  wrongAttempts: number;
  completed: boolean;
  score: number;
  summaryUz: string;
}

export interface LessonSession {
  id: string;
  createdAt: number;
  topicPrompt: string;
  skill: SkillKind;
  hook: {
    mood: MirvikMood;
    text: string;
    speech: string;
  } | null;
  draws: StreamDrawEvent[];
  exam: ExamQuestion[];
  examProgress: ExamProgressState;
  lastMetrics?: Partial<SessionBoardMetrics>;
  status: 'streaming' | 'ready' | 'error';
  errorMessage?: string;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
}

/* ============================================================================
   LEGACY / DEV INSPECTOR TYPES (Preserved for 100% compatibility)
   ============================================================================ */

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
  '5 + (-3) algebraik yig‘indi',
  'Pifagor teoremasi',
  '2 ta quvur hovuzni to‘ldirishi',
  'Hosila va qiyalik nima?',
  'Kvadrat tenglama va diskriminant',
] as const;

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
