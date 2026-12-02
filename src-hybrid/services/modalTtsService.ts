import type { MirvikMood } from '../types/board';

export type SpeakingStateListener = (isSpeaking: boolean, mouthLevel: number) => void;

const GPU_DIRECT_MODAL_URL =
  'https://ilyosbekorolov135--mirvo-ai-backend-mirvikomnivoice-tts-app.us-east.modal.run';

const QUICK_THINK_CLIPS = [
  '/audio/reactions/think_quick_1.mp3',
  '/audio/reactions/think_quick_2.mp3',
];

/**
 * Low-Latency Direct Modal GPU MP3 Audio Controller:
 * - Pre-warms GPU container on page load (`/warmup`) so cold-start finishes behind the scenes.
 * - Plays instant <50ms cached thinking reaction (`think_quick_*.mp3`) while LLM thinks.
 * - Calls Modal GPU `/speak` (96 kbps MP3, CORS enabled) directly — zero Vercel/CPU relay hops,
 *   with seamless `/api/speak` fallback.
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
  private thinkIdx = 0;
  private warmedUp = false;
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
   * Fires a silent background warmup ping to wake the NVIDIA L4 Modal GPU container
   * as soon as the student opens the page.
   */
  warmupModalGpu() {
    if (this.warmedUp || typeof window === 'undefined') return;
    this.warmedUp = true;
    void fetch(`${GPU_DIRECT_MODAL_URL}/warmup`, {
      method: 'GET',
      mode: 'cors',
    }).catch(() => {
      // ignore offline or cold timeout
    });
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
      // Audio element plays cleanly even if WebAudio graph is restricted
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

  /**
   * Plays an instant (~0.1s) local cached thinking phrase ("Hmm, qani ko‘raylik...")
   * so Mirvik reacts alive immediately while LLM + TTS run in parallel.
   */
  playQuickThinkReaction(muted = false) {
    this.stop();
    if (muted) return;
    const myToken = this.tokenCounter;
    const clipUrl = QUICK_THINK_CLIPS[this.thinkIdx % QUICK_THINK_CLIPS.length];
    this.thinkIdx += 1;
    void this.playAudioUrl(clipUrl, myToken, false);
  }

  /**
   * Fetches 96 kbps MP3 directly from Modal GPU-direct `/speak` (falling back to `/api/speak`),
   * then seamlessly plays it while syncing GSAP lip-sync.
   */
  async speak(speech: string, mood: MirvikMood, muted = false): Promise<void> {
    if (muted || !speech.trim()) {
      this.stop();
      return;
    }

    // Abort only prior fetch (let a short thinking clip finish naturally until MP3 is ready!)
    if (this.abortController) {
      this.abortController.abort();
      this.abortController = null;
    }
    const fetchToken = ++this.tokenCounter;
    const controller = new AbortController();
    this.abortController = controller;

    const payload = JSON.stringify({
      text: speech,
      mood,
      num_step: 18,
      format: 'mp3',
    });

    let blob: Blob | null = null;

    // 1) Direct single-hop Modal GPU `/speak` (96 kbps MP3, saves ~1.8s vs Vercel+CPU relay)
    try {
      const resp = await fetch(`${GPU_DIRECT_MODAL_URL}/speak`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: payload,
        signal: controller.signal,
      });
      if (resp.ok && fetchToken === this.tokenCounter) {
        const b = await resp.blob();
        if (b.size > 0) blob = b;
      }
    } catch {
      // fall through to /api/speak if aborted=false
      if (controller.signal.aborted) return;
    }

    // 2) Fallback to same-origin `/api/speak` proxy if direct call failed
    if (!blob && fetchToken === this.tokenCounter && !controller.signal.aborted) {
      try {
        const resp = await fetch('/api/speak', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: payload,
          signal: controller.signal,
        });
        if (resp.ok && resp.status !== 204 && fetchToken === this.tokenCounter) {
          const b = await resp.blob();
          if (b.size > 0) blob = b;
        }
      } catch {
        // silent fallback
      }
    }

    if (!blob || fetchToken !== this.tokenCounter) {
      return;
    }

    // Now seamlessly interrupt any tail of the thinking clip and play the full response MP3
    if (this.activeObjectUrl) {
      URL.revokeObjectURL(this.activeObjectUrl);
      this.activeObjectUrl = null;
    }
    const playUrl = URL.createObjectURL(blob);
    this.activeObjectUrl = playUrl;
    await this.playAudioUrl(playUrl, fetchToken, true);
  }

  private playAudioUrl(
    src: string,
    activeToken: number,
    revokeWhenDone: boolean
  ): Promise<void> {
    return new Promise((resolve) => {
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
        if (revokeWhenDone && this.activeObjectUrl === src) {
          URL.revokeObjectURL(src);
          this.activeObjectUrl = null;
        }
        if (activeToken === this.tokenCounter) {
          this.listener?.(false, 0);
        }
        resolve();
      };

      const tick = (now: number) => {
        if (finished) return;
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

      audio.play().catch(() => cleanup());
    });
  }
}

export const modalTtsPlayer = new ModalOmniVoicePlayer();
