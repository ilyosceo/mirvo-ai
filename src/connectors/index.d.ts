import type { MirvoBundleManifest } from '../../src-hybrid/mirvo-runtime/protocol';
import type { VisualHostController } from '../../src-hybrid/mirvo-runtime/VisualHostController';
import type {
  ConnectorResultBase,
  VisualConnectorInstance,
  VisualMutationSummary,
} from './visualConnector';
import type {
  ParsedStudentAnswer,
  VerifyCalculationArgs,
  VerifyCalculationResult,
} from './mathEvaluator';
import type { SessionContextInstance } from './sessionContext';

export {
  createVisualConnector,
  rankDidYouMean,
  sanitizePlainTextLabel,
} from './visualConnector';
export type {
  ConnectorResultBase,
  VisualConnectorInstance,
  VisualConnectorOptions,
  VisualMutationSummary,
} from './visualConnector';

export {
  createMathEvaluator,
  DEFAULT_TOLERANCE,
  evaluateSafeExpression,
  mergeInputsWithVisualFallback,
  parseNumericAnswer,
  parseStudentAnswer,
  STANDARD_GRAVITY_G,
  SUPPORTED_MATH_TOPICS,
  verify_calculation,
} from './mathEvaluator';
export type {
  ParsedStudentAnswer,
  VerifyCalculationArgs,
  VerifyCalculationResult,
} from './mathEvaluator';

export { createSessionContext, SESSION_SUMMARY_STORAGE_KEY } from './sessionContext';
export type {
  FlushedSessionSummary,
  InitSessionOptions,
  SessionContextInstance,
  SessionSnapshot,
} from './sessionContext';

export interface NonBlockingFunctionDeclaration {
  name: string;
  behavior: 'NON_BLOCKING';
  description: string;
  parameters: Record<string, unknown>;
}

export interface MirvoToolExecutionEvent {
  toolName: string;
  args: Record<string, unknown>;
  response: Record<string, unknown>;
  totalMs: number;
}

export interface MirvoRuntimeRouter {
  toolsSchema: Array<{ functionDeclarations: NonBlockingFunctionDeclaration[] }>;
  executeToolCall(
    toolName: string,
    rawArgs?: Record<string, unknown>
  ): {
    scheduling: 'WHEN_IDLE' | 'SILENT';
    response: Record<string, unknown>;
  };
  attachVisualTarget(
    nextManifest: MirvoBundleManifest,
    nextController: VisualHostController
  ): void;
  detachVisualTarget(): void;
  isVisualReady(): boolean;
  readonly visual: VisualConnectorInstance | null;
  sessionContext: SessionContextInstance;
  verify_calculation: (args: VerifyCalculationArgs) => VerifyCalculationResult;
}

export function buildNonBlockingLiveToolsSchema(
  manifest?: MirvoBundleManifest | null,
  opts?: { includeGenericVisualTools?: boolean; includeUtilityTools?: boolean }
): Array<{ functionDeclarations: NonBlockingFunctionDeclaration[] }>;

export function createMirvoRuntimeRouter(opts?: {
  manifest?: MirvoBundleManifest | null;
  controller?: VisualHostController | null;
  sessionContext?: SessionContextInstance | null;
  getVisualParams?: () => Record<string, number | string> | null | undefined;
  includeGenericVisualTools?: boolean;
  includeUtilityTools?: boolean;
  onVisualMutation?: (mutation: VisualMutationSummary) => void;
  onToolExecuted?: (ev: MirvoToolExecutionEvent) => void;
}): MirvoRuntimeRouter;
