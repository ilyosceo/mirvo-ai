import React, { useEffect, useRef } from 'react';
import gsap from 'gsap';
import type { BoardTelemetry, MirvikMood } from '../types/board';

export interface MirvikMascotProps {
  mood: MirvikMood;
  reactionNonce: number;
  isSpeaking: boolean;
  mouthLevel: number;
  telemetry?: BoardTelemetry;
  size?: number;
}

const CIRCLE_MOOD_PALETTE: Record<
  MirvikMood,
  {
    bgGradient: string;
    borderColor: string;
    borderRadius: string;
    ringStroke: string;
    cheekColor: string;
  }
> = {
  friendly: {
    bgGradient: 'linear-gradient(145deg, #38BDF8 0%, #2563EB 100%)',
    borderColor: '#93C5FD',
    borderRadius: '50%',
    ringStroke: '#60A5FA',
    cheekColor: '#FDA4AF',
  },
  angry: {
    bgGradient: 'linear-gradient(145deg, #FB7185 0%, #E11D48 100%)',
    borderColor: '#FDA4AF',
    borderRadius: '26%',
    ringStroke: '#F43F5E',
    cheekColor: '#FECDD3',
  },
  celebrate: {
    bgGradient: 'linear-gradient(145deg, #34D399 0%, #059669 100%)',
    borderColor: '#6EE7B7',
    borderRadius: '50%',
    ringStroke: '#10B981',
    cheekColor: '#FDE047',
  },
  calm: {
    bgGradient: 'linear-gradient(145deg, #A78BFA 0%, #7C3AED 100%)',
    borderColor: '#DDD6FE',
    borderRadius: '50%',
    ringStroke: '#8B5CF6',
    cheekColor: '#E9D5FF',
  },
  thinking: {
    bgGradient: 'linear-gradient(145deg, #FBBF24 0%, #D97706 100%)',
    borderColor: '#FDE68A',
    borderRadius: '50%',
    ringStroke: '#F59E0B',
    cheekColor: '#FED7AA',
  },
};

const SPARKLE_DIRS = [
  { x: -42, y: -34, color: '#F59E0B' },
  { x: 0, y: -48, color: '#22C55E' },
  { x: 42, y: -34, color: '#2563EB' },
  { x: 48, y: 6, color: '#F43F5E' },
  { x: 34, y: 40, color: '#F59E0B' },
  { x: -34, y: 40, color: '#10B981' },
  { x: -48, y: 6, color: '#3B82F6' },
];

/**
 * Minimalist Circle Mirvik (Ultra-Fast GPU Composite Only):
 * - Animates strictly `transform`, `opacity`, and `border-radius` (ZERO `blur()` or `box-shadow` animations!).
 * - Supports 5 expressive live moods: `friendly`, `angry` (rounded-square morph + top SVG flame),
 *   `celebrate` (bounce + SVG sparkles), `calm` (expanding thin SVG ring), `thinking` (gentle sway).
 * - Dual eye tracking (cursor + point P on board) and 60 FPS GPU `scaleY` lip-sync.
 */
export const MirvikMascot: React.FC<MirvikMascotProps> = ({
  mood,
  reactionNonce,
  isSpeaking,
  mouthLevel,
  telemetry,
  size = 80,
}) => {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const calmRingRef = useRef<SVGCircleElement | null>(null);
  const flameRef = useRef<SVGGElement | null>(null);
  const pupilsRef = useRef<SVGGElement | null>(null);
  const eyelidsRef = useRef<SVGGElement | null>(null);
  const leftBrowRef = useRef<SVGLineElement | null>(null);
  const rightBrowRef = useRef<SVGLineElement | null>(null);
  const mouthSpeakRef = useRef<SVGEllipseElement | null>(null);
  const sparkleRefs = useRef<Array<SVGCircleElement | null>>([]);
  const pointerOffsetRef = useRef<{ x: number; y: number } | null>(null);

  const palette = CIRCLE_MOOD_PALETTE[mood] || CIRCLE_MOOD_PALETTE.friendly;

  // 1. Continuous GPU-only idle breathing / sway / flame / calm ring + natural blinking
  useEffect(() => {
    const ctx = gsap.context(() => {
      if (bodyRef.current) {
        gsap.to(bodyRef.current, {
          borderRadius: palette.borderRadius,
          duration: 0.28,
          ease: 'power2.out',
        });

        if (mood === 'thinking') {
          gsap.to(bodyRef.current, {
            rotation: 6.5,
            y: -3,
            duration: 0.65,
            repeat: -1,
            yoyo: true,
            ease: 'sine.inOut',
          });
        } else {
          gsap.set(bodyRef.current, { rotation: 0 });
          gsap.to(bodyRef.current, {
            y: mood === 'calm' ? -2.5 : -4.5,
            scaleX: 0.985,
            scaleY: 1.022,
            duration: mood === 'calm' ? 2.4 : 1.5,
            repeat: -1,
            yoyo: true,
            ease: 'sine.inOut',
          });
        }
      }

      if (mood === 'calm' && calmRingRef.current) {
        gsap.fromTo(
          calmRingRef.current,
          { scale: 0.92, opacity: 0.55, transformOrigin: '50% 50%' },
          {
            scale: 1.28,
            opacity: 0,
            transformOrigin: '50% 50%',
            duration: 2.2,
            repeat: -1,
            ease: 'sine.out',
          }
        );
      }

      if (mood === 'angry' && flameRef.current) {
        gsap.fromTo(
          flameRef.current,
          { scaleY: 0.88, scaleX: 0.95, rotation: -4, transformOrigin: '50% 100%' },
          {
            scaleY: 1.16,
            scaleX: 1.05,
            rotation: 4,
            transformOrigin: '50% 100%',
            duration: 0.22,
            repeat: -1,
            yoyo: true,
            ease: 'sine.inOut',
          }
        );
      }

      let active = true;
      let blinkCall: gsap.core.Tween | null = null;
      const scheduleBlink = () => {
        if (!active) return;
        blinkCall = gsap.delayedCall(2.3 + Math.random() * 2.6, () => {
          if (!active || !eyelidsRef.current) return;
          gsap
            .timeline({ onComplete: scheduleBlink })
            .to(eyelidsRef.current, {
              scaleY: 0.08,
              transformOrigin: '50% 50%',
              duration: 0.075,
              ease: 'power2.in',
            })
            .to(eyelidsRef.current, {
              scaleY: mood === 'calm' ? 0.88 : 1,
              transformOrigin: '50% 50%',
              duration: 0.11,
              ease: 'power2.out',
            });
        });
      };

      scheduleBlink();
      return () => {
        active = false;
        blinkCall?.kill();
      };
    }, rootRef);

    return () => ctx.revert();
  }, [mood, palette.borderRadius]);

  // 2. GPU Transform-Only Lip-Sync (`scaleX` / `scaleY`)
  useEffect(() => {
    if (!mouthSpeakRef.current) return;
    if (isSpeaking) {
      const clamped = Math.max(0.12, Math.min(1, mouthLevel));
      gsap.to(mouthSpeakRef.current, {
        scaleY: 0.45 + clamped * 1.35,
        scaleX: 0.9 + clamped * 0.25,
        transformOrigin: '50% 50%',
        duration: 0.05,
        ease: 'power1.out',
        overwrite: 'auto',
      });
    } else {
      gsap.to(mouthSpeakRef.current, {
        scaleY: 0.35,
        scaleX: 0.85,
        transformOrigin: '50% 50%',
        duration: 0.09,
        overwrite: 'auto',
      });
    }
  }, [isSpeaking, mouthLevel]);

  // 3. Dual Smooth Eye Tracking (Cursor + Point P on MathBoard)
  useEffect(() => {
    if (!pupilsRef.current) return;
    const xTo = gsap.quickTo(pupilsRef.current, 'x', { duration: 0.16, ease: 'power2.out' });
    const yTo = gsap.quickTo(pupilsRef.current, 'y', { duration: 0.16, ease: 'power2.out' });

    if (mood === 'thinking') {
      xTo(2.4);
      yTo(-3.4);
    } else {
      const boardNormX = telemetry ? Math.max(-1, Math.min(1, telemetry.x / 4.5)) : 0;
      const boardNormY = telemetry ? Math.max(-1, Math.min(1, -telemetry.fx / 3.2)) : 0;
      if (!pointerOffsetRef.current) {
        xTo(boardNormX * 4.2);
        yTo(boardNormY * 3.2);
      } else {
        xTo(pointerOffsetRef.current.x * 0.7 + boardNormX * 1.4);
        yTo(pointerOffsetRef.current.y * 0.7 + boardNormY * 1.2);
      }
    }

    const handlePointerMove = (e: PointerEvent) => {
      if (!rootRef.current || mood === 'thinking') return;
      const rect = rootRef.current.getBoundingClientRect();
      const cx = rect.left + rect.width / 2;
      const cy = rect.top + rect.height / 2;
      const dx = Math.max(-1, Math.min(1, (e.clientX - cx) / 220));
      const dy = Math.max(-1, Math.min(1, (e.clientY - cy) / 220));
      pointerOffsetRef.current = { x: dx * 4.5, y: dy * 3.5 };
      xTo(dx * 4.5);
      yTo(dy * 3.5);
    };

    const handlePointerLeave = () => {
      pointerOffsetRef.current = null;
    };

    window.addEventListener('pointermove', handlePointerMove, { passive: true });
    window.addEventListener('pointerleave', handlePointerLeave);
    return () => {
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerleave', handlePointerLeave);
    };
  }, [mood, telemetry?.x, telemetry?.fx]);

  // 4. Instant Mood Reaction Bursts (Angry Shake / Celebrate Bounce + Sparkles)
  useEffect(() => {
    const ctx = gsap.context(() => {
      if (leftBrowRef.current && rightBrowRef.current) {
        if (mood === 'angry') {
          gsap.to(leftBrowRef.current, { rotation: 22, y: 2.5, transformOrigin: '50% 50%', duration: 0.2 });
          gsap.to(rightBrowRef.current, { rotation: -22, y: 2.5, transformOrigin: '50% 50%', duration: 0.2 });
        } else if (mood === 'celebrate') {
          gsap.to([leftBrowRef.current, rightBrowRef.current], {
            rotation: 0,
            y: -2.5,
            transformOrigin: '50% 50%',
            duration: 0.22,
          });
        } else if (mood === 'thinking') {
          gsap.to(leftBrowRef.current, { rotation: -10, y: -2, transformOrigin: '50% 50%', duration: 0.22 });
          gsap.to(rightBrowRef.current, { rotation: 6, y: 0.5, transformOrigin: '50% 50%', duration: 0.22 });
        } else {
          gsap.to([leftBrowRef.current, rightBrowRef.current], {
            rotation: 0,
            y: 0,
            transformOrigin: '50% 50%',
            duration: 0.22,
          });
        }
      }

      if (!bodyRef.current) return;

      if (mood === 'angry') {
        gsap.fromTo(
          bodyRef.current,
          { x: 0 },
          {
            keyframes: [
              { x: -6, duration: 0.05 },
              { x: 6, duration: 0.05 },
              { x: -5, duration: 0.05 },
              { x: 5, duration: 0.05 },
              { x: 0, duration: 0.06 },
            ],
            ease: 'power2.inOut',
          }
        );
      } else if (mood === 'celebrate') {
        gsap.fromTo(
          bodyRef.current,
          { scale: 0.94 },
          {
            keyframes: [
              { y: -12, scale: 1.1, duration: 0.18, ease: 'power2.out' },
              { y: 0, scale: 1, duration: 0.45, ease: 'back.out(2)' },
            ],
          }
        );

        sparkleRefs.current.forEach((el, idx) => {
          const spec = SPARKLE_DIRS[idx];
          if (!el || !spec) return;
          gsap.fromTo(
            el,
            { x: 0, y: 0, scale: 0.2, opacity: 1 },
            {
              x: spec.x,
              y: spec.y,
              scale: 1.25,
              opacity: 0,
              duration: 0.68,
              ease: 'power3.out',
            }
          );
        });
      }
    }, rootRef);

    return () => ctx.revert();
  }, [mood, reactionNonce]);

  const idleMouthPath =
    mood === 'celebrate'
      ? 'M 36 63 Q 50 78 64 63 Z'
      : mood === 'angry'
        ? 'M 38 69 Q 50 59 62 69'
        : mood === 'thinking'
          ? 'M 44 66 Q 50 64 56 67'
          : mood === 'calm'
            ? 'M 40 65 Q 50 71 60 65'
            : 'M 38 64 Q 50 75 62 64';

  return (
    <div
      ref={rootRef}
      style={{ width: size, height: size }}
      className="relative shrink-0 flex items-center justify-center select-none overflow-visible"
    >
      {/* Decorative Zero-Blur SVG Layer (Calm Ring + Sparkles) */}
      <svg
        viewBox="0 0 100 100"
        className="pointer-events-none absolute inset-0 w-full h-full overflow-visible"
        aria-hidden="true"
      >
        {mood === 'calm' && (
          <circle
            ref={calmRingRef}
            cx={50}
            cy={50}
            r={44}
            fill="none"
            stroke={palette.ringStroke}
            strokeWidth={2}
            opacity={0}
          />
        )}

        <g transform="translate(50, 50)">
          {SPARKLE_DIRS.map((sp, idx) => (
            <circle
              key={idx}
              ref={(el) => {
                sparkleRefs.current[idx] = el;
              }}
              cx={0}
              cy={0}
              r={idx % 2 === 0 ? 3.4 : 2.6}
              fill={sp.color}
              opacity={0}
            />
          ))}
        </g>
      </svg>

      {/* Main Minimalist Circle Body (Morphs border-radius in `angry`, pure GPU transform) */}
      <div
        ref={bodyRef}
        style={{
          background: palette.bgGradient,
          borderColor: palette.borderColor,
          borderRadius: palette.borderRadius,
          willChange: 'transform, opacity',
        }}
        className="relative w-[86%] h-[86%] border-[2.5px] flex items-center justify-center overflow-visible"
      >
        <svg
          viewBox="0 0 100 100"
          className="w-full h-full overflow-visible"
          aria-label="Mirvik AI Ustoz"
        >
          {/* Lightweight Flickering SVG Flame on Top when Angry */}
          {mood === 'angry' && (
            <g ref={flameRef} transform="translate(50, 4)">
              <path
                d="M 0 -18 C 8 -10, 12 -2, 6 6 C 3 9, -3 9, -6 6 C -12 -2, -8 -10, 0 -18 Z"
                fill="#F97316"
              />
              <path
                d="M 0 -10 C 4 -5, 6 0, 3 5 C 1 7, -1 7, -3 5 C -6 0, -4 -5, 0 -10 Z"
                fill="#FDE047"
              />
            </g>
          )}

          {/* Subtle Top Specular Arc */}
          <path
            d="M 28 22 Q 50 14 72 22"
            fill="none"
            stroke="#FFFFFF"
            strokeWidth={3}
            strokeLinecap="round"
            opacity={0.35}
          />

          {/* Expressive Brows */}
          <line
            ref={leftBrowRef}
            x1={27}
            y1={31}
            x2={41}
            y2={31}
            stroke="#FFFFFF"
            strokeWidth={3.2}
            strokeLinecap="round"
          />
          <line
            ref={rightBrowRef}
            x1={59}
            y1={31}
            x2={73}
            y2={31}
            stroke="#FFFFFF"
            strokeWidth={3.2}
            strokeLinecap="round"
          />

          {/* Crisp White Sclera Eyes + Tracking Pupils */}
          <g ref={eyelidsRef}>
            <circle cx={35} cy={45} r={10.5} fill="#FFFFFF" />
            <circle cx={65} cy={45} r={10.5} fill="#FFFFFF" />

            <g ref={pupilsRef}>
              <circle cx={35} cy={45} r={5.2} fill="#0F172A" />
              <circle cx={33.2} cy={42.8} r={2} fill="#FFFFFF" />
              <circle cx={65} cy={45} r={5.2} fill="#0F172A" />
              <circle cx={63.2} cy={42.8} r={2} fill="#FFFFFF" />
            </g>
          </g>

          {/* Soft Cheeks */}
          <ellipse cx={22} cy={57} rx={5.2} ry={3} fill={palette.cheekColor} opacity={0.55} />
          <ellipse cx={78} cy={57} rx={5.2} ry={3} fill={palette.cheekColor} opacity={0.55} />

          {/* Lip-Synced Mouth or Crisp Expression Curve */}
          {isSpeaking ? (
            <ellipse
              ref={mouthSpeakRef}
              cx={50}
              cy={67}
              rx={9.5}
              ry={6.5}
              fill="#FFFFFF"
            />
          ) : (
            <path
              d={idleMouthPath}
              fill={mood === 'celebrate' ? '#FFFFFF' : 'none'}
              stroke="#FFFFFF"
              strokeWidth={3.6}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          )}
        </svg>
      </div>
    </div>
  );
};

/**
 * Compact Autonomous Teaching Pointer for `MathBoard`:
 * Appears right beside point `P` (or bound `b`) when Mirvik moves the graph autonomously during `actions`,
 * giving the live feeling of a teacher pointing and sliding the point on the whiteboard.
 */
export const MiniMirvikPointer: React.FC<{
  mood: MirvikMood;
  visible: boolean;
}> = ({ mood, visible }) => {
  const palette = CIRCLE_MOOD_PALETTE[mood] || CIRCLE_MOOD_PALETTE.friendly;

  return (
    <div
      style={{
        opacity: visible ? 1 : 0,
        transform: visible ? 'scale(1) translate3d(14px, -38px, 0)' : 'scale(0.75) translate3d(14px, -30px, 0)',
        transition: 'opacity 180ms ease, transform 180ms ease',
        willChange: 'transform, opacity',
      }}
      className="pointer-events-none flex items-center gap-1.5"
      aria-hidden="true"
    >
      <div
        style={{
          background: palette.bgGradient,
          borderRadius: mood === 'angry' ? '28%' : '50%',
        }}
        className="relative w-8 h-8 border-2 border-white shadow-[0_4px_12px_rgba(15,23,42,0.18)] flex items-center justify-center"
      >
        {/* Tiny pointer beak aimed bottom-left toward Point P */}
        <span
          style={{ background: '#FFFFFF' }}
          className="absolute -bottom-1 -left-1 w-2.5 h-2.5 rotate-45 rounded-[2px]"
        />
        <svg viewBox="0 0 40 40" className="relative z-10 w-full h-full">
          <circle cx={14} cy={17} r={4} fill="#FFFFFF" />
          <circle cx={26} cy={17} r={4} fill="#FFFFFF" />
          <circle cx={14} cy={17} r={2} fill="#0F172A" />
          <circle cx={26} cy={17} r={2} fill="#0F172A" />
          <path
            d="M 14 26 Q 20 31 26 26"
            fill="none"
            stroke="#FFFFFF"
            strokeWidth={2.4}
            strokeLinecap="round"
          />
        </svg>
      </div>
      <span className="px-2 py-0.5 rounded-full bg-white/95 border border-[#DBEAFE] text-[10.5px] font-extrabold text-[#1D4ED8] shadow-xs whitespace-nowrap">
        Mirvik ko‘rsatyapti
      </span>
    </div>
  );
};
