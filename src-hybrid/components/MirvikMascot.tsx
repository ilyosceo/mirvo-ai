import React, { useEffect, useRef } from 'react';
import gsap from 'gsap';
import type { BoardTelemetry, MirvikMood } from '../types/board';

export interface MirvikLookAt {
  x: number;
  y: number;
}

export interface MirvikMascotProps {
  mood: MirvikMood;
  reactionNonce: number;
  isSpeaking: boolean;
  mouthLevel: number;
  telemetry?: BoardTelemetry;
  /** Live { x, y } board coordinate ref updated at 60 FPS without React re-renders */
  lookAtRef?: React.MutableRefObject<MirvikLookAt>;
  lookAt?: MirvikLookAt;
  size?: number;
}

type CanonicalPose =
  | 'friendly'
  | 'angry'
  | 'teasing'
  | 'thinking'
  | 'celebrate'
  | 'deadpan'
  | 'shocked'
  | 'eureka'
  | 'sleepy'
  | 'teacher';

const ALL_TEN_POSES: readonly CanonicalPose[] = [
  'friendly',
  'angry',
  'teasing',
  'thinking',
  'celebrate',
  'deadpan',
  'shocked',
  'eureka',
  'sleepy',
  'teacher',
];

export function resolveMirvikPose(mood: MirvikMood): CanonicalPose {
  if (mood === 'calm') return 'friendly';
  if (ALL_TEN_POSES.includes(mood as CanonicalPose)) {
    return mood as CanonicalPose;
  }
  return 'friendly';
}

let spritesPreloaded = false;
function preloadMirvikSpritesOnce() {
  if (spritesPreloaded || typeof window === 'undefined') return;
  spritesPreloaded = true;
  for (const pose of ALL_TEN_POSES) {
    const img = new Image();
    img.src = `/mirvik/${pose}.webp`;
  }
}

/**
 * Authentic 10-Pose Mirvik Character (`public/mirvik/*.webp` + 60 FPS GSAP GPU Animation):
 * - Renders all 10 artist-drawn character poses (`friendly`, `angry`, `teasing`, `thinking`,
 *   `celebrate`, `deadpan`, `shocked`, `eureka`, `sleepy`, `teacher`) with instant preloaded switching.
 * - 60 FPS zero-re-render gaze tilt toward point `P` via `gsap.quickTo` + `lookAtRef`.
 * - Expressive squash-and-stretch pose transitions and audio-reactive talk bounce.
 */
export const MirvikMascot: React.FC<MirvikMascotProps> = React.memo(
  ({
    mood,
    reactionNonce,
    isSpeaking,
    mouthLevel,
    telemetry,
    lookAtRef,
    lookAt,
    size = 98,
  }) => {
    const pose = resolveMirvikPose(mood);

    const rootRef = useRef<HTMLDivElement | null>(null);
    const gazeWrapRef = useRef<HTMLDivElement | null>(null);
    const floatWrapRef = useRef<HTMLDivElement | null>(null);
    const reactionWrapRef = useRef<HTMLDivElement | null>(null);
    const talkWrapRef = useRef<HTMLDivElement | null>(null);

    const fallbackPointRef = useRef<MirvikLookAt>({
      x: lookAt?.x ?? telemetry?.x ?? 0,
      y: lookAt?.y ?? telemetry?.fx ?? 0,
    });
    fallbackPointRef.current = {
      x: lookAt?.x ?? telemetry?.x ?? 0,
      y: lookAt?.y ?? telemetry?.fx ?? 0,
    };

    useEffect(() => {
      preloadMirvikSpritesOnce();
    }, []);

    // 1. 60 FPS Zero-Re-Render Gaze Lean toward Board Point `P` (`gsap.quickTo` + `lookAtRef`)
    useEffect(() => {
      const el = gazeWrapRef.current;
      if (!el) return;

      const xTo = gsap.quickTo(el, 'x', { duration: 0.14, ease: 'power2.out' });
      const yTo = gsap.quickTo(el, 'y', { duration: 0.14, ease: 'power2.out' });
      const rotTo = gsap.quickTo(el, 'rotation', { duration: 0.16, ease: 'power2.out' });

      let prevX = Number.NaN;
      let prevY = Number.NaN;

      const onTick = () => {
        const pt = lookAtRef?.current ?? fallbackPointRef.current;
        const normX = Math.max(-1, Math.min(1, (Number(pt.x) || 0) / 4.5));
        const normY = Math.max(-1, Math.min(1, -(Number(pt.y) || 0) / 3.2));

        const tx = normX * 4.2;
        const ty = normY * 2.8;
        const rot = normX * 4.5;

        if (Math.abs(tx - prevX) > 0.03 || Math.abs(ty - prevY) > 0.03) {
          prevX = tx;
          prevY = ty;
          xTo(tx);
          yTo(ty);
          rotTo(rot);
        }
      };

      gsap.ticker.add(onTick);
      return () => {
        gsap.ticker.remove(onTick);
      };
    }, [lookAtRef]);

    // 2. Continuous GPU Idle Float / Sway per Pose
    useEffect(() => {
      if (!floatWrapRef.current) return;
      const ctx = gsap.context(() => {
        const floatY = pose === 'sleepy' ? -2.5 : pose === 'deadpan' ? -1.5 : -5;
        const dur = pose === 'sleepy' ? 2.4 : pose === 'thinking' ? 1.05 : 1.5;
        gsap.to(floatWrapRef.current, {
          y: floatY,
          rotation: pose === 'thinking' ? 3.5 : pose === 'teasing' ? -2.5 : 0,
          duration: dur,
          repeat: -1,
          yoyo: true,
          ease: 'sine.inOut',
        });
      }, rootRef);
      return () => ctx.revert();
    }, [pose]);

    // 3. Snappy Cartoon Squash-and-Stretch / Shake on Pose Change
    useEffect(() => {
      if (!reactionWrapRef.current) return;
      const ctx = gsap.context(() => {
        if (pose === 'angry' || pose === 'shocked') {
          gsap.fromTo(
            reactionWrapRef.current,
            { x: 0, scale: 0.92 },
            {
              keyframes: [
                { x: -7, scale: 1.08, duration: 0.055 },
                { x: 7, scale: 1.08, duration: 0.055 },
                { x: -5, scale: 1.04, duration: 0.055 },
                { x: 5, scale: 1.02, duration: 0.055 },
                { x: 0, scale: 1, duration: 0.08 },
              ],
              ease: 'power2.out',
            }
          );
        } else if (pose === 'celebrate' || pose === 'eureka') {
          gsap.fromTo(
            reactionWrapRef.current,
            { scaleX: 1.16, scaleY: 0.84, y: 4 },
            {
              keyframes: [
                { scaleX: 0.92, scaleY: 1.12, y: -12, duration: 0.16, ease: 'power2.out' },
                { scaleX: 1, scaleY: 1, y: 0, duration: 0.38, ease: 'back.out(2.2)' },
              ],
            }
          );
        } else {
          gsap.fromTo(
            reactionWrapRef.current,
            { scaleX: 1.1, scaleY: 0.9 },
            {
              scaleX: 1,
              scaleY: 1,
              duration: 0.3,
              ease: 'back.out(2)',
            }
          );
        }
      }, rootRef);
      return () => ctx.revert();
    }, [pose, reactionNonce]);

    // 4. Audio-Reactive Talk Bounce while Speaking
    useEffect(() => {
      if (!talkWrapRef.current) return;
      if (isSpeaking) {
        const lvl = Math.max(0.12, Math.min(1, mouthLevel));
        gsap.to(talkWrapRef.current, {
          scaleY: 1 + lvl * 0.085,
          scaleX: 1 - lvl * 0.045,
          y: -lvl * 3.5,
          duration: 0.055,
          ease: 'power1.out',
          overwrite: 'auto',
        });
      } else {
        gsap.to(talkWrapRef.current, {
          scaleY: 1,
          scaleX: 1,
          y: 0,
          duration: 0.12,
          overwrite: 'auto',
        });
      }
    }, [isSpeaking, mouthLevel]);

    return (
      <div
        ref={rootRef}
        style={{ width: size, height: size }}
        className="relative shrink-0 flex items-center justify-center select-none overflow-visible"
      >
        <div ref={gazeWrapRef} style={{ willChange: 'transform' }} className="w-full h-full">
          <div ref={floatWrapRef} style={{ willChange: 'transform' }} className="w-full h-full">
            <div
              ref={reactionWrapRef}
              style={{ willChange: 'transform' }}
              className="w-full h-full"
            >
              <div
                ref={talkWrapRef}
                style={{ willChange: 'transform' }}
                className="w-full h-full flex items-center justify-center"
              >
                <img
                  src={`/mirvik/${pose}.webp`}
                  alt={`Mirvik — ${pose}`}
                  draggable={false}
                  className="w-full h-full object-contain pointer-events-none select-none"
                />
              </div>
            </div>
          </div>
        </div>
      </div>
    );
  }
);
MirvikMascot.displayName = 'MirvikMascot';

/**
 * Compact Autonomous Teaching Pointer on `MathBoard` using the exact 10-pose character sprites.
 */
export const MiniMirvikPointer: React.FC<{
  mood: MirvikMood;
  visible: boolean;
}> = ({ mood, visible }) => {
  const pose = resolveMirvikPose(mood);

  return (
    <div
      style={{
        opacity: visible ? 1 : 0,
        transform: visible
          ? 'scale(1) translate3d(10px, -44px, 0)'
          : 'scale(0.72) translate3d(10px, -34px, 0)',
        transition: 'opacity 180ms ease, transform 180ms ease',
        willChange: 'transform, opacity',
      }}
      className="pointer-events-none flex items-center gap-1"
      aria-hidden="true"
    >
      <img
        src={`/mirvik/${pose}.webp`}
        alt=""
        draggable={false}
        className="w-11 h-11 object-contain"
      />
    </div>
  );
};
