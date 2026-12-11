import type {
  HighlightStyle,
  InteractionMode,
  LabelMap,
  MirvoBundleManifest,
  ParamMap,
} from '../../src-hybrid/mirvo-runtime/protocol';
import type { VisualHostController } from '../../src-hybrid/mirvo-runtime/VisualHostController';

export interface VisualMutationSummary {
  tool: 'visual_goto' | 'visual_highlight' | 'visual_set_params' | 'visual_set_labels';
  stepId?: string;
  titleUz?: string;
  mode?: InteractionMode;
  ids?: string[];
  style?: HighlightStyle;
  ttlMs?: number;
  params?: ParamMap;
  derived?: Record<string, number>;
  labels?: LabelMap;
}

export interface VisualConnectorOptions {
  manifest: MirvoBundleManifest;
  controller?: Pick<
    VisualHostController,
    'goto' | 'highlight' | 'setParams' | 'setLabels' | 'setMode' | 'getLatestState'
  > | null;
  onVisualMutation?: (mutation: VisualMutationSummary) => void;
}

export interface ConnectorResultBase {
  ok: boolean;
  error?: string;
  didYouMean?: string[];
  executionMs: number;
  [key: string]: unknown;
}

export interface VisualConnectorInstance {
  visual_goto(args: { stepId: string; mode?: InteractionMode | string }): ConnectorResultBase;
  visual_highlight(args: {
    ids: string[];
    style?: HighlightStyle | string;
    ttlMs?: number;
  }): ConnectorResultBase;
  visual_set_params(args: { params?: Record<string, unknown>; [key: string]: unknown }): ConnectorResultBase;
  visual_set_labels(args: {
    labels?: Record<string, unknown>;
    slotKey?: string;
    captionUz?: string;
  }): ConnectorResultBase;
  lesson_find_step(args: { query: string }): ConnectorResultBase;
  getShadowState(): {
    stepId: string;
    mode: InteractionMode;
    params: ParamMap;
    labels: LabelMap;
  };
}

export function sanitizePlainTextLabel(rawValue: unknown, maxLen?: number): string;
export function rankDidYouMean(input: string, candidates: string[], limit?: number): string[];
export function createVisualConnector(options: VisualConnectorOptions): VisualConnectorInstance;
