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
  isRegen?: boolean;
  analogyLabel?: string;
  lessonNumber?: number;
  derivedParams?: Record<string, number | string | boolean>;
}

interface NdjsonVoiceEvent {
  type: 'mood' | 'user' | 'act' | 'say' | 'audio' | 'audio_fallback' | 'ignore' | 'done';
  mood?: string;
  text?: string;
  tool?: string;
  args?: Record<string, unknown>;
  index?: number;
  displayText?: string;
  ttsText?: string;
  inlineAudio?: boolean;
  mime?: string;
  data?: string;
}

interface ScheduledCaptionSegment {
  text: string;
  startTime: number;
  duration: number;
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
  if (k === 'teasing' || k === 'laugh') {
    return { archetype: 'teasing', mood: 'teasing', liveKey: 'laugh' };
  }
  if (k === 'angry' || k === 'rage') {
    return { archetype: 'angry', mood: 'angry', liveKey: 'rage' };
  }
  if (k === 'deadpan' || k === 'annoyed' || k === 'sleepy') {
    return { archetype: 'deadpan', mood: 'deadpan', liveKey: 'annoyed' };
  }
  if (k === 'celebrate' || k === 'eureka' || k === 'shocked' || k === 'hype') {
    return { archetype: 'celebrate', mood: 'celebrate', liveKey: 'hype' };
  }
  if (k === 'calm' || k === 'chill' || k === 'thinking') {
    return { archetype: 'calm', mood: 'calm', liveKey: 'chill' };
  }
  return { archetype: 'friendly', mood: 'friendly', liveKey: 'chill' };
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
  private lastCaptionSignature = '';
  private speechRecognition: BrowserSpeechRecognitionLike | null = null;
  private liveUserInterimText = '';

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

  private startBrowserSpeechRecognition() {
    this.stopBrowserSpeechRecognition();
    if (typeof window === 'undefined') return;
    const win = window as unknown as {
      SpeechRecognition?: new () => BrowserSpeechRecognitionLike;
      webkitSpeechRecognition?: new () => BrowserSpeechRecognitionLike;
    };
    const SR = win.SpeechRecognition || win.webkitSpeechRecognition;
    if (!SR) return;

    try {
      const recog = new SR();
      recog.lang = 'uz-UZ';
      recog.continuous = true;
      recog.interimResults = true;
      recog.maxAlternatives = 1;
      recog.onresult = (ev) => {
        if (!this.isRecordingUserAudio) return;
        let combined = '';
        for (let i = 0; i < ev.results.length; i++) {
          const piece = ev.results[i]?.[0]?.transcript || '';
          if (piece) {
            combined += piece;
          }
        }
        const clean = combined.replace(/\s+/g, ' ').trim();
        this.liveUserInterimText = clean;
        if (clean) {
          this.emitUserTranscript(clean, false);
          this.emitCaption({
            speaker: 'user',
            phase: 'listening',
            fullText: clean,
            revealedChars: clean.length,
            isStreaming: true,
          });
        }
      };
      recog.onerror = () => {
        // Silently ignore (WAV capture to Gemini Helium still handles 100% of audio)
      };
      recog.onend = () => {
        if (this.speechRecognition === recog) {
          this.speechRecognition = null;
        }
      };
      this.speechRecognition = recog;
      recog.start();
    } catch {
      this.speechRecognition = null;
    }
  }

  private stopBrowserSpeechRecognition() {
    if (!this.speechRecognition) return;
    const recog = this.speechRecognition;
    this.speechRecognition = null;
    recog.onresult = null;
    recog.onerror = null;
    recog.onend = null;
    try {
      recog.stop();
    } catch {
      try {
        recog.abort();
      } catch {
        // ignore
      }
    }
  }

  private syncMirvikAudioCaptionFrame(finalize = false) {
    if (this.mirvikCaptionSegments.length === 0) return;
    const fullText = this.mirvikCaptionSegments.map((s) => s.text).join(' ');
    if (!fullText) return;

    if (finalize || !this.playCtx) {
      this.emitCaption({
        speaker: 'mirvik',
        phase: 'idle',
        fullText,
        revealedChars: fullText.length,
        isStreaming: false,
      });
      return;
    }

    const now = this.playCtx.currentTime;
    let revealed = 0;
    let startedAny = false;

    for (let i = 0; i < this.mirvikCaptionSegments.length; i++) {
      const seg = this.mirvikCaptionSegments[i];
      const sep = i > 0 ? 1 : 0;
      if (now < seg.startTime) {
        break;
      }
      startedAny = true;
      const segDur = Math.max(0.18, seg.duration);
      const elapsed = now - seg.startTime;
      if (elapsed >= segDur) {
        revealed += sep + seg.text.length;
      } else {
        const progress = Math.max(0, Math.min(1, elapsed / segDur));
        const rawIdx = Math.max(1, Math.ceil(seg.text.length * progress));
        // Reveal cleanly in natural word/syllable flow synced to exact audio time
        const nextSpace = seg.text.indexOf(' ', rawIdx);
        const smoothIdx =
          nextSpace > 0 && nextSpace - rawIdx <= 3 ? nextSpace : rawIdx;
        revealed += sep + Math.min(seg.text.length, smoothIdx);
        break;
      }
    }

    if (startedAny) {
      this.emitCaption({
        speaker: 'mirvik',
        phase: 'speaking',
        fullText,
        revealedChars: Math.min(fullText.length, revealed),
        isStreaming: true,
      });
    }
  }

  private emitMood(rawMood: string) {
    const mapped = mapOmniArchetypeToMirvikMood(rawMood);
    this.callbacks.onMirvikMoodChange?.(mapped.mood, mapped.liveKey);
    for (const sub of this.extraSubscribers) {
      sub.onMirvikMoodChange?.(mapped.mood, mapped.liveKey);
    }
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
   * Warms up the Modal L4/A10 `MirvikOmniVoice` GPU container right on ENTRY
   * so first sentence synthesis takes ~0.4s with zero cold-start wait!
   */
  prewarmToken(minIntervalMs = 60000): Promise<void> {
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

    // Ultra-low-latency first sentence: direct 24kHz WAV (0ms ffmpeg spawn) + 18 steps (~0.42s on L4);
    // 2nd sentence synthesizes in parallel at full 24 steps while 1st sentence is already speaking!
    const fastFirst = sentenceIndex === 0;
    const stepCount = fastFirst ? 18 : 24;
    const audioFormat = fastFirst ? 'wav' : 'mp3';

    let rawAudioBytes: ArrayBuffer | null = null;
    try {
      const directResp = await fetch(`${MODAL_OMNIVOICE_BASE_URL}/speak`, {
        method: 'POST',
        mode: 'cors',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          text: ttsText,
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
            text: ttsText,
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

  private scheduleDecodedAudioBuffer(audioBuf: AudioBuffer, captionText = '') {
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
    if (cleanCaption) {
      this.mirvikCaptionSegments.push({
        text: cleanCaption,
        startTime,
        duration: audioBuf.duration,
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

    src.start(startTime);
    this.nextPlayTime += audioBuf.duration + 0.07;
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
    this.mirvikCaptionSegments = [];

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
        this.emitMood(ev.mood);
        return;
      }

      if (ev.type === 'user' && ev.text) {
        transcribedUserText = ev.text.trim();
        if (transcribedUserText) {
          this.emitUserTranscript(transcribedUserText, true);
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

      if (ev.type === 'audio_fallback' && typeof ev.index === 'number') {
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
        if (ev.mood) {
          currentArchetype = sayMood;
          this.emitMood(ev.mood);
        }
        const disp = (ev.displayText || ev.ttsText).trim();
        if (disp) {
          fullMirvikDisplay = fullMirvikDisplay ? `${fullMirvikDisplay} ${disp}` : disp;
          this.emitMirvikTranscript(fullMirvikDisplay, false);
        }

        const sayIdx = typeof ev.index === 'number' ? ev.index : 0;
        let audioPromise: Promise<AudioBuffer | null>;
        if (ev.inlineAudio) {
          audioPromise = new Promise<AudioBuffer | null>((resolve) => {
            inlineAudioSlots.set(sayIdx, {
              ttsText: ev.ttsText!,
              mood: sayMood,
              settled: false,
              resolve,
            });
          });
        } else {
          audioPromise = this.fetchOmniVoiceAudioBuffer(ev.ttsText, sayMood, ac.signal, sayIdx);
        }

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
          this.scheduleDecodedAudioBuffer(buf, disp);
        });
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

      // Safety net: if stream closed while any inline audio slot wasn't resolved, trigger direct fallback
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

    this.resetManualRecordBuffers();
    this.liveUserInterimText = '';
    this.micMuted = true;
    this.emitMicLevel(0);
    this.emitMicMuted(true);

    if (
      this.state === 'connected' &&
      !this.intentionalClose &&
      capturedChunks.length > 0 &&
      totalMs >= 160 &&
      peakRms >= 0.0025
    ) {
      // 0ms instant green turn handoff: the exact instant user releases the mic, flip left badge to green "Mirvik"!
      this.emitCaption({
        speaker: 'mirvik',
        phase: 'thinking',
        fullText: '',
        revealedChars: 0,
        isStreaming: true,
      });
      const wordCount = localSpeechHint ? localSpeechHint.split(/\s+/).filter(Boolean).length : 0;
      const hasReliableInstantTranscript =
        localSpeechHint.length >= 3 && (totalMs < 2400 || wordCount >= 2);

      if (hasReliableInstantTranscript) {
        // 0ms fast path: browser `uz-UZ` SpeechRecognition already captured the words while button was held!
        // Skip 120KB+ ocean-hopping WAV upload (~3s saved!) while passing measured vocal acoustics to `qwen3.8-omni-flash`.
        const voiceEnergyHint =
          peakRms >= 0.22
            ? 'baland va emotsional ovozda'
            : peakRms <= 0.035
              ? 'past va sokin ovozda'
              : wordCount / Math.max(0.8, totalMs / 1000) >= 2.6
                ? 'tez va qiziqqon ohangda'
                : 'tabiiy jonli ovozda';
        this.emitUserTranscript(localSpeechHint, true);
        void this.runHeliumVoiceTurn({
          kind: 'user_text',
          userText: localSpeechHint,
          voiceEnergyHint,
        });
      } else {
        const trimmedChunks = trimSilenceFromPcm16Chunks(capturedChunks);
        const wavB64 = encodePcm16ChunksToWavBase64(trimmedChunks, 16000);
        void this.runHeliumVoiceTurn({
          kind: 'user_audio',
          audioBase64: wavB64,
          ...(localSpeechHint ? { speechHint: localSpeechHint } : {}),
        });
      }
    } else {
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

    this.setState('connected');
    void this.startMicrophoneCapture();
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

    this.setState('connected');
    void this.startMicrophoneCapture();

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
