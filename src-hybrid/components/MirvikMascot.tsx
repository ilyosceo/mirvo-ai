import React, { useEffect, useRef } from 'react';
import gsap from 'gsap';
import type { BoardTelemetry, MirvikMood } from '../types/board';

export interface MirvikMascotProps {
  mood: MirvikMood;
  reactionNonce: number;
  isSpeaking: boolean;
  mouthLevel: number;
  telemetry: BoardTelemetry;
  size?: number;
}

const MOOD_THEME: Record<
  MirvikMood,
  {
    bgClass: string;
    borderClass: string;
    accent: string;
    accentDark: string;
    eye: string;
    cheek: string;
    shellStroke: string;
  }
> = {
  friendly: {
    bgClass: 'from-[#E0F2FE] via-[#EFF6FF] to-[#DBEAFE]',
    borderClass: 'border-[#BFDBFE]',
    accent: '#2563EB',
    accentDark: '#1D4ED8',
    eye: '#38BDF8',
    cheek: '#FB7185',
    shellStroke: '#93C5FD',
  },
  angry: {
    bgClass: 'from-[#FFE4E6] via-[#FFF1F2] to-[#FECDD3]',
    borderClass: 'border-[#FDA4AF]',
    accent: '#F43F5E',
    accentDark: '#E11D48',
    eye: '#FB7185',
    cheek: '#F43F5E',
    shellStroke: '#FDA4AF',
  },
  celebrate: {
    bgClass: 'from-[#DCFCE7] via-[#FEF9C3] to-[#D1FAE5]',
    borderClass: 'border-[#86EFAC]',
    accent: '#10B981',
    accentDark: '#059669',
    eye: '#4ADE80',
    cheek: '#FBBF24',
    shellStroke: '#6EE7B7',
  },
  calm: {
    bgClass: 'from-[#EDE9FE] via-[#F5F3FF] to-[#E0E7FF]',
    borderClass: 'border-[#C4B5FD]',
    accent: '#7C3AED',
    accentDark: '#6D28D9',
    eye: '#A78BFA',
    cheek: '#C084FC',
    shellStroke: '#C4B5FD',
  },
};

const SPARKLE_ANGLES = Array.from({ length: 12 }, (_, idx) => (idx * Math.PI * 2) / 12);

/**
 * Glossy 2.5D Duolingo/Apple-grade GSAP Mirvik Hero Companion:
 * - Soft ceramic-white body, cobalt glass visor, rosy cheeks, shadow ground bounce
 * - 60 FPS breathing, natural blinking, dual pupil tracking (mouse + pink P on board)
 * - Expressive 4-mood GSAP reactions + 12-star celebration confetti burst + audio lip-sync
 */
export const MirvikMascot: React.FC<MirvikMascotProps> = ({
  mood,
  reactionNonce,
  isSpeaking,
  mouthLevel,
  telemetry,
  size = 82,
}) => {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const floatGroupRef = useRef<SVGGElement | null>(null);
  const shadowRef = useRef<SVGEllipseElement | null>(null);
  const shakeGroupRef = useRef<SVGGElement | null>(null);
  const pupilsRef = useRef<SVGGElement | null>(null);
  const eyelidsRef = useRef<SVGGElement | null>(null);
  const leftBrowRef = useRef<SVGLineElement | null>(null);
  const rightBrowRef = useRef<SVGLineElement | null>(null);
  const antennaBulbRef = useRef<SVGCircleElement | null>(null);
  const speakingMouthRef = useRef<SVGEllipseElement | null>(null);
  const sparkleRefs = useRef<Array<SVGCircleElement | null>>([]);
  const pointerOffsetRef = useRef<{ x: number; y: number } | null>(null);

  // 1. Continuous 60 FPS GSAP Breathing + Shadow Scale + Natural Blinking
  useEffect(() => {
    const ctx = gsap.context(() => {
      const dur = mood === 'calm' ? 2.5 : 1.55;
      if (floatGroupRef.current) {
        gsap.to(floatGroupRef.current, {
          y: mood === 'calm' ? -3 : -5.5,
          scaleY: 1.022,
          scaleX: 0.988,
          transformOrigin: '50% 80%',
          duration: dur,
          repeat: -1,
          yoyo: true,
          ease: 'sine.inOut',
        });
      }
      if (shadowRef.current) {
        gsap.to(shadowRef.current, {
          scaleX: 0.86,
          opacity: 0.14,
          transformOrigin: '50% 50%',
          duration: dur,
          repeat: -1,
          yoyo: true,
          ease: 'sine.inOut',
        });
      }
      if (antennaBulbRef.current) {
        gsap.to(antennaBulbRef.current, {
          scale: isSpeaking ? 1.32 : 1.16,
          transformOrigin: '50% 50%',
          duration: isSpeaking ? 0.34 : 0.9,
          repeat: -1,
          yoyo: true,
          ease: 'sine.inOut',
        });
      }

      let active = true;
      let blinkCall: gsap.core.Tween | null = null;
      const scheduleBlink = () => {
        if (!active) return;
        blinkCall = gsap.delayedCall(2.2 + Math.random() * 2.8, () => {
          if (!active || !eyelidsRef.current) return;
          gsap
            .timeline({ onComplete: scheduleBlink })
            .to(eyelidsRef.current, {
              scaleY: 0.08,
              transformOrigin: '50% 50%',
              duration: 0.085,
              ease: 'power2.in',
            })
            .to(eyelidsRef.current, {
              scaleY: mood === 'calm' ? 0.86 : 1,
              transformOrigin: '50% 50%',
              duration: 0.12,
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
  }, [isSpeaking, mood]);

  // 2. Smooth GSAP Lip-Sync Mouth Animation synced to Modal MP3 RMS
  useEffect(() => {
    if (!speakingMouthRef.current) return;
    if (isSpeaking) {
      const openRy = 2.4 + Math.max(0.1, Math.min(1, mouthLevel)) * 6.0;
      gsap.to(speakingMouthRef.current, {
        attr: { ry: openRy, rx: 8.6 + mouthLevel * 2.2 },
        duration: 0.055,
        ease: 'power1.out',
        overwrite: 'auto',
      });
    } else {
      gsap.to(speakingMouthRef.current, {
        attr: { ry: 1.5, rx: 7 },
        duration: 0.1,
        overwrite: 'auto',
      });
    }
  }, [isSpeaking, mouthLevel]);

  // 3. Dual Smooth Pupil Tracking (Mouse Pointer + Pink Point P on MathBoard)
  useEffect(() => {
    if (!pupilsRef.current) return;
    const xTo = gsap.quickTo(pupilsRef.current, 'x', { duration: 0.18, ease: 'power2.out' });
    const yTo = gsap.quickTo(pupilsRef.current, 'y', { duration: 0.18, ease: 'power2.out' });

    const boardNormX = Math.max(-1, Math.min(1, telemetry.x / 4.5));
    const boardNormY = Math.max(-1, Math.min(1, -telemetry.fx / 3.2));
    if (!pointerOffsetRef.current) {
      xTo(boardNormX * 5.0);
      yTo(boardNormY * 3.6);
    } else {
      xTo(pointerOffsetRef.current.x * 0.65 + boardNormX * 1.8);
      yTo(pointerOffsetRef.current.y * 0.65 + boardNormY * 1.5);
    }

    const handlePointerMove = (e: PointerEvent) => {
      if (!svgRef.current) return;
      const rect = svgRef.current.getBoundingClientRect();
      const cx = rect.left + rect.width / 2;
      const cy = rect.top + rect.height / 2;
      const dx = Math.max(-1, Math.min(1, (e.clientX - cx) / 240));
      const dy = Math.max(-1, Math.min(1, (e.clientY - cy) / 240));
      pointerOffsetRef.current = { x: dx * 5.2, y: dy * 3.8 };
      xTo(dx * 5.2);
      yTo(dy * 3.8);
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
  }, [telemetry.x, telemetry.fx]);

  // 4. Mood Transitions & Confetti Star Burst / Playful Angry Shake
  useEffect(() => {
    const ctx = gsap.context(() => {
      if (leftBrowRef.current && rightBrowRef.current) {
        if (mood === 'angry') {
          gsap.to(leftBrowRef.current, { rotation: 20, y: 2, transformOrigin: '50% 50%', duration: 0.22 });
          gsap.to(rightBrowRef.current, { rotation: -20, y: 2, transformOrigin: '50% 50%', duration: 0.22 });
        } else if (mood === 'celebrate') {
          gsap.to([leftBrowRef.current, rightBrowRef.current], {
            rotation: 0,
            y: -3,
            transformOrigin: '50% 50%',
            duration: 0.25,
          });
        } else if (mood === 'calm') {
          gsap.to(leftBrowRef.current, { rotation: -5, y: 0.5, transformOrigin: '50% 50%', duration: 0.3 });
          gsap.to(rightBrowRef.current, { rotation: 5, y: 0.5, transformOrigin: '50% 50%', duration: 0.3 });
        } else {
          gsap.to([leftBrowRef.current, rightBrowRef.current], {
            rotation: 0,
            y: 0,
            transformOrigin: '50% 50%',
            duration: 0.25,
          });
        }
      }

      if (!shakeGroupRef.current) return;

      if (mood === 'angry') {
        gsap.fromTo(
          shakeGroupRef.current,
          { x: 0 },
          {
            keyframes: [
              { x: -7, rotation: -4, duration: 0.06 },
              { x: 7, rotation: 4, duration: 0.06 },
              { x: -5, rotation: -3, duration: 0.06 },
              { x: 5, rotation: 3, duration: 0.06 },
              { x: -2, rotation: -1, duration: 0.06 },
              { x: 0, rotation: 0, duration: 0.08 },
            ],
            transformOrigin: '50% 60%',
            ease: 'power2.inOut',
          }
        );
      } else if (mood === 'celebrate') {
        gsap.fromTo(
          shakeGroupRef.current,
          { y: 0, scale: 1 },
          {
            keyframes: [
              { y: -14, scale: 1.09, duration: 0.2, ease: 'power2.out' },
              { y: 0, scale: 1, duration: 0.55, ease: 'elastic.out(1.15, 0.42)' },
            ],
            transformOrigin: '50% 70%',
          }
        );

        sparkleRefs.current.forEach((node, idx) => {
          if (!node) return;
          const angle = SPARKLE_ANGLES[idx];
          const dist = 48 + (idx % 3) * 10;
          gsap.fromTo(
            node,
            { x: 0, y: 0, scale: 0.25, opacity: 1 },
            {
              x: Math.cos(angle) * dist,
              y: Math.sin(angle) * dist,
              scale: 1.4,
              opacity: 0,
              duration: 0.78,
              ease: 'power3.out',
            }
          );
        });
      }
    }, rootRef);

    return () => ctx.revert();
  }, [mood, reactionNonce]);

  const theme = MOOD_THEME[mood];

  const idleMouthPath =
    mood === 'celebrate'
      ? 'M 46 72 Q 60 86 74 72 Z'
      : mood === 'angry'
        ? 'M 47 77 Q 54 71 60 76 Q 66 80 73 74'
        : mood === 'calm'
          ? 'M 50 74 Q 60 79 70 74'
          : 'M 48 73 Q 60 83 72 73';

  return (
    <div
      ref={rootRef}
      style={{ width: size, height: size }}
      className={`relative shrink-0 flex items-center justify-center rounded-[22px] bg-gradient-to-br ${theme.bgClass} border-2 ${theme.borderClass} shadow-[0_6px_18px_rgba(37,99,235,0.12)] transition-colors duration-300`}
    >
      <svg
        ref={svgRef}
        viewBox="0 0 120 120"
        className="w-full h-full overflow-visible"
        aria-label="Mirvik AI Ustoz"
      >
        <defs>
          <linearGradient id="mirvikShellGrad" x1="0%" y1="0%" x2="0%" y2="100%">
            <stop offset="0%" stopColor="#FFFFFF" />
            <stop offset="72%" stopColor="#F1F5F9" />
            <stop offset="100%" stopColor="#DBEAFE" />
          </linearGradient>
          <linearGradient id="mirvikVisorGrad" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#1E293B" />
            <stop offset="100%" stopColor="#0F172A" />
          </linearGradient>
        </defs>

        {/* Confetti Sparkle Burst */}
        <g transform="translate(60, 56)">
          {SPARKLE_ANGLES.map((_, idx) => (
            <circle
              key={idx}
              ref={(el) => {
                sparkleRefs.current[idx] = el;
              }}
              cx={0}
              cy={0}
              r={idx % 2 === 0 ? 3.5 : 2.5}
              fill={
                idx % 4 === 0
                  ? '#F59E0B'
                  : idx % 4 === 1
                    ? '#22C55E'
                    : idx % 4 === 2
                      ? '#2563EB'
                      : '#F43F5E'
              }
              opacity={0}
            />
          ))}
        </g>

        {/* Soft Floating Ground Shadow */}
        <ellipse ref={shadowRef} cx={60} cy={103} rx={26} ry={5} fill="#0F172A" opacity={0.18} />

        <g ref={floatGroupRef}>
          <g ref={shakeGroupRef}>
            {/* Antenna Stem + Glowing Orb */}
            <line
              x1={60}
              y1={24}
              x2={60}
              y2={13}
              stroke="#64748B"
              strokeWidth={3.5}
              strokeLinecap="round"
            />
            <circle cx={60} cy={11} r={8.5} fill={theme.accent} opacity={0.18} />
            <circle ref={antennaBulbRef} cx={60} cy={11} r={5.4} fill={theme.accent} />
            <circle cx={58.3} cy={9.3} r={1.6} fill="#FFFFFF" opacity={0.85} />

            {/* Side Rounded Ear Pods */}
            <rect x={15} y={47} width={9} height={22} rx={4.5} fill={theme.accent} />
            <rect x={96} y={47} width={9} height={22} rx={4.5} fill={theme.accent} />

            {/* Ceramic Pearl-White 2.5D Head Shell */}
            <rect
              x={22}
              y={23}
              width={76}
              height={70}
              rx={26}
              fill="url(#mirvikShellGrad)"
              stroke={theme.shellStroke}
              strokeWidth={2.5}
            />

            {/* Top Glossy Specular Highlight */}
            <path
              d="M 38 30 Q 60 25 82 30"
              fill="none"
              stroke="#FFFFFF"
              strokeWidth={3.2}
              strokeLinecap="round"
              opacity={0.9}
            />

            {/* Deep Sapphire Glass Face Visor */}
            <rect
              x={30}
              y={35}
              width={60}
              height={48}
              rx={17}
              fill="url(#mirvikVisorGrad)"
              stroke="#334155"
              strokeWidth={1.4}
            />

            {/* Subtle Diagonal Visor Glass Reflection */}
            <path
              d="M 36 42 L 47 38 L 41 54 Z"
              fill="#FFFFFF"
              opacity={0.07}
            />

            {/* Expressive Eyebrows */}
            <line
              ref={leftBrowRef}
              x1={39}
              y1={44}
              x2={51}
              y2={44}
              stroke={theme.eye}
              strokeWidth={2.8}
              strokeLinecap="round"
            />
            <line
              ref={rightBrowRef}
              x1={69}
              y1={44}
              x2={81}
              y2={44}
              stroke={theme.eye}
              strokeWidth={2.8}
              strokeLinecap="round"
            />

            {/* Friendly Big Eyes + Tracking Pupils */}
            <g ref={eyelidsRef}>
              <ellipse
                cx={45}
                cy={56}
                rx={7.6}
                ry={8.2}
                fill="#0F172A"
                stroke={theme.eye}
                strokeWidth={1.8}
              />
              <ellipse
                cx={75}
                cy={56}
                rx={7.6}
                ry={8.2}
                fill="#0F172A"
                stroke={theme.eye}
                strokeWidth={1.8}
              />

              <g ref={pupilsRef}>
                <circle cx={45} cy={56} r={4.5} fill={theme.eye} />
                <circle cx={43.3} cy={54} r={1.8} fill="#FFFFFF" />
                <circle cx={75} cy={56} r={4.5} fill={theme.eye} />
                <circle cx={73.3} cy={54} r={1.8} fill="#FFFFFF" />
              </g>
            </g>

            {/* Warm Rosy Cheeks */}
            <ellipse cx={36} cy={68} rx={4.5} ry={2.5} fill={theme.cheek} opacity={0.48} />
            <ellipse cx={84} cy={68} rx={4.5} ry={2.5} fill={theme.cheek} opacity={0.48} />

            {/* Expressive Mouth / 60 FPS Lip-Sync */}
            {isSpeaking ? (
              <ellipse
                ref={speakingMouthRef}
                cx={60}
                cy={74.5}
                rx={8.5}
                ry={4.2}
                fill={theme.eye}
                fillOpacity={0.32}
                stroke={theme.eye}
                strokeWidth={2.5}
              />
            ) : (
              <path
                d={idleMouthPath}
                fill={mood === 'celebrate' ? theme.eye : 'none'}
                stroke={theme.eye}
                strokeWidth={2.8}
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            )}
          </g>
        </g>
      </svg>
    </div>
  );
};
