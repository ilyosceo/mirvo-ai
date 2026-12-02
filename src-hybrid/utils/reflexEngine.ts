import { useCallback, useEffect, useRef } from 'react';
import type { BoardMode, MirvikMood } from '../types/board';

export type ReflexClipId =
  | 'warm_1'
  | 'warm_2'
  | 'overshoot_1'
  | 'overshoot_2'
  | 'bullseye'
  | 'shake'
  | 'idle'
  | 'hmm_1'
  | 'hmm_2'
  | 'deadpan';

const ALL_REFLEX_CLIPS: readonly ReflexClipId[] = [
  'warm_1',
  'warm_2',
  'overshoot_1',
  'overshoot_2',
  'bullseye',
  'shake',
  'idle',
  'hmm_1',
  'hmm_2',
  'deadpan',
];

const STANDARD_COOLDOWN_MS = 5200;
const PRIORITY_DEBOUNCE_MS = 850;
const BULLSEYE_HOLD_MS = 500;
const SHAKE_WINDOW_MS = 800;
const IDLE_SLEEPY_MS = 12_000;

/**
 * Zero-Cost <5ms Web Audio Reflex SFX Engine:
 * - Preloads `/sfx/*.mp3` once into `AudioBuffer` RAM; silently skips missing files without throwing.
 * - Unlocks `AudioContext.resume()` on the user's first `pointerdown` / `keydown`.
 * - Enforces strict anti-spam cooldowns (>= 5s, except `bullseye` and `hmm`), non-overlap with Modal TTS,
 *   no consecutive duplicate clip variants, and global Mute compliance.
 */
class MirvikWebAudioReflexEngine {
  private audioCtx: AudioContext | null = null;
  private gainNode: GainNode | null = null;
  private buffers = new Map<ReflexClipId, AudioBuffer>();
  private preloadStarted = false;
  private activeSource: AudioBufferSourceNode | null = null;

  private lastAnyPlayedAt = 0;
  private lastPriorityPlayedAt = 0;
  private lastGlobalClip: ReflexClipId | null = null;
  private lastGroupClip = new Map<string, ReflexClipId>();
  private unlockBound = false;

  private getOrCreateContext(): AudioContext | null {
    if (typeof window === 'undefined') return null;
    if (!this.audioCtx) {
      const Ctx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctx) return null;
      try {
        this.audioCtx = new Ctx();
        this.gainNode = this.audioCtx.createGain();
        this.gainNode.gain.value = 0.92;
        this.gainNode.connect(this.audioCtx.destination);
      } catch {
        return null;
      }
    }
    return this.audioCtx;
  }

  installGlobalUnlock() {
    if (typeof window === 'undefined' || this.unlockBound) return;
    this.unlockBound = true;

    const handleFirstGesture = () => {
      this.unlockAndPreload();
    };

    window.addEventListener('pointerdown', handleFirstGesture, { passive: true });
    window.addEventListener('keydown', handleFirstGesture, { passive: true });
  }

  unlockAndPreload() {
    const ctx = this.getOrCreateContext();
    if (ctx && ctx.state === 'suspended') {
      void ctx.resume().catch(() => {});
    }
    void this.preloadAll();
  }

  async preloadAll(): Promise<void> {
    if (this.preloadStarted || typeof window === 'undefined') return;
    this.preloadStarted = true;

    const ctx = this.getOrCreateContext();
    if (!ctx) return;

    await Promise.all(
      ALL_REFLEX_CLIPS.map(async (clipId) => {
        try {
          const resp = await fetch(`/sfx/${clipId}.mp3`, { cache: 'force-cache' });
          if (!resp.ok) return;
          const contentType = (resp.headers.get('content-type') || '').toLowerCase();
          // Guard against Vite/SPA returning index.html for not-yet-generated SFX files
          if (contentType.includes('text/html')) return;
          const raw = await resp.arrayBuffer();
          if (raw.byteLength < 256) return;
          const decoded = await ctx.decodeAudioData(raw.slice(0));
          this.buffers.set(clipId, decoded);
        } catch {
          // Graceful silent skip if MP3 is absent or unsupported
        }
      })
    );
  }

  stopActiveClip() {
    if (this.activeSource) {
      try {
        this.activeSource.stop();
      } catch {
        // ignore
      }
      this.activeSource = null;
    }
  }

  pickNonRepeating<T extends { clip: ReflexClipId }>(groupKey: string, options: readonly T[]): T {
    if (options.length <= 1) return options[0];
    const prevInGroup = this.lastGroupClip.get(groupKey);
    const candidates = options.filter(
      (opt) => opt.clip !== prevInGroup && opt.clip !== this.lastGlobalClip
    );
    const pool =
      candidates.length > 0
        ? candidates
        : options.filter((opt) => opt.clip !== prevInGroup);
    const chosen = pool[Math.floor(Math.random() * pool.length)] || options[0];
    this.lastGroupClip.set(groupKey, chosen.clip);
    return chosen;
  }

  playClip(
    clipId: ReflexClipId,
    opts: {
      bypassCooldown?: boolean;
      isMuted: boolean;
      isMainSpeaking: boolean;
    }
  ): boolean {
    if (opts.isMuted || opts.isMainSpeaking) {
      return false;
    }

    const now = performance.now();
    if (opts.bypassCooldown) {
      if (now - this.lastPriorityPlayedAt < PRIORITY_DEBOUNCE_MS) {
        return false;
      }
    } else if (now - this.lastAnyPlayedAt < STANDARD_COOLDOWN_MS) {
      return false;
    }

    const ctx = this.getOrCreateContext();
    if (!ctx) return false;
    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => {});
    }

    const buffer = this.buffers.get(clipId);
    this.lastAnyPlayedAt = now;
    if (opts.bypassCooldown) {
      this.lastPriorityPlayedAt = now;
    }
    this.lastGlobalClip = clipId;

    if (!buffer || !this.gainNode) {
      return false;
    }

    this.stopActiveClip();
    try {
      const src = ctx.createBufferSource();
      src.buffer = buffer;
      src.connect(this.gainNode);
      src.onended = () => {
        if (this.activeSource === src) {
          this.activeSource = null;
        }
      };
      this.activeSource = src;
      src.start(0);
      return true;
    } catch {
      return false;
    }
  }
}

export const mirvikReflexEngine = new MirvikWebAudioReflexEngine();

export interface UseMirvikReflexParams {
  enabled: boolean;
  mode: BoardMode;
  currentMood: MirvikMood;
  isMainSpeaking: boolean;
  isMuted: boolean;
  isAutoTeaching: boolean;
  isLoadingLlm: boolean;
  isRecordingVoice: boolean;
  onReflexMood: (mood: MirvikMood, bubbleHintUz?: string) => void;
}

const WARM_VARIANTS = [
  { clip: 'warm_1' as const, mood: 'eureka' as MirvikMood, hint: 'Aha, issiq! Juda yaqin!' },
  { clip: 'warm_2' as const, mood: 'friendly' as MirvikMood, hint: 'Ana, cho‘qqiga yaqin qoldi!' },
];

const OVERSHOOT_VARIANTS = [
  { clip: 'overshoot_1' as const, mood: 'teasing' as MirvikMood, hint: 'Cho‘qqidan o‘tib ketding!' },
  { clip: 'overshoot_2' as const, mood: 'shocked' as MirvikMood, hint: 'Voy, sal ortga qayt!' },
];

export function useMirvikReflex({
  enabled,
  mode,
  currentMood,
  isMainSpeaking,
  isMuted,
  isAutoTeaching,
  isLoadingLlm,
  isRecordingVoice,
  onReflexMood,
}: UseMirvikReflexParams) {
  const prevDragRef = useRef<{ x: number; dfx: number | null; dir: number }>({
    x: 0.8,
    dfx: null,
    dir: 0,
  });
  const reversalTimesRef = useRef<number[]>([]);
  const warmArmedRef = useRef<boolean>(true);
  const bullseyeLatchedRef = useRef<boolean>(false);
  const bullseyeTimerRef = useRef<number | null>(null);
  const idleTimerRef = useRef<number | null>(null);

  const stateRef = useRef({
    enabled,
    mode,
    currentMood,
    isMainSpeaking,
    isMuted,
    isAutoTeaching,
    isLoadingLlm,
    isRecordingVoice,
    onReflexMood,
  });
  stateRef.current = {
    enabled,
    mode,
    currentMood,
    isMainSpeaking,
    isMuted,
    isAutoTeaching,
    isLoadingLlm,
    isRecordingVoice,
    onReflexMood,
  };

  const clearBullseyeTimer = useCallback(() => {
    if (bullseyeTimerRef.current !== null) {
      window.clearTimeout(bullseyeTimerRef.current);
      bullseyeTimerRef.current = null;
    }
  }, []);

  // Stop any playing reflex audio immediately if main Modal TTS starts or Mute is toggled on
  useEffect(() => {
    if (isMainSpeaking || isMuted) {
      mirvikReflexEngine.stopActiveClip();
    }
  }, [isMainSpeaking, isMuted]);

  // Install first-gesture AudioContext unlock + preload once
  useEffect(() => {
    mirvikReflexEngine.installGlobalUnlock();
    void mirvikReflexEngine.preloadAll();
    return () => {
      clearBullseyeTimer();
    };
  }, [clearBullseyeTimer]);

  // 12-Second Inactivity (`sleepy` + `idle.mp3`) watcher in Studio mode
  const resetIdleWatcher = useCallback(() => {
    if (idleTimerRef.current !== null) {
      window.clearTimeout(idleTimerRef.current);
      idleTimerRef.current = null;
    }

    const st = stateRef.current;
    if (st.currentMood === 'sleepy' && !st.isMainSpeaking && !st.isLoadingLlm) {
      st.onReflexMood('friendly');
    }

    if (
      !st.enabled ||
      st.isMainSpeaking ||
      st.isLoadingLlm ||
      st.isRecordingVoice ||
      st.isAutoTeaching
    ) {
      return;
    }

    idleTimerRef.current = window.setTimeout(() => {
      const cur = stateRef.current;
      if (
        !cur.enabled ||
        cur.isMainSpeaking ||
        cur.isLoadingLlm ||
        cur.isRecordingVoice ||
        cur.isAutoTeaching
      ) {
        return;
      }
      cur.onReflexMood('sleepy', 'Hey, uxlab qoldingmi?');
      mirvikReflexEngine.playClip('idle', {
        isMuted: cur.isMuted,
        isMainSpeaking: cur.isMainSpeaking,
      });
    }, IDLE_SLEEPY_MS);
  }, []);

  useEffect(() => {
    resetIdleWatcher();
    if (!enabled) {
      if (idleTimerRef.current !== null) {
        window.clearTimeout(idleTimerRef.current);
        idleTimerRef.current = null;
      }
      return;
    }

    let lastMoveReset = 0;
    const onActivity = () => {
      const now = performance.now();
      if (now - lastMoveReset < 900) return;
      lastMoveReset = now;
      resetIdleWatcher();
    };

    window.addEventListener('pointerdown', onActivity, { passive: true });
    window.addEventListener('pointermove', onActivity, { passive: true });
    window.addEventListener('keydown', onActivity, { passive: true });
    return () => {
      window.removeEventListener('pointerdown', onActivity);
      window.removeEventListener('pointermove', onActivity);
      window.removeEventListener('keydown', onActivity);
      if (idleTimerRef.current !== null) {
        window.clearTimeout(idleTimerRef.current);
        idleTimerRef.current = null;
      }
    };
  }, [
    enabled,
    isAutoTeaching,
    isLoadingLlm,
    isMainSpeaking,
    isRecordingVoice,
    resetIdleWatcher,
  ]);

  /**
   * 0ms visual thinking reflex when the student sends a question / check turn.
   * NOTE: Does NOT spam "Shoshma-chi, hozir!" (`hmm_2`) on every submit — switches straight to
   * the `thinking` pose visually so Mirvik's main answer speaks cleanly without repetitive openers!
   */
  const triggerThinkingReflex = useCallback(() => {
    clearBullseyeTimer();
    if (idleTimerRef.current !== null) {
      window.clearTimeout(idleTimerRef.current);
      idleTimerRef.current = null;
    }
    const st = stateRef.current;
    mirvikReflexEngine.unlockAndPreload();
    st.onReflexMood('thinking');
  }, [clearBullseyeTimer]);

  /**
   * 0ms reflex rules evaluated while the student drags point P on the Mafs board
   */
  const handleStudentPointDrag = useCallback(
    (x: number, _fx: number, dfx: number) => {
      const st = stateRef.current;
      // If Mirvik is speaking main Modal audio, ONLY 60 FPS pupil tracking runs (zero reflex audio/mood overlap!)
      if (!st.enabled || st.isAutoTeaching || st.isLoadingLlm || st.isMainSpeaking) {
        prevDragRef.current = { x, dfx: Number.isFinite(dfx) ? dfx : null, dir: 0 };
        return;
      }

      resetIdleWatcher();

      const now = performance.now();
      const prev = prevDragRef.current;
      const dx = x - prev.x;

      // 1. Rapid Shake Detection (4+ direction reversals within 800 ms)
      if (Math.abs(dx) >= 0.025) {
        const dir = dx > 0 ? 1 : -1;
        if (prev.dir !== 0 && dir !== prev.dir) {
          reversalTimesRef.current.push(now);
          reversalTimesRef.current = reversalTimesRef.current.filter(
            (t) => now - t <= SHAKE_WINDOW_MS
          );
          if (reversalTimesRef.current.length >= 4) {
            reversalTimesRef.current = [];
            clearBullseyeTimer();
            prevDragRef.current = { x, dfx: Number.isFinite(dfx) ? dfx : null, dir };
            st.onReflexMood('angry', 'Hoy, doskani sindirasan!');
            mirvikReflexEngine.playClip('shake', {
              isMuted: st.isMuted,
              isMainSpeaking: st.isMainSpeaking,
            });
            return;
          }
        }
        prev.dir = dir;
      }

      // 2. Far-Edge Deadpan (`|x| > 4.48`)
      if (Math.abs(x) > 4.48 && Math.abs(prev.x) <= 4.42) {
        clearBullseyeTimer();
        prevDragRef.current = { x, dfx: Number.isFinite(dfx) ? dfx : null, dir: prev.dir };
        st.onReflexMood('deadpan', 'Bu yoqda nima qilyapsan?');
        mirvikReflexEngine.playClip('deadpan', {
          isMuted: st.isMuted,
          isMainSpeaking: st.isMainSpeaking,
        });
        return;
      }

      // 3. Calculus Extremum Reflexes (`warm`, `overshoot`, `bullseye`) when tangent/derivative is relevant
      if (st.mode !== 'integral' && Number.isFinite(dfx)) {
        const absDfx = Math.abs(dfx);

        // Re-arm hysteresis thresholds when moved away from peak
        if (absDfx > 0.28) {
          warmArmedRef.current = true;
        }
        if (absDfx > 0.24) {
          bullseyeLatchedRef.current = false;
        }

        // Bullseye: held inside |f'(x)| < 0.04 for 500 ms
        if (absDfx < 0.04) {
          if (!bullseyeLatchedRef.current && bullseyeTimerRef.current === null) {
            bullseyeTimerRef.current = window.setTimeout(() => {
              bullseyeTimerRef.current = null;
              const live = stateRef.current;
              if (live.isMainSpeaking || live.isLoadingLlm || live.isAutoTeaching) return;
              bullseyeLatchedRef.current = true;
              warmArmedRef.current = false;
              live.onReflexMood('celebrate', 'Ana xolos, xuddi shu joy!');
              mirvikReflexEngine.playClip('bullseye', {
                bypassCooldown: true,
                isMuted: live.isMuted,
                isMainSpeaking: live.isMainSpeaking,
              });
            }, BULLSEYE_HOLD_MS);
          }
        } else {
          clearBullseyeTimer();
        }

        // Overshoot: f'(x) sign flips sharply across 0 (+ <-> -) while moving past extremum
        if (
          prev.dfx !== null &&
          prev.dfx * dfx < 0 &&
          Math.abs(dx) < 1.1 &&
          Math.abs(dfx - prev.dfx) < 3.5 &&
          absDfx >= 0.045
        ) {
          clearBullseyeTimer();
          const chosen = mirvikReflexEngine.pickNonRepeating('overshoot', OVERSHOOT_VARIANTS);
          st.onReflexMood(chosen.mood, chosen.hint);
          mirvikReflexEngine.playClip(chosen.clip, {
            isMuted: st.isMuted,
            isMainSpeaking: st.isMainSpeaking,
          });
        } else if (absDfx >= 0.04 && absDfx < 0.2 && warmArmedRef.current) {
          // Warm zone entry: |f'(x)| enters < 0.20
          warmArmedRef.current = false;
          const chosen = mirvikReflexEngine.pickNonRepeating('warm', WARM_VARIANTS);
          st.onReflexMood(chosen.mood, chosen.hint);
          mirvikReflexEngine.playClip(chosen.clip, {
            isMuted: st.isMuted,
            isMainSpeaking: st.isMainSpeaking,
          });
        }
      } else if (st.mode === 'integral') {
        // Integral mode drag reflexes on bound `b` (passed as `x`, `integral` passed as `_fx`)
        const distPi = Math.abs(x - 3.14);
        if (distPi > 0.45) {
          warmArmedRef.current = true;
        }
        if (distPi > 0.35) {
          bullseyeLatchedRef.current = false;
        }
        if (distPi < 0.08 && !bullseyeLatchedRef.current) {
          bullseyeLatchedRef.current = true;
          st.onReflexMood('celebrate', 'Ana xolos, to‘liq to‘lqin yuzasi!');
          mirvikReflexEngine.playClip('bullseye', {
            bypassCooldown: true,
            isMuted: st.isMuted,
            isMainSpeaking: st.isMainSpeaking,
          });
        } else if (distPi >= 0.08 && distPi < 0.32 && warmArmedRef.current) {
          warmArmedRef.current = false;
          const chosen = mirvikReflexEngine.pickNonRepeating('warm', WARM_VARIANTS);
          st.onReflexMood(chosen.mood, chosen.hint);
          mirvikReflexEngine.playClip(chosen.clip, {
            isMuted: st.isMuted,
            isMainSpeaking: st.isMainSpeaking,
          });
        } else if (prev.x < 3.14 && x > 3.28) {
          const chosen = mirvikReflexEngine.pickNonRepeating('overshoot', OVERSHOOT_VARIANTS);
          st.onReflexMood(chosen.mood, chosen.hint);
          mirvikReflexEngine.playClip(chosen.clip, {
            isMuted: st.isMuted,
            isMainSpeaking: st.isMainSpeaking,
          });
        }
      }

      prevDragRef.current = {
        x,
        dfx: Number.isFinite(dfx) ? dfx : null,
        dir: prev.dir,
      };
    },
    [clearBullseyeTimer, resetIdleWatcher]
  );

  const resetReflexZonesForNewBoard = useCallback((initialX: number, initialDfx: number) => {
    clearBullseyeTimer();
    reversalTimesRef.current = [];
    warmArmedRef.current = Math.abs(initialDfx) >= 0.22;
    bullseyeLatchedRef.current = false;
    prevDragRef.current = {
      x: initialX,
      dfx: Number.isFinite(initialDfx) ? initialDfx : null,
      dir: 0,
    };
  }, [clearBullseyeTimer]);

  return {
    triggerThinkingReflex,
    handleStudentPointDrag,
    resetReflexZonesForNewBoard,
  };
}
