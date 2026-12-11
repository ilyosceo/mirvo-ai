import type {
  LabelMap,
  MirvoBundleManifest,
} from '../../src-hybrid/mirvo-runtime/protocol';

export const SESSION_SUMMARY_STORAGE_KEY: string;

export interface InitSessionOptions {
  sessionId?: string;
  manifest?: MirvoBundleManifest | null;
  personaCluster?: string;
  personaLabelUz?: string;
  analogySummaryUz?: string;
  initialLabels?: LabelMap;
  playedBeats?: Array<{ stepId: string; sayUz: string }>;
  initialUsedAnalogies?: string[];
}

export interface SessionSnapshot {
  ok: boolean;
  initialized: boolean;
  sessionId?: string;
  bundleId?: string;
  topicKey?: string;
  titleUz?: string;
  personaCluster: string;
  personaLabelUz?: string;
  analogySummaryUz?: string;
  usedAnalogies: string[];
  playedStepIds?: string[];
  toolCallCount?: number;
  candidateAnalogy?: string;
  candidateAlreadyUsed?: boolean;
  executionMs: number;
}

export interface FlushedSessionSummary {
  sessionId: string;
  bundleId: string;
  topicKey: string;
  titleUz: string;
  personaCluster: string;
  personaLabelUz: string;
  usedAnalogies: string[];
  toolCallCount: number;
  avgToolLatencyMs: number;
  durationSec: number;
  reason: string;
  startedAtIso: string;
  endedAtIso: string;
}

export interface SessionContextInstance {
  initSession(opts: InitSessionOptions): {
    ok: boolean;
    sessionId: string;
    personaCluster: string;
    usedAnalogiesCount: number;
    executionMs: number;
  };
  getSessionSnapshot(): SessionSnapshot;
  getUsedAnalogies(): string[];
  hasAnalogyBeenUsed(keyOrPhrase: string): boolean;
  recordAnalogyUsed(
    keyOrPhrase: string,
    source?: string
  ): {
    ok: boolean;
    alreadyUsed: boolean;
    recordedKey?: string;
    usedAnalogies: string[];
    executionMs: number;
  };
  recordToolCall(toolName: string, executionMs: number, ok?: boolean): void;
  session_get_context(args?: { candidateAnalogy?: string }): SessionSnapshot;
  flushSessionSummary(opts?: {
    reason?: string;
    transport?: (summary: FlushedSessionSummary) => Promise<unknown>;
  }): Promise<{
    ok: boolean;
    flushed: boolean;
    skippedDuplicate?: boolean;
    storedLocally?: boolean;
    remoteResult?: unknown;
    summary?: FlushedSessionSummary;
  }>;
}

export function createSessionContext(initialConfig?: InitSessionOptions): SessionContextInstance;
