import React, { useEffect, useRef } from 'react';
import gsap from 'gsap';
import { CheckCircle2, Sparkles, Target } from 'lucide-react';
import type { BoardTelemetry, MirvikMood } from '../types/board';
import { Latex } from './Latex';

export interface MirvikMascotProps {
  mood: MirvikMood;
  reactionNonce: number;
  statusMessage: string;
  telemetry: BoardTelemetry;
  onMoodSelect: (mood: MirvikMood) => void;
  onVerifyExtremum: () => void;
}

const MOOD_BUTTONS: Array<{ id: MirvikMood; label: string; dotClass: string }> = [
  { id: 'friendly', label: 'Samimiy', dotClass: 'bg-[#38BDF8]' },
  { id: 'angry', label: 'Jahldor', dotClass: 'bg-[#F43F5E]' },
  { id: 'celebrate', label: 'Quvonchli', dotClass: 'bg-[#4ADE80]' },
  { id: 'calm', label: 'Bosiq', dotClass: 'bg-[#A78BFA]' },
];

const MOOD_ACCENTS: Record<MirvikMood, { glow: string; rim: string; cheek: string }> = {
  friendly: { glow: '#38BDF8', rim: '#0EA5E9', cheek: '#38BDF8' },
  angry: { glow: '#F43F5E', rim: '#E11D48', cheek: '#FB7185' },
  celebrate: { glow: '#4ADE80', rim: '#FBBF24', cheek: '#FBBF24' },
  calm: { glow: '#A78BFA', rim: '#8B5CF6', cheek: '#C4B5FD' },
};

const SPARKLE_ANGLES = Array.from({ length: 12 }, (_, idx) => (idx * Math.PI * 2) / 12);

export const MirvikMascot: React.FC<MirvikMascotProps> = ({
  mood,
  reactionNonce,
  statusMessage,
  telemetry,
  onMoodSelect,
  onVerifyExtremum,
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
  const sparkleRefs = useRef<Array<SVGCircleElement | null>>([]);
  const pointerOffsetRef = useRef<{ x: number; y: number } | null>(null);

  // 1. Continuous 60 FPS GSAP Breathing + Randomized Natural Blinking
  useEffect(() => {
    const ctx = gsap.context(() => {
      if (floatGroupRef.current) {
        gsap.to(floatGroupRef.current, {
          y: mood === 'calm' ? -3.5 : -6.5,
          scaleY: 1.025,
          scaleX: 0.985,
          transformOrigin: '50% 80%',
          duration: mood === 'calm' ? 2.6 : 1.65,
          repeat: -1,
          yoyo: true,
          ease: 'sine.inOut',
        });
      }

      if (antennaBulbRef.current) {
        gsap.to(antennaBulbRef.current, {
          scale: 1.24,
          transformOrigin: '50% 50%',
          duration: 0.95,
          repeat: -1,
          yoyo: true,
          ease: 'sine.inOut',
        });
      }

      let active = true;
      let blinkCall: gsap.core.Tween | null = null;

      const scheduleBlink = () => {
        if (!active) return;
        blinkCall = gsap.delayedCall(2.1 + Math.random() * 2.9, () => {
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
              scaleY: mood === 'calm' ? 0.84 : 1,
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
  }, [mood]);

  // 2. Dual Smooth Pupil Tracking (Mouse Pointer + Pink Point P on MathBoard)
  useEffect(() => {
    if (!pupilsRef.current) return;
    const xTo = gsap.quickTo(pupilsRef.current, 'x', { duration: 0.18, ease: 'power2.out' });
    const yTo = gsap.quickTo(pupilsRef.current, 'y', { duration: 0.18, ease: 'power2.out' });

    // Default gaze tracks movable pink point P(x0, f(x0)) on the Mafs board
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

  // 3. Mood Transitions & Sparkle Burst / Angry Shake Reactions
  useEffect(() => {
    const ctx = gsap.context(() => {
      // Eyebrow angles per mood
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
              { y: -15, scale: 1.09, duration: 0.2, ease: 'power2.out' },
              { y: 0, scale: 1, duration: 0.55, ease: 'elastic.out(1.15, 0.42)' },
            ],
            transformOrigin: '50% 70%',
          }
        );

        // 12-Ray SVG Sparkle Burst Explosion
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

  const mouthPath =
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
      className="bg-[#0F172A] border border-slate-800/90 rounded-2xl p-3.5 sm:p-4 shadow-xl flex flex-col gap-3"
    >
      <div className="flex items-center gap-3.5">
        {/* 60 FPS GSAP SVG Mascot */}
        <div className="relative shrink-0 w-24 h-24 flex items-center justify-center rounded-2xl bg-[#070B14] border border-slate-800">
          <svg
            ref={svgRef}
            viewBox="0 0 120 120"
            className="w-24 h-24 overflow-visible"
            aria-label="Mirvik STEM Maskoti"
          >
            {/* Celebration Sparkle Burst Particles */}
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
                {/* Soft Aura */}
                <circle cx={60} cy={62} r={42} fill={accent.glow} opacity={0.12} />

                {/* Antenna */}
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

                {/* Robot Head Shell */}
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

                {/* Side Ears */}
                <rect x={17} y={48} width={7} height={18} rx={3.5} fill={accent.rim} />
                <rect x={96} y={48} width={7} height={18} rx={3.5} fill={accent.rim} />

                {/* Dark Visor Screen */}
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

                {/* Expressive Eyebrows */}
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

                {/* Blinking Eyes + Tracking Pupils */}
                <g ref={eyelidsRef}>
                  <ellipse cx={45} cy={55} rx={7.5} ry={8} fill="#0F172A" stroke={accent.glow} strokeWidth={1.6} />
                  <ellipse cx={75} cy={55} rx={7.5} ry={8} fill="#0F172A" stroke={accent.glow} strokeWidth={1.6} />

                  <g ref={pupilsRef}>
                    <circle cx={45} cy={55} r={4.1} fill={accent.glow} />
                    <circle cx={43.6} cy={53.4} r={1.4} fill="#F8FAFC" />
                    <circle cx={75} cy={55} r={4.1} fill={accent.glow} />
                    <circle cx={73.6} cy={53.4} r={1.4} fill="#F8FAFC" />
                  </g>
                </g>

                {/* Cheek Glow */}
                <ellipse cx={36} cy={67} rx={4} ry={2.2} fill={accent.cheek} opacity={0.35} />
                <ellipse cx={84} cy={67} rx={4} ry={2.2} fill={accent.cheek} opacity={0.35} />

                {/* Mouth */}
                <path
                  d={mouthPath}
                  fill={mood === 'celebrate' ? accent.glow : 'none'}
                  stroke={accent.glow}
                  strokeWidth={2.6}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </g>
            </g>
          </svg>
        </div>

        {/* Mascot Status & Mood Controls */}
        <div className="flex-1 min-w-0 flex flex-col gap-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-extrabold uppercase tracking-wider text-[#38BDF8] inline-flex items-center gap-1">
              <Sparkles className="w-3.5 h-3.5" />
              Mirvik GSAP Maskot
            </span>
            <span className="text-[10.5px] font-mono px-2 py-0.5 rounded-md bg-[#070B14] border border-slate-800 text-slate-300">
              {mood}
            </span>
          </div>

          <p className="text-xs sm:text-[13px] leading-snug text-[#F8FAFC] bg-[#070B14]/80 border border-slate-800/90 rounded-xl px-3 py-2">
            {statusMessage}
          </p>

          {/* 4 Mood Trigger Buttons */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
            {MOOD_BUTTONS.map((btn) => {
              const active = mood === btn.id;
              return (
                <button
                  key={btn.id}
                  type="button"
                  onClick={() => onMoodSelect(btn.id)}
                  className={`h-7 px-2 rounded-lg text-[11px] font-semibold inline-flex items-center justify-center gap-1.5 border transition-all cursor-pointer ${
                    active
                      ? 'bg-slate-800 border-slate-500 text-white shadow-sm'
                      : 'bg-[#070B14]/70 border-slate-800/90 text-slate-400 hover:text-slate-200 hover:border-slate-700'
                  }`}
                >
                  <span className={`w-2 h-2 rounded-full ${btn.dotClass}`} />
                  <span>{btn.label}</span>
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Interactive Local Extremum Challenge (Zero LLM needed) */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 pt-2.5 border-t border-slate-800/80">
        <div className="flex items-center gap-2 min-w-0">
          <Target className="w-4 h-4 text-[#F43F5E] shrink-0" />
          <div className="text-xs text-slate-200 leading-snug">
            <span className="font-bold text-white mr-1.5">Topshiriq:</span>
            Pushti <span className="text-[#FDA4AF] font-semibold">P</span> nuqtani{' '}
            <Latex math="f'(x_0) = 0" tone="green" className="mx-0.5" /> ekstremum nuqtaga olib boring!
          </div>
        </div>
        <button
          type="button"
          onClick={onVerifyExtremum}
          className="h-8 px-3.5 rounded-xl bg-[#22C55E] hover:bg-[#16A34A] active:scale-[0.98] text-[#070B14] font-extrabold text-xs inline-flex items-center justify-center gap-1.5 shrink-0 cursor-pointer transition-all shadow-[0_0_16px_rgba(34,197,94,0.28)]"
        >
          <CheckCircle2 className="w-3.5 h-3.5" />
          <span>Tekshirish</span>
        </button>
      </div>
    </div>
  );
};
