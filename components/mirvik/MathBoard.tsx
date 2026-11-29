import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Coordinates,
  Line,
  Mafs,
  Plot,
  Point,
  Polygon,
  Text as MafsText,
  useMovablePoint,
} from 'mafs';
import 'mafs/core.css';
import { compile } from 'mathjs';
import { CheckCircle2, Sparkles } from 'lucide-react';
import type { MathBoardSpec } from '../../types/mathBoard';
import { KaTeXBlock } from '../KaTeXBlock';

export interface BoardInteractionEvent {
  action: 'drag_aha' | 'check_challenge';
  isCorrect: boolean;
  currentX: number;
  currentSlope: number;
  deltaX?: number;
}

export interface MathBoardProps {
  spec: MathBoardSpec;
  disabled?: boolean;
  onUserActivity?: () => void;
  onBoardAction: (ev: BoardInteractionEvent) => void;
}

/**
 * Universal 60 FPS 3Blue1Brown-styled Interactive Math Engine (React + Mafs + mathjs).
 * Renders ANY function, secant -> tangent discovery, derivative slope, Riemann integral area,
 * and interactive student challenge from a 20-line MathBoardSpec JSON!
 */
export const MathBoard: React.FC<MathBoardProps> = ({
  spec,
  disabled = false,
  onUserActivity,
  onBoardAction,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [boardSize, setBoardSize] = useState<{ w: number; h: number }>({ w: 640, h: 400 });
  const ahaFiredForSpecRef = useRef<string>('');

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const update = () => {
      const r = el.getBoundingClientRect();
      if (r.width > 40 && r.height > 40) {
        setBoardSize({ w: Math.round(r.width), h: Math.round(r.height) });
      }
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const fnEval = useMemo(() => {
    try {
      const compiled = compile(spec.fn || '0.25 * x^2');
      return (x: number): number => {
        try {
          const val = Number(compiled.evaluate({ x }));
          return Number.isFinite(val) ? Math.max(-50, Math.min(50, val)) : 0;
        } catch {
          return 0;
        }
      };
    } catch {
      return (x: number) => 0.25 * x * x;
    }
  }, [spec.fn]);

  const fn2Eval = useMemo(() => {
    if (!spec.fn2) return null;
    try {
      const compiled = compile(spec.fn2);
      return (x: number): number => {
        try {
          const val = Number(compiled.evaluate({ x }));
          return Number.isFinite(val) ? Math.max(-50, Math.min(50, val)) : 0;
        } catch {
          return 0;
        }
      };
    } catch {
      return null;
    }
  }, [spec.fn2]);

  const derivAt = useCallback(
    (x: number): number => {
      const h = 1e-4;
      return (fnEval(x + h) - fnEval(x - h)) / (2 * h);
    },
    [fnEval]
  );

  const [xMin, xMax] = spec.viewBox.x;
  const [yMin, yMax] = spec.viewBox.y;
  const padMargin = (xMax - xMin) * 0.06;

  const pMovable = useMovablePoint([spec.anchorX, fnEval(spec.anchorX)], {
    color: '#38BDF8',
    constrain: ([nx]) => {
      onUserActivity?.();
      if (!spec.anchorDraggable || disabled) {
        return [spec.anchorX, fnEval(spec.anchorX)];
      }
      const cx = Math.max(xMin + padMargin, Math.min(xMax - padMargin, nx));
      return [cx, fnEval(cx)];
    },
  });

  const initialQx = spec.movableX ?? spec.anchorX + 1.5;
  const qMovable = useMovablePoint([initialQx, fnEval(initialQx)], {
    color: '#FACC15',
    constrain: ([nx]) => {
      onUserActivity?.();
      if (disabled) {
        return [qMovable.x, fnEval(qMovable.x)];
      }
      const cx = Math.max(xMin + padMargin, Math.min(xMax - padMargin, nx));
      return [cx, fnEval(cx)];
    },
  });

  // Reset movable points cleanly whenever spec changes
  useEffect(() => {
    pMovable.setPoint([spec.anchorX, fnEval(spec.anchorX)]);
    const qx = spec.movableX ?? spec.anchorX + 1.5;
    qMovable.setPoint([qx, fnEval(qx)]);
    ahaFiredForSpecRef.current = '';
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [spec.id, spec.anchorX, spec.movableX, fnEval]);

  const px = spec.anchorDraggable ? pMovable.x : spec.anchorX;
  const py = fnEval(px);
  const qx = qMovable.x;
  const qy = fnEval(qx);

  const deltaX = Math.abs(qx - px);
  const isNearTangent = Boolean(spec.showSecant && deltaX < (spec.challenge?.tolerance ?? 0.2));

  // Auto-detect "Aha!" moment when student drags Q right onto P!
  useEffect(() => {
    if (
      spec.challenge?.type === 'drag_q_to_p' &&
      isNearTangent &&
      ahaFiredForSpecRef.current !== spec.id &&
      !disabled
    ) {
      ahaFiredForSpecRef.current = spec.id;
      onBoardAction({
        action: 'drag_aha',
        isCorrect: true,
        currentX: qx,
        currentSlope: derivAt(px),
        deltaX,
      });
    }
  }, [deltaX, derivAt, disabled, isNearTangent, onBoardAction, px, qx, spec.challenge?.type, spec.id]);

  const activeSlope = useMemo(() => {
    if (spec.showSecant && !isNearTangent && deltaX > 1e-3) {
      return (qy - py) / (qx - px);
    }
    return derivAt(px);
  }, [deltaX, derivAt, isNearTangent, px, py, qx, qy, spec.showSecant]);

  // Optional Riemann rectangles for Integral lessons
  const riemannPolys = useMemo(() => {
    if (!spec.integralRange) return [];
    const a = spec.integralRange[0];
    const b = spec.anchorDraggable ? Math.max(a + 0.1, px) : spec.integralRange[1];
    const n = Math.max(2, Math.min(40, spec.riemannRects || 10));
    const dx = (b - a) / n;
    const rects: Array<Array<[number, number]>> = [];
    for (let i = 0; i < n; i++) {
      const x0 = a + i * dx;
      const x1 = x0 + dx;
      const h = fnEval((x0 + x1) * 0.5);
      rects.push([
        [x0, 0],
        [x1, 0],
        [x1, h],
        [x0, h],
      ]);
    }
    return rects;
  }, [fnEval, px, spec.anchorDraggable, spec.integralRange, spec.riemannRects]);

  const handleVerifyChallenge = () => {
    if (!spec.challenge || disabled) return;
    const ch = spec.challenge;
    const tol = ch.tolerance ?? 0.25;
    let ok = false;

    if (ch.type === 'drag_q_to_p') {
      ok = deltaX <= tol;
    } else if (ch.type === 'find_zero_slope') {
      ok =
        Math.abs(derivAt(px)) <= 0.22 ||
        (typeof ch.targetX === 'number' && Math.abs(px - ch.targetX) <= tol);
    } else if (ch.type === 'find_steepest' || ch.type === 'find_x_value') {
      ok = typeof ch.targetX === 'number' ? Math.abs(px - ch.targetX) <= tol : false;
    }

    onBoardAction({
      action: 'check_challenge',
      isCorrect: ok,
      currentX: ch.type === 'drag_q_to_p' ? qx : px,
      currentSlope: activeSlope,
      deltaX,
    });
  };

  const showEffectiveTangent = Boolean(spec.showTangent || isNearTangent);
  const isZeroSlopeNow = Math.abs(activeSlope) < 0.08;

  return (
    <div
      ref={containerRef}
      style={{ touchAction: 'none' }}
      className="relative w-full h-full bg-[#090E1A] overflow-hidden select-none flex items-center justify-center mirvik-mafs-stage"
    >
      {/* Scoped 3Blue1Brown dark theme overrides for Mafs */}
      <style>{`
        .mirvik-mafs-stage .MafsView {
          --mafs-bg: #090E1A;
          --mafs-fg: #E2E8F0;
          --mafs-line-color: rgba(148, 163, 184, 0.16);
          --mafs-axis-stroke-width: 1.5px;
          touch-action: none !important;
        }
        .mirvik-mafs-stage text {
          fill: #94A3B8 !important;
          font-size: 12px !important;
          font-family: ui-monospace, SFMono-Regular, Menlo, monospace !important;
        }
      `}</style>

      {/* Top HUD Overlay: Title + KaTeX Formula + Live Slope Readout */}
      <div className="pointer-events-none absolute top-2.5 inset-x-3 z-10 flex items-start justify-between gap-2">
        <div className="flex flex-col gap-1 max-w-[65%]">
          <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[#0F172A]/90 border border-white/10 backdrop-blur-md w-fit">
            <span className="w-2 h-2 rounded-full bg-[#38BDF8]" />
            <span className="text-[11px] font-semibold text-[#BAE6FD] truncate">
              {spec.badgeUz || spec.titleUz}
            </span>
          </div>
          {spec.formulaLatex && (
            <div className="hidden sm:block px-3 py-1 rounded-xl bg-[#0F172A]/85 border border-white/10 text-white text-xs backdrop-blur-md w-fit">
              <KaTeXBlock latex={spec.formulaLatex} />
            </div>
          )}
        </div>

        {spec.showSlopeBadge !== false && (
          <div
            className={`px-3 py-1.5 rounded-2xl border backdrop-blur-md font-mono text-[11.5px] font-semibold transition-colors ${
              isZeroSlopeNow && showEffectiveTangent
                ? 'bg-emerald-500/20 border-emerald-400/50 text-emerald-300'
                : isNearTangent
                  ? 'bg-emerald-500/20 border-emerald-400/50 text-emerald-300'
                  : 'bg-[#0F172A]/90 border-white/10 text-[#FDE047]'
            }`}
          >
            {spec.showSecant && !isNearTangent ? (
              <span>
                Δt={deltaX.toFixed(2)} · O‘rt={activeSlope.toFixed(2)}
              </span>
            ) : (
              <span>
                x={px.toFixed(2)} · f&apos;(x)={activeSlope.toFixed(2)}
              </span>
            )}
          </div>
        )}
      </div>

      <Mafs
        width={boardSize.w}
        height={boardSize.h}
        viewBox={{ x: spec.viewBox.x, y: spec.viewBox.y, padding: 0.35 }}
        pan={false}
        zoom={false}
      >
        <Coordinates.Cartesian subdivisions={2} />

        {/* Integral / Riemann Shaded Rectangles */}
        {riemannPolys.map((pts, i) => (
          <Polygon
            key={`riemann-${i}`}
            points={pts}
            color="#38BDF8"
            fillOpacity={0.25}
            weight={1.2}
          />
        ))}

        {/* Optional Secondary Function Curve (e.g. cos(x)) */}
        {fn2Eval && (
          <Plot.OfX y={fn2Eval} color="#A78BFA" weight={2.2} style="dashed" opacity={0.75} />
        )}

        {/* Primary 3Blue1Brown Sky-Cyan Function Curve f(x) */}
        <Plot.OfX y={fnEval} color="#38BDF8" weight={3.6} />

        {/* Secant Line (Amber) when Δx > tolerance */}
        {spec.showSecant && !isNearTangent && deltaX > 0.02 && (
          <>
            <Line.ThroughPoints
              point1={[px, py]}
              point2={[qx, qy]}
              color="#F59E0B"
              weight={spec.highlightPart === 'secant' ? 3.2 : 2.4}
            />
            {/* Rise / Run right-triangle dashed guides */}
            <Line.Segment
              point1={[px, py]}
              point2={[qx, py]}
              color="#94A3B8"
              style="dashed"
              weight={1.4}
              opacity={0.65}
            />
            <Line.Segment
              point1={[qx, py]}
              point2={[qx, qy]}
              color="#F59E0B"
              style="dashed"
              weight={1.4}
              opacity={0.75}
            />
          </>
        )}

        {/* Tangent Line (Glowing Emerald) */}
        {showEffectiveTangent && (
          <Line.PointSlope
            point={[px, py]}
            slope={derivAt(px)}
            color={isZeroSlopeNow ? '#34D399' : '#10B981'}
            weight={spec.highlightPart === 'tangent' || isNearTangent ? 3.5 : 2.6}
          />
        )}

        {/* Fixed or Draggable Anchor Point P */}
        {spec.anchorDraggable ? (
          pMovable.element
        ) : (
          <Point x={px} y={py} color="#38BDF8" />
        )}
        <MafsText x={px} y={py} attach="nw" attachDistance={14} color="#BAE6FD" size={13}>
          P
        </MafsText>

        {/* Draggable Secant Point Q */}
        {spec.showSecant && (
          <>
            {qMovable.element}
            <MafsText x={qx} y={qy} attach="ne" attachDistance={14} color="#FDE047" size={13}>
              Q
            </MafsText>
          </>
        )}
      </Mafs>

      {/* Axis labels */}
      <span className="pointer-events-none absolute bottom-2 right-3 text-[10.5px] font-mono text-[#94A3B8]">
        {spec.xAxisLabel}
      </span>

      {/* Interactive Challenge Action Pill on Board */}
      {spec.challenge && (
        <div className="absolute bottom-2.5 inset-x-3 z-10 flex items-center justify-between gap-2 bg-[#0F172A]/92 border border-white/12 rounded-2xl px-3 py-2 backdrop-blur-md shadow-lg">
          <div className="flex items-center gap-2 min-w-0">
            <Sparkles className="w-4 h-4 text-[#FACC15] shrink-0" />
            <span className="text-[11.5px] sm:text-xs text-[#F1F5F9] font-medium leading-snug truncate">
              {spec.challenge.promptUz}
            </span>
          </div>
          <button
            type="button"
            disabled={disabled}
            onClick={handleVerifyChallenge}
            className="shrink-0 h-8 px-3.5 rounded-full bg-[#10B981] hover:bg-[#059669] disabled:opacity-50 text-white text-[11.5px] font-bold inline-flex items-center gap-1.5 cursor-pointer shadow-sm transition-transform active:scale-95"
          >
            <CheckCircle2 className="w-3.5 h-3.5" />
            <span>Tekshirish</span>
          </button>
        </div>
      )}
    </div>
  );
};
