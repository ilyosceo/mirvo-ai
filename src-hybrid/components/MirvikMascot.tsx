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

const MOOD_ACCENTS: Record<MirvikMood, { glow: string; rim: string; cheek: string }> = {
  friendly: { glow: '#38BDF8', rim: '#0EA5E9', cheek: '#38BDF8' },
  angry: { glow: '#F43F5E', rim: '#E11D48', cheek: '#FB7185' },
  celebrate: { glow: '#4ADE80', rim: '#FBBF24', cheek: '#FBBF24' },
  calm: { glow: '#A78BFA', rim: '#8B5CF6', cheek: '#C4B5FD' },
};

const SPARKLE_ANGLES = Array.from({ length: 12 }, (_, idx) => (idx * Math.PI * 2) / 12);

/**
 * Pure 60 FPS GSAP Animated Mirvik Mascot:
 * - Breathing + natural randomized eye blinking
 * - Smooth pupil tracking following mouse pointer AND pink point P on the Mafs board
 * - 4 automatic emotional states (friendly, angry, celebrate with sparkle burst, calm)
 * - Real-time GSAP audio lip-sync (`isSpeaking` + `mouthLevel`)
 */
export const MirvikMascot: React.FC<MirvikMascotProps> = ({
  mood,
  reactionNonce,
  isSpeaking,
  mouthLevel,
  telemetry,
  size = 76,
}) => {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const floatGroupRef = useRef<SVGGElement | null>(null);
  const shakeGroupRef = useRef<SVGGElement | null>(null);
  const pupilsRef = useRef<SVGGElement | null>(null);
  const eyelidsRef = useRef<SVGGElement | null>(null);
  const leftBrowRef = useRef<SVGLineElement | null>(null);
  const rightBrowRef = useRef<SVGLineElement | null>(null);
  const antennaBulbRef = useRef<SVGCircleElement | null>(null);
  const speakingMouthRef = useRef<SVGEllipseElement | null>(null);
  const sparkleRefs = useRef<Array<SVGCircleElement | null>>([]);
  const pointerOffsetRef = useRef<{ x: number; y: number } | null>(null);

  // 1. Continuous 60 FPS GSAP Breathing + Natural Blinking
  useEffect(() => {
    const ctx = gsap.context(() => {
      if (floatGroupRef.current) {
        gsap.to(floatGroupRef.current, {
          y: mood === 'calm' ? -3.2 : -5.8,
          scaleY: 1.024,
          scaleX: 0.986,
          transformOrigin: '50% 80%',
          duration: mood === 'calm' ? 2.6 : 1.65,
          repeat: -1,
          yoyo: true,
          ease: 'sine.inOut',
        });
      }

      if (antennaBulbRef.current) {
        gsap.to(antennaBulbRef.current, {
          scale: isSpeaking ? 1.38 : 1.2,
          transformOrigin: '50% 50%',
          duration: isSpeaking ? 0.35 : 0.95,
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
              scaleY: mood === 'calm' ? 0.85 : 1,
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

  // 2. Smooth GSAP Lip-Sync Mouth Animation synced to Modal OmniVoice audio
  useEffect(() => {
    if (!speakingMouthRef.current) return;
    if (isSpeaking) {
      const openRy = 2.2 + Math.max(0.1, Math.min(1, mouthLevel)) * 6.2;
      gsap.to(speakingMouthRef.current, {
        attr: { ry: openRy, rx: 8.5 + mouthLevel * 2.2 },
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
      xTo(boardNormX * 5.2);
      yTo(boardNormY * 3.8);
    } else {
      xTo(pointerOffsetRef.current.x * 0.65 + boardNormX * 2.0);
      yTo(pointerOffsetRef.current.y * 0.65 + boardNormY * 1.6);
    }

    const handlePointerMove = (e: PointerEvent) => {
      if (!svgRef.current) return;
      const rect = svgRef.current.getBoundingClientRect();
      const cx = rect.left + rect.width / 2;
      const cy = rect.top + rect.height / 2;
      const dx = Math.max(-1, Math.min(1, (e.clientX - cx) / 240));
      const dy = Math.max(-1, Math.min(1, (e.clientY - cy) / 240));
      pointerOffsetRef.current = { x: dx * 5.5, y: dy * 4.0 };
      xTo(dx * 5.5);
      yTo(dy * 4.0);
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

  // 4. Mood Transitions & Sparkle Burst / Angry Shake Reactions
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
              { x: -8, rotation: -4, duration: 0.06 },
              { x: 8, rotation: 4, duration: 0.06 },
              { x: -6, rotation: -3, duration: 0.06 },
              { x: 6, rotation: 3, duration: 0.06 },
              { x: -3, rotation: -1, duration: 0.06 },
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
          const dist = 46 + (idx % 3) * 10;
          gsap.fromTo(
            node,
            { x: 0, y: 0, scale: 0.2, opacity: 1 },
            {
              x: Math.cos(angle) * dist,
              y: Math.sin(angle) * dist,
              scale: 1.35,
              opacity: 0,
              duration: 0.72,
              ease: 'power3.out',
            }
          );
        });
      }
    }, rootRef);

    return () => ctx.revert();
  }, [mood, reactionNonce]);

  const accent = MOOD_ACCENTS[mood];

  const idleMouthPath =
    mood === 'celebrate'
      ? 'M 46 72 Q 60 86 74 72 Z'
      : mood === 'angry'
        ? 'M 47 77 Q 54 71 60 76 Q 66 80 73 74'
        : mood === 'calm'
          ? 'M 50 74 Q 60 79 70 74'
          : 'M 48 73 Q 60 82 72 73';

  return (
    <div
      ref={rootRef}
      style={{ width: size, height: size }}
      className="relative shrink-0 flex items-center justify-center rounded-2xl bg-[#070B14] border border-slate-800/90"
    >
      <svg
        ref={svgRef}
        viewBox="0 0 120 120"
        className="w-full h-full overflow-visible"
        aria-label="Mirvik AI Ustoz"
      >
        <g transform="translate(60, 58)">
          {SPARKLE_ANGLES.map((_, idx) => (
            <circle
              key={idx}
              ref={(el) => {
                sparkleRefs.current[idx] = el;
              }}
              cx={0}
              cy={0}
              r={idx % 2 === 0 ? 3.2 : 2.3}
              fill={idx % 3 === 0 ? '#FBBF24' : idx % 3 === 1 ? '#4ADE80' : '#38BDF8'}
              opacity={0}
            />
          ))}
        </g>

        <g ref={floatGroupRef}>
          <g ref={shakeGroupRef}>
            <circle cx={60} cy={62} r={42} fill={accent.glow} opacity={0.13} />

            <line
              x1={60}
              y1={24}
              x2={60}
              y2={13}
              stroke="#94A3B8"
              strokeWidth={3}
              strokeLinecap="round"
            />
            <circle ref={antennaBulbRef} cx={60} cy={11} r={5} fill={accent.glow} />

            <rect
              x={24}
              y={24}
              width={72}
              height={66}
              rx={24}
              fill="#1E293B"
              stroke={accent.rim}
              strokeWidth={2.5}
            />

            <rect x={17} y={48} width={7} height={18} rx={3.5} fill={accent.rim} />
            <rect x={96} y={48} width={7} height={18} rx={3.5} fill={accent.rim} />

            <rect
              x={31}
              y={34}
              width={58}
              height={48}
              rx={16}
              fill="#070B14"
              stroke="#334155"
              strokeWidth={1.5}
            />

            <line
              ref={leftBrowRef}
              x1={39}
              y1={43}
              x2={51}
              y2={43}
              stroke={accent.glow}
              strokeWidth={2.6}
              strokeLinecap="round"
            />
            <line
              ref={rightBrowRef}
              x1={69}
              y1={43}
              x2={81}
              y2={43}
              stroke={accent.glow}
              strokeWidth={2.6}
              strokeLinecap="round"
            />

            <g ref={eyelidsRef}>
              <ellipse
                cx={45}
                cy={55}
                rx={7.5}
                ry={8}
                fill="#0F172A"
                stroke={accent.glow}
                strokeWidth={1.6}
              />
              <ellipse
                cx={75}
                cy={55}
                rx={7.5}
                ry={8}
                fill="#0F172A"
                stroke={accent.glow}
                strokeWidth={1.6}
              />

              <g ref={pupilsRef}>
                <circle cx={45} cy={55} r={4.1} fill={accent.glow} />
                <circle cx={43.6} cy={53.4} r={1.4} fill="#F8FAFC" />
                <circle cx={75} cy={55} r={4.1} fill={accent.glow} />
                <circle cx={73.6} cy={53.4} r={1.4} fill="#F8FAFC" />
              </g>
            </g>

            <ellipse cx={36} cy={67} rx={4} ry={2.2} fill={accent.cheek} opacity={0.35} />
            <ellipse cx={84} cy={67} rx={4} ry={2.2} fill={accent.cheek} opacity={0.35} />

            {isSpeaking ? (
              <ellipse
                ref={speakingMouthRef}
                cx={60}
                cy={74.5}
                rx={8.5}
                ry={4}
                fill={accent.glow}
                fillOpacity={0.28}
                stroke={accent.glow}
                strokeWidth={2.4}
              />
            ) : (
              <path
                d={idleMouthPath}
                fill={mood === 'celebrate' ? accent.glow : 'none'}
                stroke={accent.glow}
                strokeWidth={2.6}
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
