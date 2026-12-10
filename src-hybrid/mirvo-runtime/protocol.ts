export const MIRVO_PROTOCOL_VERSION = 1 as const;

export type ParamMap = Record<string, number>;
export type LabelMap = Record<string, string>;
export type InteractionMode = 'view' | 'interact';
export type HighlightStyle = 'pulse' | 'ring' | 'dim-others';

export interface ManifestParamSpec {
  labelUz: string;
  min: number;
  max: number;
  step: number;
  default: number;
  unit: string;
}

export interface ManifestDerivedSpec {
  labelUz: string;
  formula: string;
  unit: string;
}

export interface ManifestSlotSpec {
  default: string;
  analogySafe: boolean;
  maxLen: number;
}

export interface ManifestStepSpec {
  id: string;
  titleUz: string;
  intent: string;
  focus: string[];
  params: ParamMap;
}

export interface MirvoBundleManifest {
  protocol: 1;
  bundleId: string;
  topicKey: string;
  titleUz: string;
  params: Record<string, ManifestParamSpec>;
  derived: Record<string, ManifestDerivedSpec>;
  elements: Record<string, string>;
  slots: Record<string, ManifestSlotSpec>;
  steps: ManifestStepSpec[];
}

export interface VisualRuntimeState {
  stepId: string;
  params: ParamMap;
  derived: Record<string, number>;
  labels: LabelMap;
  mode: InteractionMode;
}

export type VisualCommand =
  | {
      v: 1;
      cmdId: string;
      type: 'goto';
      stepId: string;
      transition?: 'animate' | 'snap';
      params?: ParamMap;
    }
  | {
      v: 1;
      cmdId: string;
      type: 'highlight';
      ids: string[];
      style?: HighlightStyle;
      ttlMs?: number;
    }
  | { v: 1; cmdId: string; type: 'clearHighlight' }
  | { v: 1; cmdId: string; type: 'setLabels'; labels: LabelMap }
  | { v: 1; cmdId: string; type: 'resetLabels' }
  | {
      v: 1;
      cmdId: string;
      type: 'setParams';
      params: ParamMap;
      transition?: 'animate' | 'snap';
    }
  | { v: 1; cmdId: string; type: 'setMode'; mode: InteractionMode }
  | { v: 1; cmdId: string; type: 'getState' }
  | { v: 1; cmdId: string; type: 'reset' };

export type VisualCommandPayload =
  | { type: 'goto'; stepId: string; transition?: 'animate' | 'snap'; params?: ParamMap }
  | { type: 'highlight'; ids: string[]; style?: HighlightStyle; ttlMs?: number }
  | { type: 'clearHighlight' }
  | { type: 'setLabels'; labels: LabelMap }
  | { type: 'resetLabels' }
  | { type: 'setParams'; params: ParamMap; transition?: 'animate' | 'snap' }
  | { type: 'setMode'; mode: InteractionMode }
  | { type: 'getState' }
  | { type: 'reset' };

export type VisualErrorCode =
  | 'unknown_step'
  | 'unknown_element'
  | 'forbidden_slot'
  | 'unknown_param'
  | 'timeout'
  | 'runtime_error';

export type VisualAckEvent =
  | { v: 1; type: 'ack'; cmdId: string; ok: true; state: VisualRuntimeState }
  | {
      v: 1;
      type: 'ack';
      cmdId: string;
      ok: false;
      error: VisualErrorCode;
      detail: string;
      suggestions?: string[];
      state: VisualRuntimeState;
    };

export type VisualEvent =
  | { v: 1; type: 'ready'; bundleId: string; state: VisualRuntimeState }
  | VisualAckEvent
  | { v: 1; type: 'stepEntered'; stepId: string; state: VisualRuntimeState }
  | {
      v: 1;
      type: 'paramChanged';
      params: ParamMap;
      derived: Record<string, number>;
      by: 'user' | 'host';
    }
  | { v: 1; type: 'error'; message: string; line?: number };

export interface BeatCueAction {
  at: number; // 0.0 to 1.0 fraction of actual decoded AudioBuffer.duration
  cmd:
    | { type: 'highlight'; ids: string[]; style?: HighlightStyle; ttlMs?: number }
    | { type: 'setParams'; params: ParamMap; transition?: 'animate' | 'snap' }
    | { type: 'setLabels'; labels: LabelMap };
}

export interface PersonaBeat {
  id: string;
  stepId: string;
  sayUz: string;
  audioUrl?: string;
  labels?: LabelMap;
  cues?: BeatCueAction[];
}

export type PersonaClusterId = 'doctor' | 'student' | (string & {});

export interface PersonaLessonScript {
  scriptId: string;
  bundleId: string;
  personaId: PersonaClusterId;
  personaLabelUz: string;
  personaBadgeUz: string;
  analogySummaryUz: string;
  voice: {
    provider: 'gemini';
    voiceName: 'Puck';
  };
  initialLabels: LabelMap;
  beats: PersonaBeat[];
}
