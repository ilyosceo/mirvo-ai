import type { HosilaScenarioId } from '../lib/patienceEngine';

export type MathBoardMode = 'derivative' | 'integral' | 'function';

export type MathChallengeType =
  | 'drag_q_to_p'
  | 'find_zero_slope'
  | 'find_steepest'
  | 'find_x_value'
  | 'match_area';

export interface MathBoardChallenge {
  type: MathChallengeType;
  targetX?: number;
  targetSlope?: number;
  targetArea?: number;
  tolerance?: number;
  promptUz: string;
}

/**
 * Exact LLM board_update contract from user specification:
 */
export interface LlmBoardUpdatePayload {
  should_update: boolean;
  title?: string;
  fn?: string;
  mode?: MathBoardMode;
  x?: number;
  a?: number;
  b?: number;
  show_tangent?: boolean;
  show_area?: boolean;
  challenge?: string | null;
}

/**
 * Universal Declarative State for MathBoard.tsx (React + Mafs + mathjs).
 */
export interface MathBoardSpec {
  id: string;
  engine: 'calculus_board';
  scenario?: HosilaScenarioId;
  mode: MathBoardMode;
  titleUz: string;
  badgeUz?: string;
  formulaLatex?: string;
  xAxisLabel: string;
  yAxisLabel: string;
  viewBox: {
    x: [number, number];
    y: [number, number];
  };
  fn: string; // ANY mathjs expression: "x^3 - 3*x", "0.25 * x^2", "sin(x)", "log(x)", "abs(x)"
  fn2?: string;
  anchorX: number; // draggable point P at x
  movableX?: number; // optional second point Q for secant -> tangent
  anchorDraggable?: boolean;
  showSecant?: boolean;
  showTangent?: boolean;
  showArea?: boolean;
  integralRange?: [number, number] | null; // [a, b]
  showSlopeBadge?: boolean;
  highlightPart?: 'curve' | 'secant' | 'tangent' | 'anchor' | 'area' | null;
  challengePromptUz?: string | null;
  challenge?: MathBoardChallenge | null;
}

export interface MirvikStepSpec {
  stepIndex: number;
  titleUz: string;
  speechDisplay: string;
  speechTts: string;
  cachedAudioUrl?: string;
  ttsMood: 'friendly' | 'angry' | 'celebrate' | 'calm';
  mirvikMood:
    | 'idle'
    | 'curious'
    | 'speaking'
    | 'explaining'
    | 'thinking'
    | 'wink'
    | 'celebrate'
    | 'oops';
  reaction?: 'wave' | 'blink' | 'nudge' | 'aha' | 'cheer' | null;
  board: MathBoardSpec;
  quickReplies: string[];
}
