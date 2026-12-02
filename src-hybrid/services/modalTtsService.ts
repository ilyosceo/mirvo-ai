import type { MirvikMood } from '../types/board';

export type SpeakingStateListener = (isSpeaking: boolean, mouthLevel: number) => void;

/**
 * Modal.com OmniVoice Audio Controller (`/speak`).
 * - Strictly NEVER uses `window.speechSynthesis`.
 * - Gracefully runs in silent text-only mode if `VITE_MODAL_TTS_URL` is empty.
 * - Supports instant barge-in cancellation ("To‘xta" button or new student question).
 * - Drives 60 FPS GSAP mouth sync via Web Audio API AnalyserNode.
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
      // Audio element still plays even if WebAudio graph is restricted
    }

    return this.audioEl;
  }

  /**
   * Immediately stops any active or in-flight Modal TTS audio (barge-in).
   */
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

  async speak(speech: string, mood: MirvikMood): Promise<void> {
    this.stop();

    const env = (import.meta as unknown as { env?: Record<string, string | undefined> }).env;
    const rawModalUrl = (env?.VITE_MODAL_TTS_URL || '').trim().replace(/\/+$/, '');

    // If VITE_MODAL_TTS_URL is empty, work silently in text mode (NEVER use speechSynthesis!)
    if (!rawModalUrl || !speech.trim()) {
      return;
    }

    const myToken = this.tokenCounter;
    const controller = new AbortController();
    this.abortController = controller;

    const speakEndpoint = rawModalUrl.endsWith('/speak')
      ? rawModalUrl
      : `${rawModalUrl}/speak`;

    try {
      const resp = await fetch(speakEndpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          text: speech,
          mood,
          num_step: 20,
        }),
        signal: controller.signal,
      });

      if (!resp.ok || myToken !== this.tokenCounter) {
        return;
      }

      const contentType = (resp.headers.get('content-type') || '').toLowerCase();
      let playSrc = '';

      if (contentType.includes('application/json')) {
        const json = (await resp.json()) as {
          audioBase64?: string;
          audio_base64?: string;
          mimeType?: string;
        };
        const b64 = json.audioBase64 || json.audio_base64 || '';
        if (!b64) return;
        const mime = json.mimeType || 'audio/mpeg';
        playSrc = `data:${mime};base64,${b64}`;
      } else {
        const blob = await resp.blob();
        if (!blob.size) return;
        playSrc = URL.createObjectURL(blob);
        this.activeObjectUrl = playSrc;
      }

      if (myToken !== this.tokenCounter) {
        if (this.activeObjectUrl) {
          URL.revokeObjectURL(this.activeObjectUrl);
          this.activeObjectUrl = null;
        }
        return;
      }

      await this.playAudioUrl(playSrc, myToken);
    } catch {
      // Silent graceful degradation if network/Modal is unreachable or aborted
      if (myToken === this.tokenCounter) {
        this.listener?.(false, 0);
      }
    }
  }

  private playAudioUrl(src: string, activeToken: number): Promise<void> {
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
        if (this.activeObjectUrl) {
          URL.revokeObjectURL(this.activeObjectUrl);
          this.activeObjectUrl = null;
        }
        if (activeToken === this.tokenCounter) {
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
            if (rms > 0.008) {
              level = Math.min(1, rms * 4.5);
            } else {
              level = 0.08;
            }
          }
          this.listener?.(true, level);
        }
        this.rafId = requestAnimationFrame(tick);
      };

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
