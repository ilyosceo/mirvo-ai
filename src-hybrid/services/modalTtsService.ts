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

/**
 * Splits spoken Uzbek text into natural sentence chunks for low-latency sentence pipelining.
 * Sentence 1 plays immediately while Sentence 2 preloads concurrently in the background.
 */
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

/**
 * Ultra-Low-Latency Modal OmniVoice Audio Controller:
 * - Intent Pre-warm (`triggerIntentPrewarm`): wakes Modal GPU (`scaledown_window=15`, memory snapshot)
 *   only when user shows active intent (3+ chars typed, Mic clicked, or topic chip hovered/touched),
 *   throttled to once every 12 seconds so idle visitors burn zero GPU credits.
 * - Sentence Pipelining: splits `speech` into sentences, starts Sentence 1 immediately (`num_step: 12`, 96kbps MP3)
 *   while preloading Sentence 2 in parallel in the background.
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

  /**
   * Throttled Intent Pre-warm (12s cooldown):
   * Triggered when the student types >= 3 characters, clicks Mic, or hovers/touches a topic chip.
   * Wakes the snapshot-backed Modal GPU right before `/speak` is needed without wasting idle GPU time.
   */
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

    // 1) Direct Modal `/speak` (GPU-direct Modal endpoint with CORS `*`)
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

    // 2) Fallback to Vercel `/api/speak` proxy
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

  /**
   * Sentence-pipelined playback:
   * Splits `speech` into sentences, dispatches Sentence 1 immediately (`num_step: 12`, 96kbps MP3)
   * while Sentence 2+ preloads in the background for seamless back-to-back playback.
   */
  async speak(
    speech: string,
    mood: MirvikMood,
    muted = false,
    onFirstPlaybackStart?: () => void,
    onSentenceIndexStart?: (sentenceIdx: number, totalSentences: number) => void
  ): Promise<void> {
    this.stop();

    if (muted || !speech.trim()) {
      onFirstPlaybackStart?.();
      return;
    }

    const sentences = splitIntoPipelineSentences(speech);
    if (sentences.length === 0) {
      onFirstPlaybackStart?.();
      return;
    }

    this.lastWarmupAt = Date.now();
    const myToken = this.tokenCounter;
    const controller = new AbortController();
    this.abortController = controller;
    let notifiedStart = false;
    const fireFirstStart = () => {
      if (notifiedStart) return;
      notifiedStart = true;
      onFirstPlaybackStart?.();
    };

    // Kick off Sentence 1 immediately and preload Sentence 2+ concurrently in background!
    const sentencePromises = sentences.map((sent) =>
      this.fetchSentenceBlob(sent, mood, controller.signal)
    );

    for (let i = 0; i < sentencePromises.length; i++) {
      if (myToken !== this.tokenCounter || controller.signal.aborted) break;
      const blob = await sentencePromises[i];
      if (!blob || myToken !== this.tokenCounter || controller.signal.aborted) continue;

      if (this.activeObjectUrl) {
        URL.revokeObjectURL(this.activeObjectUrl);
        this.activeObjectUrl = null;
      }
      const playUrl = URL.createObjectURL(blob);
      this.activeObjectUrl = playUrl;

      const isLast = i === sentencePromises.length - 1;
      await this.playAudioUrl(playUrl, myToken, isLast, () => {
        if (i === 0) fireFirstStart();
        onSentenceIndexStart?.(i, sentencePromises.length);
      });
      this.lastWarmupAt = Date.now();
    }

    // Ensure text still reveals even if network/TTS failed
    fireFirstStart();

    if (myToken === this.tokenCounter) {
      this.listener?.(false, 0);
    }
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
        if (resetListenerOnEnd && activeToken === this.tokenCounter) {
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
