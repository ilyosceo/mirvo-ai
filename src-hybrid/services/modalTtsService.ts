import type { MirvikMood } from '../types/board';

export type SpeakingStateListener = (isSpeaking: boolean, mouthLevel: number) => void;

const DEFAULT_GPU_DIRECT_MODAL_URL =
  'https://ilyosbekorolov135--mirvo-ai-backend-mirvikomnivoice-tts-app.us-east.modal.run';

const PREWARM_THROTTLE_MS = 12_000;

function resolveDirectModalBaseUrl(): string {
  const env = (import.meta as unknown as { env?: Record<string, string | undefined> }).env;
  const configured = (env?.VITE_MODAL_TTS_URL || '').trim().replace(/\/+$/, '');
  if (configured && !/PASTE_YOUR_MODAL_URL/i.test(configured)) {
    return configured.replace(/\/(speak|tts|warmup)$/, '');
  }
  return DEFAULT_GPU_DIRECT_MODAL_URL;
}

export function splitIntoPipelineSentences(rawSpeech: string): string[] {
  const cleaned = (rawSpeech || '').replace(/\s+/g, ' ').trim();
  if (!cleaned) return [];

  const rawParts = cleaned
    .split(/(?<=[.!?…])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);

  if (rawParts.length <= 1) {
    return [cleaned];
  }

  const merged: string[] = [];
  for (const part of rawParts) {
    if (merged.length > 0 && merged[merged.length - 1].length < 16) {
      merged[merged.length - 1] = `${merged[merged.length - 1]} ${part}`;
    } else {
      merged.push(part);
    }
  }
  return merged.slice(0, 4);
}

interface QueuedSpeechTask {
  blobPromise: Promise<Blob | null>;
  mood: MirvikMood;
  onStart?: () => void;
}

/**
 * Ultra-Low-Latency Modal OmniVoice Audio Controller:
 * - Supports both one-shot `speak()` and progressive NDJSON streaming `startStreamQueue()` + `enqueueStreamSpeech()`
 *   so `hook` starts speaking in ~1s while incoming `draw` narrations prefetch concurrently and play seamlessly!
 * - Strictly NEVER uses `window.speechSynthesis`.
 */
class ModalOmniVoicePlayer {
  private audioEl: HTMLAudioElement | null = null;
  private audioCtx: AudioContext | null = null;
  private analyser: AnalyserNode | null = null;
  private mediaSource: MediaElementAudioSourceNode | null = null;
  private abortController: AbortController | null = null;
  private activeObjectUrl: string | null = null;
  private rafId: number | null = null;
  private tokenCounter = 0;
  private lastWarmupAt = 0;
  private listener: SpeakingStateListener | null = null;

  // Progressive stream queue state
  private streamQueue: QueuedSpeechTask[] = [];
  private streamMuted = false;
  private streamDraining = false;

  setListener(cb: SpeakingStateListener | null) {
    this.listener = cb;
  }

  unlockAudio() {
    try {
      this.ensureAudioGraph();
    } catch {
      // ignore
    }
  }

  triggerIntentPrewarm() {
    if (typeof window === 'undefined') return;
    const now = Date.now();
    if (now - this.lastWarmupAt < PREWARM_THROTTLE_MS) return;
    this.lastWarmupAt = now;

    const directBase = resolveDirectModalBaseUrl();
    fetch(`${directBase}/warmup`, { method: 'GET', mode: 'cors' }).catch(() => {
      void fetch('/api/speak?warmup=1', { method: 'GET' }).catch(() => {});
    });
  }

  warmupModalGpu() {
    this.triggerIntentPrewarm();
  }

  private ensureAudioGraph(): HTMLAudioElement {
    if (!this.audioEl) {
      this.audioEl = new Audio();
      this.audioEl.setAttribute('playsinline', 'true');
      this.audioEl.crossOrigin = 'anonymous';
    }

    try {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!this.audioCtx && AudioCtx) {
        this.audioCtx = new AudioCtx();
      }
      if (this.audioCtx && this.audioCtx.state === 'suspended') {
        void this.audioCtx.resume().catch(() => {});
      }
      if (this.audioCtx && !this.analyser) {
        this.analyser = this.audioCtx.createAnalyser();
        this.analyser.fftSize = 256;
        this.analyser.smoothingTimeConstant = 0.5;
      }
      if (this.audioCtx && this.analyser && !this.mediaSource) {
        this.mediaSource = this.audioCtx.createMediaElementSource(this.audioEl);
        this.mediaSource.connect(this.analyser);
        this.analyser.connect(this.audioCtx.destination);
      }
    } catch {
      // Audio element still plays cleanly if WebAudio graph is restricted
    }

    return this.audioEl;
  }

  stop() {
    this.tokenCounter += 1;
    this.streamQueue = [];
    this.streamDraining = false;
    if (this.abortController) {
      this.abortController.abort();
      this.abortController = null;
    }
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
    if (this.activeObjectUrl) {
      URL.revokeObjectURL(this.activeObjectUrl);
      this.activeObjectUrl = null;
    }
    this.listener?.(false, 0);
  }

  /**
   * Resets and prepares a fresh progressive TTS queue for an incoming NDJSON lesson stream.
   */
  startStreamQueue(muted = false) {
    this.stop();
    this.streamMuted = muted;
    if (!muted) {
      this.abortController = new AbortController();
    }
  }

  /**
   * Enqueues spoken text from `hook` or `draw` events immediately as NDJSON lines arrive:
   * - Starts fetching MP3 audio from Modal GPU right away in parallel;
   * - Plays chunks sequentially without cutting off earlier speech!
   */
  enqueueStreamSpeech(rawSpeech: string, mood: MirvikMood, onStart?: () => void) {
    if (this.streamMuted || !rawSpeech.trim()) {
      onStart?.();
      return;
    }

    const sentences = splitIntoPipelineSentences(rawSpeech);
    if (sentences.length === 0) {
      onStart?.();
      return;
    }

    if (!this.abortController || this.abortController.signal.aborted) {
      this.abortController = new AbortController();
    }

    this.lastWarmupAt = Date.now();
    const signal = this.abortController.signal;

    sentences.forEach((sent, idx) => {
      const blobPromise = this.fetchSentenceBlob(sent, mood, signal);
      this.streamQueue.push({
        blobPromise,
        mood,
        onStart: idx === 0 ? onStart : undefined,
      });
    });

    if (!this.streamDraining) {
      void this.drainStreamQueue(this.tokenCounter);
    }
  }

  private async drainStreamQueue(activeToken: number): Promise<void> {
    this.streamDraining = true;
    while (this.streamQueue.length > 0 && activeToken === this.tokenCounter) {
      const task = this.streamQueue.shift()!;
      const blob = await task.blobPromise;
      if (activeToken !== this.tokenCounter) break;
      if (!blob) {
        task.onStart?.();
        continue;
      }

      if (this.activeObjectUrl) {
        URL.revokeObjectURL(this.activeObjectUrl);
        this.activeObjectUrl = null;
      }
      const playUrl = URL.createObjectURL(blob);
      this.activeObjectUrl = playUrl;

      const resetOnEnd = this.streamQueue.length === 0;
      await this.playAudioUrl(playUrl, activeToken, resetOnEnd, task.onStart);
      this.lastWarmupAt = Date.now();
    }

    if (activeToken === this.tokenCounter) {
      this.streamDraining = false;
      if (this.streamQueue.length === 0) {
        this.listener?.(false, 0);
      }
    }
  }

  private async fetchSentenceBlob(
    sentence: string,
    mood: MirvikMood,
    signal: AbortSignal
  ): Promise<Blob | null> {
    const directBase = resolveDirectModalBaseUrl();
    const ttsMood =
      mood === 'angry' || mood === 'shocked'
        ? 'angry'
        : mood === 'celebrate' || mood === 'eureka'
          ? 'celebrate'
          : mood === 'teacher' || mood === 'calm' || mood === 'sleepy' || mood === 'deadpan'
            ? 'calm'
            : 'friendly';
    const payload = JSON.stringify({
      text: sentence,
      mood: ttsMood,
      num_step: 12,
      format: 'mp3',
    });

    if (directBase) {
      try {
        const resp = await fetch(`${directBase}/speak`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Accept: 'audio/mpeg, audio/*',
          },
          body: payload,
          signal,
        });
        if (resp.ok) {
          const ctype = (resp.headers.get('content-type') || '').toLowerCase();
          if (ctype.includes('application/json')) {
            const j = (await resp.json()) as { audioBase64?: string; mimeType?: string };
            if (j.audioBase64) {
              const bin = atob(j.audioBase64);
              const bytes = new Uint8Array(bin.length);
              for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
              return new Blob([bytes], { type: j.mimeType || 'audio/mpeg' });
            }
          } else {
            const b = await resp.blob();
            if (b.size > 0) return b;
          }
        }
      } catch {
        if (signal.aborted) return null;
      }
    }

    if (!signal.aborted) {
      try {
        const resp = await fetch('/api/speak', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: payload,
          signal,
        });
        if (resp.ok && resp.status !== 204) {
          const b = await resp.blob();
          if (b.size > 0) return b;
        }
      } catch {
        // silent fallback
      }
    }

    return null;
  }

  async speak(
    speech: string,
    mood: MirvikMood,
    muted = false,
    onFirstPlaybackStart?: () => void
  ): Promise<void> {
    this.startStreamQueue(muted);
    this.enqueueStreamSpeech(speech, mood, onFirstPlaybackStart);
  }

  private playAudioUrl(
    src: string,
    activeToken: number,
    resetListenerOnEnd: boolean,
    onStarted?: () => void
  ): Promise<void> {
    return new Promise((resolve) => {
      if (activeToken !== this.tokenCounter) {
        resolve();
        return;
      }

      const audio = this.ensureAudioGraph();
      const analyser = this.analyser;
      const samples = analyser ? new Uint8Array(analyser.fftSize) : null;
      let finished = false;

      const cleanup = () => {
        if (finished) return;
        finished = true;
        if (this.rafId !== null) {
          cancelAnimationFrame(this.rafId);
          this.rafId = null;
        }
        audio.onended = null;
        audio.onerror = null;
        if (this.activeObjectUrl === src) {
          URL.revokeObjectURL(src);
          this.activeObjectUrl = null;
        }
        if (resetListenerOnEnd && activeToken === this.tokenCounter && this.streamQueue.length === 0) {
          this.listener?.(false, 0);
        }
        resolve();
      };

      const tick = (now: number) => {
        if (finished || activeToken !== this.tokenCounter) return;
        if (!audio.paused) {
          let level = 0.45 + 0.35 * Math.abs(Math.sin(now * 0.016));
          if (analyser && samples) {
            analyser.getByteTimeDomainData(samples);
            let sumSq = 0;
            for (let i = 0; i < samples.length; i++) {
              const norm = (samples[i] - 128) / 128;
              sumSq += norm * norm;
            }
            const rms = Math.sqrt(sumSq / samples.length);
            level = rms > 0.008 ? Math.min(1, rms * 4.5) : 0.08;
          }
          this.listener?.(true, level);
        }
        this.rafId = requestAnimationFrame(tick);
      };

      if (this.rafId !== null) {
        cancelAnimationFrame(this.rafId);
        this.rafId = null;
      }
      audio.onended = cleanup;
      audio.onerror = cleanup;
      audio.src = src;
      this.listener?.(true, 0.35);
      this.rafId = requestAnimationFrame(tick);

      audio
        .play()
        .then(() => {
          onStarted?.();
        })
        .catch(() => {
          onStarted?.();
          cleanup();
        });
    });
  }
}

export const modalTtsPlayer = new ModalOmniVoicePlayer();
