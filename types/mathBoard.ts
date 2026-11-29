import type { HosilaScenarioId } from '../lib/patienceEngine';

export type MathChallengeType =
  | 'drag_q_to_p'
  | 'find_zero_slope'
  | 'find_steepest'
  | 'find_x_value'
  | 'riemann_explore';

export interface MathBoardChallenge {
  type: MathChallengeType;
  targetX?: number;
  targetSlope?: number;
  tolerance?: number;
  promptUz: string;
}

/**
 * Universal 20-Line Declarative JSON Schema for MathBoard.tsx (React + Mafs + mathjs).
 * 1 Engine = 50+ Interactive 60 FPS Lessons with ZERO per-lesson HTML!
 */
export interface MathBoardSpec {
  id: string;
  engine: 'calculus_board';
  scenario?: HosilaScenarioId;
  titleUz: string;
  badgeUz?: string;
  formulaLatex?: string;
  xAxisLabel: string;
  yAxisLabel: string;
  viewBox: {
    x: [number, number];
    y: [number, number];
  };
  fn: string; // mathjs expression in x, e.g. "0.35 * (x - 1.2)^2 + 0.4"
  fn2?: string; // optional comparison curve
  anchorX: number; // blue point P
  movableX?: number; // yellow point Q (for secant -> tangent discovery)
  anchorDraggable?: boolean; // when true, student drags P directly along curve!
  showSecant?: boolean;
  showTangent?: boolean;
  showSlopeBadge?: boolean;
  integralRange?: [number, number] | null;
  riemannRects?: number;
  highlightPart?: 'curve' | 'secant' | 'tangent' | 'anchor' | 'area' | null;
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
