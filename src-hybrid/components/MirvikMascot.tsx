import React, { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';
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

const SPRITE_CACHE_BUST = '?v=3';
const PRELOADED_SPRITE_CACHE: HTMLImageElement[] = [];
let spritesPreloaded = false;
function preloadMirvikSpritesOnce() {
  if (spritesPreloaded || typeof window === 'undefined') return;
  spritesPreloaded = true;
  for (const pose of ALL_TEN_POSES) {
    const img = new Image();
    img.decoding = 'async';
    img.src = `/mirvik/${pose}.webp${SPRITE_CACHE_BUST}`;
    // Keep persistent strong reference in memory so V8 GC never aborts in-flight .webp fetches
    PRELOADED_SPRITE_CACHE.push(img);
  }
}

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
    const rawPose = resolveMirvikPose(mood);
    const [pose, setPose] = useState<CanonicalPose>(rawPose);
    const [mountedPoses, setMountedPoses] = useState<CanonicalPose[]>(() => [rawPose]);
    const pauseTimerRef = useRef<number | null>(null);

    useEffect(() => {
      if (pauseTimerRef.current !== null) {
        window.clearTimeout(pauseTimerRef.current);
        pauseTimerRef.current = null;
      }

      // Hold active expression across brief (<350ms) inter-chunk speech pauses so sprites never flicker/abort
      if (!isSpeaking && rawPose === 'friendly' && pose !== 'friendly') {
        pauseTimerRef.current = window.setTimeout(() => {
          pauseTimerRef.current = null;
          setPose('friendly');
        }, 350);
      } else if (rawPose !== pose) {
        setPose(rawPose);
      }

      return () => {
        if (pauseTimerRef.current !== null) {
          window.clearTimeout(pauseTimerRef.current);
          pauseTimerRef.current = null;
        }
      };
    }, [rawPose, isSpeaking, pose]);

    useEffect(() => {
      setMountedPoses((prev) => (prev.includes(pose) ? prev : [...prev, pose]));
    }, [pose]);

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

    useEffect(() => {
      if (!floatWrapRef.current) return;
      const ctx = gsap.context(() => {
        const floatY =
          pose === 'sleepy'
            ? -2.2
            : pose === 'deadpan'
              ? -1.4
              : pose === 'angry'
                ? -3.6
                : pose === 'celebrate' || pose === 'eureka'
                  ? -6.5
                  : -5;
        const dur =
          pose === 'sleepy'
            ? 2.4
            : pose === 'deadpan'
              ? 2.1
              : pose === 'angry'
                ? 0.72
                : pose === 'celebrate' || pose === 'eureka'
                  ? 0.95
                  : pose === 'thinking'
                    ? 1.15
                    : 1.5;
        const idleRot =
          pose === 'thinking'
            ? 4.2
            : pose === 'teasing'
              ? -4.5
              : pose === 'deadpan'
                ? 1.8
                : pose === 'angry'
                  ? -2.2
                  : 0;
        gsap.to(floatWrapRef.current, {
          y: floatY,
          rotation: idleRot,
          duration: dur,
          repeat: -1,
          yoyo: true,
          ease: 'sine.inOut',
        });
      }, rootRef);
      return () => ctx.revert();
    }, [pose]);

    useEffect(() => {
      if (!reactionWrapRef.current) return;
      const ctx = gsap.context(() => {
        if (pose === 'angry' || pose === 'shocked') {
          gsap.fromTo(
            reactionWrapRef.current,
            { x: 0, y: 0, rotation: 0, scale: 0.88 },
            {
              keyframes: [
                { x: -10, y: -8, rotation: -7, scale: 1.28, duration: 0.055 },
                { x: 10, y: -7, rotation: 7, scale: 1.26, duration: 0.055 },
                { x: -8, y: -4, rotation: -5, scale: 1.2, duration: 0.055 },
                { x: 6, y: -3, rotation: 4, scale: 1.15, duration: 0.055 },
                { x: 0, y: -2, rotation: 0, scale: 1.12, duration: 0.09 },
              ],
              ease: 'power3.out',
            }
          );
        } else if (pose === 'celebrate' || pose === 'eureka') {
          gsap.fromTo(
            reactionWrapRef.current,
            { scaleX: 1.16, scaleY: 0.84, y: 4, rotation: 0 },
            {
              keyframes: [
                { scaleX: 0.92, scaleY: 1.13, y: -13, rotation: -3, duration: 0.15, ease: 'power2.out' },
                { scaleX: 1, scaleY: 1, y: 0, rotation: 0, duration: 0.36, ease: 'back.out(2.3)' },
              ],
            }
          );
        } else if (pose === 'teasing') {
          gsap.fromTo(
            reactionWrapRef.current,
            { rotation: 0, scale: 0.95, y: 2 },
            {
              keyframes: [
                { rotation: -8, scale: 1.07, y: -5, duration: 0.14, ease: 'power2.out' },
                { rotation: 3, scale: 1.02, y: -1, duration: 0.14, ease: 'sine.inOut' },
                { rotation: 0, scale: 1, y: 0, duration: 0.22, ease: 'back.out(2)' },
              ],
            }
          );
        } else if (pose === 'deadpan' || pose === 'sleepy') {
          // Audible sigh / exasperation physical sag
          gsap.fromTo(
            reactionWrapRef.current,
            { scaleY: 1.05, scaleX: 0.96, y: -4, rotation: 0 },
            {
              keyframes: [
                { scaleY: 0.92, scaleX: 1.06, y: 6, rotation: 2.5, duration: 0.26, ease: 'power2.out' },
                { scaleY: 1, scaleX: 1, y: 0, rotation: 0, duration: 0.34, ease: 'sine.out' },
              ],
            }
          );
        } else {
          gsap.fromTo(
            reactionWrapRef.current,
            { scaleX: 1.1, scaleY: 0.9, rotation: pose === 'thinking' ? -4 : 0 },
            {
              scaleX: 1,
              scaleY: 1,
              rotation: 0,
              duration: 0.3,
              ease: 'back.out(2)',
            }
          );
        }
      }, rootRef);
      return () => ctx.revert();
    }, [pose, reactionNonce]);

    useEffect(() => {
      if (!talkWrapRef.current) return;
      if (isSpeaking) {
        const lvl = Math.max(0.1, Math.min(1, mouthLevel));
        const phase = (typeof performance !== 'undefined' ? performance.now() : Date.now()) * 0.024;
        if (pose === 'angry' || pose === 'shocked') {
          gsap.to(talkWrapRef.current, {
            scaleY: 1.06 + lvl * 0.2,
            scaleX: 1.02 - lvl * 0.05,
            y: -lvl * 10.5,
            rotation: Math.sin(phase * 2.2) * (2.5 + lvl * 6.5),
            duration: 0.04,
            ease: 'power1.out',
            overwrite: 'auto',
          });
        } else if (pose === 'teasing') {
          gsap.to(talkWrapRef.current, {
            scaleY: 1 + lvl * 0.09,
            scaleX: 1 - lvl * 0.04,
            y: -lvl * 4.5,
            rotation: Math.sin(phase) * lvl * 3.8,
            duration: 0.055,
            ease: 'power1.out',
            overwrite: 'auto',
          });
        } else if (pose === 'deadpan' || pose === 'sleepy') {
          // Low-energy exasperated exhale motion instead of cheerful bounce
          gsap.to(talkWrapRef.current, {
            scaleY: 1 + lvl * 0.048,
            scaleX: 1 - lvl * 0.02,
            y: lvl * 1.8,
            rotation: 0,
            duration: 0.075,
            ease: 'sine.out',
            overwrite: 'auto',
          });
        } else if (pose === 'celebrate' || pose === 'eureka') {
          gsap.to(talkWrapRef.current, {
            scaleY: 1 + lvl * 0.105,
            scaleX: 1 - lvl * 0.045,
            y: -lvl * 6.8,
            rotation: Math.sin(phase * 1.2) * lvl * 2.6,
            duration: 0.05,
            ease: 'power1.out',
            overwrite: 'auto',
          });
        } else {
          gsap.to(talkWrapRef.current, {
            scaleY: 1 + lvl * 0.085,
            scaleX: 1 - lvl * 0.042,
            y: -lvl * 3.8,
            rotation: 0,
            duration: 0.055,
            ease: 'power1.out',
            overwrite: 'auto',
          });
        }
      } else {
        gsap.to(talkWrapRef.current, {
          scaleY: 1,
          scaleX: 1,
          y: 0,
          rotation: 0,
          duration: 0.12,
          overwrite: 'auto',
        });
      }
    }, [isSpeaking, mouthLevel, pose]);

    const isFieryExplosion = pose === 'angry' || pose === 'shocked';
    const isMeltedGloom = pose === 'deadpan' || pose === 'sleepy';
    const vfxIntensity = isSpeaking ? Math.max(0.45, Math.min(1, mouthLevel * 1.35)) : 0.65;

    return (
      <div
        ref={rootRef}
        style={{ width: size, height: size }}
        className="relative shrink-0 flex items-center justify-center select-none overflow-visible"
      >
        <style>{`
          @keyframes mirvikFlameDance {
            0%, 100% { transform: translateY(0px) scale(1) rotate(-2deg); }
            50% { transform: translateY(-5px) scale(1.12, 1.22) rotate(2.5deg); }
          }
          @keyframes mirvikSteamLeft {
            0% { transform: translate(0px, 0px) scale(0.55); opacity: 0.92; }
            100% { transform: translate(-18px, -16px) scale(1.25); opacity: 0; }
          }
          @keyframes mirvikSteamRight {
            0% { transform: translate(0px, 0px) scale(0.55); opacity: 0.92; }
            100% { transform: translate(18px, -16px) scale(1.25); opacity: 0; }
          }
          @keyframes mirvikGloomDrip {
            0%, 100% { transform: translateY(0px) scale(1, 0.96); opacity: 0.82; }
            50% { transform: translateY(4px) scale(1.06, 0.9); opacity: 0.95; }
          }
        `}</style>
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
                className="relative w-full h-full flex items-center justify-center"
              >
                {/* 0->100 Fiery Rage/Shock Aura + Animated Head Flames + Steam Puffs */}
                {isFieryExplosion && (
                  <>
                    <div
                      aria-hidden="true"
                      style={{
                        opacity: 0.55 + vfxIntensity * 0.4,
                        transform: `scale(${1.08 + vfxIntensity * 0.22})`,
                      }}
                      className="pointer-events-none absolute -inset-2.5 rounded-full bg-[radial-gradient(circle,rgba(239,68,68,0.52)_0%,rgba(249,115,22,0.28)_52%,rgba(239,68,68,0)_76%)] blur-[3px]"
                    />
                    <svg
                      aria-hidden="true"
                      viewBox="0 0 120 90"
                      className="pointer-events-none absolute -top-[42%] left-1/2 -translate-x-1/2 w-[124%] h-[88%] overflow-visible z-10"
                    >
                      <g style={{ transformOrigin: '60px 68px', animation: 'mirvikFlameDance 0.24s ease-in-out infinite' }}>
                        <path
                          d="M34 68 C26 50, 35 30, 44 18 C45 31, 52 25, 60 6 C68 24, 75 29, 77 17 C87 30, 94 50, 85 68 Z"
                          fill="#EF4444"
                          opacity="0.95"
                        />
                        <path
                          d="M42 68 C38 54, 44 38, 51 29 C53 38, 57 33, 60 18 C65 32, 69 37, 71 28 C78 38, 82 54, 77 68 Z"
                          fill="#F97316"
                        />
                        <path
                          d="M49 68 C47 58, 52 46, 56 40 C58 45, 60 41, 61 31 C64 41, 67 44, 68 39 C72 47, 73 58, 70 68 Z"
                          fill="#FACC15"
                        />
                      </g>
                      {/* Left & Right Ear Steam Puffs */}
                      <g style={{ animation: 'mirvikSteamLeft 0.52s ease-out infinite' }}>
                        <circle cx="20" cy="60" r="6.5" fill="#FFFFFF" opacity="0.92" />
                        <circle cx="13" cy="56" r="5" fill="#F1F5F9" opacity="0.88" />
                        <circle cx="24" cy="53" r="4.5" fill="#FFFFFF" opacity="0.85" />
                      </g>
                      <g style={{ animation: 'mirvikSteamRight 0.52s ease-out infinite 0.14s' }}>
                        <circle cx="100" cy="60" r="6.5" fill="#FFFFFF" opacity="0.92" />
                        <circle cx="107" cy="56" r="5" fill="#F1F5F9" opacity="0.88" />
                        <circle cx="96" cy="53" r="4.5" fill="#FFFFFF" opacity="0.85" />
                      </g>
                    </svg>
                  </>
                )}

                {/* Melted Blue Exasperation Cloud on Deadpan / Sleepy */}
                {isMeltedGloom && (
                  <>
                    <div
                      aria-hidden="true"
                      className="pointer-events-none absolute -inset-2 rounded-full bg-[radial-gradient(circle,rgba(56,189,248,0.34)_0%,rgba(99,102,241,0.16)_56%,rgba(56,189,248,0)_78%)]"
                    />
                    <svg
                      aria-hidden="true"
                      viewBox="0 0 120 48"
                      className="pointer-events-none absolute -top-[24%] left-1/2 -translate-x-1/2 w-[108%] h-[48%] overflow-visible z-10"
                      style={{ animation: 'mirvikGloomDrip 1.3s ease-in-out infinite' }}
                    >
                      <path
                        d="M30 30 C24 30, 20 25, 22 19 C23 14, 29 12, 34 14 C38 7, 49 5, 57 10 C64 5, 76 7, 80 14 C86 12, 93 15, 93 21 C94 27, 89 30, 82 30 Z"
                        fill="#60A5FA"
                        opacity="0.86"
                      />
                      <circle cx="44" cy="38" r="2.3" fill="#38BDF8" opacity="0.85" />
                      <circle cx="62" cy="42" r="2.6" fill="#38BDF8" opacity="0.85" />
                      <circle cx="76" cy="37" r="2.1" fill="#38BDF8" opacity="0.8" />
                    </svg>
                  </>
                )}

                {mountedPoses.map((p) => (
                  <img
                    key={p}
                    src={`/mirvik/${p}.webp${SPRITE_CACHE_BUST}`}
                    alt={p === pose ? `Mirvik — ${p}` : ''}
                    draggable={false}
                    style={{ opacity: p === pose ? 1 : 0 }}
                    className="absolute inset-0 w-full h-full object-contain pointer-events-none select-none"
                  />
                ))}
              </div>
            </div>
          </div>
        </div>
      </div>
    );
  }
);
MirvikMascot.displayName = 'MirvikMascot';

export interface FlyingMirvikArtistHandle {
  flyAndDraw: (targetXPx: number, targetYPx: number, caption?: string) => Promise<void>;
  stepAside: (parkXPx: number, parkYPx: number) => void;
}

/**
 * GSAP Flying Artist Mirvik on `MathBoard`:
 * - Smoothly flies to `focus: [x, y]` (`gsap.to`), wiggles a marker/wand with an ink-sparkle ring
 *   as the new primitive draws in, and then glides aside so the learner has full access to the board!
 */
export const FlyingMirvikArtist = forwardRef<FlyingMirvikArtistHandle, { mood?: MirvikMood }>(
  ({ mood = 'teacher' }, ref) => {
    const containerRef = useRef<HTMLDivElement | null>(null);
    const bodyRef = useRef<HTMLDivElement | null>(null);
    const wandRef = useRef<SVGSVGElement | null>(null);
    const rippleRef = useRef<HTMLDivElement | null>(null);
    const captionRef = useRef<HTMLDivElement | null>(null);

    const pose = resolveMirvikPose(mood);

    useEffect(() => {
      preloadMirvikSpritesOnce();
    }, []);

    useImperativeHandle(ref, () => ({
      flyAndDraw: (targetXPx: number, targetYPx: number, caption?: string) =>
        new Promise<void>((resolve) => {
          const el = containerRef.current;
          if (!el) {
            resolve();
            return;
          }
          gsap.killTweensOf(el);
          if (captionRef.current) {
            captionRef.current.textContent = caption ? caption.slice(0, 110) : '';
            captionRef.current.style.display = caption ? 'block' : 'none';
          }

          const tl = gsap.timeline({
            onComplete: () => resolve(),
          });

          // 1. Fly smoothly to `focus: [x, y]`
          tl.to(el, {
            x: targetXPx,
            y: targetYPx,
            opacity: 1,
            scale: 1,
            duration: 0.36,
            ease: 'power2.out',
          });

          // 2. Ink ripple + playful pencil/wand stroke motion
          if (rippleRef.current) {
            tl.fromTo(
              rippleRef.current,
              { scale: 0.3, opacity: 0.85 },
              { scale: 1.9, opacity: 0, duration: 0.42, ease: 'power2.out' },
              '-=0.05'
            );
          }

          if (wandRef.current && bodyRef.current) {
            tl.to(
              wandRef.current,
              {
                keyframes: [
                  { rotation: -22, x: -5, y: 2, duration: 0.09 },
                  { rotation: 18, x: 7, y: -3, duration: 0.09 },
                  { rotation: -12, x: -3, y: 1, duration: 0.09 },
                  { rotation: 0, x: 0, y: 0, duration: 0.09 },
                ],
                ease: 'sine.inOut',
              },
              '-=0.38'
            );
            tl.fromTo(
              bodyRef.current,
              { rotation: -6, scale: 1.06 },
              { rotation: 0, scale: 1, duration: 0.32, ease: 'back.out(2)' },
              '-=0.34'
            );
          }
        }),
      stepAside: (parkXPx: number, parkYPx: number) => {
        const el = containerRef.current;
        if (!el) return;
        gsap.killTweensOf(el);
        gsap.to(el, {
          x: parkXPx,
          y: parkYPx,
          scale: 0.82,
          opacity: 0,
          duration: 0.42,
          ease: 'power2.inOut',
        });
      },
    }));

    return (
      <div
        ref={containerRef}
        style={{
          top: 0,
          left: 0,
          opacity: 0,
          transform: 'translate3d(40px, 40px, 0) scale(0.8)',
          willChange: 'transform, opacity',
        }}
        className="pointer-events-none absolute z-30"
        aria-hidden="true"
      >
        {/* Ink Ripple centered right at `[0, 0]` (the exact Mafs focus coordinate!) */}
        <div
          ref={rippleRef}
          style={{ opacity: 0 }}
          className="absolute -left-5 -top-5 w-10 h-10 rounded-full border-2 border-[#2563EB] bg-[#3B82F6]/20"
        />

        {/* Pencil / Wand Tip + Mirvik Sprite offset slightly above-right of the ink point */}
        <div
          ref={bodyRef}
          className="relative -translate-y-12 translate-x-1 flex items-center gap-1.5"
        >
          {/* SVG Marker/Wand */}
          <svg
            ref={wandRef}
            width="24"
            height="24"
            viewBox="0 0 24 24"
            fill="none"
            className="shrink-0 drop-shadow-sm"
          >
            <path
              d="M4 20L8.5 18.5L19.2 7.8C19.8 7.2 19.8 6.2 19.2 5.6L18.4 4.8C17.8 4.2 16.8 4.2 16.2 4.8L5.5 15.5L4 20Z"
              fill="#2563EB"
              stroke="#1E3A8A"
              strokeWidth="1.6"
              strokeLinejoin="round"
            />
            <circle cx="4.3" cy="19.7" r="1.8" fill="#F59E0B" />
          </svg>

          <div className="w-14 h-14 rounded-full bg-white/90 backdrop-blur-sm border border-[#BFDBFE] shadow-[0_8px_22px_rgba(37,99,235,0.18)] p-1 flex items-center justify-center">
            <img
              src={`/mirvik/${pose}.webp${SPRITE_CACHE_BUST}`}
              alt=""
              draggable={false}
              className="w-full h-full object-contain"
            />
          </div>

          <div
            ref={captionRef}
            style={{ display: 'none' }}
            className="hidden sm:block max-w-[230px] rounded-xl bg-[#0F172A]/90 text-white text-[11px] font-semibold leading-snug px-2.5 py-1.5 shadow-md"
          />
        </div>
      </div>
    );
  }
);
FlyingMirvikArtist.displayName = 'FlyingMirvikArtist';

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
