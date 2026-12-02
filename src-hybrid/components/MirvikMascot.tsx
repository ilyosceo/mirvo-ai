import React, { useEffect, useId, useRef } from 'react';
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
  /** Optional static/prop fallback { x, y } */
  lookAt?: MirvikLookAt;
  size?: number;
}

type CanonicalMood = Exclude<MirvikMood, 'calm'>;

function resolveCanonicalMood(mood: MirvikMood): CanonicalMood {
  if (mood === 'calm') return 'teacher';
  return mood;
}

const OUTLINE = '#252B3B';
const BLUE_FILL = '#3B66F5';
const BLUE_SHADE = '#274BCE';
const BLUE_GLINT = '#7CA6FF';
const RED_FILL = '#F0442C';
const RED_SHADE = '#C92A15';
const RED_GLINT = '#FF8A75';
const GOLD_SPARK = '#FACC15';

const CELEBRATE_STARS = [
  { cx: 88, cy: 14, scale: 0.9 },
  { cx: 102, cy: 22, scale: 0.65 },
  { cx: 12, cy: 28, scale: 0.65 },
  { cx: 15, cy: 76, scale: 0.8 },
  { cx: 90, cy: 80, scale: 0.75 },
];

/**
 * 10-State Official Design Passport Mirvik (`MirvikMascot`):
 * - Royal blue sphere + 3-pointed golden crown-spark + thick dark graphite outline + cute dot-hands.
 * - Supports all 10 states: `friendly`, `angry` (flaming red rounded-square + steam puffs),
 *   `teasing`, `thinking`, `celebrate`, `deadpan`, `shocked`, `eureka` (lightbulb),
 *   `sleepy` (sleep bubble + Zzz), `teacher` (round glasses + pointer stick).
 * - Pure GPU animations (`transform`, `opacity`, `rx/ry`) + 60 FPS `useRef` pupil tracking (`gsap.ticker`).
 */
export const MirvikMascot: React.FC<MirvikMascotProps> = React.memo(({
  mood: rawMood,
  reactionNonce,
  isSpeaking,
  mouthLevel,
  telemetry,
  lookAtRef,
  lookAt,
  size = 90,
}) => {
  const mood = resolveCanonicalMood(rawMood);
  const uid = useId().replace(/:/g, '');

  const rootRef = useRef<HTMLDivElement | null>(null);
  const floatGroupRef = useRef<SVGGElement | null>(null);
  const shakeGroupRef = useRef<SVGGElement | null>(null);
  const groundShadowRef = useRef<SVGEllipseElement | null>(null);
  const bodyRectRef = useRef<SVGRectElement | null>(null);
  const clipRectRef = useRef<SVGRectElement | null>(null);

  const pupilsLeftRef = useRef<SVGGElement | null>(null);
  const pupilsRightRef = useRef<SVGGElement | null>(null);
  const blinkGroupRef = useRef<SVGGElement | null>(null);
  const speakingMouthRef = useRef<SVGGElement | null>(null);

  // Pose-specific lightweight animated groups
  const wavingArmRef = useRef<SVGGElement | null>(null);
  const flameGroupRef = useRef<SVGGElement | null>(null);
  const steamLeftRef = useRef<SVGGElement | null>(null);
  const steamRightRef = useRef<SVGGElement | null>(null);
  const starRefs = useRef<Array<SVGPathElement | null>>([]);
  const shockLinesRef = useRef<SVGGElement | null>(null);
  const bulbGroupRef = useRef<SVGGElement | null>(null);
  const sleepBubbleRef = useRef<SVGGElement | null>(null);
  const zzzRefs = useRef<Array<SVGTextElement | null>>([]);
  const pointerArmRef = useRef<SVGGElement | null>(null);

  // Latest tracking coordinates stored in refs so 60 FPS ticker never triggers React re-renders
  const fallbackPointRef = useRef<MirvikLookAt>({
    x: lookAt?.x ?? telemetry?.x ?? 0,
    y: lookAt?.y ?? telemetry?.fx ?? 0,
  });
  fallbackPointRef.current = {
    x: lookAt?.x ?? telemetry?.x ?? 0,
    y: lookAt?.y ?? telemetry?.fx ?? 0,
  };
  const moodRef = useRef<CanonicalMood>(mood);
  moodRef.current = mood;
  const hoverOffsetRef = useRef<{ x: number; y: number } | null>(null);

  const isAngry = mood === 'angry';
  const bodyFill = isAngry ? RED_FILL : BLUE_FILL;
  const bodyShade = isAngry ? RED_SHADE : BLUE_SHADE;
  const bodyGlint = isAngry ? RED_GLINT : BLUE_GLINT;

  // 1. 60 FPS Zero-Re-Render Pupil Tracking (`gsap.quickTo` + `lookAtRef`)
  useEffect(() => {
    const leftEl = pupilsLeftRef.current;
    const rightEl = pupilsRightRef.current;
    const lxTo = leftEl ? gsap.quickTo(leftEl, 'x', { duration: 0.11, ease: 'power2.out' }) : null;
    const lyTo = leftEl ? gsap.quickTo(leftEl, 'y', { duration: 0.11, ease: 'power2.out' }) : null;
    const rxTo = rightEl ? gsap.quickTo(rightEl, 'x', { duration: 0.11, ease: 'power2.out' }) : null;
    const ryTo = rightEl ? gsap.quickTo(rightEl, 'y', { duration: 0.11, ease: 'power2.out' }) : null;

    let prevSentX = Number.NaN;
    let prevSentY = Number.NaN;

    const handlePointerMove = (e: PointerEvent) => {
      const el = rootRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      const cx = rect.left + rect.width * 0.5;
      const cy = rect.top + rect.height * 0.5;
      const dx = Math.max(-1, Math.min(1, (e.clientX - cx) / 240));
      const dy = Math.max(-1, Math.min(1, (e.clientY - cy) / 240));
      hoverOffsetRef.current = { x: dx * 3.8, y: dy * 3.0 };
    };

    const handlePointerLeave = () => {
      hoverOffsetRef.current = null;
    };

    const onTick = () => {
      const m = moodRef.current;
      if (m === 'celebrate' || m === 'sleepy') return;

      const pt = lookAtRef?.current ?? fallbackPointRef.current;
      const boardNormX = Math.max(-1, Math.min(1, (Number(pt.x) || 0) / 4.6));
      const boardNormY = Math.max(-1, Math.min(1, -(Number(pt.y) || 0) / 3.2));

      let targetX = boardNormX * 4.0;
      let targetY = boardNormY * 3.0;

      if (m === 'thinking') {
        targetX = 2.4 + boardNormX * 1.1;
        targetY = -3.2 + boardNormY * 0.8;
      } else if (m === 'teasing') {
        targetX = 1.6 + boardNormX * 2.2;
        targetY = 0.6 + boardNormY * 1.4;
      } else if (m === 'deadpan') {
        targetX = boardNormX * 2.5;
        targetY = 0.8 + boardNormY * 1.0;
      } else if (hoverOffsetRef.current) {
        targetX = targetX * 0.55 + hoverOffsetRef.current.x * 0.45;
        targetY = targetY * 0.55 + hoverOffsetRef.current.y * 0.45;
      }

      if (Math.abs(targetX - prevSentX) > 0.02 || Math.abs(targetY - prevSentY) > 0.02) {
        prevSentX = targetX;
        prevSentY = targetY;
        lxTo?.(targetX);
        lyTo?.(targetY);
        rxTo?.(targetX);
        ryTo?.(targetY);
      }
    };

    gsap.ticker.add(onTick);
    window.addEventListener('pointermove', handlePointerMove, { passive: true });
    window.addEventListener('pointerleave', handlePointerLeave);

    return () => {
      gsap.ticker.remove(onTick);
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerleave', handlePointerLeave);
    };
  }, [lookAtRef, mood]);

  // 2. Continuous GPU-Only Mood Loops + rx/ry Morph + Natural Blinking
  useEffect(() => {
    const ctx = gsap.context(() => {
      const targetRx = isAngry ? 16 : 36;
      const targetX = isAngry ? 17 : 14;
      const targetY = isAngry ? 23 : 18;
      const targetSize = isAngry ? 66 : 72;

      [bodyRectRef.current, clipRectRef.current].forEach((rectEl) => {
        if (!rectEl) return;
        gsap.to(rectEl, {
          attr: {
            rx: targetRx,
            ry: targetRx,
            x: targetX,
            y: targetY,
            width: targetSize,
            height: targetSize,
          },
          duration: 0.26,
          ease: 'power2.out',
        });
      });

      if (floatGroupRef.current) {
        const floatY = mood === 'sleepy' ? -2 : mood === 'deadpan' ? -1.5 : -4.2;
        const floatDur = mood === 'sleepy' ? 2.6 : mood === 'thinking' ? 1.1 : 1.55;
        gsap.to(floatGroupRef.current, {
          y: floatY,
          rotation: mood === 'thinking' ? 3.5 : mood === 'teasing' ? -2.5 : 0,
          transformOrigin: '50% 60%',
          duration: floatDur,
          repeat: -1,
          yoyo: true,
          ease: 'sine.inOut',
        });
      }

      if (groundShadowRef.current) {
        gsap.to(groundShadowRef.current, {
          scaleX: 0.88,
          opacity: 0.08,
          transformOrigin: '50% 50%',
          duration: mood === 'sleepy' ? 2.6 : 1.55,
          repeat: -1,
          yoyo: true,
          ease: 'sine.inOut',
        });
      }

      if (mood === 'friendly' && wavingArmRef.current) {
        gsap.fromTo(
          wavingArmRef.current,
          { rotation: -8, transformOrigin: '84px 55px' },
          {
            rotation: 12,
            transformOrigin: '84px 55px',
            duration: 0.65,
            repeat: -1,
            yoyo: true,
            ease: 'sine.inOut',
          }
        );
      }

      if (mood === 'angry') {
        if (flameGroupRef.current) {
          gsap.fromTo(
            flameGroupRef.current,
            { scaleY: 0.9, scaleX: 0.95, rotation: -3, transformOrigin: '50px 25px' },
            {
              scaleY: 1.12,
              scaleX: 1.04,
              rotation: 3,
              transformOrigin: '50px 25px',
              duration: 0.19,
              repeat: -1,
              yoyo: true,
              ease: 'sine.inOut',
            }
          );
        }
        if (steamLeftRef.current) {
          gsap.fromTo(
            steamLeftRef.current,
            { x: 3, y: 2, scale: 0.72, opacity: 0.95, transformOrigin: '10px 24px' },
            {
              x: -6,
              y: -4,
              scale: 1.12,
              opacity: 0.15,
              transformOrigin: '10px 24px',
              duration: 0.75,
              repeat: -1,
              ease: 'power1.out',
            }
          );
        }
        if (steamRightRef.current) {
          gsap.fromTo(
            steamRightRef.current,
            { x: -3, y: 2, scale: 0.72, opacity: 0.95, transformOrigin: '90px 24px' },
            {
              x: 6,
              y: -4,
              scale: 1.12,
              opacity: 0.15,
              transformOrigin: '90px 24px',
              duration: 0.75,
              delay: 0.25,
              repeat: -1,
              ease: 'power1.out',
            }
          );
        }
      }

      if (mood === 'celebrate') {
        starRefs.current.forEach((star, idx) => {
          if (!star) return;
          gsap.fromTo(
            star,
            { scale: 0.55, opacity: 0.45, rotation: -12, transformOrigin: '50% 50%' },
            {
              scale: 1.15,
              opacity: 1,
              rotation: 12,
              transformOrigin: '50% 50%',
              duration: 0.45 + idx * 0.08,
              repeat: -1,
              yoyo: true,
              ease: 'sine.inOut',
            }
          );
        });
      }

      if (mood === 'shocked' && shockLinesRef.current) {
        gsap.fromTo(
          shockLinesRef.current,
          { x: -1.6, opacity: 0.65 },
          {
            x: 1.6,
            opacity: 1,
            duration: 0.08,
            repeat: -1,
            yoyo: true,
            ease: 'none',
          }
        );
      }

      if (mood === 'eureka' && bulbGroupRef.current) {
        gsap.fromTo(
          bulbGroupRef.current,
          { y: 1, scale: 0.94, transformOrigin: '82px 14px' },
          {
            y: -3.5,
            scale: 1.07,
            transformOrigin: '82px 14px',
            duration: 0.55,
            repeat: -1,
            yoyo: true,
            ease: 'sine.inOut',
          }
        );
      }

      if (mood === 'sleepy') {
        if (sleepBubbleRef.current) {
          gsap.fromTo(
            sleepBubbleRef.current,
            { scale: 0.62, transformOrigin: '52px 66px' },
            {
              scale: 1.16,
              transformOrigin: '52px 66px',
              duration: 1.8,
              repeat: -1,
              yoyo: true,
              ease: 'sine.inOut',
            }
          );
        }
        zzzRefs.current.forEach((zEl, idx) => {
          if (!zEl) return;
          gsap.fromTo(
            zEl,
            { y: 4, opacity: 0.25 },
            {
              y: -8,
              opacity: 0.95,
              duration: 1.5,
              delay: idx * 0.35,
              repeat: -1,
              yoyo: true,
              ease: 'sine.inOut',
            }
          );
        });
      }

      if (mood === 'teacher' && pointerArmRef.current) {
        gsap.fromTo(
          pointerArmRef.current,
          { rotation: -5, transformOrigin: '84px 66px' },
          {
            rotation: 7,
            transformOrigin: '84px 66px',
            duration: 0.95,
            repeat: -1,
            yoyo: true,
            ease: 'sine.inOut',
          }
        );
      }

      // Natural Blinking for open-eye moods
      let blinkActive = mood !== 'celebrate' && mood !== 'sleepy';
      let blinkCall: gsap.core.Tween | null = null;
      const scheduleBlink = () => {
        if (!blinkActive) return;
        blinkCall = gsap.delayedCall(2.4 + Math.random() * 2.8, () => {
          if (!blinkActive || !blinkGroupRef.current) return;
          gsap
            .timeline({ onComplete: scheduleBlink })
            .to(blinkGroupRef.current, {
              scaleY: 0.08,
              transformOrigin: '50px 48px',
              duration: 0.075,
              ease: 'power2.in',
            })
            .to(blinkGroupRef.current, {
              scaleY: 1,
              transformOrigin: '50px 48px',
              duration: 0.11,
              ease: 'power2.out',
            });
        });
      };

      scheduleBlink();
      return () => {
        blinkActive = false;
        blinkCall?.kill();
      };
    }, rootRef);

    return () => ctx.revert();
  }, [isAngry, mood]);

  // 3. Instant Mood Burst Reactions (Shake / Bounce / Pop)
  useEffect(() => {
    if (!shakeGroupRef.current) return;
    const ctx = gsap.context(() => {
      if (mood === 'angry' || mood === 'shocked') {
        gsap.fromTo(
          shakeGroupRef.current,
          { x: 0 },
          {
            keyframes: [
              { x: -6, duration: 0.05 },
              { x: 6, duration: 0.05 },
              { x: -4.5, duration: 0.05 },
              { x: 4.5, duration: 0.05 },
              { x: 0, duration: 0.06 },
            ],
            ease: 'power2.inOut',
          }
        );
      } else if (mood === 'celebrate' || mood === 'eureka') {
        gsap.fromTo(
          shakeGroupRef.current,
          { scale: 0.92, y: 0 },
          {
            keyframes: [
              { y: -10, scale: 1.08, duration: 0.17, ease: 'power2.out' },
              { y: 0, scale: 1, duration: 0.42, ease: 'back.out(2.1)' },
            ],
            transformOrigin: '50px 60px',
          }
        );
      } else if (mood === 'teasing') {
        gsap.fromTo(
          shakeGroupRef.current,
          { rotation: 0 },
          {
            keyframes: [
              { rotation: -7, duration: 0.14 },
              { rotation: 0, duration: 0.26 },
            ],
            transformOrigin: '50px 55px',
          }
        );
      }
    }, rootRef);

    return () => ctx.revert();
  }, [mood, reactionNonce]);

  // 4. 60 FPS GPU Lip-Sync (`scaleY` / `scaleX`)
  useEffect(() => {
    if (!speakingMouthRef.current) return;
    if (isSpeaking) {
      const clamped = Math.max(0.15, Math.min(1, mouthLevel));
      gsap.to(speakingMouthRef.current, {
        scaleY: 0.45 + clamped * 1.15,
        scaleX: 0.88 + clamped * 0.22,
        transformOrigin: '50px 67px',
        duration: 0.05,
        ease: 'power1.out',
        overwrite: 'auto',
      });
    }
  }, [isSpeaking, mouthLevel]);

  const eyeRadius = mood === 'shocked' || mood === 'eureka' ? 11.2 : 10.2;
  const pupilRadius = mood === 'shocked' ? 2.5 : mood === 'eureka' ? 6.2 : 5.1;

  return (
    <div
      ref={rootRef}
      style={{ width: size, height: size }}
      className="relative shrink-0 flex items-center justify-center select-none overflow-visible"
    >
      <svg
        viewBox="-16 -24 132 134"
        className="w-full h-full overflow-visible"
        aria-label={`Mirvik (${mood})`}
      >
        <defs>
          <clipPath id={`body-clip-${uid}`}>
            <rect ref={clipRectRef} x={14} y={18} width={72} height={72} rx={36} ry={36} />
          </clipPath>
          <clipPath id={`eye-l-${uid}`}>
            <circle cx={37} cy={48} r={eyeRadius - 1.1} />
          </clipPath>
          <clipPath id={`eye-r-${uid}`}>
            <circle cx={63} cy={48} r={eyeRadius - 1.1} />
          </clipPath>
        </defs>

        {/* Subtle Ground Shadow */}
        <ellipse
          ref={groundShadowRef}
          cx={50}
          cy={97}
          rx={25}
          ry={4.5}
          fill={OUTLINE}
          opacity={0.12}
        />

        <g ref={floatGroupRef}>
          <g ref={shakeGroupRef}>
            {/* ANGRY BACKDROP: Blazing Top Flame + Steam Puffs */}
            {mood === 'angry' && (
              <>
                <g ref={flameGroupRef}>
                  <path
                    d="M 24 26 C 21 8, 32 -4, 37 4 C 41 -12, 52 -21, 56 -9 C 61 -2, 69 -9, 73 4 C 80 12, 77 24, 75 26 Z"
                    fill="#F97316"
                    stroke={OUTLINE}
                    strokeWidth={2.8}
                    strokeLinejoin="round"
                  />
                  <path
                    d="M 33 25 C 33 14, 40 7, 43 12 C 47 1, 53 -4, 56 6 C 60 3, 66 10, 66 25 Z"
                    fill={GOLD_SPARK}
                  />
                </g>

                <g ref={steamLeftRef}>
                  <path
                    d="M 11 26 C 4 27, 1 21, 5 17 C 4 11, 12 10, 14 15 C 18 15, 19 22, 14 24 Z"
                    fill="#FFFFFF"
                    stroke={OUTLINE}
                    strokeWidth={2.5}
                    strokeLinejoin="round"
                  />
                </g>

                <g ref={steamRightRef}>
                  <path
                    d="M 89 26 C 96 27, 99 21, 95 17 C 96 11, 88 10, 86 15 C 82 15, 81 22, 86 24 Z"
                    fill="#FFFFFF"
                    stroke={OUTLINE}
                    strokeWidth={2.5}
                    strokeLinejoin="round"
                  />
                </g>
              </>
            )}

            {/* CELEBRATE SPARKLE STARS */}
            {mood === 'celebrate' &&
              CELEBRATE_STARS.map((st, idx) => (
                <path
                  key={idx}
                  ref={(el) => {
                    starRefs.current[idx] = el;
                  }}
                  transform={`translate(${st.cx}, ${st.cy}) scale(${st.scale})`}
                  d="M 0 -8 L 2.2 -2.2 L 8 0 L 2.2 2.2 L 0 8 L -2.2 2.2 L -8 0 L -2.2 -2.2 Z"
                  fill={GOLD_SPARK}
                />
              ))}

            {/* SHOCKED VIBRATION ARCS */}
            {mood === 'shocked' && (
              <g ref={shockLinesRef} fill="none" stroke={OUTLINE} strokeWidth={2.5} strokeLinecap="round">
                <path d="M 7 42 Q 3 52 7 62" />
                <path d="M 2 45 Q -1 52 2 59" />
                <path d="M 93 42 Q 97 52 93 62" />
                <path d="M 98 45 Q 101 52 98 59" />
              </g>
            )}

            {/* BACK ARMS (Rendered right behind/beside body border) */}
            {mood === 'friendly' && (
              <>
                <g>
                  <path
                    d="M 15 58 Q 5 66 8 76"
                    fill="none"
                    stroke={OUTLINE}
                    strokeWidth={3.3}
                    strokeLinecap="round"
                  />
                  <circle cx={8} cy={77} r={5.4} fill={BLUE_FILL} stroke={OUTLINE} strokeWidth={2.8} />
                </g>
                <g ref={wavingArmRef}>
                  <path
                    d="M 85 55 Q 97 48 99 36"
                    fill="none"
                    stroke={OUTLINE}
                    strokeWidth={3.3}
                    strokeLinecap="round"
                  />
                  <circle cx={99} cy={35} r={5.4} fill={BLUE_FILL} stroke={OUTLINE} strokeWidth={2.8} />
                </g>
              </>
            )}

            {mood === 'teasing' && (
              <g>
                <path
                  d="M 85 56 Q 97 63 87 72"
                  fill="none"
                  stroke={OUTLINE}
                  strokeWidth={3.3}
                  strokeLinecap="round"
                />
                <circle cx={85} cy={72} r={5.4} fill={BLUE_FILL} stroke={OUTLINE} strokeWidth={2.8} />
              </g>
            )}

            {mood === 'celebrate' && (
              <>
                <g>
                  <path
                    d="M 16 49 Q 4 42 4 31"
                    fill="none"
                    stroke={OUTLINE}
                    strokeWidth={3.3}
                    strokeLinecap="round"
                  />
                  <circle cx={4} cy={30} r={5.4} fill={BLUE_FILL} stroke={OUTLINE} strokeWidth={2.8} />
                </g>
                <g>
                  <path
                    d="M 84 49 Q 96 42 96 31"
                    fill="none"
                    stroke={OUTLINE}
                    strokeWidth={3.3}
                    strokeLinecap="round"
                  />
                  <circle cx={96} cy={30} r={5.4} fill={BLUE_FILL} stroke={OUTLINE} strokeWidth={2.8} />
                </g>
              </>
            )}

            {mood === 'eureka' && (
              <>
                <g>
                  <path
                    d="M 15 62 Q 4 70 14 78"
                    fill="none"
                    stroke={OUTLINE}
                    strokeWidth={3.3}
                    strokeLinecap="round"
                  />
                  <circle cx={15} cy={78} r={5.4} fill={BLUE_FILL} stroke={OUTLINE} strokeWidth={2.8} />
                </g>
                <g>
                  <path
                    d="M 84 62 Q 95 57 93 45"
                    fill="none"
                    stroke={OUTLINE}
                    strokeWidth={3.3}
                    strokeLinecap="round"
                  />
                  {/* Pointing index finger + hand */}
                  <rect
                    x={90.5}
                    y={33}
                    width={5}
                    height={11}
                    rx={2.5}
                    fill={BLUE_FILL}
                    stroke={OUTLINE}
                    strokeWidth={2.6}
                  />
                  <circle cx={93} cy={45} r={5.6} fill={BLUE_FILL} stroke={OUTLINE} strokeWidth={2.8} />
                </g>
              </>
            )}

            {mood === 'teacher' && (
              <>
                <g>
                  <path
                    d="M 15 62 Q 5 70 14 78"
                    fill="none"
                    stroke={OUTLINE}
                    strokeWidth={3.3}
                    strokeLinecap="round"
                  />
                  <circle cx={15} cy={78} r={5.2} fill={BLUE_FILL} stroke={OUTLINE} strokeWidth={2.8} />
                </g>
                <g ref={pointerArmRef}>
                  <path
                    d="M 84 64 Q 91 73 95 68"
                    fill="none"
                    stroke={OUTLINE}
                    strokeWidth={3.3}
                    strokeLinecap="round"
                  />
                  {/* Wooden/Graphite Teaching Pointer Stick */}
                  <line
                    x1={93}
                    y1={72}
                    x2={106}
                    y2={35}
                    stroke={OUTLINE}
                    strokeWidth={3.6}
                    strokeLinecap="round"
                  />
                  <line
                    x1={93.5}
                    y1={70.5}
                    x2={105.5}
                    y2={36.5}
                    stroke="#D97706"
                    strokeWidth={1.6}
                    strokeLinecap="round"
                  />
                  <circle cx={95} cy={67} r={5.2} fill={BLUE_FILL} stroke={OUTLINE} strokeWidth={2.8} />
                </g>
              </>
            )}

            {/* MAIN SPHERE / ANGRY ROUNDED-SQUARE BODY */}
            <g clipPath={`url(#body-clip-${uid})`}>
              <rect x={10} y={14} width={80} height={80} fill={bodyFill} />
              {/* Crescent Inner Bottom-Right Depth Shadow */}
              <path
                d="M 18 76 Q 54 90 82 50 L 92 94 L 12 94 Z"
                fill={bodyShade}
                opacity={0.78}
              />
              {/* Crisp Top-Left Specular Glint */}
              <path
                d="M 25 35 Q 31 26 42 24"
                fill="none"
                stroke={bodyGlint}
                strokeWidth={4.2}
                strokeLinecap="round"
                opacity={0.85}
              />
            </g>

            {/* Thick Graphite Body Outline */}
            <rect
              ref={bodyRectRef}
              x={14}
              y={18}
              width={72}
              height={72}
              rx={36}
              ry={36}
              fill="none"
              stroke={OUTLINE}
              strokeWidth={3.5}
            />

            {/* SIGNATURE 3-POINTED GOLDEN CROWN-SPARK TUFT */}
            <path
              d={
                isAngry
                  ? 'M 43 24 L 41 16 L 47 20 L 50 11 L 53 20 L 59 16 L 57 24 Z'
                  : 'M 43 19 L 41 11 L 47 15 L 50 6 L 53 15 L 59 11 L 57 19 Z'
              }
              fill={GOLD_SPARK}
              stroke={OUTLINE}
              strokeWidth={2.9}
              strokeLinejoin="round"
            />

            {/* EYES & BROWS LAYER */}
            {mood === 'celebrate' ? (
              /* Happy Squinting ^ ^ Eyes */
              <g fill="none" stroke={OUTLINE} strokeWidth={3.8} strokeLinecap="round">
                <path d="M 29 49 Q 37 38 45 49" />
                <path d="M 55 49 Q 63 38 71 49" />
              </g>
            ) : mood === 'sleepy' ? (
              /* Peaceful Closed Downward Eyes */
              <g fill="none" stroke={OUTLINE} strokeWidth={3.6} strokeLinecap="round">
                <path d="M 28 49 Q 37 56 45 49" />
                <path d="M 55 49 Q 63 56 72 49" />
              </g>
            ) : (
              /* Open Tracking Sclera + 60 FPS Pupils */
              <g ref={blinkGroupRef}>
                <circle
                  cx={37}
                  cy={48}
                  r={eyeRadius}
                  fill="#FFFFFF"
                  stroke={OUTLINE}
                  strokeWidth={2.9}
                />
                <circle
                  cx={63}
                  cy={48}
                  r={eyeRadius}
                  fill="#FFFFFF"
                  stroke={OUTLINE}
                  strokeWidth={2.9}
                />

                {/* Clipped Left Pupil */}
                <g clipPath={`url(#eye-l-${uid})`}>
                  <g ref={pupilsLeftRef} style={{ willChange: 'transform' }}>
                    <circle cx={37} cy={48} r={pupilRadius} fill={OUTLINE} />
                    {mood !== 'shocked' && (
                      <circle cx={35.2} cy={45.8} r={mood === 'eureka' ? 2.4 : 1.9} fill="#FFFFFF" />
                    )}
                    {mood === 'eureka' && <circle cx={39.4} cy={50.2} r={1.2} fill="#FFFFFF" />}
                  </g>
                  {/* Half-lid masks for Teasing / Deadpan / Angry */}
                  {mood === 'teasing' && (
                    <>
                      <rect x={24} y={35} width={26} height={11.5} fill={BLUE_FILL} />
                      <line
                        x1={25}
                        y1={46.5}
                        x2={49}
                        y2={46.5}
                        stroke={OUTLINE}
                        strokeWidth={2.7}
                      />
                    </>
                  )}
                  {mood === 'deadpan' && (
                    <>
                      <rect x={24} y={35} width={26} height={12.5} fill={BLUE_FILL} />
                      <line
                        x1={25}
                        y1={47.5}
                        x2={49}
                        y2={47.5}
                        stroke={OUTLINE}
                        strokeWidth={2.8}
                      />
                    </>
                  )}
                </g>

                {/* Clipped Right Pupil */}
                <g clipPath={`url(#eye-r-${uid})`}>
                  <g ref={pupilsRightRef} style={{ willChange: 'transform' }}>
                    <circle cx={63} cy={48} r={pupilRadius} fill={OUTLINE} />
                    {mood !== 'shocked' && (
                      <circle cx={61.2} cy={45.8} r={mood === 'eureka' ? 2.4 : 1.9} fill="#FFFFFF" />
                    )}
                    {mood === 'eureka' && <circle cx={65.4} cy={50.2} r={1.2} fill="#FFFFFF" />}
                  </g>
                  {mood === 'teasing' && (
                    <>
                      <rect x={50} y={35} width={26} height={11} fill={BLUE_FILL} />
                      <path
                        d="M 51 46.5 Q 63 44.5 75 46.5"
                        fill="none"
                        stroke={OUTLINE}
                        strokeWidth={2.7}
                      />
                    </>
                  )}
                  {mood === 'deadpan' && (
                    <>
                      <rect x={50} y={35} width={26} height={12.5} fill={BLUE_FILL} />
                      <line
                        x1={51}
                        y1={47.5}
                        x2={75}
                        y2={47.5}
                        stroke={OUTLINE}
                        strokeWidth={2.8}
                      />
                    </>
                  )}
                </g>

                {/* Eyebrows per Mood */}
                {mood === 'friendly' && (
                  <g fill="none" stroke={OUTLINE} strokeWidth={2.8} strokeLinecap="round">
                    <path d="M 30 33 Q 37 29 43 33" />
                    <path d="M 57 33 Q 63 29 70 33" />
                  </g>
                )}
                {mood === 'angry' && (
                  <g>
                    <polygon points="25,35 49,44 49,35" fill={RED_FILL} />
                    <polygon points="75,35 51,44 51,35" fill={RED_FILL} />
                    <line
                      x1={27}
                      y1={36}
                      x2={47}
                      y2={44}
                      stroke={OUTLINE}
                      strokeWidth={3.6}
                      strokeLinecap="round"
                    />
                    <line
                      x1={73}
                      y1={36}
                      x2={53}
                      y2={44}
                      stroke={OUTLINE}
                      strokeWidth={3.6}
                      strokeLinecap="round"
                    />
                  </g>
                )}
                {mood === 'teasing' && (
                  <g fill="none" stroke={OUTLINE} strokeWidth={2.9} strokeLinecap="round">
                    <path d="M 29 36 L 44 38" />
                    <path d="M 56 33 Q 64 26 72 34" />
                  </g>
                )}
                {mood === 'thinking' && (
                  <g fill="none" stroke={OUTLINE} strokeWidth={2.8} strokeLinecap="round">
                    <path d="M 29 35 Q 36 32 43 35" />
                    <path d="M 57 31 Q 64 26 71 32" />
                  </g>
                )}
                {mood === 'shocked' && (
                  <g fill="none" stroke={OUTLINE} strokeWidth={2.9} strokeLinecap="round">
                    <path d="M 28 31 Q 36 25 44 31" />
                    <path d="M 56 31 Q 64 25 72 31" />
                  </g>
                )}
                {mood === 'eureka' && (
                  <g fill="none" stroke={OUTLINE} strokeWidth={2.8} strokeLinecap="round">
                    <path d="M 28 32 Q 36 27 44 32" />
                    <path d="M 56 32 Q 64 27 72 32" />
                  </g>
                )}

                {/* TEACHER EYEGLASSES */}
                {mood === 'teacher' && (
                  <g fill="none" stroke={OUTLINE} strokeWidth={2.9} strokeLinecap="round">
                    <circle cx={37} cy={48} r={11.8} fill="#FFFFFF" fillOpacity={0.14} />
                    <circle cx={63} cy={48} r={11.8} fill="#FFFFFF" fillOpacity={0.14} />
                    <path d="M 48.8 48 Q 50 46.5 51.2 48" />
                    <line x1={15} y1={45} x2={25.2} y2={47.5} />
                    <line x1={74.8} y1={47.5} x2={85} y2={45} />
                  </g>
                )}
              </g>
            )}

            {/* MOUTH / LIP-SYNC LAYER */}
            {isSpeaking ? (
              <g ref={speakingMouthRef} style={{ willChange: 'transform' }}>
                <ellipse
                  cx={50}
                  cy={67}
                  rx={9.5}
                  ry={6.8}
                  fill={OUTLINE}
                  stroke={OUTLINE}
                  strokeWidth={2}
                />
                <path d="M 44 70 Q 50 66 56 70 Q 50 73.5 44 70 Z" fill="#EF4444" />
              </g>
            ) : mood === 'angry' ? (
              /* Clenched White Grimace Teeth */
              <g>
                <path
                  d="M 36 69 Q 50 60 64 69 Q 65 76 59 76 Q 50 73 41 76 Q 35 76 36 69 Z"
                  fill="#FFFFFF"
                  stroke={OUTLINE}
                  strokeWidth={2.7}
                  strokeLinejoin="round"
                />
                <line x1={43} y1={65.5} x2={43} y2={74.5} stroke={OUTLINE} strokeWidth={2} />
                <line x1={50} y1={64.5} x2={50} y2={73.8} stroke={OUTLINE} strokeWidth={2} />
                <line x1={57} y1={65.5} x2={57} y2={74.5} stroke={OUTLINE} strokeWidth={2} />
              </g>
            ) : mood === 'teasing' ? (
              <g fill="none" stroke={OUTLINE} strokeWidth={3.1} strokeLinecap="round">
                <path d="M 43 66 Q 53 68 60 61" />
                <path d="M 60 58.5 Q 63 60 62 63.5" strokeWidth={2.4} />
              </g>
            ) : mood === 'thinking' ? (
              <line
                x1={44}
                y1={65}
                x2={54}
                y2={62.5}
                stroke={OUTLINE}
                strokeWidth={3.1}
                strokeLinecap="round"
              />
            ) : mood === 'celebrate' || mood === 'eureka' ? (
              <g>
                <path
                  d="M 39 62 Q 50 64 61 62 C 62 74, 38 74, 39 62 Z"
                  fill={OUTLINE}
                  stroke={OUTLINE}
                  strokeWidth={2.4}
                  strokeLinejoin="round"
                />
                <path d="M 43 70 Q 50 66 57 70 Q 50 73.5 43 70 Z" fill="#EF4444" />
              </g>
            ) : mood === 'deadpan' ? (
              <line
                x1={40}
                y1={67}
                x2={60}
                y2={67}
                stroke={OUTLINE}
                strokeWidth={3.3}
                strokeLinecap="round"
              />
            ) : mood === 'shocked' ? (
              <g>
                <ellipse
                  cx={50}
                  cy={68.5}
                  rx={6.2}
                  ry={9}
                  fill={OUTLINE}
                  stroke={OUTLINE}
                  strokeWidth={2.4}
                />
                <ellipse cx={50} cy={74} rx={4} ry={2.4} fill="#EF4444" />
              </g>
            ) : mood === 'sleepy' ? (
              <circle cx={49} cy={66} r={3.1} fill={OUTLINE} />
            ) : (
              /* Friendly & Teacher Warm Smile */
              <path
                d="M 42 64.5 Q 50 71.5 58 64.5"
                fill="none"
                stroke={OUTLINE}
                strokeWidth={3.2}
                strokeLinecap="round"
              />
            )}

            {/* FOREGROUND OVERLAYS (Hands in front of body, Sleep Bubble, Eureka Lightbulb, Zzz) */}
            {mood === 'thinking' && (
              <g>
                <path
                  d="M 41 89 Q 48 100 56 76"
                  fill="none"
                  stroke={OUTLINE}
                  strokeWidth={3.2}
                  strokeLinecap="round"
                />
                {/* Thoughtful thumb + index hand on chin */}
                <path
                  d="M 53 71 C 50 68, 54 65, 57 69 L 61 67 C 64 66, 65 70, 62 72 C 64 75, 61 79, 56 77 Z"
                  fill={BLUE_FILL}
                  stroke={OUTLINE}
                  strokeWidth={2.6}
                  strokeLinejoin="round"
                />
              </g>
            )}

            {mood === 'shocked' && (
              <g>
                <path
                  d="M 22 84 Q 18 76 28 71"
                  fill="none"
                  stroke={OUTLINE}
                  strokeWidth={3.1}
                  strokeLinecap="round"
                />
                <circle cx={29} cy={70} r={4.8} fill={BLUE_FILL} stroke={OUTLINE} strokeWidth={2.6} />
                <path
                  d="M 78 84 Q 82 76 72 71"
                  fill="none"
                  stroke={OUTLINE}
                  strokeWidth={3.1}
                  strokeLinecap="round"
                />
                <circle cx={71} cy={70} r={4.8} fill={BLUE_FILL} stroke={OUTLINE} strokeWidth={2.6} />
              </g>
            )}

            {mood === 'eureka' && (
              <g ref={bulbGroupRef}>
                {/* Lightbulb Rays */}
                <g stroke={GOLD_SPARK} strokeWidth={2.4} strokeLinecap="round">
                  <line x1={82} y1={-12} x2={82} y2={-16} />
                  <line x1={68} y1={-5} x2={64} y2={-8} />
                  <line x1={96} y1={-5} x2={100} y2={-8} />
                  <line x1={66} y1={8} x2={62} y2={9} />
                  <line x1={98} y1={8} x2={102} y2={9} />
                </g>
                {/* Glowing Bulb Glass */}
                <path
                  d="M 73 6 C 73 -2, 91 -2, 91 6 C 91 11, 87 13, 86 17 L 78 17 C 77 13, 73 11, 73 6 Z"
                  fill={GOLD_SPARK}
                  stroke={OUTLINE}
                  strokeWidth={2.5}
                  strokeLinejoin="round"
                />
                {/* Filament */}
                <path
                  d="M 80 16 L 80 9 L 82 11 L 84 9 L 84 16"
                  fill="none"
                  stroke={OUTLINE}
                  strokeWidth={1.8}
                  strokeLinejoin="round"
                />
                {/* Screw Base */}
                <rect
                  x={78}
                  y={17}
                  width={8}
                  height={5.5}
                  rx={2}
                  fill="#CBD5E1"
                  stroke={OUTLINE}
                  strokeWidth={2.2}
                />
              </g>
            )}

            {mood === 'sleepy' && (
              <>
                <g ref={sleepBubbleRef}>
                  <circle
                    cx={61}
                    cy={67}
                    r={9.5}
                    fill="#BAE6FD"
                    fillOpacity={0.78}
                    stroke="#7DD3FC"
                    strokeWidth={2}
                  />
                  <path
                    d="M 56 62 Q 59 59 63 61"
                    fill="none"
                    stroke="#FFFFFF"
                    strokeWidth={2.2}
                    strokeLinecap="round"
                  />
                </g>
                <g fontFamily="ui-sans-serif, system-ui, sans-serif" fontWeight="800" fill={OUTLINE}>
                  <text
                    ref={(el) => {
                      zzzRefs.current[0] = el;
                    }}
                    x={78}
                    y={24}
                    fontSize={10}
                  >
                    z
                  </text>
                  <text
                    ref={(el) => {
                      zzzRefs.current[1] = el;
                    }}
                    x={86}
                    y={14}
                    fontSize={13}
                  >
                    Z
                  </text>
                  <text
                    ref={(el) => {
                      zzzRefs.current[2] = el;
                    }}
                    x={79}
                    y={2}
                    fontSize={11}
                  >
                    z
                  </text>
                </g>
              </>
            )}
          </g>
        </g>
      </svg>
    </div>
  );
});
MirvikMascot.displayName = 'MirvikMascot';

/**
 * Compact Autonomous Teaching Pointer for `MathBoard` matching the 10-state passport aesthetic.
 */
export const MiniMirvikPointer: React.FC<{
  mood: MirvikMood;
  visible: boolean;
}> = ({ mood: rawMood, visible }) => {
  const mood = resolveCanonicalMood(rawMood);
  const isAngry = mood === 'angry';

  return (
    <div
      style={{
        opacity: visible ? 1 : 0,
        transform: visible
          ? 'scale(1) translate3d(14px, -38px, 0)'
          : 'scale(0.75) translate3d(14px, -30px, 0)',
        transition: 'opacity 180ms ease, transform 180ms ease',
        willChange: 'transform, opacity',
      }}
      className="pointer-events-none flex items-center gap-1.5"
      aria-hidden="true"
    >
      <div className="relative w-9 h-9 flex items-center justify-center">
        <svg viewBox="0 0 48 48" className="w-full h-full overflow-visible">
          {/* Pointer beak aimed bottom-left toward Point P */}
          <polygon
            points="8,36 16,33 13,41"
            fill={isAngry ? RED_FILL : BLUE_FILL}
            stroke={OUTLINE}
            strokeWidth={2.2}
            strokeLinejoin="round"
          />
          <rect
            x={7}
            y={9}
            width={34}
            height={32}
            rx={isAngry ? 9 : 16}
            fill={isAngry ? RED_FILL : BLUE_FILL}
            stroke={OUTLINE}
            strokeWidth={2.5}
          />
          {/* Mini 3-point yellow tuft */}
          <path
            d="M 20 10 L 19 5 L 22.5 8 L 24 3.5 L 25.5 8 L 29 5 L 28 10 Z"
            fill={GOLD_SPARK}
            stroke={OUTLINE}
            strokeWidth={2}
            strokeLinejoin="round"
          />
          <circle cx={18.5} cy={23} r={4.3} fill="#FFFFFF" stroke={OUTLINE} strokeWidth={1.8} />
          <circle cx={29.5} cy={23} r={4.3} fill="#FFFFFF" stroke={OUTLINE} strokeWidth={1.8} />
          <circle cx={18.5} cy={23} r={2} fill={OUTLINE} />
          <circle cx={29.5} cy={23} r={2} fill={OUTLINE} />
          <path
            d="M 19 32 Q 24 35.5 29 32"
            fill="none"
            stroke={OUTLINE}
            strokeWidth={2.2}
            strokeLinecap="round"
          />
        </svg>
      </div>
      <span className="px-2.5 py-0.5 rounded-full bg-white/95 border border-[#CBD5E1] text-[10.5px] font-extrabold text-[#1E293B] shadow-xs whitespace-nowrap">
        Mirvik ko‘rsatyapti
      </span>
    </div>
  );
};
