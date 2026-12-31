import {
  createMirvoRuntimeRouter,
  type MirvoRuntimeRouter,
} from '../../src/connectors';
import type { MirvoBundleManifest } from '../mirvo-runtime/protocol';
import type { MirvikMood } from '../types/board';

export type GeminiLiveConnectionState =
  | 'disconnected'
  | 'connecting'
  | 'connected'
  | 'error';

export type MirvikLiveMoodKey = 'chill' | 'laugh' | 'annoyed' | 'rage' | 'hype';

export type LiveSpeakerRole = 'idle' | 'user' | 'mirvik';

export interface LiveCaptionState {
  speaker: LiveSpeakerRole;
  phase: 'idle' | 'listening' | 'thinking' | 'speaking';
  fullText: string;
  revealedChars: number;
  isStreaming: boolean;
}

export interface GeminiLiveCallbacks {
  onStateChange?: (state: GeminiLiveConnectionState, errorUz?: string) => void;
  onSpeakingChange?: (isSpeaking: boolean, mouthLevel: number) => void;
  onMicLevelChange?: (micLevel: number) => void;
  onMicStateChange?: (isMicMuted: boolean) => void;
  onCaptionChange?: (caption: LiveCaptionState) => void;
  onUserTranscript?: (text: string, isFinal: boolean) => void;
  onMirvikTranscript?: (text: string, isFinal: boolean) => void;
  onMirvikMoodChange?: (mood: MirvikMood, rawMoodKey: MirvikLiveMoodKey) => void;
  onRequestTopicBoard?: (topic: string, mood?: MirvikMood) => void;
}

export interface VisualLiveSessionConfig {
  manifest: MirvoBundleManifest;
  personaLabelUz: string;
  analogySummaryUz: string;
  alreadyPlayedBeats: Array<{ stepId: string; sayUz: string }>;
  runtimeRouter: MirvoRuntimeRouter;
}

export type RegenerateSimulationAckStatus =
  | 'started'
  | 'already_generating'
  | 'limit_reached'
  | 'not_ready_yet'
  | 'failed';

export interface RegenerateSimulationRequest {
  newAnalogy: string;
  confusionPoint: string;
}

export interface LiveBridgeSessionConfig {
  topic: string;
  userContext: string;
  runtimeRouter: MirvoRuntimeRouter;
  onRegenerateSimulation?: (
    req: RegenerateSimulationRequest
  ) => { status: RegenerateSimulationAckStatus; remainingRegens?: number };
}

export const LIVE_MATH_SYSTEM_RULE =
  'NEVER check student math in your head — always verify exact values against manifest parameters and formulas.';

const MODAL_OMNIVOICE_BASE_URL =
  'https://ilyosbekorolov135--mirvo-ai-backend-mirvikomnivoice-tts-app.us-east.modal.run';

const USER_REGEN_INTENT_RE =
  /(tushunmadim|tushunarli\s*emas|yoqmadi|boshqa\s*(misol|simul|narsa|usul|chizma|mavzu)|yangidan\s*chiz|boshqacha\s*(tushuntir|ko['‘ʻ]?rsat|chiz)|oddiyroq|wifi\s*emas|wi-fi\s*emas|buni\s*so['‘ʻ]?ramadim|noto['‘ʻ]?g['‘ʻ]?ri\s*chiq|adashding|hayvon\s*it|kuchuk)/i;

type OmniArchetype = 'friendly' | 'teasing' | 'angry' | 'deadpan' | 'celebrate' | 'calm';

export type MirvikAffectDirective =
  | 'warm_hook'
  | 'playful_tease'
  | 'exasperated_sigh'
  | 'sharp_roast'
  | 'hyped_eureka'
  | 'gentle_rescue';

export interface MirvikAffectState {
  register: 'sen';
  patience: number;
  energy: number;
  mistakeStreak: number;
  idleCount: number;
  turnCount: number;
  directive: MirvikAffectDirective;
}

interface ConversationEntry {
  role: 'user' | 'mirvik';
  text: string;
}

interface VoiceTurnRequest {
  kind:
    | 'opening'
    | 'user_audio'
    | 'user_text'
    | 'sim_ready'
    | 'user_touch'
    | 'nudge'
    | 'regen_failed';
  audioBase64?: string;
  userText?: string;
  voiceEnergyHint?: string;
  speechHint?: string;
  skipAffectAdvance?: boolean;
  isRegen?: boolean;
  analogyLabel?: string;
  lessonNumber?: number;
  derivedParams?: Record<string, number | string | boolean>;
}

interface NdjsonVoiceEvent {
  type:
    | 'mood'
    | 'user'
    | 'act'
    | 'say'
    | 'audio'
    | 'pcm'
    | 'pcm_end'
    | 'audio_fallback'
    | 'ignore'
    | 'done';
  mood?: string;
  face?: string;
  pauseMs?: number;
  text?: string;
  tool?: string;
  args?: Record<string, unknown>;
  index?: number;
  displayText?: string;
  ttsText?: string;
  inlineAudio?: boolean;
  mime?: string;
  data?: string;
  sampleRate?: number;
  disableEleven?: boolean;
}

interface ScheduledCaptionSegment {
  segId: number;
  text: string;
  mood: OmniArchetype;
  face: MirvikMood;
  startTime: number;
  duration: number;
  isFiller?: boolean;
}

interface BrowserSpeechRecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  onresult: ((ev: {
    results: ArrayLike<{ isFinal: boolean; 0?: { transcript?: string } }>;
  }) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

function mapOmniArchetypeToMirvikMood(raw: string): {
  archetype: OmniArchetype;
  mood: MirvikMood;
  liveKey: MirvikLiveMoodKey;
} {
  const k = String(raw || 'friendly').trim().toLowerCase();
  if (k === 'teasing' || k === 'laugh' || k === 'sarcastic' || k === 'smug' || k === 'playful') {
    return { archetype: 'teasing', mood: 'teasing', liveKey: 'laugh' };
  }
  if (k === 'angry' || k === 'rage' || k === 'roast') {
    return { archetype: 'angry', mood: 'angry', liveKey: 'rage' };
  }
  if (k === 'deadpan' || k === 'annoyed' || k === 'sigh_annoyed' || k === 'exasperated') {
    return { archetype: 'deadpan', mood: 'deadpan', liveKey: 'annoyed' };
  }
  if (k === 'sleepy') {
    return { archetype: 'deadpan', mood: 'sleepy', liveKey: 'annoyed' };
  }
  if (k === 'shocked') {
    return { archetype: 'celebrate', mood: 'shocked', liveKey: 'hype' };
  }
  if (k === 'eureka') {
    return { archetype: 'celebrate', mood: 'eureka', liveKey: 'hype' };
  }
  if (k === 'celebrate' || k === 'hype' || k === 'happy') {
    return { archetype: 'celebrate', mood: 'celebrate', liveKey: 'hype' };
  }
  if (k === 'thinking' || k === 'curious') {
    return { archetype: 'calm', mood: 'thinking', liveKey: 'chill' };
  }
  if (k === 'teacher') {
    return { archetype: 'friendly', mood: 'teacher', liveKey: 'chill' };
  }
  if (k === 'calm' || k === 'chill' || k === 'whisper') {
    return { archetype: 'calm', mood: 'calm', liveKey: 'chill' };
  }
  return { archetype: 'friendly', mood: 'friendly', liveKey: 'chill' };
}

function resolveExplicitFacePose(rawFace: string | undefined, fallbackMood: string): MirvikMood {
  const f = String(rawFace || '').trim().toLowerCase();
  if (f === 'angry' || f === 'rage') return 'angry';
  if (f === 'teasing' || f === 'smug' || f === 'sarcastic' || f === 'laugh') return 'teasing';
  if (f === 'deadpan' || f === 'annoyed' || f === 'sigh') return 'deadpan';
  if (f === 'sleepy' || f === 'tired') return 'sleepy';
  if (f === 'shocked' || f === 'surprised') return 'shocked';
  if (f === 'eureka' || f === 'aha') return 'eureka';
  if (f === 'celebrate' || f === 'happy' || f === 'hype') return 'celebrate';
  if (f === 'thinking' || f === 'curious') return 'thinking';
  if (f === 'teacher' || f === 'explain') return 'teacher';
  if (f === 'friendly' || f === 'calm') return 'friendly';
  return mapOmniArchetypeToMirvikMood(fallbackMood).mood;
}

const MICRO_FILLER_SPECS: ReadonlyArray<{
  directive: MirvikAffectDirective;
  text: string;
  mood: OmniArchetype;
  face: MirvikMood;
}> = [
  { directive: 'warm_hook', text: 'Hmm... qara-ya...', mood: 'friendly', face: 'thinking' },
  { directive: 'playful_tease', text: '[laughter] Xaxa!', mood: 'teasing', face: 'teasing' },
  { directive: 'exasperated_sigh', text: '[sigh] Uff...', mood: 'deadpan', face: 'deadpan' },
  { directive: 'sharp_roast', text: 'Hoy, to‘xta!', mood: 'angry', face: 'angry' },
  { directive: 'gentle_rescue', text: 'To‘xta-chi...', mood: 'calm', face: 'thinking' },
];

function createInitialAffectState(): MirvikAffectState {
  return {
    register: 'sen',
    patience: 78,
    energy: 84,
    mistakeStreak: 0,
    idleCount: 0,
    turnCount: 0,
    directive: 'warm_hook',
  };
}

function formatCompactManifestForTurn(manifest: MirvoBundleManifest | null): string {
  if (!manifest) return '';
  const safeSlots = Object.entries(manifest.slots || {})
    .filter(([, sp]) => Boolean(sp && sp.analogySafe))
    .map(([k, sp]) => ({ slot: k, default: sp.default, maxLen: sp.maxLen }));

  const missionUz = (manifest as MirvoBundleManifest & { missionUz?: string }).missionUz || '';
  return JSON.stringify({
    titleUz: manifest.titleUz,
    ...(missionUz ? { missionUz } : {}),
    steps: (manifest.steps || []).map((s) => ({
      stepId: s.id,
      titleUz: s.titleUz,
      intent: s.intent,
      focus: s.focus,
      params: s.params,
    })),
    elements: manifest.elements || {},
    params: manifest.params || {},
    derived: manifest.derived || {},
    analogySafeSlots: safeSlots,
  });
}

function arrayBufferToBase64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function base64ToArrayBuffer(b64: string): ArrayBuffer {
  const clean = b64.replace(/\s+/g, '');
  const binary = atob(clean);
  const len = binary.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes.buffer;
}

function downsampleTo16kInt16(input: Float32Array, inputRate: number): Int16Array {
  if (inputRate === 16000) {
    const out = new Int16Array(input.length);
    for (let i = 0; i < input.length; i++) {
      const s = Math.max(-1, Math.min(1, input[i]));
      out[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
    }
    return out;
  }

  const ratio = inputRate / 16000;
  const outLength = Math.floor(input.length / ratio);
  const out = new Int16Array(outLength);
  let offsetResult = 0;
  let offsetBuffer = 0;

  while (offsetResult < outLength) {
    const nextOffsetBuffer = Math.round((offsetResult + 1) * ratio);
    let accum = 0;
    let count = 0;
    for (let i = offsetBuffer; i < nextOffsetBuffer && i < input.length; i++) {
      accum += input[i];
      count += 1;
    }
    const sample = count > 0 ? Math.max(-1, Math.min(1, accum / count)) : 0;
    out[offsetResult] = sample < 0 ? sample * 0x8000 : sample * 0x7fff;
    offsetResult += 1;
    offsetBuffer = nextOffsetBuffer;
  }

  return out;
}

function trimSilenceFromPcm16Chunks(chunks: Int16Array[]): Int16Array[] {
  if (chunks.length <= 2) return chunks;
  const SILENCE_PEAK_THRESHOLD = 280; // ~0.0085 normalized amplitude
  let firstActive = 0;
  while (firstActive < chunks.length - 1) {
    const c = chunks[firstActive];
    let loud = false;
    for (let i = 0; i < c.length; i += 4) {
      if (Math.abs(c[i]) >= SILENCE_PEAK_THRESHOLD) {
        loud = true;
        break;
      }
    }
    if (loud) break;
    firstActive += 1;
  }

  let lastActive = chunks.length - 1;
  while (lastActive > firstActive) {
    const c = chunks[lastActive];
    let loud = false;
    for (let i = 0; i < c.length; i += 4) {
      if (Math.abs(c[i]) >= SILENCE_PEAK_THRESHOLD) {
        loud = true;
        break;
      }
    }
    if (loud) break;
    lastActive -= 1;
  }

  const startIdx = Math.max(0, firstActive - 1);
  const endIdx = Math.min(chunks.length, lastActive + 2);
  return chunks.slice(startIdx, endIdx);
}

function encodePcm16ChunksToWavBase64(chunks: Int16Array[], sampleRate = 16000): string {
  let totalSamples = 0;
  for (const c of chunks) totalSamples += c.length;
  const dataBytes = totalSamples * 2;
  const buffer = new ArrayBuffer(44 + dataBytes);
  const view = new DataView(buffer);

  const writeAscii = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeAscii(0, 'RIFF');
  view.setUint32(4, 36 + dataBytes, true);
  writeAscii(8, 'WAVE');
  writeAscii(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // Mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeAscii(36, 'data');
  view.setUint32(40, dataBytes, true);

  let byteOffset = 44;
  for (const chunk of chunks) {
    for (let i = 0; i < chunk.length; i++) {
      view.setInt16(byteOffset, chunk[i], true);
      byteOffset += 2;
    }
  }

  return arrayBufferToBase64(buffer);
}

/**
 * Mirvik Streaming Voice Controller (`Gemini 4 Helium MINIMAL` Audio-In -> `Modal OmniVoice` 6-Archetype Clone):
 * - Zero separate STT: `gemini-4-helium` (`thinkingLevel: "MINIMAL"`) hears both Uzbek words & vocal emotion directly;
 * - Sub-second sentence-by-sentence streaming synthesis on Modal GPU (`Liam v4 UZ` 6 cloned archetypes);
 * - Preserves 60fps WebAudio `AnalyserNode` 3D mouth lip-sync, 0ms Barge-In, and all `MirvoRuntime` visual connectors!
 */
class GeminiFourLiveController {
  private callbacks: GeminiLiveCallbacks = {};
  private extraSubscribers = new Set<GeminiLiveCallbacks>();
  private activeVisualSession: VisualLiveSessionConfig | null = null;
  private activeBridgeSession: LiveBridgeSessionConfig | null = null;
  private activeRuntimeRouter: MirvoRuntimeRouter | null = null;
  private state: GeminiLiveConnectionState = 'disconnected';

  private intentionalClose = false;
  private sessionEpoch = 0;
  private turnEpoch = 0;
  private activeTurnAbort: AbortController | null = null;
  private isGeneratingTurn = false;
  private playbackChain: Promise<void> = Promise.resolve();

  private isSimPreparing = false;
  private silenceNudgeCount = 0;
  private bridgeQuietTimerId: number | null = null;
  private pendingQueuedTurn: VoiceTurnRequest | null = null;
  private simulationReadyManifest: MirvoBundleManifest | null = null;
  private currentStepId: string | null = null;
  private remainingRegens = 2;

  private conversationHistory: ConversationEntry[] = [];
  private lastBoardTriggeredTopic = '';
  private latestBoardParams: Record<string, number | string> = {};
  private latestDerivedParams: Record<string, number | string | boolean> = {};
  private lastNotifiedTouchSignature = '';
  private lastWarmupAt = 0;

  // Playback WebAudio graph (24 kHz + 60fps AnalyserNode for Mirvik 3D mouth sync)
  private playCtx: AudioContext | null = null;
  private playGain: GainNode | null = null;
  private analyser: AnalyserNode | null = null;
  private scheduledSources = new Set<AudioBufferSourceNode>();
  private nextPlayTime = 0;
  private levelRafId: number | null = null;
  private speakerMuted = false;

  // Mic capture — Manual Push/Tap-to-Talk ONLY (Zero automatic background VAD!)
  private micStream: MediaStream | null = null;
  private micCtx: AudioContext | null = null;
  private micSource: MediaStreamAudioSourceNode | null = null;
  private micProcessor: ScriptProcessorNode | null = null;
  private micStartPromise: Promise<void> | null = null;
  private micSessionEpoch = 0;
  private micMuted = true;
  private lastMicEmitAt = 0;

  private isRecordingUserAudio = false;
  private manualRecordChunks: Int16Array[] = [];
  private manualRecordDurationMs = 0;
  private manualRecordPeakRms = 0;
  private manualRecordStartedAt = 0;

  // Real-time synchronized captions (User SpeechRecognition live typing + Mirvik AudioBuffer karaoke reveal)
  private mirvikCaptionSegments: ScheduledCaptionSegment[] = [];
  private nextCaptionSegId = 1;
  private activePlayingSegId = -1;
  private lastScheduledArchetype: OmniArchetype | null = null;
  private lastCaptionSignature = '';
  private speechRecognition: BrowserSpeechRecognitionLike | null = null;
  private liveUserInterimText = '';
  private liveSttEpoch = 0;
  private liveSttTimerId: number | null = null;
  private liveSttInFlight = false;
  private liveSttLastTranscribedMs = 0;
  private liveSttAbort: AbortController | null = null;

  // Stateful Affect Engine (hard-locked `sen` register + cumulative patience/energy/streak) + 0ms same-speaker fillers
  private affectState: MirvikAffectState = createInitialAffectState();
  private lastUserNormalizedText = '';
  private microFillerCache = new Map<MirvikAffectDirective, AudioBuffer>();
  private microFillerWarmStarted = false;
  private microFillerTimerId: number | null = null;

  setCallbacks(cb: GeminiLiveCallbacks) {
    this.callbacks = cb;
  }

  subscribe(cb: GeminiLiveCallbacks): () => void {
    this.extraSubscribers.add(cb);
    return () => {
      this.extraSubscribers.delete(cb);
    };
  }

  private emitSpeaking(speaking: boolean, level: number) {
    this.callbacks.onSpeakingChange?.(speaking, level);
    for (const sub of this.extraSubscribers) {
      sub.onSpeakingChange?.(speaking, level);
    }
  }

  private emitMicLevel(level: number) {
    this.callbacks.onMicLevelChange?.(level);
    for (const sub of this.extraSubscribers) {
      sub.onMicLevelChange?.(level);
    }
  }

  private emitMicMuted(muted: boolean) {
    this.callbacks.onMicStateChange?.(muted);
    for (const sub of this.extraSubscribers) {
      sub.onMicStateChange?.(muted);
    }
  }

  private emitUserTranscript(text: string, isFinal: boolean) {
    this.callbacks.onUserTranscript?.(text, isFinal);
    for (const sub of this.extraSubscribers) {
      sub.onUserTranscript?.(text, isFinal);
    }
  }

  private emitMirvikTranscript(text: string, isFinal: boolean) {
    this.callbacks.onMirvikTranscript?.(text, isFinal);
    for (const sub of this.extraSubscribers) {
      sub.onMirvikTranscript?.(text, isFinal);
    }
  }

  private emitCaption(next: LiveCaptionState) {
    const sig = `${next.speaker}|${next.phase}|${next.revealedChars}|${next.isStreaming ? 1 : 0}|${next.fullText}`;
    if (sig === this.lastCaptionSignature) return;
    this.lastCaptionSignature = sig;
    this.callbacks.onCaptionChange?.(next);
    for (const sub of this.extraSubscribers) {
      sub.onCaptionChange?.(next);
    }
  }

  private scribeWs: WebSocket | null = null;
  private scribeWsReady = false;
  private scribeWsConnecting = false;
  private scribeWsEpoch = 0;
  private scribePendingPcmFrames: Int16Array[] = [];
  private scribeCommitResolver: ((text: string) => void) | null = null;
  private cachedScribeToken: string | null = null;
  private cachedScribeTokenAt = 0;
  private scribeTokenInFlight: Promise<string | null> | null = null;

  private encodeInt16ToBase64(pcm: Int16Array): string {
    const bytes = new Uint8Array(pcm.buffer, pcm.byteOffset, pcm.byteLength);
    let bin = '';
    const step = 0x4000;
    for (let i = 0; i < bytes.length; i += step) {
      bin += String.fromCharCode(...bytes.subarray(i, Math.min(bytes.length, i + step)));
    }
    return btoa(bin);
  }

  private prefetchScribeToken(): Promise<string | null> {
    if (this.cachedScribeToken && Date.now() - this.cachedScribeTokenAt < 10 * 60 * 1000) {
      return Promise.resolve(this.cachedScribeToken);
    }
    if (this.scribeTokenInFlight) return this.scribeTokenInFlight;
    const p = (async () => {
      try {
        const resp = await fetch('/api/chat', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ mode: 'scribe_token' }),
        });
        if (!resp.ok) return null;
        const data = (await resp.json()) as { ok?: boolean; token?: string };
        if (data?.token) {
          this.cachedScribeToken = data.token;
          this.cachedScribeTokenAt = Date.now();
          return data.token;
        }
        return null;
      } catch {
        return null;
      } finally {
        this.scribeTokenInFlight = null;
      }
    })();
    this.scribeTokenInFlight = p;
    return p;
  }

  private consumeScribeToken(): Promise<string | null> {
    if (this.cachedScribeToken && Date.now() - this.cachedScribeTokenAt < 10 * 60 * 1000) {
      const tok = this.cachedScribeToken;
      this.cachedScribeToken = null;
      this.cachedScribeTokenAt = 0;
      return Promise.resolve(tok);
    }
    return this.prefetchScribeToken().then((tok) => {
      if (tok && this.cachedScribeToken === tok) {
        this.cachedScribeToken = null;
        this.cachedScribeTokenAt = 0;
      }
      return tok;
    });
  }

  private sendScribePcmChunk(pcm: Int16Array) {
    if (!this.scribeWs || !this.scribeWsReady || this.scribeWs.readyState !== WebSocket.OPEN) {
      return;
    }
    try {
      this.scribeWs.send(
        JSON.stringify({
          message_type: 'input_audio_chunk',
          audio_base_64: this.encodeInt16ToBase64(pcm),
          commit: false,
          sample_rate: 16000,
        })
      );
    } catch {
      // ignore send race
    }
  }

  private ensureScribeRealtimeSocketStarted() {
    if (this.scribeWs || this.scribeWsConnecting || !this.isRecordingUserAudio) return;
    if (typeof WebSocket === 'undefined') return;

    const myEpoch = ++this.scribeWsEpoch;
    this.scribeWsConnecting = true;
    this.scribeWsReady = false;

    void this.consumeScribeToken().then((token) => {
      if (!token || !this.isRecordingUserAudio || myEpoch !== this.scribeWsEpoch) {
        this.scribeWsConnecting = false;
        return;
      }
      try {
        const wsUrl =
          `wss://api.elevenlabs.io/v1/speech-to-text/realtime` +
          `?token=${encodeURIComponent(token)}` +
          `&model_id=scribe_v3_live` +
          `&language_code=uz` +
          `&audio_format=pcm_16000` +
          `&commit_strategy=manual`;
        const ws = new WebSocket(wsUrl);
        this.scribeWs = ws;

        ws.onmessage = (ev) => {
          if (myEpoch !== this.scribeWsEpoch) return;
          try {
            const msg = JSON.parse(String(ev.data)) as {
              message_type?: string;
              text?: string;
            };
            if (msg.message_type === 'session_started') {
              this.scribeWsReady = true;
              this.scribeWsConnecting = false;
              // Flush pre-roll buffered PCM frames so the very first syllable is never clipped!
              const buffered = this.scribePendingPcmFrames;
              this.scribePendingPcmFrames = [];
              for (const frame of buffered) {
                this.sendScribePcmChunk(frame);
              }
              return;
            }
            if (msg.message_type === 'partial_transcript') {
              const clean = String(msg.text || '')
                .replace(/\[[^\]]{1,48}\]/g, ' ')
                .replace(/\s+/g, ' ')
                .trim();
              if (clean && this.isRecordingUserAudio) {
                this.liveUserInterimText = clean;
                this.liveSttLastTranscribedMs = this.manualRecordDurationMs;
                this.emitUserTranscript(clean, false);
                this.emitCaption({
                  speaker: 'user',
                  phase: 'listening',
                  fullText: clean,
                  revealedChars: clean.length,
                  isStreaming: true,
                });
              }
              return;
            }
            if (
              msg.message_type === 'committed_transcript' ||
              msg.message_type === 'committed_transcript_with_timestamps'
            ) {
              const clean = String(msg.text || '')
                .replace(/\[[^\]]{1,48}\]/g, ' ')
                .replace(/\s+/g, ' ')
                .trim();
              const resolver = this.scribeCommitResolver;
              this.scribeCommitResolver = null;
              if (resolver) {
                resolver(clean);
              }
            }
          } catch {
            // ignore malformed WS frame
          }
        };

        ws.onerror = () => {
          if (myEpoch !== this.scribeWsEpoch) return;
          this.scribeWsConnecting = false;
          this.scribeWsReady = false;
          const resolver = this.scribeCommitResolver;
          this.scribeCommitResolver = null;
          if (resolver) resolver('');
        };

        ws.onclose = () => {
          if (myEpoch !== this.scribeWsEpoch) return;
          this.scribeWs = null;
          this.scribeWsConnecting = false;
          this.scribeWsReady = false;
          const resolver = this.scribeCommitResolver;
          this.scribeCommitResolver = null;
          if (resolver) resolver('');
        };
      } catch {
        this.scribeWsConnecting = false;
        this.scribeWs = null;
      }
    });
  }

  private async commitAndCloseScribeSocket(timeoutMs = 1100): Promise<string> {
    const ws = this.scribeWs;
    if (!ws || !this.scribeWsReady || ws.readyState !== WebSocket.OPEN) {
      this.closeScribeSocketImmediate();
      return '';
    }
    const committed = await new Promise<string>((resolve) => {
      const tid = window.setTimeout(() => {
        if (this.scribeCommitResolver === finish) {
          this.scribeCommitResolver = null;
        }
        resolve('');
      }, timeoutMs);
      const finish = (txt: string) => {
        window.clearTimeout(tid);
        resolve(txt);
      };
      this.scribeCommitResolver = finish;
      try {
        ws.send(
          JSON.stringify({
            message_type: 'input_audio_chunk',
            audio_base_64: '',
            commit: true,
            sample_rate: 16000,
          })
        );
      } catch {
        finish('');
      }
    });
    this.closeScribeSocketImmediate();
    // Quietly replenish single-use token for next button press ($0 until WS opens!)
    void this.prefetchScribeToken();
    return committed;
  }

  private closeScribeSocketImmediate() {
    this.scribeWsEpoch += 1;
    this.scribeWsReady = false;
    this.scribeWsConnecting = false;
    this.scribePendingPcmFrames = [];
    const resolver = this.scribeCommitResolver;
    this.scribeCommitResolver = null;
    if (resolver) resolver('');
    if (this.scribeWs) {
      const ws = this.scribeWs;
      this.scribeWs = null;
      try {
        ws.onclose = null;
        ws.onerror = null;
        ws.onmessage = null;
        ws.close();
      } catch {
        // ignore
      }
    }
  }

  private async requestElevenLabsScribeStt(
    pcmChunks: Int16Array[],
    timeoutMs = 5500,
    externalSignal?: AbortSignal
  ): Promise<string> {
    if (pcmChunks.length === 0) return '';
    const trimmed = trimSilenceFromPcm16Chunks(pcmChunks);
    const wavB64 = encodePcm16ChunksToWavBase64(trimmed, 16000);
    if (wavB64.length < 160) return '';

    const ac = new AbortController();
    const timer = window.setTimeout(() => ac.abort(), timeoutMs);
    const onExtAbort = () => ac.abort();
    externalSignal?.addEventListener('abort', onExtAbort, { once: true });
    try {
      const resp = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode: 'stt_elevenlabs',
          audioBase64: wavB64,
        }),
        signal: ac.signal,
      });
      window.clearTimeout(timer);
      if (!resp.ok) return '';
      const data = (await resp.json()) as { ok?: boolean; text?: string };
      return typeof data?.text === 'string' ? data.text.replace(/\s+/g, ' ').trim() : '';
    } catch {
      window.clearTimeout(timer);
      return '';
    } finally {
      externalSignal?.removeEventListener('abort', onExtAbort);
    }
  }

  private startBrowserSpeechRecognition() {
    // Live ElevenLabs `scribe_v3_live` WebSocket STT:
    // Opens lazily on first spoken syllable (rms >= 0.010) so silent mic taps bill $0!
    this.stopBrowserSpeechRecognition();
    this.scribePendingPcmFrames = [];
    void this.prefetchScribeToken();
  }

  private stopBrowserSpeechRecognition() {
    this.liveSttEpoch += 1;
    if (this.liveSttTimerId !== null) {
      window.clearInterval(this.liveSttTimerId);
      this.liveSttTimerId = null;
    }
    if (this.liveSttAbort) {
      try {
        this.liveSttAbort.abort();
      } catch {
        // ignore
      }
      this.liveSttAbort = null;
    }
    this.liveSttInFlight = false;
    if (this.speechRecognition) {
      const recog = this.speechRecognition;
      this.speechRecognition = null;
      try {
        recog.abort();
      } catch {
        // ignore
      }
    }
  }

  private syncMirvikAudioCaptionFrame(finalize = false) {
    if (this.mirvikCaptionSegments.length === 0) return;

    if (finalize || !this.playCtx) {
      let lastSpoken: ScheduledCaptionSegment | null = null;
      for (let i = this.mirvikCaptionSegments.length - 1; i >= 0; i--) {
        if (!this.mirvikCaptionSegments[i].isFiller && this.mirvikCaptionSegments[i].text) {
          lastSpoken = this.mirvikCaptionSegments[i];
          break;
        }
      }
      if (!lastSpoken) return;
      this.emitCaption({
        speaker: 'mirvik',
        phase: 'idle',
        fullText: lastSpoken.text,
        revealedChars: lastSpoken.text.length,
        isStreaming: false,
      });
      return;
    }

    const now = this.playCtx.currentTime;
    let activeSeg: ScheduledCaptionSegment | null = null;

    for (let i = 0; i < this.mirvikCaptionSegments.length; i++) {
      const seg = this.mirvikCaptionSegments[i];
      if (now < seg.startTime) {
        break;
      }
      activeSeg = seg;
    }

    if (!activeSeg) return;

    // Millisecond-exact audio-visual face synchronization: switch 3D mascot face & trigger GSAP
    // impulse on the EXACT audio sample (`now >= activeSeg.startTime`) when each emotion chunk begins!
    if (activeSeg.segId !== this.activePlayingSegId) {
      this.activePlayingSegId = activeSeg.segId;
      this.emitFacePose(activeSeg.face, activeSeg.mood);
    }

    if (activeSeg.isFiller || !activeSeg.text) return;

    const segDur = Math.max(0.18, activeSeg.duration);
    const elapsed = Math.max(0, now - activeSeg.startTime);
    let revealed = activeSeg.text.length;
    if (elapsed < segDur) {
      const progress = Math.max(0, Math.min(1, elapsed / segDur));
      const rawIdx = Math.max(1, Math.ceil(activeSeg.text.length * progress));
      const nextSpace = activeSeg.text.indexOf(' ', rawIdx);
      const smoothIdx = nextSpace > 0 && nextSpace - rawIdx <= 3 ? nextSpace : rawIdx;
      revealed = Math.min(activeSeg.text.length, smoothIdx);
    }

    this.emitCaption({
      speaker: 'mirvik',
      phase: 'speaking',
      fullText: activeSeg.text,
      revealedChars: revealed,
      isStreaming: true,
    });
  }

  private emitFacePose(facePose: MirvikMood, archetypeHint: string) {
    const liveKey = mapOmniArchetypeToMirvikMood(archetypeHint || facePose).liveKey;
    this.callbacks.onMirvikMoodChange?.(facePose, liveKey);
    for (const sub of this.extraSubscribers) {
      sub.onMirvikMoodChange?.(facePose, liveKey);
    }
  }

  private emitMood(rawMood: string, explicitFace?: string) {
    const mapped = mapOmniArchetypeToMirvikMood(rawMood);
    const face = explicitFace ? resolveExplicitFacePose(explicitFace, rawMood) : mapped.mood;
    this.callbacks.onMirvikMoodChange?.(face, mapped.liveKey);
    for (const sub of this.extraSubscribers) {
      sub.onMirvikMoodChange?.(face, mapped.liveKey);
    }
  }

  private advanceAffectStateFromSpeech(
    spokenRaw: string,
    peakRms = 0.08,
    durationMs = 1500
  ): MirvikAffectState {
    const clean = spokenRaw.replace(/\s+/g, ' ').trim();
    const lower = clean.toLowerCase();
    const prev = this.affectState;
    let patience = prev.patience;
    let mistakeStreak = prev.mistakeStreak;
    const vocalEnergy = Math.min(
      100,
      Math.max(38, Math.round(52 + Math.min(0.32, peakRms) * 145))
    );
    let directive: MirvikAffectDirective = 'warm_hook';

    const isProvoking =
      /(tentak|kallavaram|jinni|ahmoq|boshqovoq|mazgi|aldama|yolg['‘ʻ]?on|bilmaysan|zerikarli|yo['‘ʻ]?qol|asab|baqirma|iflos|kasofat|hazillashma)/i.test(
        lower
      ) || peakRms >= 0.25;

    const isGenuineStruggle =
      !isProvoking &&
      /(tushunmadim|tushunmayapman|qiyin|bilmadim|bilmayapman|chalkash|oddiyroq|yordam|charchadim|kayfiyatim\s*yo['‘ʻ]?q|o['‘ʻ]?xshamayapti)/i.test(
        lower
      );

    const isPlayfulJoke =
      !isProvoking &&
      /(xaxa|haha|hazil|besh\s*emasmi|uxla|dangasa|erinchoq|eee\b|voy\b|rostdanmi|yo['‘ʻ]?g['‘ʻ]?[- ]?e)/i.test(
        lower
      );

    const isRepeatedOrLazy =
      clean.length > 0 &&
      (lower === this.lastUserNormalizedText ||
        (clean.length <= 5 && durationMs < 1100 && prev.turnCount >= 1));

    if (clean) {
      this.lastUserNormalizedText = lower;
    }

    if (isGenuineStruggle) {
      // Instant emotional reset when student genuinely struggles: drop sarcasm, rescue warmly!
      mistakeStreak = 0;
      patience = Math.max(72, Math.min(95, patience + 18));
      directive = 'gentle_rescue';
    } else if (isProvoking) {
      mistakeStreak += 1;
      patience = Math.max(12, patience - 28);
      directive = patience <= 48 ? 'sharp_roast' : 'playful_tease';
    } else if (isRepeatedOrLazy) {
      mistakeStreak += 1;
      patience = Math.max(18, patience - 22);
      directive = patience <= 36 ? 'sharp_roast' : 'exasperated_sigh';
    } else if (isPlayfulJoke) {
      patience = Math.max(35, patience - 6);
      directive = patience <= 34 ? 'sharp_roast' : 'playful_tease';
    } else {
      // Serious / curious question -> quick cool-down back into smart charismatic buddy
      mistakeStreak = Math.max(0, mistakeStreak - 1);
      patience = Math.min(94, patience + (patience < 40 ? 22 : 10));
      directive = patience < 42 ? 'playful_tease' : 'warm_hook';
    }

    this.affectState = {
      register: 'sen',
      patience,
      energy: isGenuineStruggle ? 62 : isProvoking ? 96 : vocalEnergy,
      mistakeStreak,
      idleCount: 0,
      turnCount: prev.turnCount + 1,
      directive,
    };
    return this.affectState;
  }

  private advanceAffectStateForSystemKind(kind: VoiceTurnRequest['kind']): MirvikAffectState {
    const prev = this.affectState;
    if (kind === 'opening') {
      this.affectState = createInitialAffectState();
      return this.affectState;
    }
    if (kind === 'sim_ready') {
      this.affectState = {
        ...prev,
        register: 'sen',
        energy: 90,
        idleCount: 0,
        directive: 'hyped_eureka',
      };
      return this.affectState;
    }
    if (kind === 'user_touch') {
      this.affectState = {
        ...prev,
        register: 'sen',
        patience: Math.min(96, prev.patience + 12),
        energy: 88,
        idleCount: 0,
        mistakeStreak: 0,
        directive: 'hyped_eureka',
      };
      return this.affectState;
    }
    if (kind === 'nudge') {
      const nextIdle = prev.idleCount + 1;
      const nextPatience = Math.max(15, prev.patience - 24);
      this.affectState = {
        ...prev,
        register: 'sen',
        patience: nextPatience,
        energy: nextPatience <= 35 ? 86 : 64,
        idleCount: nextIdle,
        mistakeStreak: prev.mistakeStreak + 1,
        directive: nextPatience <= 35 ? 'sharp_roast' : 'exasperated_sigh',
      };
      return this.affectState;
    }
    return this.affectState;
  }

  private scheduleMicroFillerPrewarm() {
    // Template-free mode: never waste Modal GPU / network slots pre-fetching canned fillers!
  }

  private playInstantSameSpeakerMicroFiller(_directive: MirvikAffectDirective) {
    // Template-free mode: zero canned micro-fillers!
  }

  getState(): GeminiLiveConnectionState {
    return this.state;
  }

  isMicMuted(): boolean {
    return this.micMuted;
  }

  isUserRecording(): boolean {
    return this.isRecordingUserAudio;
  }

  getManualRecordingElapsedMs(): number {
    if (!this.isRecordingUserAudio) return 0;
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    return Math.max(0, now - this.manualRecordStartedAt);
  }

  private setState(next: GeminiLiveConnectionState, errUz?: string) {
    this.state = next;
    this.callbacks.onStateChange?.(next, errUz);
    for (const sub of this.extraSubscribers) {
      sub.onStateChange?.(next, errUz);
    }
  }

  unlockPlaybackAudio() {
    this.ensurePlaybackContext();
  }

  startMicrophoneInGesture(): Promise<void> {
    this.isRecordingUserAudio = false;
    this.micMuted = true;
    this.emitMicMuted(true);
    if (!this.micCtx && typeof window !== 'undefined') {
      const Ctx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (Ctx) {
        this.micCtx = new Ctx();
      }
    }
    if (this.micCtx && this.micCtx.state === 'suspended') {
      void this.micCtx.resume().catch(() => {});
    }
    return this.startMicrophoneCapture();
  }

  /**
   * Warms up the Modal L4/A10 `MirvikOmniVoice` GPU container ONLY when ElevenLabs
   * has fallen back to Modal (avoids burning idle GPU cost during Variant 1 live testing).
   */
  private elevenLabsDisabledForSession = false;
  private elevenInFlightCount = 0;
  private readonly elevenMaxConcurrency = 2;
  private elevenWaitQueue: Array<() => void> = [];

  private async acquireElevenSlot(signal: AbortSignal): Promise<boolean> {
    if (signal.aborted) return false;
    if (this.elevenInFlightCount < this.elevenMaxConcurrency) {
      this.elevenInFlightCount += 1;
      return true;
    }
    return await new Promise<boolean>((resolve) => {
      const onAbort = () => {
        const idx = this.elevenWaitQueue.indexOf(grant);
        if (idx >= 0) this.elevenWaitQueue.splice(idx, 1);
        resolve(false);
      };
      const grant = () => {
        signal.removeEventListener('abort', onAbort);
        if (signal.aborted) {
          this.releaseElevenSlot();
          resolve(false);
          return;
        }
        resolve(true);
      };
      signal.addEventListener('abort', onAbort, { once: true });
      this.elevenWaitQueue.push(grant);
    });
  }

  private releaseElevenSlot() {
    const next = this.elevenWaitQueue.shift();
    if (next) {
      next();
    } else {
      this.elevenInFlightCount = Math.max(0, this.elevenInFlightCount - 1);
    }
  }

  prewarmToken(minIntervalMs = 60000): Promise<void> {
    if (!this.elevenLabsDisabledForSession) {
      return Promise.resolve();
    }
    const now = Date.now();
    if (now - this.lastWarmupAt < minIntervalMs) {
      return Promise.resolve();
    }
    this.lastWarmupAt = now;
    return fetch(`${MODAL_OMNIVOICE_BASE_URL}/warmup`, {
      method: 'GET',
      mode: 'cors',
    })
      .then(() => undefined)
      .catch(() => undefined);
  }

  private clearBridgeQuietTimer() {
    if (this.bridgeQuietTimerId !== null) {
      window.clearTimeout(this.bridgeQuietTimerId);
      this.bridgeQuietTimerId = null;
    }
  }

  setSimulationPreparing(preparing: boolean) {
    this.isSimPreparing = preparing;
    if (!preparing) {
      this.silenceNudgeCount = 0;
      this.clearBridgeQuietTimer();
    }
  }

  setCurrentStepId(stepId: string | null) {
    if (stepId && stepId.trim()) {
      this.currentStepId = stepId.trim();
    }
  }

  private pushHistory(role: 'user' | 'mirvik', text: string) {
    const clean = text.replace(/\s+/g, ' ').trim().slice(0, 280);
    if (!clean) return;
    this.conversationHistory.push({ role, text: clean });
    if (this.conversationHistory.length > 10) {
      this.conversationHistory = this.conversationHistory.slice(-10);
    }
  }

  private resetManualRecordBuffers() {
    this.manualRecordChunks = [];
    this.manualRecordDurationMs = 0;
    this.manualRecordPeakRms = 0;
    this.manualRecordStartedAt = 0;
    this.isRecordingUserAudio = false;
  }

  private abortActiveTurn() {
    this.turnEpoch += 1;
    this.isGeneratingTurn = false;
    if (this.activeTurnAbort) {
      try {
        this.activeTurnAbort.abort();
      } catch {
        // ignore
      }
      this.activeTurnAbort = null;
    }
    this.playbackChain = Promise.resolve();
  }

  /**
   * Instant 0ms Barge-In: flushes all playing/queued AudioBuffers and aborts in-flight synthesis.
   */
  interruptPlayback() {
    for (const src of this.scheduledSources) {
      try {
        src.onended = null;
        src.stop();
      } catch {
        // ignore
      }
    }
    this.scheduledSources.clear();
    this.mirvikCaptionSegments = [];
    this.activePlayingSegId = -1;
    this.lastScheduledArchetype = null;
    if (this.playCtx) {
      this.nextPlayTime = this.playCtx.currentTime;
    }
    if (this.levelRafId !== null) {
      cancelAnimationFrame(this.levelRafId);
      this.levelRafId = null;
    }
    this.emitSpeaking(false, 0);
  }

  private ensurePlaybackContext(): AudioContext {
    if (!this.playCtx) {
      const Ctx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.playCtx = new Ctx({ sampleRate: 24000 });
      this.analyser = this.playCtx.createAnalyser();
      this.analyser.fftSize = 256;
      this.analyser.smoothingTimeConstant = 0.55;
      this.playGain = this.playCtx.createGain();
      this.playGain.gain.value = this.speakerMuted ? 0 : 1.0;
      this.playGain.connect(this.analyser);
      this.analyser.connect(this.playCtx.destination);
    }
    if (this.playCtx.state === 'suspended') {
      void this.playCtx.resume().catch(() => {});
    }
    return this.playCtx;
  }

  private startMouthLevelLoop() {
    if (this.levelRafId !== null) return;
    const samples = new Uint8Array(128);

    const tick = () => {
      if (this.scheduledSources.size === 0 || !this.analyser) {
        this.levelRafId = null;
        this.emitSpeaking(false, 0);
        this.syncMirvikAudioCaptionFrame(true);
        this.onAllPlaybackDrained();
        return;
      }

      this.analyser.getByteTimeDomainData(samples);
      let sumSq = 0;
      for (let i = 0; i < samples.length; i++) {
        const norm = (samples[i] - 128) / 128;
        sumSq += norm * norm;
      }
      const rms = Math.sqrt(sumSq / samples.length);
      const level = rms > 0.008 ? Math.min(1, rms * 4.8) : 0.1;
      this.emitSpeaking(true, level);
      this.syncMirvikAudioCaptionFrame(false);
      this.levelRafId = requestAnimationFrame(tick);
    };

    this.levelRafId = requestAnimationFrame(tick);
  }

  private onAllPlaybackDrained() {
    if (this.intentionalClose || this.state !== 'connected') return;
    if (this.isGeneratingTurn || this.scheduledSources.size > 0 || this.isRecordingUserAudio) return;

    if (this.pendingQueuedTurn) {
      const nextReq = this.pendingQueuedTurn;
      this.pendingQueuedTurn = null;
      void this.runHeliumVoiceTurn(nextReq);
    }
  }

  private async fetchOmniVoiceAudioBuffer(
    ttsText: string,
    mood: OmniArchetype,
    signal: AbortSignal,
    sentenceIndex = 0
  ): Promise<AudioBuffer | null> {
    if (!ttsText.trim() || signal.aborted) return null;

    let rawAudioBytes: ArrayBuffer | null = null;

    // PRIMARY (VARIANT 1): ElevenLabs v4 Turbo live acting via server proxy
    // Strictly capped at 2 concurrent requests (ElevenLabs Free-Tier limit) so HTTP 429 never fires mid-turn!
    if (!this.elevenLabsDisabledForSession && !signal.aborted) {
      const gotSlot = await this.acquireElevenSlot(signal);
      if (gotSlot) {
        try {
          for (let attempt = 0; attempt < 2; attempt++) {
            if (signal.aborted) break;
            if (attempt > 0) {
              await new Promise<void>((resolve) => {
                const tid = window.setTimeout(resolve, 480);
                signal.addEventListener(
                  'abort',
                  () => {
                    window.clearTimeout(tid);
                    resolve();
                  },
                  { once: true }
                );
              });
              if (signal.aborted) break;
            }
            const elResp = await fetch('/api/chat', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                mode: 'elevenlabs_tts',
                text: ttsText,
                mood,
              }),
              signal,
            });
            if (elResp.ok) {
              rawAudioBytes = await elResp.arrayBuffer();
              break;
            }
            const errCode = (elResp.headers.get('X-TTS-Error-Code') || '').toLowerCase();
            if (elResp.status === 429 && errCode === 'concurrent_limit_exceeded') {
              // Transient concurrency spike -> retry once inside slot, NEVER kill ElevenLabs for session!
              continue;
            }
            if (
              elResp.status === 401 ||
              elResp.status === 402 ||
              (elResp.status === 429 && errCode === 'quota_exceeded')
            ) {
              // Credits exhausted or auth failed -> switch this session cleanly to Modal OmniVoice fallback
              this.elevenLabsDisabledForSession = true;
              void this.prewarmToken(0);
            }
            break;
          }
        } catch {
          if (signal.aborted) return null;
        } finally {
          this.releaseElevenSlot();
        }
      }
    }

    // AUTOMATIC FALLBACK: Modal L4 OmniVoice (Farruh) if ElevenLabs is unavailable or out of credits
    if (!rawAudioBytes && !signal.aborted) {
      const modalSafeText = ttsText
        .replace(/\[[^\]]{1,32}\]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
      if (!modalSafeText) return null;

      const fastFirst = sentenceIndex === 0;
      const stepCount = fastFirst ? 8 : 10;
      const audioFormat = fastFirst ? 'wav' : 'mp3';

      try {
        // Use `text/plain` (CORS simple request) so Chrome sends ZERO `OPTIONS` preflight round-trips!
        const directResp = await fetch(`${MODAL_OMNIVOICE_BASE_URL}/speak`, {
          method: 'POST',
          mode: 'cors',
          headers: { 'Content-Type': 'text/plain;charset=UTF-8' },
          body: JSON.stringify({
            text: modalSafeText,
            mood,
            speed: 1.0,
            num_step: stepCount,
            format: audioFormat,
          }),
          signal,
        });
        if (directResp.ok) {
          rawAudioBytes = await directResp.arrayBuffer();
        }
      } catch {
        if (signal.aborted) return null;
      }

      // Automatic server-proxy fallback if direct `*.modal.run` was blocked by client firewall
      if (!rawAudioBytes && !signal.aborted) {
        try {
          const fallbackResp = await fetch('/api/chat', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              mode: 'omnivoice_tts',
              text: modalSafeText,
              mood,
              speed: 1.0,
            }),
            signal,
          });
          if (fallbackResp.ok) {
            rawAudioBytes = await fallbackResp.arrayBuffer();
          }
        } catch {
          return null;
        }
      }
    }

    if (!rawAudioBytes || rawAudioBytes.byteLength < 128 || signal.aborted) {
      return null;
    }

    try {
      const ctx = this.ensurePlaybackContext();
      return await ctx.decodeAudioData(rawAudioBytes.slice(0));
    } catch {
      return null;
    }
  }

  private pcm16Base64ToAudioBuffer(b64: string, sampleRate = 16000): AudioBuffer | null {
    try {
      const rawBuf = base64ToArrayBuffer(b64);
      const sampleCount = Math.floor(rawBuf.byteLength / 2);
      if (sampleCount < 16) return null;
      const ctx = this.ensurePlaybackContext();
      const audioBuf = ctx.createBuffer(1, sampleCount, sampleRate);
      const out = audioBuf.getChannelData(0);
      const view = new DataView(rawBuf);
      for (let i = 0; i < sampleCount; i++) {
        out[i] = view.getInt16(i * 2, true) / 32768;
      }
      return audioBuf;
    } catch {
      return null;
    }
  }

  private scheduleDecodedAudioBuffer(
    audioBuf: AudioBuffer,
    captionText = '',
    archetype: OmniArchetype = 'friendly',
    facePose: MirvikMood = 'friendly',
    customPauseSec?: number,
    isFiller = false
  ) {
    const ctx = this.ensurePlaybackContext();
    if (!this.playGain) return;

    const src = ctx.createBufferSource();
    src.buffer = audioBuf;
    src.connect(this.playGain);

    const now = ctx.currentTime;
    if (this.nextPlayTime < now + 0.015) {
      this.nextPlayTime = now + 0.025;
    }

    const startTime = this.nextPlayTime;
    const cleanCaption = captionText.replace(/\s+/g, ' ').trim();
    if (cleanCaption || isFiller) {
      this.mirvikCaptionSegments.push({
        segId: this.nextCaptionSegId++,
        text: cleanCaption,
        mood: archetype,
        face: facePose,
        startTime,
        duration: audioBuf.duration,
        isFiller,
      });
    }

    this.scheduledSources.add(src);
    src.onended = () => {
      this.scheduledSources.delete(src);
      if (this.scheduledSources.size === 0) {
        this.emitSpeaking(false, 0);
        this.syncMirvikAudioCaptionFrame(true);
        this.onAllPlaybackDrained();
      }
    };

    // Natural human prosodic breath pause: 180-220ms when emotion shifts, 105ms within same mood
    const moodShifted =
      this.lastScheduledArchetype !== null && this.lastScheduledArchetype !== archetype;
    this.lastScheduledArchetype = archetype;
    const defaultGap = moodShifted ? 0.19 : 0.105;
    const gapSec =
      typeof customPauseSec === 'number' && Number.isFinite(customPauseSec)
        ? Math.max(0.06, Math.min(0.32, customPauseSec))
        : defaultGap;

    src.start(startTime);
    this.nextPlayTime += audioBuf.duration + gapSec;
    this.startMouthLevelLoop();
  }

  /**
   * Gapless zero-decode PCM packet scheduler for inline `eleven_v4_turbo` streaming.
   * Schedules sub-second PCM slices with 0ms internal gap so first sound plays in <1.5s!
   */
  private scheduleStreamingPcmSlice(
    audioBuf: AudioBuffer,
    captionSegmentRef: { seg: ScheduledCaptionSegment | null },
    captionText: string,
    archetype: OmniArchetype,
    facePose: MirvikMood
  ) {
    const ctx = this.ensurePlaybackContext();
    if (!this.playGain) return;

    const src = ctx.createBufferSource();
    src.buffer = audioBuf;
    src.connect(this.playGain);

    const now = ctx.currentTime;
    if (this.nextPlayTime < now + 0.012) {
      this.nextPlayTime = now + 0.018;
    }
    const startTime = this.nextPlayTime;

    if (!captionSegmentRef.seg) {
      const cleanCaption = captionText.replace(/\s+/g, ' ').trim();
      if (cleanCaption) {
        const seg: ScheduledCaptionSegment = {
          segId: this.nextCaptionSegId++,
          text: cleanCaption,
          mood: archetype,
          face: facePose,
          startTime,
          duration: audioBuf.duration,
          isFiller: false,
        };
        this.mirvikCaptionSegments.push(seg);
        captionSegmentRef.seg = seg;
      }
    } else {
      captionSegmentRef.seg.duration += audioBuf.duration;
    }

    this.scheduledSources.add(src);
    src.onended = () => {
      this.scheduledSources.delete(src);
      if (this.scheduledSources.size === 0) {
        this.emitSpeaking(false, 0);
        this.syncMirvikAudioCaptionFrame(true);
        this.onAllPlaybackDrained();
      }
    };

    src.start(startTime);
    this.nextPlayTime += audioBuf.duration;
    this.startMouthLevelLoop();
  }

  private executeModelAction(
    toolName: string,
    args: Record<string, unknown>
  ): { triggeredRegen: boolean } {
    if (toolName === 'set_mirvik_mood') {
      this.emitMood(String(args.mood || 'friendly'));
      return { triggeredRegen: false };
    }

    if (toolName === 'regenerate_simulation') {
      if (!this.simulationReadyManifest || !this.activeBridgeSession?.onRegenerateSimulation) {
        return { triggeredRegen: false };
      }
      const newAnalogy = String(args.newAnalogy || '').trim().slice(0, 180) || 'yangi sodda hayotiy misol';
      const confusionPoint =
        String(args.confusionPoint || '').trim().slice(0, 220) || 'sodda hayotiy tushuntirish';
      const ack = this.activeBridgeSession.onRegenerateSimulation({
        newAnalogy,
        confusionPoint,
      });
      if (typeof ack.remainingRegens === 'number') {
        this.remainingRegens = ack.remainingRegens;
      }
      if (ack.status === 'started') {
        this.isSimPreparing = true;
        this.silenceNudgeCount = 0;
        return { triggeredRegen: true };
      }
      return { triggeredRegen: false };
    }

    if (!this.activeRuntimeRouter) {
      return { triggeredRegen: false };
    }

    if (toolName === 'visual_goto' && typeof args.stepId === 'string' && args.stepId.trim()) {
      this.currentStepId = args.stepId.trim();
    }
    this.activeRuntimeRouter.executeToolCall(toolName, args);
    return { triggeredRegen: false };
  }

  private resolveActiveTopicAndContext(): { topic: string; userContext: string } {
    if (this.activeBridgeSession) {
      return {
        topic: this.activeBridgeSession.topic,
        userContext: this.activeBridgeSession.userContext,
      };
    }
    if (this.activeVisualSession) {
      return {
        topic: this.activeVisualSession.manifest.titleUz || 'Interaktiv dars',
        userContext: this.activeVisualSession.personaLabelUz || '',
      };
    }
    return {
      topic: this.simulationReadyManifest?.titleUz || 'Erkin suhbat',
      userContext: '',
    };
  }

  private async runHeliumVoiceTurn(req: VoiceTurnRequest): Promise<void> {
    if (this.intentionalClose || this.state !== 'connected') return;

    this.clearBridgeQuietTimer();
    const mySessionEpoch = this.sessionEpoch;
    const myTurnEpoch = ++this.turnEpoch;

    if (this.activeTurnAbort) {
      try {
        this.activeTurnAbort.abort();
      } catch {
        // ignore
      }
    }
    const ac = new AbortController();
    this.activeTurnAbort = ac;
    this.isGeneratingTurn = true;
    this.playbackChain = Promise.resolve();
    if (this.scheduledSources.size === 0) {
      this.mirvikCaptionSegments = [];
      this.activePlayingSegId = -1;
      this.lastScheduledArchetype = null;
    }

    if (!req.skipAffectAdvance) {
      if (req.kind === 'user_text' && req.userText) {
        this.advanceAffectStateFromSpeech(req.userText, 0.1, 1600);
      } else if (req.kind !== 'user_audio') {
        this.advanceAffectStateForSystemKind(req.kind);
      }
    }

    this.emitCaption({
      speaker: 'mirvik',
      phase: 'thinking',
      fullText: '',
      revealedChars: 0,
      isStreaming: true,
    });

    const { topic, userContext } = this.resolveActiveTopicAndContext();
    const simReady = Boolean(this.simulationReadyManifest || this.activeVisualSession);
    const activeManifest =
      this.simulationReadyManifest || this.activeVisualSession?.manifest || null;

    let currentArchetype: OmniArchetype = 'friendly';
    let transcribedUserText = req.userText ? req.userText.trim() : '';
    let fullMirvikDisplay = '';
    let regenCalledInTurn = false;
    let ignoredTurn = false;

    const inlineAudioSlots = new Map<
      number,
      {
        ttsText: string;
        mood: OmniArchetype;
        settled: boolean;
        resolve: (buf: AudioBuffer | null) => void;
      }
    >();

    const pcmStreamSlots = new Map<
      number,
      {
        ttsText: string;
        mood: OmniArchetype;
        chunks: AudioBuffer[];
        done: boolean;
        fallback: boolean;
        notify: (() => void) | null;
      }
    >();

    const wakePcmSlot = (slot: { notify: (() => void) | null }) => {
      if (slot.notify) {
        const fn = slot.notify;
        slot.notify = null;
        fn();
      }
    };

    ac.signal.addEventListener(
      'abort',
      () => {
        for (const slot of pcmStreamSlots.values()) {
          slot.done = true;
          wakePcmSlot(slot);
        }
      },
      { once: true }
    );

    const handleEvent = (ev: NdjsonVoiceEvent) => {
      if (
        this.intentionalClose ||
        mySessionEpoch !== this.sessionEpoch ||
        myTurnEpoch !== this.turnEpoch ||
        ac.signal.aborted
      ) {
        return;
      }

      if (ev.type === 'ignore') {
        ignoredTurn = true;
        return;
      }

      if (ev.type === 'mood' && ev.mood) {
        const mapped = mapOmniArchetypeToMirvikMood(ev.mood);
        currentArchetype = mapped.archetype;
        if (this.scheduledSources.size === 0) {
          this.emitMood(ev.mood);
        }
        return;
      }

      if (ev.type === 'user' && ev.text) {
        transcribedUserText = ev.text.trim();
        if (transcribedUserText) {
          this.emitUserTranscript(transcribedUserText, true);
          if (req.kind === 'user_audio') {
            this.advanceAffectStateFromSpeech(transcribedUserText, 0.1, 1800);
          }
        }
        return;
      }

      if (ev.type === 'act' && ev.tool) {
        const res = this.executeModelAction(ev.tool, ev.args || {});
        if (res.triggeredRegen) {
          regenCalledInTurn = true;
        }
        return;
      }

      if (ev.type === 'audio' && typeof ev.index === 'number' && ev.data) {
        const slot = inlineAudioSlots.get(ev.index);
        if (!slot || slot.settled) return;
        slot.settled = true;
        const b64Data = ev.data;
        void (async () => {
          try {
            const rawBuf = base64ToArrayBuffer(b64Data);
            if (rawBuf.byteLength < 128 || ac.signal.aborted) {
              slot.resolve(null);
              return;
            }
            const ctx = this.ensurePlaybackContext();
            const decoded = await ctx.decodeAudioData(rawBuf.slice(0));
            slot.resolve(decoded);
          } catch {
            const fallbackBuf = await this.fetchOmniVoiceAudioBuffer(
              slot.ttsText,
              slot.mood,
              ac.signal,
              ev.index
            );
            slot.resolve(fallbackBuf);
          }
        })();
        return;
      }

      if (ev.type === 'pcm' && typeof ev.index === 'number' && ev.data) {
        const pSlot = pcmStreamSlots.get(ev.index);
        if (!pSlot) return;
        const buf = this.pcm16Base64ToAudioBuffer(ev.data, ev.sampleRate || 16000);
        if (buf) {
          pSlot.chunks.push(buf);
          wakePcmSlot(pSlot);
        }
        return;
      }

      if (ev.type === 'pcm_end' && typeof ev.index === 'number') {
        const pSlot = pcmStreamSlots.get(ev.index);
        if (!pSlot) return;
        pSlot.done = true;
        wakePcmSlot(pSlot);
        return;
      }

      if (ev.type === 'audio_fallback' && typeof ev.index === 'number') {
        if (ev.disableEleven) {
          this.elevenLabsDisabledForSession = true;
          void this.prewarmToken(0);
        }
        const pSlot = pcmStreamSlots.get(ev.index);
        if (pSlot) {
          pSlot.fallback = true;
          pSlot.done = true;
          wakePcmSlot(pSlot);
          return;
        }
        const slot = inlineAudioSlots.get(ev.index);
        if (!slot || slot.settled) return;
        slot.settled = true;
        void this.fetchOmniVoiceAudioBuffer(slot.ttsText, slot.mood, ac.signal, ev.index).then(
          (buf) => slot.resolve(buf)
        );
        return;
      }

      if (ev.type === 'say' && ev.ttsText) {
        const sayMood = ev.mood
          ? mapOmniArchetypeToMirvikMood(ev.mood).archetype
          : currentArchetype;
        const sayFace = resolveExplicitFacePose(ev.face, ev.mood || sayMood);
        const pauseAfterSec =
          typeof ev.pauseMs === 'number' && ev.pauseMs >= 0 ? ev.pauseMs / 1000 : undefined;
        const sayIdx = typeof ev.index === 'number' ? ev.index : 0;

        if (ev.mood) {
          currentArchetype = sayMood;
        }
        // Preview face ONLY for chunk #0 while waiting for AUDIO#0 if nothing is playing yet;
        // chunks #1..#N MUST wait for their exact WebAudio `startTime` in `syncMirvikAudioCaptionFrame`!
        if (sayIdx === 0 && this.scheduledSources.size === 0) {
          this.emitFacePose(sayFace, sayMood);
        }

        const disp = (ev.displayText || ev.ttsText).trim();
        if (disp) {
          fullMirvikDisplay = fullMirvikDisplay ? `${fullMirvikDisplay} ${disp}` : disp;
          this.emitMirvikTranscript(fullMirvikDisplay, false);
          // Show chunk #0 text on screen at 0ms as soon as LLM emits it (never freeze on "Javob tayyorlanmoqda"!)
          if (sayIdx === 0 && this.scheduledSources.size === 0) {
            this.emitCaption({
              speaker: 'mirvik',
              phase: 'speaking',
              fullText: disp,
              revealedChars: disp.length,
              isStreaming: true,
            });
          }
        }

        if (ev.inlineAudio) {
          const pSlot = {
            ttsText: ev.ttsText!,
            mood: sayMood,
            chunks: [] as AudioBuffer[],
            done: false,
            fallback: false,
            notify: null as (() => void) | null,
          };
          pcmStreamSlots.set(sayIdx, pSlot);

          this.playbackChain = this.playbackChain.then(async () => {
            const captionRef: { seg: ScheduledCaptionSegment | null } = { seg: null };
            let playedAnyPcm = false;

            while (!pSlot.done || pSlot.chunks.length > 0) {
              if (
                this.intentionalClose ||
                mySessionEpoch !== this.sessionEpoch ||
                myTurnEpoch !== this.turnEpoch ||
                ac.signal.aborted
              ) {
                return;
              }
              if (pSlot.chunks.length > 0) {
                const sliceBuf = pSlot.chunks.shift()!;
                playedAnyPcm = true;
                this.scheduleStreamingPcmSlice(sliceBuf, captionRef, disp, sayMood, sayFace);
              } else if (!pSlot.done) {
                await new Promise<void>((resolve) => {
                  pSlot.notify = resolve;
                });
              }
            }

            if (
              this.intentionalClose ||
              mySessionEpoch !== this.sessionEpoch ||
              myTurnEpoch !== this.turnEpoch ||
              ac.signal.aborted
            ) {
              return;
            }

            if (playedAnyPcm) {
              const moodShifted =
                this.lastScheduledArchetype !== null && this.lastScheduledArchetype !== sayMood;
              this.lastScheduledArchetype = sayMood;
              const defaultGap = moodShifted ? 0.19 : 0.105;
              const gapSec =
                typeof pauseAfterSec === 'number' && Number.isFinite(pauseAfterSec)
                  ? Math.max(0.06, Math.min(0.32, pauseAfterSec))
                  : defaultGap;
              this.nextPlayTime += gapSec;
              return;
            }

            // Fallback path if inline ElevenLabs PCM failed or quota ended
            const fallbackBuf = await this.fetchOmniVoiceAudioBuffer(
              pSlot.ttsText,
              sayMood,
              ac.signal,
              sayIdx
            );
            if (
              !fallbackBuf ||
              this.intentionalClose ||
              mySessionEpoch !== this.sessionEpoch ||
              myTurnEpoch !== this.turnEpoch ||
              ac.signal.aborted
            ) {
              return;
            }
            this.scheduleDecodedAudioBuffer(fallbackBuf, disp, sayMood, sayFace, pauseAfterSec, false);
          });
        } else {
          const audioPromise = this.fetchOmniVoiceAudioBuffer(
            ev.ttsText,
            sayMood,
            ac.signal,
            sayIdx
          );
          this.playbackChain = this.playbackChain.then(async () => {
            const buf = await audioPromise;
            if (
              !buf ||
              this.intentionalClose ||
              mySessionEpoch !== this.sessionEpoch ||
              myTurnEpoch !== this.turnEpoch ||
              ac.signal.aborted
            ) {
              return;
            }
            this.scheduleDecodedAudioBuffer(buf, disp, sayMood, sayFace, pauseAfterSec, false);
          });
        }
      }
    };

    const payloadJson = JSON.stringify({
      mode: 'helium_voice_turn',
      kind: req.kind,
      topic,
      userContext,
      simulationReady: simReady,
      compactManifest: simReady ? formatCompactManifestForTurn(activeManifest) : '',
      boardParams: this.latestBoardParams,
      derivedParams: req.derivedParams || this.latestDerivedParams,
      currentStepId: this.currentStepId,
      affectState: this.affectState,
      remainingRegens: this.remainingRegens,
      history: this.conversationHistory.slice(-8),
      ...(req.audioBase64 ? { audioBase64: req.audioBase64, mimeType: 'audio/wav' } : {}),
      ...(req.userText ? { userText: req.userText } : {}),
      ...(req.voiceEnergyHint ? { voiceEnergyHint: req.voiceEnergyHint } : {}),
      ...(typeof req.isRegen === 'boolean' ? { isRegen: req.isRegen } : {}),
      ...(req.analogyLabel ? { analogyLabel: req.analogyLabel } : {}),
      ...(req.lessonNumber ? { lessonNumber: req.lessonNumber } : {}),
    });

    let turnFailedStatus = 0;

    try {
      let resp: Response | null = null;
      for (let attempt = 0; attempt < 2; attempt++) {
        if (attempt > 0) {
          await new Promise<void>((resolve) => {
            const tid = window.setTimeout(resolve, 1100);
            ac.signal.addEventListener(
              'abort',
              () => {
                window.clearTimeout(tid);
                resolve();
              },
              { once: true }
            );
          });
          if (ac.signal.aborted || myTurnEpoch !== this.turnEpoch) return;
        }
        resp = await fetch('/api/chat', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: payloadJson,
          signal: ac.signal,
        });
        if (resp.ok && resp.body) break;
        if (resp.status !== 503 && resp.status !== 504 && resp.status !== 502) {
          break;
        }
      }

      if (!resp || !resp.ok || !resp.body) {
        turnFailedStatus = resp?.status ?? 503;
        throw new Error(`Voice turn HTTP ${turnFailedStatus}`);
      }

      const reader = resp.body.getReader();
      const decoder = new TextDecoder('utf-8');
      let ndjsonBuf = '';

      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        ndjsonBuf += decoder.decode(value, { stream: true });
        let nl = ndjsonBuf.indexOf('\n');
        while (nl !== -1) {
          const line = ndjsonBuf.slice(0, nl).trim();
          ndjsonBuf = ndjsonBuf.slice(nl + 1);
          nl = ndjsonBuf.indexOf('\n');
          if (!line) continue;
          try {
            const parsed = JSON.parse(line) as NdjsonVoiceEvent;
            handleEvent(parsed);
          } catch {
            // ignore malformed line
          }
        }
      }

      const tail = ndjsonBuf.trim();
      if (tail) {
        try {
          handleEvent(JSON.parse(tail) as NdjsonVoiceEvent);
        } catch {
          // ignore
        }
      }

      // Safety net: mark all inline PCM slots done when NDJSON closes so playbackChain never hangs
      for (const pSlot of pcmStreamSlots.values()) {
        if (!pSlot.done) {
          pSlot.done = true;
          wakePcmSlot(pSlot);
        }
      }

      // Safety net: if stream closed while any legacy inline audio slot wasn't resolved, trigger direct fallback
      for (const [idx, slot] of inlineAudioSlots.entries()) {
        if (!slot.settled) {
          slot.settled = true;
          void this.fetchOmniVoiceAudioBuffer(slot.ttsText, slot.mood, ac.signal, idx).then((buf) =>
            slot.resolve(buf)
          );
        }
      }

      await this.playbackChain;

      if (
        this.intentionalClose ||
        mySessionEpoch !== this.sessionEpoch ||
        myTurnEpoch !== this.turnEpoch ||
        ac.signal.aborted
      ) {
        return;
      }

      if (!ignoredTurn) {
        const finalUserSpeech = transcribedUserText || (req.speechHint ? req.speechHint.trim() : '');
        if (finalUserSpeech) {
          this.pushHistory('user', finalUserSpeech);
          if (!this.activeVisualSession && !this.activeBridgeSession) {
            this.maybeAutoOpenBoardFromSpeech(finalUserSpeech);
          }
          // Deterministic In-Window Regeneration Safety Net (handles confusion AND wrong-topic mismatch!)
          if (
            !regenCalledInTurn &&
            this.simulationReadyManifest &&
            this.activeBridgeSession?.onRegenerateSimulation &&
            USER_REGEN_INTENT_RE.test(finalUserSpeech)
          ) {
            const ack = this.activeBridgeSession.onRegenerateSimulation({
              newAnalogy: finalUserSpeech.slice(0, 160),
              confusionPoint: finalUserSpeech.slice(0, 200),
            });
            if (typeof ack.remainingRegens === 'number') {
              this.remainingRegens = ack.remainingRegens;
            }
            if (ack.status === 'started') {
              this.isSimPreparing = true;
              this.silenceNudgeCount = 0;
            }
          }
        }

        if (fullMirvikDisplay) {
          this.pushHistory('mirvik', fullMirvikDisplay);
          this.emitMirvikTranscript(fullMirvikDisplay, true);
        }
      }
    } catch {
      // Aborted by barge-in or transient Helium 429/503 — never leave "Javob tayyorlanmoqda..." stuck!
      if (
        !ac.signal.aborted &&
        !this.intentionalClose &&
        mySessionEpoch === this.sessionEpoch &&
        myTurnEpoch === this.turnEpoch &&
        this.mirvikCaptionSegments.length === 0
      ) {
        const errMsg =
          turnFailedStatus === 429
            ? 'Gemini Helium bepul kvota limiti to‘ldi (429) — yangi API kalit qo‘shing yoki limit yangilanishini kuting.'
            : turnFailedStatus > 0
              ? 'Gemini Helium hozir biroz band — qizil tugmani bosib turib qayta gapiring!'
              : '';
        this.emitCaption({
          speaker: 'mirvik',
          phase: 'idle',
          fullText: errMsg,
          revealedChars: errMsg.length,
          isStreaming: false,
        });
      }
    } finally {
      if (myTurnEpoch === this.turnEpoch) {
        this.isGeneratingTurn = false;
        this.activeTurnAbort = null;
        if (this.scheduledSources.size === 0) {
          if (
            !ac.signal.aborted &&
            !this.intentionalClose &&
            this.mirvikCaptionSegments.length === 0 &&
            turnFailedStatus === 0 &&
            !fullMirvikDisplay
          ) {
            this.emitCaption({
              speaker: 'idle',
              phase: 'idle',
              fullText: '',
              revealedChars: 0,
              isStreaming: false,
            });
          }
          this.onAllPlaybackDrained();
        }
      }
    }
  }

  injectSimulationReady(manifest: MirvoBundleManifest) {
    this.isSimPreparing = false;
    this.simulationReadyManifest = manifest;
    if (!this.currentStepId && Array.isArray(manifest.steps) && manifest.steps[0]?.id) {
      this.currentStepId = manifest.steps[0].id;
    }

    const req: VoiceTurnRequest = {
      kind: 'sim_ready',
      isRegen: false,
    };

    if (this.state !== 'connected') {
      this.pendingQueuedTurn = req;
      return;
    }

    if (this.isGeneratingTurn || this.scheduledSources.size > 0 || this.isRecordingUserAudio) {
      this.pendingQueuedTurn = req;
      return;
    }

    void this.runHeliumVoiceTurn(req);
  }

  injectNewSimulationReady(
    manifest: MirvoBundleManifest,
    analogyLabel: string,
    lessonNumber: number
  ) {
    this.isSimPreparing = false;
    this.simulationReadyManifest = manifest;
    this.currentStepId =
      Array.isArray(manifest.steps) && manifest.steps[0]?.id ? manifest.steps[0].id : null;

    const req: VoiceTurnRequest = {
      kind: 'sim_ready',
      isRegen: true,
      analogyLabel,
      lessonNumber,
    };

    if (this.state !== 'connected') {
      this.pendingQueuedTurn = req;
      return;
    }

    if (this.isGeneratingTurn || this.scheduledSources.size > 0 || this.isRecordingUserAudio) {
      this.pendingQueuedTurn = req;
      return;
    }

    void this.runHeliumVoiceTurn(req);
  }

  notifySwitchedSimulation(
    manifest: MirvoBundleManifest,
    labelUz: string,
    lessonNumber: number
  ) {
    this.simulationReadyManifest = manifest;
    this.currentStepId =
      Array.isArray(manifest.steps) && manifest.steps[0]?.id ? manifest.steps[0].id : null;
    this.pushHistory(
      'user',
      `[Foydalanuvchi ${lessonNumber}-simulyatsiyaga («${labelUz}») o‘tdi]`
    );
  }

  notifyRegenerationFailed(attemptedAnalogy: string) {
    this.isSimPreparing = false;
    const req: VoiceTurnRequest = {
      kind: 'regen_failed',
      analogyLabel: attemptedAnalogy,
    };
    if (this.state !== 'connected') return;
    if (this.isGeneratingTurn || this.scheduledSources.size > 0 || this.isRecordingUserAudio) {
      this.pendingQueuedTurn = req;
      return;
    }
    void this.runHeliumVoiceTurn(req);
  }

  private startMicrophoneCapture(): Promise<void> {
    if (
      this.micStream &&
      this.micStream.getAudioTracks().some((t) => t.readyState === 'live') &&
      this.micProcessor
    ) {
      return Promise.resolve();
    }
    if (this.micStartPromise) return this.micStartPromise;

    const epoch = this.micSessionEpoch;
    const run = (async () => {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: {
            channelCount: 1,
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
          },
        });

        if (epoch !== this.micSessionEpoch) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }

        this.micStream = stream;

        if (!this.micCtx) {
          const Ctx =
            window.AudioContext ||
            (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
          this.micCtx = new Ctx();
        }
        if (this.micCtx.state === 'suspended') {
          await this.micCtx.resume();
        }

        this.micSource = this.micCtx.createMediaStreamSource(this.micStream);
        this.micProcessor = this.micCtx.createScriptProcessor(2048, 1, 1);
        const inputRate = this.micCtx.sampleRate;

        this.micProcessor.onaudioprocess = (ev) => {
          if (
            !this.isRecordingUserAudio ||
            this.micMuted ||
            this.state !== 'connected' ||
            this.intentionalClose
          ) {
            return;
          }

          const chan = ev.inputBuffer.getChannelData(0);
          let sumSq = 0;
          const step = 2;
          let count = 0;
          for (let i = 0; i < chan.length; i += step) {
            sumSq += chan[i] * chan[i];
            count += 1;
          }
          const rms = count > 0 ? Math.sqrt(sumSq / count) : 0;

          const nowPerf = typeof performance !== 'undefined' ? performance.now() : Date.now();
          if (nowPerf - this.lastMicEmitAt >= 55) {
            this.lastMicEmitAt = nowPerf;
            const micLevel = rms > 0.008 ? Math.min(1, rms * 6.8) : 0.05;
            this.emitMicLevel(micLevel);
          }

          const pcm16 = downsampleTo16kInt16(chan, inputRate);
          const frameMs = (pcm16.length / 16000) * 1000;
          this.manualRecordChunks.push(pcm16);
          this.manualRecordDurationMs += frameMs;
          if (rms > this.manualRecordPeakRms) {
            this.manualRecordPeakRms = rms;
          }

          // Stream live PCM to ElevenLabs `scribe_v3_live` once voice energy crosses silence floor
          if (this.scribeWsReady) {
            this.sendScribePcmChunk(pcm16);
          } else {
            this.scribePendingPcmFrames.push(pcm16);
            if (this.scribePendingPcmFrames.length > 40) {
              this.scribePendingPcmFrames.shift();
            }
            if (this.manualRecordPeakRms >= 0.01) {
              this.ensureScribeRealtimeSocketStarted();
            }
          }

          // Safety cap: auto-send if user leaves mic open continuously for 25s
          if (this.manualRecordDurationMs >= 25000) {
            this.finishManualRecordingAndSend();
          }
        };

        this.micSource.connect(this.micProcessor);
        const silentGain = this.micCtx.createGain();
        silentGain.gain.value = 0;
        this.micProcessor.connect(silentGain);
        silentGain.connect(this.micCtx.destination);
      } catch {
        // If user denies mic permission, Mirvik voice playback & touch interaction still work seamlessly!
        if (this.isRecordingUserAudio) {
          this.resetManualRecordBuffers();
          this.micMuted = true;
          this.emitMicLevel(0);
          this.emitMicMuted(true);
        }
      } finally {
        if (epoch === this.micSessionEpoch) {
          this.micStartPromise = null;
        }
      }
    })();

    this.micStartPromise = run;
    return run;
  }

  private stopMicrophoneCapture() {
    this.stopBrowserSpeechRecognition();
    this.closeScribeSocketImmediate();
    this.micSessionEpoch += 1;
    this.micStartPromise = null;
    this.resetManualRecordBuffers();
    if (this.micProcessor) {
      this.micProcessor.onaudioprocess = null;
      try {
        this.micProcessor.disconnect();
      } catch {
        // ignore
      }
      this.micProcessor = null;
    }
    if (this.micSource) {
      try {
        this.micSource.disconnect();
      } catch {
        // ignore
      }
      this.micSource = null;
    }
    if (this.micStream) {
      this.micStream.getTracks().forEach((t) => t.stop());
      this.micStream = null;
    }
    if (this.micCtx) {
      void this.micCtx.close().catch(() => {});
      this.micCtx = null;
    }
    this.emitMicLevel(0);
  }

  /**
   * Starts explicit manual voice capture ONLY when user presses Mic or taps the screen.
   * Immediately stops Mirvik (`0ms` Barge-In) if Mirvik was talking!
   */
  startManualRecording(): boolean {
    if (this.intentionalClose || this.state !== 'connected') {
      return true;
    }

    this.ensurePlaybackContext();
    this.clearBridgeQuietTimer();
    // Pre-heat Modal OmniVoice GPU while user is holding the button so release -> TTS has 0ms cold start!
    void this.prewarmToken(22000);

    if (this.scheduledSources.size > 0 || this.isGeneratingTurn) {
      if (this.microFillerTimerId !== null) {
      window.clearTimeout(this.microFillerTimerId);
      this.microFillerTimerId = null;
    }
    this.affectState = createInitialAffectState();
    this.lastUserNormalizedText = '';
    this.interruptPlayback();
      this.abortActiveTurn();
    }

    if (!this.micCtx && typeof window !== 'undefined') {
      const Ctx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (Ctx) {
        this.micCtx = new Ctx();
      }
    }
    if (this.micCtx && this.micCtx.state === 'suspended') {
      void this.micCtx.resume().catch(() => {});
    }
    void this.startMicrophoneCapture();

    this.manualRecordChunks = [];
    this.manualRecordDurationMs = 0;
    this.manualRecordPeakRms = 0;
    this.manualRecordStartedAt =
      typeof performance !== 'undefined' ? performance.now() : Date.now();
    this.liveUserInterimText = '';
    this.isRecordingUserAudio = true;
    this.micMuted = false;
    this.emitMicLevel(0.06);
    this.emitMicMuted(false);
    this.emitCaption({
      speaker: 'user',
      phase: 'listening',
      fullText: '',
      revealedChars: 0,
      isStreaming: true,
    });
    this.startBrowserSpeechRecognition();
    return false;
  }

  /**
   * Stops manual voice capture and immediately sends the recorded 16kHz WAV to Mirvik (`0ms` wait!).
   */
  finishManualRecordingAndSend(): boolean {
    this.stopBrowserSpeechRecognition();
    if (!this.isRecordingUserAudio) {
      this.micMuted = true;
      this.emitMicLevel(0);
      this.emitMicMuted(true);
      return true;
    }

    const capturedChunks = this.manualRecordChunks;
    const totalMs = this.manualRecordDurationMs;
    const peakRms = this.manualRecordPeakRms;
    const localSpeechHint = this.liveUserInterimText.trim();
    const mySessionEpoch = this.sessionEpoch;
    const hasOpenScribeWs = Boolean(
      this.scribeWs && this.scribeWsReady && this.scribeWs.readyState === WebSocket.OPEN
    );

    this.resetManualRecordBuffers();
    this.liveUserInterimText = '';
    this.liveSttLastTranscribedMs = 0;
    this.micMuted = true;
    this.emitMicLevel(0);
    this.emitMicMuted(true);

    if (
      this.state === 'connected' &&
      !this.intentionalClose &&
      capturedChunks.length > 0 &&
      totalMs >= 200 &&
      peakRms >= 0.012
    ) {
      // 0ms instant green turn handoff: the exact instant user releases the mic, flip left badge to green "Mirvik"!
      this.emitCaption({
        speaker: 'mirvik',
        phase: 'thinking',
        fullText: '',
        revealedChars: 0,
        isStreaming: true,
      });

      const dispatchResolvedText = (finalText: string) => {
        const wordCount = finalText.split(/\s+/).filter(Boolean).length;
        const nextAffect = this.advanceAffectStateFromSpeech(finalText, peakRms, totalMs);
        this.playInstantSameSpeakerMicroFiller(nextAffect.directive);
        const voiceEnergyHint =
          peakRms >= 0.22
            ? 'baland va emotsional ovozda'
            : peakRms <= 0.035
              ? 'past va sokin ovozda'
              : wordCount / Math.max(0.8, totalMs / 1000) >= 2.6
                ? 'tez va qiziqqon ohangda'
                : 'tabiiy jonli ovozda';
        this.emitUserTranscript(finalText, true);
        void this.runHeliumVoiceTurn({
          kind: 'user_text',
          userText: finalText,
          voiceEnergyHint,
          skipAffectAdvance: true,
        });
      };

      void (async () => {
        // 1. Primary (~240ms): commit open ElevenLabs `scribe_v3_live` WebSocket session
        let finalTranscript = hasOpenScribeWs ? await this.commitAndCloseScribeSocket(1100) : '';
        if (!hasOpenScribeWs) {
          this.closeScribeSocketImmediate();
        }
        if (this.intentionalClose || this.state !== 'connected' || mySessionEpoch !== this.sessionEpoch) {
          return;
        }
        if (!finalTranscript && localSpeechHint.length >= 2) {
          finalTranscript = localSpeechHint;
        }
        // 2. Fallback: HTTP ElevenLabs `scribe_v3` if WS had not finished connecting yet
        if (!finalTranscript) {
          finalTranscript = await this.requestElevenLabsScribeStt(capturedChunks, 5500);
        }
        if (this.intentionalClose || this.state !== 'connected' || mySessionEpoch !== this.sessionEpoch) {
          return;
        }
        const bestText = finalTranscript.trim();
        if (bestText.length >= 2) {
          dispatchResolvedText(bestText);
        } else {
          const nextAffect = this.advanceAffectStateFromSpeech('', peakRms, totalMs);
          this.playInstantSameSpeakerMicroFiller(nextAffect.directive);
          const trimmedChunks = trimSilenceFromPcm16Chunks(capturedChunks);
          const wavB64 = encodePcm16ChunksToWavBase64(trimmedChunks, 16000);
          void this.runHeliumVoiceTurn({
            kind: 'user_audio',
            audioBase64: wavB64,
            skipAffectAdvance: true,
          });
        }
      })();
    } else {
      this.closeScribeSocketImmediate();
      this.emitCaption({
        speaker: 'idle',
        phase: 'idle',
        fullText: '',
        revealedChars: 0,
        isStreaming: false,
      });
      if (this.scheduledSources.size === 0 && !this.isGeneratingTurn) {
        this.onAllPlaybackDrained();
      }
    }

    return true;
  }

  toggleMicMute(): boolean {
    if (!this.isRecordingUserAudio) {
      return this.startManualRecording();
    }
    return this.finishManualRecordingAndSend();
  }

  setSpeakerMuted(muted: boolean) {
    this.speakerMuted = muted;
    if (this.playGain) {
      this.playGain.gain.value = muted ? 0 : 1.0;
    }
    if (muted) {
      if (this.microFillerTimerId !== null) {
      window.clearTimeout(this.microFillerTimerId);
      this.microFillerTimerId = null;
    }
    this.affectState = createInitialAffectState();
    this.lastUserNormalizedText = '';
    this.interruptPlayback();
    }
  }

  async connectLiveBridge(bridgeSession: LiveBridgeSessionConfig): Promise<boolean> {
    if (this.state === 'connecting' || this.state === 'connected') {
      this.disconnect();
    }

    this.intentionalClose = false;
    this.sessionEpoch += 1;
    this.ensurePlaybackContext();
    this.setState('connecting');
    void this.prewarmToken();

    this.activeBridgeSession = bridgeSession;
    this.activeVisualSession = null;
    this.activeRuntimeRouter = bridgeSession.runtimeRouter;
    this.simulationReadyManifest = null;
    this.currentStepId = null;
    this.remainingRegens = 2;
    this.conversationHistory = [];
    this.latestBoardParams = {};
    this.latestDerivedParams = {};
    this.lastNotifiedTouchSignature = '';
    this.isSimPreparing = true;
    this.silenceNudgeCount = 0;
    this.pendingQueuedTurn = null;
    this.clearBridgeQuietTimer();
    this.resetManualRecordBuffers();
    this.micMuted = true;
    this.emitMicMuted(true);

    this.affectState = createInitialAffectState();
    this.lastUserNormalizedText = '';
    this.setState('connected');
    void this.startMicrophoneCapture();
    this.scheduleMicroFillerPrewarm();
    void this.runHeliumVoiceTurn({ kind: 'opening' });
    return true;
  }

  async connect(
    initialGreetingTopic?: string,
    visualSession?: VisualLiveSessionConfig,
    suppressAutoGreeting = false
  ): Promise<boolean> {
    if (this.state === 'connecting' || this.state === 'connected') {
      if (visualSession) {
        this.disconnect();
      } else {
        return true;
      }
    }

    this.intentionalClose = false;
    this.sessionEpoch += 1;
    this.ensurePlaybackContext();
    this.setState('connecting');
    void this.prewarmToken();

    this.activeBridgeSession = null;
    this.activeVisualSession = visualSession || null;
    this.activeRuntimeRouter = visualSession
      ? visualSession.runtimeRouter
      : createMirvoRuntimeRouter({
          manifest: null,
          getVisualParams: () => this.latestBoardParams,
        });
    this.simulationReadyManifest = visualSession ? visualSession.manifest : null;
    this.currentStepId = visualSession?.manifest?.steps?.[0]?.id || null;
    this.remainingRegens = 0;
    this.conversationHistory = [];
    if (visualSession?.alreadyPlayedBeats?.length) {
      for (const b of visualSession.alreadyPlayedBeats.slice(-3)) {
        this.pushHistory('mirvik', b.sayUz);
      }
    }
    this.lastNotifiedTouchSignature = '';
    this.isSimPreparing = false;
    this.silenceNudgeCount = 0;
    this.pendingQueuedTurn = null;
    this.clearBridgeQuietTimer();
    this.resetManualRecordBuffers();
    this.micMuted = true;
    this.emitMicMuted(true);

    this.affectState = createInitialAffectState();
    this.lastUserNormalizedText = '';
    this.setState('connected');
    void this.startMicrophoneCapture();
    this.scheduleMicroFillerPrewarm();

    if (!suppressAutoGreeting) {
      if (initialGreetingTopic) {
        this.activeBridgeSession = {
          topic: initialGreetingTopic,
          userContext: '',
          runtimeRouter: this.activeRuntimeRouter,
        };
      }
      void this.runHeliumVoiceTurn({ kind: 'opening' });
    }
    return true;
  }

  private maybeAutoOpenBoardFromSpeech(spokenText: string) {
    const clean = spokenText.trim();
    if (clean.length < 8) return;
    const asksForVisual =
      /doska|chiz|ko['‘ʻ]?rsat|simulyat|misol|qonun|teorema|poyezd|quvur|hovuz|zanjir|tenglama|funksiya|grafik/i.test(
        clean
      );
    if (asksForVisual && clean.toLowerCase() !== this.lastBoardTriggeredTopic) {
      this.lastBoardTriggeredTopic = clean.toLowerCase();
      this.callbacks.onRequestTopicBoard?.(clean, 'eureka');
    }
  }

  sendTextTurn(text: string, isSystemCue = false) {
    if (this.state !== 'connected' || !text.trim()) return;
    if (this.microFillerTimerId !== null) {
      window.clearTimeout(this.microFillerTimerId);
      this.microFillerTimerId = null;
    }
    this.affectState = createInitialAffectState();
    this.lastUserNormalizedText = '';
    this.interruptPlayback();
    this.abortActiveTurn();
    const clean = text.trim();
    if (!isSystemCue) {
      this.lastBoardTriggeredTopic = clean.toLowerCase();
      this.emitUserTranscript(clean, true);
    }
    void this.runHeliumVoiceTurn({
      kind: 'user_text',
      userText: clean,
    });
  }

  notifyUserTouchAction(
    params: Record<string, number>,
    derived: Record<string, number | string | boolean>
  ) {
    const numericSnap: Record<string, number | string> = {};
    for (const [k, v] of Object.entries(params || {})) {
      if (typeof v === 'number' || typeof v === 'string') {
        numericSnap[k] = v;
      }
    }
    if (Object.keys(numericSnap).length > 0) {
      this.latestBoardParams = { ...this.latestBoardParams, ...numericSnap };
    }
    this.latestDerivedParams = { ...(derived || {}) };

    const signature = JSON.stringify(params || {});
    if (signature === this.lastNotifiedTouchSignature) return;
    this.lastNotifiedTouchSignature = signature;

    this.clearBridgeQuietTimer();
    if (this.state !== 'connected' || this.intentionalClose) return;

    if (this.microFillerTimerId !== null) {
      window.clearTimeout(this.microFillerTimerId);
      this.microFillerTimerId = null;
    }
    this.affectState = createInitialAffectState();
    this.lastUserNormalizedText = '';
    this.interruptPlayback();
    this.abortActiveTurn();
    void this.runHeliumVoiceTurn({
      kind: 'user_touch',
      derivedParams: derived,
    });
  }

  sendBoardTelemetryContext(_topic: string, payload: Record<string, unknown>) {
    const numericSnap: Record<string, number | string> = {};
    for (const [k, v] of Object.entries(payload || {})) {
      if (typeof v === 'number' || typeof v === 'string') {
        numericSnap[k] = v;
      }
    }
    if (Object.keys(numericSnap).length > 0) {
      this.latestBoardParams = { ...this.latestBoardParams, ...numericSnap };
    }
  }

  disconnect(errorUz?: string) {
    this.intentionalClose = true;
    this.sessionEpoch += 1;
    this.abortActiveTurn();
    this.clearBridgeQuietTimer();
    this.pendingQueuedTurn = null;
    this.simulationReadyManifest = null;
    this.currentStepId = null;
    this.conversationHistory = [];
    this.lastNotifiedTouchSignature = '';

    if (this.microFillerTimerId !== null) {
      window.clearTimeout(this.microFillerTimerId);
      this.microFillerTimerId = null;
    }
    this.affectState = createInitialAffectState();
    this.lastUserNormalizedText = '';
    this.interruptPlayback();
    this.stopMicrophoneCapture();
    this.mirvikCaptionSegments = [];
    this.liveUserInterimText = '';
    this.lastCaptionSignature = '';
    this.emitCaption({
      speaker: 'idle',
      phase: 'idle',
      fullText: '',
      revealedChars: 0,
      isStreaming: false,
    });

    if (this.activeRuntimeRouter) {
      const routerToFlush = this.activeRuntimeRouter;
      this.activeRuntimeRouter = null;
      void routerToFlush.sessionContext.flushSessionSummary({ reason: 'live_qa_end' });
    }
    this.activeVisualSession = null;
    this.activeBridgeSession = null;
    this.isSimPreparing = false;
    this.silenceNudgeCount = 0;
    this.setState(errorUz ? 'error' : 'disconnected', errorUz);
  }
}

export const geminiLiveController = new GeminiFourLiveController();

if (typeof window !== 'undefined') {
  (window as unknown as Record<string, unknown>).__mirvoLive = geminiLiveController;
}
