export const DEFAULT_TOLERANCE: number;
export const STANDARD_GRAVITY_G: number;
export const SUPPORTED_MATH_TOPICS: string[];

export interface ParsedStudentAnswer {
  value: number;
  rawNumeric: number;
  detectedUnit: string | null;
  scaleFactor: number;
}

export interface VerifyCalculationArgs {
  topicId?: string;
  inputs?: Record<string, number | string>;
  fallbackParams?: Record<string, number | string>;
  expression?: string;
  unit?: string;
  userAnswer?: number | string | null;
  targetVariable?: string;
  tolerance?: number;
}

export interface VerifyCalculationResult {
  ok: boolean;
  error?: string;
  didYouMean?: string[];
  exactResult: number | null;
  unit: string;
  isCorrect: boolean;
  mistakeType: string | null;
  hintForMirvik: string;
  usedFallbackParams?: Record<string, number | string>;
  explanationData: {
    topicId?: string;
    solvedVariable?: string;
    formula?: string;
    substituted?: string;
    inputs?: Record<string, number>;
    usedFallbackParams?: Record<string, number | string>;
    parsedUserAnswer?: number | null;
    detectedUnit?: string | null;
    absDiff?: number | null;
    tolerance?: number;
    mistakeType?: string | null;
    hintForMirvik?: string;
    derivedPowerW?: number;
    detail?: string;
    reason?: string;
    receivedInputs?: Record<string, unknown>;
  };
  executionMs: number;
}

export function parseStudentAnswer(
  raw: unknown,
  expectedBaseUnit?: string
): ParsedStudentAnswer | null;
export function parseNumericAnswer(raw: unknown, expectedBaseUnit?: string): number | null;
export function evaluateSafeExpression(
  exprStr: string,
  rawVariables?: Record<string, number | string>
): number;
export function mergeInputsWithVisualFallback(
  topicId: string,
  explicitInputs?: Record<string, unknown>,
  fallbackParams?: Record<string, unknown>,
  targetVariable?: string | null
): {
  mergedInputs: Record<string, unknown>;
  usedFallbackParams: Record<string, unknown>;
};
export function verify_calculation(args?: VerifyCalculationArgs): VerifyCalculationResult;
export function createMathEvaluator(opts?: {
  getVisualParams?: () => Record<string, number | string> | null | undefined;
}): {
  verify_calculation: (args?: VerifyCalculationArgs) => VerifyCalculationResult;
  evaluateSafeExpression: typeof evaluateSafeExpression;
  parseStudentAnswer: typeof parseStudentAnswer;
  parseNumericAnswer: typeof parseNumericAnswer;
  SUPPORTED_MATH_TOPICS: string[];
};
