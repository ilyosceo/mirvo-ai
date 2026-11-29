import { normalizeUzbekForOmniVoice } from './uzTtsNormalizer';
import type { InstantReactionKind, TtsEmotionMood } from './patienceEngine';

/**
 * Layer 1 (50ms cached reactions) + Layer 2 (Modal OmniVoice / cached lessons)
 * + Real-Time Web Audio API AnalyserNode RMS Lip-Sync + Local Silence-Detecting VAD!
 */

const REACTION_CLIPS: Record<Exclude<InstantReactionKind, null>, string[]> = {
  hit: ['/audio/reactions/hit_1.wav', '/audio/reactions/hit_2.wav'],
  miss_soft: ['/audio/reactions/miss_soft_1.wav', '/audio/reactions/miss_soft_2.wav'],
  miss_angry: ['/audio/reactions/miss_angry_1.wav'],
  think: ['/audio/reactions/think_1.wav'],
  nudge: ['/audio/reactions/nudge_1.wav'],
};

const reactionCursor: Record<string, number> = {};

function pickReactionUrl(kind: Exclude<InstantReactionKind, null>): string {
  const list = REACTION_CLIPS[kind];
  const idx = (reactionCursor[kind] || 0) % list.length;
  reactionCursor[kind] = idx + 1;
  return list[idx];
}

const DEFAULT_MODAL_SPEAK_BASE =
  'https://ilyosbekorolov135--mirvo-ai-backend-fastapi-app.us-east.modal.run';

function resolveModalSpeakUrl(): string {
  const viteEnv = (import.meta as unknown as { env?: Record<string, string | undefined> })
    .env;
  const raw = (
    viteEnv?.VITE_MODAL_BACKEND_URL ||
    viteEnv?.VITE_MODAL_SPEAK_URL ||
    DEFAULT_MODAL_SPEAK_BASE
  )
    .trim()
    .replace(/\/+$/, '');
  return raw.endsWith('/speak') ? raw : `${raw}/speak`;
}

export type LipSyncCallback = (speaking: boolean, intensity: number) => void;

class MirvikRmsAudioController {
  private audioCtx: AudioContext | null = null;
  private analyser: AnalyserNode | null = null;
  private audioEl: HTMLAudioElement | null = null;
  private mediaSource: MediaElementAudioSourceNode | null = null;
  private rafId: number | null = null;
  private sessionId = 0;
  private ttsRamCache = new Map<string, string>();
  private lipCallback: LipSyncCallback | null = null;

  setLipSyncListener(cb: LipSyncCallback | null) {
    this.lipCallback = cb;
  }

  private ensureAudioGraph(): {
    audio: HTMLAudioElement;
    analyser: AnalyserNode | null;
  } {
    if (!this.audioEl) {
      this.audioEl = new Audio();
      this.audioEl.setAttribute('playsinline', 'true');
      this.audioEl.crossOrigin = 'anonymous';
    }

    try {
      const Ctx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!this.audioCtx && Ctx) {
        this.audioCtx = new Ctx();
      }
      if (this.audioCtx && this.audioCtx.state === 'suspended') {
        void this.audioCtx.resume().catch(() => {});
      }
      if (this.audioCtx && !this.analyser) {
        this.analyser = this.audioCtx.createAnalyser();
        this.analyser.fftSize = 256;
        this.analyser.smoothingTimeConstant = 0.55;
      }
      if (this.audioCtx && this.analyser && !this.mediaSource) {
        this.mediaSource = this.audioCtx.createMediaElementSource(this.audioEl);
        this.mediaSource.connect(this.analyser);
        this.analyser.connect(this.audioCtx.destination);
      }
    } catch {
      // Fallback if WebAudio graph fails on restricted WebView
    }

    return { audio: this.audioEl, analyser: this.analyser };
  }

  unlockFromGesture() {
    try {
      this.ensureAudioGraph();
    } catch {
      // ignore
    }
  }

  stop() {
    this.sessionId += 1;
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    if (this.audioEl) {
      this.audioEl.onended = null;
      this.audioEl.onerror = null;
      try {
        this.audioEl.pause();
        this.audioEl.currentTime = 0;
      } catch {
        // ignore
      }
    }
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
    this.lipCallback?.(false, 0);
  }

  private startRmsLoop(activeSession: number) {
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
    }
    const analyser = this.analyser;
    const dataArray = analyser ? new Uint8Array(analyser.fftSize) : null;

    const tick = () => {
      if (this.sessionId !== activeSession) return;
      if (analyser && dataArray && this.audioEl && !this.audioEl.paused) {
        analyser.getByteTimeDomainData(dataArray);
        let sumSq = 0;
        for (let i = 0; i < dataArray.length; i++) {
          const norm = (dataArray[i] - 128) / 128;
          sumSq += norm * norm;
        }
        const rms = Math.sqrt(sumSq / dataArray.length);
        const speaking = rms > 0.018;
        const intensity = speaking ? Math.min(1.2, rms * 4.2) : 0.05;
        this.lipCallback?.(speaking, intensity);
      }
      this.rafId = requestAnimationFrame(tick);
    };
    this.rafId = requestAnimationFrame(tick);
  }

  private playUrlInternal(url: string, activeSession: number, rate = 1.0): Promise<boolean> {
    return new Promise((resolve) => {
      if (this.sessionId !== activeSession) {
        resolve(false);
        return;
      }
      const { audio } = this.ensureAudioGraph();
      let settled = false;
      const done = (ok: boolean) => {
        if (settled) return;
        settled = true;
        if (this.rafId !== null) {
          cancelAnimationFrame(this.rafId);
          this.rafId = null;
        }
        audio.onended = null;
        audio.onerror = null;
        this.lipCallback?.(false, 0);
        resolve(ok);
      };

      audio.onended = () => done(true);
      audio.onerror = () => done(false);
      audio.src = url;
      audio.playbackRate = Math.max(0.75, Math.min(1.45, rate));
      if ('preservesPitch' in audio) {
        (audio as HTMLAudioElement & { preservesPitch: boolean }).preservesPitch = true;
      }

      this.startRmsLoop(activeSession);
      audio.play().catch(() => done(false));
    });
  }

  async fetchModalTtsDataUrl(
    rawText: string,
    mood: TtsEmotionMood = 'friendly'
  ): Promise<string | null> {
    const cleanTts = normalizeUzbekForOmniVoice(rawText);
    if (!cleanTts) return null;
    const cacheKey = `${mood}:${cleanTts}`;
    const hit = this.ttsRamCache.get(cacheKey);
    if (hit) return hit;

    const saveAndReturn = (b64: string, mime = 'audio/wav') => {
      const dataUrl = `data:${mime};base64,${b64}`;
      if (this.ttsRamCache.size >= 48) {
        const first = this.ttsRamCache.keys().next().value;
        if (first) this.ttsRamCache.delete(first);
      }
      this.ttsRamCache.set(cacheKey, dataUrl);
      return dataUrl;
    };

    // 1) Try same-origin /api/speech/tts proxy first (forwards to Modal /speak)
    try {
      const res = await fetch('/api/speech/tts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          text: cleanTts,
          mood,
          ttsMood: mood,
        }),
      });
      if (res.ok) {
        const data = (await res.json()) as {
          audioBase64?: string;
          mimeType?: string;
          fallback?: boolean;
        };
        if (!data.fallback && data.audioBase64) {
          return saveAndReturn(data.audioBase64, data.mimeType || 'audio/wav');
        }
      }
    } catch {
      // fall through to direct Modal /speak
    }

    // 2) Direct CORS call to Modal.com /speak endpoint (works even in pure Vite dev!)
    try {
      const modalRes = await fetch(resolveModalSpeakUrl(), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify({
          text: cleanTts,
          mood,
          ttsMood: mood,
        }),
      });
      if (modalRes.ok) {
        const ctype = modalRes.headers.get('content-type') || '';
        if (ctype.includes('audio/')) {
          const buf = await modalRes.arrayBuffer();
          const bytes = new Uint8Array(buf);
          let bin = '';
          for (let i = 0; i < bytes.length; i += 0x8000) {
            bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
          }
          return saveAndReturn(btoa(bin), ctype.split(';')[0] || 'audio/wav');
        }
        const mData = (await modalRes.json()) as {
          audioBase64?: string;
          mimeType?: string;
        };
        if (mData.audioBase64) {
          return saveAndReturn(mData.audioBase64, mData.mimeType || 'audio/wav');
        }
      }
    } catch {
      // ignore if offline
    }

    return null;
  }

  /**
   * Plays an instant <50ms cached reaction clip immediately!
   */
  async playInstantReaction(kind: InstantReactionKind, muted = false): Promise<void> {
    if (!kind || muted) return;
    this.stop();
    const mySession = this.sessionId;
    const url = pickReactionUrl(kind);
    await this.playUrlInternal(url, mySession, 1.0);
  }

  /**
   * Speaks a full Mirvik turn:
   * 1) If cachedAudioUrl is provided, plays it in <30ms with real RMS lip-sync!
   * 2) Otherwise fetches Modal OmniVoice (normalized Uzbek text + mood), with optional
   *    50ms instantReaction masking latency while Modal synthesizes in parallel!
   */
  async speakMirvikTurn(opts: {
    speechTts: string;
    ttsMood?: TtsEmotionMood;
    cachedAudioUrl?: string;
    instantReaction?: InstantReactionKind;
    muted?: boolean;
    rate?: number;
    onDone?: () => void;
  }): Promise<void> {
    this.stop();
    const mySession = this.sessionId;
    const rate = opts.rate || 1.0;

    if (opts.muted) {
      const words = (opts.speechTts || '').split(/\s+/).filter(Boolean).length;
      await new Promise((r) => setTimeout(r, Math.max(1800, words * 300)));
      if (this.sessionId === mySession) opts.onDone?.();
      return;
    }

    // Fast path: Pre-cached WAV in public/audio/lessons/hosila/
    if (opts.cachedAudioUrl) {
      if (opts.instantReaction) {
        await this.playUrlInternal(pickReactionUrl(opts.instantReaction), mySession, 1.0);
        if (this.sessionId !== mySession) return;
        await new Promise((r) => setTimeout(r, 120));
      }
      const ok = await this.playUrlInternal(opts.cachedAudioUrl, mySession, rate);
      if (ok) {
        if (this.sessionId === mySession) opts.onDone?.();
        return;
      }
    }

    // Dynamic path: Kick off Modal OmniVoice fetch IN PARALLEL while playing 50ms reaction!
    const modalPromise = this.fetchModalTtsDataUrl(opts.speechTts, opts.ttsMood || 'friendly');

    if (opts.instantReaction) {
      await this.playUrlInternal(pickReactionUrl(opts.instantReaction), mySession, 1.0);
      if (this.sessionId !== mySession) return;
    }

    const modalDataUrl = await modalPromise;
    if (this.sessionId !== mySession) return;

    if (modalDataUrl) {
      const played = await this.playUrlInternal(modalDataUrl, mySession, rate);
      if (played) {
        if (this.sessionId === mySession) opts.onDone?.();
        return;
      }
    }

    // Offline / emergency browser fallback with synthetic lip-sync pulse
    const normalized = normalizeUzbekForOmniVoice(opts.speechTts);
    if (typeof window !== 'undefined' && 'speechSynthesis' in window && normalized) {
      await new Promise<void>((resolve) => {
        const u = new SpeechSynthesisUtterance(normalized);
        u.lang = 'uz-UZ';
        u.rate = rate;
        let pulseTimer: number | null = window.setInterval(() => {
          if (this.sessionId !== mySession) {
            if (pulseTimer) clearInterval(pulseTimer);
            return;
          }
          this.lipCallback?.(true, 0.35 + Math.random() * 0.45);
        }, 90);
        const finish = () => {
          if (pulseTimer) {
            clearInterval(pulseTimer);
            pulseTimer = null;
          }
          this.lipCallback?.(false, 0);
          resolve();
        };
        u.onend = finish;
        u.onerror = finish;
        window.speechSynthesis.speak(u);
      });
    }

    if (this.sessionId === mySession) opts.onDone?.();
  }
}

export const mirvikAudio = new MirvikRmsAudioController();

/**
 * Local VAD (Voice Activity Detection) Push-to-Talk Recorder:
 * Automatically detects speech onset and cuts cleanly after 0.9s of silence!
 */
export interface VadRecordingHandle {
  stopNow: () => Promise<string | null>;
  cancel: () => void;
}

function encode16kWavBase64(audioBuffer: AudioBuffer): string {
  const targetRate = 16000;
  const ch0 = audioBuffer.getChannelData(0);
  const ratio = audioBuffer.sampleRate / targetRate;
  const outLen = Math.max(1, Math.round(ch0.length / ratio));
  const pcm = new Int16Array(outLen);
  for (let i = 0; i < outLen; i++) {
    const idx = Math.min(ch0.length - 1, Math.floor(i * ratio));
    const s = Math.max(-1, Math.min(1, ch0[idx]));
    pcm[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
  }

  const buf = new ArrayBuffer(44 + pcm.length * 2);
  const view = new DataView(buf);
  const writeStr = (off: number, str: string) => {
    for (let i = 0; i < str.length; i++) view.setUint8(off + i, str.charCodeAt(i));
  };
  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + pcm.length * 2, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, targetRate, true);
  view.setUint32(28, targetRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, pcm.length * 2, true);

  const outBytes = new Uint8Array(buf);
  outBytes.set(new Uint8Array(pcm.buffer), 44);
  let bin = '';
  for (let i = 0; i < outBytes.length; i += 0x8000) {
    bin += String.fromCharCode(...outBytes.subarray(i, i + 0x8000));
  }
  return btoa(bin);
}

export async function startMirvikVadRecorder(opts: {
  onLevel?: (rms: number) => void;
  onAutoSilenceStop: (wavBase64: string) => void;
  silenceMs?: number;
}): Promise<VadRecordingHandle> {
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
  });

  const chunks: BlobPart[] = [];
  const recorder = new MediaRecorder(stream);
  recorder.ondataavailable = (e) => {
    if (e.data && e.data.size > 0) chunks.push(e.data);
  };
  recorder.start(120);

  const Ctx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  const vadCtx = new Ctx();
  const src = vadCtx.createMediaStreamSource(stream);
  const analyser = vadCtx.createAnalyser();
  analyser.fftSize = 256;
  src.connect(analyser);

  const buf = new Uint8Array(analyser.fftSize);
  const silenceLimit = opts.silenceMs ?? 900;
  let spokeOnce = false;
  let silenceStart: number | null = null;
  let stopped = false;
  let vadRaf: number | null = null;

  const cleanupMedia = () => {
    if (vadRaf !== null) cancelAnimationFrame(vadRaf);
    stream.getTracks().forEach((t) => {
      try {
        t.stop();
      } catch {
        // ignore
      }
    });
    void vadCtx.close().catch(() => {});
  };

  const finalizeBlob = (): Promise<string | null> =>
    new Promise((resolve) => {
      recorder.onstop = async () => {
        cleanupMedia();
        try {
          const blob = new Blob(chunks, { type: recorder.mimeType || 'audio/webm' });
          const raw = await blob.arrayBuffer();
          const decodeCtx = new Ctx();
          try {
            const audioBuf = await decodeCtx.decodeAudioData(raw.slice(0));
            if (audioBuf.duration < 0.3) {
              resolve(null);
              return;
            }
            resolve(encode16kWavBase64(audioBuf));
          } finally {
            void decodeCtx.close().catch(() => {});
          }
        } catch {
          resolve(null);
        }
      };
      try {
        if (recorder.state !== 'inactive') recorder.stop();
        else {
          cleanupMedia();
          resolve(null);
        }
      } catch {
        cleanupMedia();
        resolve(null);
      }
    });

  const monitor = (now: number) => {
    if (stopped) return;
    analyser.getByteTimeDomainData(buf);
    let sum = 0;
    for (let i = 0; i < buf.length; i++) {
      const n = (buf[i] - 128) / 128;
      sum += n * n;
    }
    const rms = Math.sqrt(sum / buf.length);
    opts.onLevel?.(rms);

    if (rms > 0.032) {
      spokeOnce = true;
      silenceStart = null;
    } else if (spokeOnce) {
      if (silenceStart === null) {
        silenceStart = now;
      } else if (now - silenceStart >= silenceLimit) {
        stopped = true;
        void finalizeBlob().then((b64) => {
          if (b64) opts.onAutoSilenceStop(b64);
        });
        return;
      }
    }
    vadRaf = requestAnimationFrame(monitor);
  };
  vadRaf = requestAnimationFrame(monitor);

  return {
    stopNow() {
      if (stopped) return Promise.resolve(null);
      stopped = true;
      return finalizeBlob();
    },
    cancel() {
      stopped = true;
      try {
        if (recorder.state !== 'inactive') recorder.stop();
      } catch {
        // ignore
      }
      cleanupMedia();
    },
  };
}
