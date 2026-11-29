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
  currentArea?: number;
  boundA?: number;
  boundB?: number;
  deltaX?: number;
}

export interface MathBoardProps {
  spec: MathBoardSpec;
  disabled?: boolean;
  onBoundsChange?: (x: number, a: number, b: number) => void;
  onUserActivity?: () => void;
  onBoardAction: (ev: BoardInteractionEvent) => void;
}

function normalizeMathExpression(rawFn: string): string {
  return (rawFn || '0.25 * x^2')
    .trim()
    .replace(/^y\s*=\s*/i, '')
    .replace(/^f\s*\(\s*x\s*\)\s*=\s*/i, '')
    .replace(/\bln\s*\(/gi, 'log(')
    .replace(/−/g, '-');
}

/**
 * Computes composite trapezoidal/Simpson definite integral ∫_a^b f(x) dx accurately.
 */
export function computeDefiniteIntegral(
  fn: (x: number) => number,
  a: number,
  b: number,
  steps = 240
): number {
  if (!Number.isFinite(a) || !Number.isFinite(b) || Math.abs(b - a) < 1e-7) return 0;
  const sign = b >= a ? 1 : -1;
  const x0 = Math.min(a, b);
  const x1 = Math.max(a, b);
  const h = (x1 - x0) / steps;
  let sum = 0;
  for (let i = 0; i < steps; i++) {
    const ya = fn(x0 + i * h);
    const yb = fn(x0 + (i + 1) * h);
    const ym = fn(x0 + (i + 0.5) * h);
    if (Number.isFinite(ya) && Number.isFinite(yb) && Number.isFinite(ym)) {
      sum += ((ya + 4 * ym + yb) * h) / 6;
    }
  }
  return sign * sum;
}

export const MathBoard: React.FC<MathBoardProps> = ({
  spec,
  disabled = false,
  onBoundsChange,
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

  const cleanFnString = useMemo(() => normalizeMathExpression(spec.fn), [spec.fn]);

  const fnEval = useMemo(() => {
    try {
      const compiled = compile(cleanFnString);
      return (x: number): number => {
        try {
          const raw = compiled.evaluate({ x, e: Math.E, pi: Math.PI });
          if (typeof raw !== 'number' || !Number.isFinite(raw) || Math.abs(raw) > 1e4) {
            return Number.NaN;
          }
          return raw;
        } catch {
          return Number.NaN;
        }
      };
    } catch {
      return (x: number) => 0.25 * x * x;
    }
  }, [cleanFnString]);

  const safeFnEval = useCallback(
    (x: number): number => {
      const v = fnEval(x);
      return Number.isFinite(v) ? v : 0;
    },
    [fnEval]
  );

  const fn2Eval = useMemo(() => {
    if (!spec.fn2) return null;
    try {
      const compiled = compile(normalizeMathExpression(spec.fn2));
      return (x: number): number => {
        try {
          const raw = compiled.evaluate({ x, e: Math.E, pi: Math.PI });
          if (typeof raw !== 'number' || !Number.isFinite(raw) || Math.abs(raw) > 1e4) {
            return Number.NaN;
          }
          return raw;
        } catch {
          return Number.NaN;
        }
      };
    } catch {
      return null;
    }
  }, [spec.fn2]);

  const derivAt = useCallback(
    (x: number): number => {
      const h = 1e-5;
      const y1 = fnEval(x + h);
      const y0 = fnEval(x - h);
      if (Number.isFinite(y1) && Number.isFinite(y0)) {
        return (y1 - y0) / (2 * h);
      }
      const yf = fnEval(x + h);
      const yc = fnEval(x);
      if (Number.isFinite(yf) && Number.isFinite(yc)) return (yf - yc) / h;
      return 0;
    },
    [fnEval]
  );

  const isIntegralMode = Boolean(spec.mode === 'integral' || spec.showArea);
  const initA = spec.integralRange?.[0] ?? 0;
  const initB = spec.integralRange?.[1] ?? 3;

  const [xMin, xMax] = spec.viewBox.x;
  const padMargin = (xMax - xMin) * 0.04;

  // Draggable Point P (for derivative / function inspection)
  const pMovable = useMovablePoint([spec.anchorX, safeFnEval(spec.anchorX)], {
    color: '#38BDF8',
    constrain: ([nx]) => {
      onUserActivity?.();
      if (!spec.anchorDraggable || disabled) {
        return [spec.anchorX, safeFnEval(spec.anchorX)];
      }
      const cx = Math.max(xMin + padMargin, Math.min(xMax - padMargin, nx));
      const cy = fnEval(cx);
      return Number.isFinite(cy) ? [cx, cy] : [pMovable.x, safeFnEval(pMovable.x)];
    },
  });

  // Draggable Point Q (for secant -> tangent discovery)
  const initialQx = spec.movableX ?? spec.anchorX + 1.5;
  const qMovable = useMovablePoint([initialQx, safeFnEval(initialQx)], {
    color: '#FACC15',
    constrain: ([nx]) => {
      onUserActivity?.();
      if (disabled) return [qMovable.x, safeFnEval(qMovable.x)];
      const cx = Math.max(xMin + padMargin, Math.min(xMax - padMargin, nx));
      const cy = fnEval(cx);
      return Number.isFinite(cy) ? [cx, cy] : [qMovable.x, safeFnEval(qMovable.x)];
    },
  });

  // Draggable Integral Bounds A & B (when mode === 'integral' or showArea === true)
  const aMovable = useMovablePoint([initA, 0], {
    color: '#A78BFA',
    constrain: ([nx]) => {
      onUserActivity?.();
      if (disabled) return [aMovable.x, 0];
      const cx = Math.max(xMin + padMargin, Math.min(xMax - padMargin, nx));
      return [cx, 0];
    },
  });

  const bMovable = useMovablePoint([initB, safeFnEval(initB)], {
    color: '#10B981',
    constrain: ([nx]) => {
      onUserActivity?.();
      if (disabled) return [bMovable.x, safeFnEval(bMovable.x)];
      const cx = Math.max(xMin + padMargin, Math.min(xMax - padMargin, nx));
      const cy = fnEval(cx);
      return Number.isFinite(cy) ? [cx, cy] : [cx, 0];
    },
  });

  // Sync movable points whenever board spec updates from LLM or step transition
  useEffect(() => {
    pMovable.setPoint([spec.anchorX, safeFnEval(spec.anchorX)]);
    const qx = spec.movableX ?? spec.anchorX + 1.5;
    qMovable.setPoint([qx, safeFnEval(qx)]);
    aMovable.setPoint([initA, 0]);
    bMovable.setPoint([initB, safeFnEval(initB)]);
    ahaFiredForSpecRef.current = '';
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [spec.id, spec.fn, spec.anchorX, spec.movableX, initA, initB, safeFnEval]);

  const px = spec.anchorDraggable ? pMovable.x : spec.anchorX;
  const py = safeFnEval(px);
  const qx = qMovable.x;
  const qy = safeFnEval(qx);
  const boundA = aMovable.x;
  const boundB = bMovable.x;

  useEffect(() => {
    onBoundsChange?.(px, boundA, boundB);
  }, [boundA, boundB, onBoundsChange, px]);

  const deltaX = Math.abs(qx - px);
  const isNearTangent = Boolean(spec.showSecant && deltaX < (spec.challenge?.tolerance ?? 0.2));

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

  const definiteIntegralArea = useMemo(() => {
    if (!isIntegralMode) return 0;
    return computeDefiniteIntegral(fnEval, boundA, boundB, 240);
  }, [boundA, boundB, fnEval, isIntegralMode]);

  // Smooth continuous shaded area polygon under f(x) from boundA to boundB
  const shadedAreaVertices = useMemo<Array<[number, number]>>(() => {
    if (!isIntegralMode) return [];
    const left = Math.min(boundA, boundB);
    const right = Math.max(boundA, boundB);
    if (right - left < 1e-3) return [];
    const samples = 96;
    const pts: Array<[number, number]> = [[left, 0]];
    for (let i = 0; i <= samples; i++) {
      const sx = left + ((right - left) * i) / samples;
      const sy = fnEval(sx);
      if (Number.isFinite(sy)) {
        pts.push([sx, sy]);
      }
    }
    pts.push([right, 0]);
    return pts.length >= 4 ? pts : [];
  }, [boundA, boundB, fnEval, isIntegralMode]);

  const showEffectiveTangent = Boolean(
    !isIntegralMode && (spec.showTangent || isNearTangent)
  );
  const isZeroSlopeNow = Math.abs(activeSlope) < 0.08;
  const activeChallengeText = spec.challengePromptUz || spec.challenge?.promptUz || null;

  const handleVerifyChallenge = () => {
    if (disabled) return;
    const ch = spec.challenge;
    let ok = true;
    if (ch) {
      const tol = ch.tolerance ?? 0.25;
      if (ch.type === 'drag_q_to_p') {
        ok = deltaX <= tol;
      } else if (ch.type === 'find_zero_slope') {
        ok =
          Math.abs(derivAt(px)) <= 0.22 ||
          (typeof ch.targetX === 'number' && Math.abs(px - ch.targetX) <= tol);
      } else if (ch.type === 'find_steepest' || ch.type === 'find_x_value') {
        ok = typeof ch.targetX === 'number' ? Math.abs(px - ch.targetX) <= tol : true;
      } else if (ch.type === 'match_area' && typeof ch.targetArea === 'number') {
        ok = Math.abs(definiteIntegralArea - ch.targetArea) <= (ch.tolerance ?? 0.4);
      }
    }

    onBoardAction({
      action: 'check_challenge',
      isCorrect: ok,
      currentX: isIntegralMode ? boundB : spec.showSecant ? qx : px,
      currentSlope: activeSlope,
      currentArea: definiteIntegralArea,
      boundA,
      boundB,
      deltaX,
    });
  };

  return (
    <div
      ref={containerRef}
      style={{ touchAction: 'none' }}
      className="relative w-full h-full bg-[#090E1A] overflow-hidden select-none flex items-center justify-center mirvik-mafs-stage"
    >
      {/* Scoped 3Blue1Brown Dark Theme + High-Contrast White KaTeX Fix */}
      <style>{`
        .mirvik-mafs-stage .MafsView {
          --mafs-bg: #090E1A;
          --mafs-fg: #E2E8F0;
          --mafs-line-color: rgba(148, 163, 184, 0.16);
          --mafs-axis-stroke-width: 1.5px;
          touch-action: none !important;
        }
        .mirvik-mafs-stage svg text {
          fill: #CBD5E1 !important;
          font-size: 12px !important;
          font-family: ui-monospace, SFMono-Regular, Menlo, monospace !important;
        }
        .mirvik-mafs-stage .katex,
        .mirvik-mafs-stage .katex * {
          color: #F8FAFC !important;
        }
      `}</style>

      {/* Top HUD Overlay: Title + Bright White KaTeX Formula + Live Derivative / Integral Readout */}
      <div className="pointer-events-none absolute top-2.5 inset-x-3 z-10 flex items-start justify-between gap-2">
        <div className="flex flex-col gap-1.5 max-w-[64%]">
          <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[#0F172A]/95 border border-white/15 backdrop-blur-md w-fit shadow-sm">
            <span
              className={`w-2 h-2 rounded-full ${
                isIntegralMode ? 'bg-emerald-400' : 'bg-[#38BDF8]'
              }`}
            />
            <span className="text-[11.5px] font-semibold text-[#F8FAFC] truncate">
              {spec.titleUz}
            </span>
          </div>
          {(spec.formulaLatex || spec.fn) && (
            <div className="px-3 py-1 rounded-xl bg-[#0F172A]/95 border border-[#38BDF8]/30 text-[#F8FAFC] text-xs backdrop-blur-md w-fit shadow-sm">
              <KaTeXBlock
                latex={spec.formulaLatex || `f(x) = ${cleanFnString}`}
                displayMode={false}
                className="text-[#F8FAFC] font-medium"
              />
            </div>
          )}
        </div>

        {/* Top-Right Numerical Readout (Integral Area OR Derivative Slope OR f(x)) */}
        <div
          className={`px-3 py-1.5 rounded-2xl border backdrop-blur-md font-mono text-[11.5px] font-semibold shadow-sm transition-colors ${
            isIntegralMode
              ? 'bg-emerald-500/20 border-emerald-400/50 text-emerald-200'
              : isZeroSlopeNow && showEffectiveTangent
                ? 'bg-emerald-500/20 border-emerald-400/50 text-emerald-300'
                : 'bg-[#0F172A]/95 border-white/15 text-[#FDE047]'
          }`}
        >
          {isIntegralMode ? (
            <span>
              [{boundA.toFixed(1)}, {boundB.toFixed(1)}] · Yuza S = {definiteIntegralArea.toFixed(2)}
            </span>
          ) : spec.showSecant && !isNearTangent ? (
            <span>
              Δt = {deltaX.toFixed(2)} · O‘rt = {activeSlope.toFixed(2)}
            </span>
          ) : spec.mode === 'function' && !showEffectiveTangent ? (
            <span>
              x = {px.toFixed(2)} · f(x) = {py.toFixed(2)}
            </span>
          ) : (
            <span>
              x = {px.toFixed(2)} · f&apos;(x) = {activeSlope.toFixed(2)}
            </span>
          )}
        </div>
      </div>

      <Mafs
        width={boardSize.w}
        height={boardSize.h}
        viewBox={{ x: spec.viewBox.x, y: spec.viewBox.y, padding: 0.35 }}
        pan={false}
        zoom={false}
      >
        <Coordinates.Cartesian subdivisions={2} />

        {/* Integral Shaded Area Under f(x) from A to B */}
        {isIntegralMode && shadedAreaVertices.length >= 4 && (
          <>
            <Polygon
              points={shadedAreaVertices}
              color="#10B981"
              fillOpacity={0.28}
              strokeOpacity={0.75}
              weight={1.8}
            />
            <Line.Segment
              point1={[boundA, 0]}
              point2={[boundA, safeFnEval(boundA)]}
              color="#A78BFA"
              style="dashed"
              weight={2}
            />
            <Line.Segment
              point1={[boundB, 0]}
              point2={[boundB, safeFnEval(boundB)]}
              color="#10B981"
              style="dashed"
              weight={2.2}
            />
          </>
        )}

        {/* Optional Secondary Function Curve (e.g. cos(x)) */}
        {fn2Eval && (
          <Plot.OfX y={fn2Eval} color="#A78BFA" weight={2.2} style="dashed" opacity={0.8} />
        )}

        {/* Primary 3Blue1Brown Sky-Cyan Function Curve f(x) */}
        <Plot.OfX y={fnEval} color="#38BDF8" weight={3.6} />

        {/* Secant Line (Amber) */}
        {!isIntegralMode && spec.showSecant && !isNearTangent && deltaX > 0.02 && (
          <>
            <Line.ThroughPoints
              point1={[px, py]}
              point2={[qx, qy]}
              color="#F59E0B"
              weight={3.0}
            />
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
            weight={3.4}
          />
        )}

        {/* Points: Either Integral Bounds (A, B) OR Function Point P (+ optional Q) */}
        {isIntegralMode ? (
          <>
            {aMovable.element}
            <MafsText x={boundA} y={0} attach="s" attachDistance={15} color="#DDD6FE" size={13}>
              A
            </MafsText>
            {bMovable.element}
            <MafsText
              x={boundB}
              y={safeFnEval(boundB)}
              attach="ne"
              attachDistance={14}
              color="#6EE7B7"
              size={13}
            >
              B
            </MafsText>
          </>
        ) : (
          <>
            {spec.anchorDraggable ? (
              pMovable.element
            ) : (
              <Point x={px} y={py} color="#38BDF8" />
            )}
            <MafsText x={px} y={py} attach="nw" attachDistance={14} color="#BAE6FD" size={13}>
              P
            </MafsText>

            {spec.showSecant && (
              <>
                {qMovable.element}
                <MafsText
                  x={qx}
                  y={qy}
                  attach="ne"
                  attachDistance={14}
                  color="#FDE047"
                  size={13}
                >
                  Q
                </MafsText>
              </>
            )}
          </>
        )}
      </Mafs>

      <span className="pointer-events-none absolute bottom-2 right-3 text-[10.5px] font-mono text-[#CBD5E1]">
        {spec.xAxisLabel}
      </span>

      {/* Interactive Challenge Action Pill */}
      {activeChallengeText && (
        <div className="absolute bottom-2.5 inset-x-3 z-10 flex items-center justify-between gap-2 bg-[#0F172A]/95 border border-white/15 rounded-2xl px-3 py-2 backdrop-blur-md shadow-lg">
          <div className="flex items-center gap-2 min-w-0">
            <Sparkles className="w-4 h-4 text-[#FACC15] shrink-0" />
            <span className="text-[11.5px] sm:text-xs text-[#F8FAFC] font-medium leading-snug truncate">
              {activeChallengeText}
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
