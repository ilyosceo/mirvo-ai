export type BoardMode = 'hybrid' | 'derivative' | 'integral' | 'json';

export type MirvikMood = 'friendly' | 'angry' | 'celebrate' | 'calm';

export interface BoardLayersConfig {
  derivative: boolean;
  tangent: boolean;
  integral: boolean;
  riemann: boolean;
  riemannN: number;
}

/**
 * Universal 15-Line JSON Engine Schema (Phase 1 Core + Phase 2 LLM/Modal Ready)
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

export const DEFAULT_BOARD_CONFIG: BoardConfig = {
  engine: 'mafs_calculus',
  fn: 'sin(x)',
  mode: 'hybrid',
  x: 0.8,
  bounds: [0, 3.14],
  layers: {
    derivative: true,
    tangent: true,
    integral: true,
    riemann: false,
    riemannN: 12,
  },
};
