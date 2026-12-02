import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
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
import { CheckCircle2, Target } from 'lucide-react';
import type { BoardConfig, BoardTelemetry, MirvikMood } from '../types/board';
import {
  computeIntegralAndPolygons,
  computeMidpointRiemann,
  type CompiledMathModel,
} from '../utils/mathEngine';
import { InlineMathText, Latex } from './Latex';
import { MiniMirvikPointer, type MirvikLookAt } from './MirvikMascot';

export interface MathBoardProps {
  config: BoardConfig;
  model: CompiledMathModel;
  telemetry: BoardTelemetry;
  challengeText: string;
  isChecking?: boolean;
  autoTeachingActive?: boolean;
  autoTeachingTarget?: 'x' | 'b' | 'a';
  autoTeachingMood?: MirvikMood;
  lookAtRef?: React.MutableRefObject<MirvikLookAt>;
  onUserPointerInterrupt?: () => void;
  onStudentPointDrag?: (x: number, fx: number, dfx: number) => void;
  onCheckChallenge: () => void;
  onPointChange: (nextX: number) => void;
  onBoundsChange: (nextBounds: [number, number]) => void;
}

const X_MIN = -5.2;
const X_MAX = 5.2;
const Y_MIN = -3.4;
const Y_MAX = 3.6;

function clampX(x: number): number {
  return Math.max(X_MIN + 0.25, Math.min(X_MAX - 0.25, x));
}

export const MathBoard: React.FC<MathBoardProps> = ({
  config,
  model,
  telemetry,
  challengeText,
  isChecking = false,
  autoTeachingActive = false,
  autoTeachingTarget = 'x',
  autoTeachingMood = 'friendly',
  lookAtRef,
  onUserPointerInterrupt,
  onStudentPointDrag,
  onCheckChallenge,
  onPointChange,
  onBoundsChange,
}) => {
  const stageRef = useRef<HTMLDivElement | null>(null);
  const pointerAnchorRef = useRef<HTMLDivElement | null>(null);
  const userPointerDownRef = useRef<boolean>(false);
  const [stageSize, setStageSize] = useState<{ w: number; h: number }>({ w: 720, h: 460 });

  useEffect(() => {
    const clearDrag = () => {
      userPointerDownRef.current = false;
    };
    window.addEventListener('pointerup', clearDrag, { passive: true });
    window.addEventListener('pointercancel', clearDrag, { passive: true });
    return () => {
      window.removeEventListener('pointerup', clearDrag);
      window.removeEventListener('pointercancel', clearDrag);
    };
  }, []);

  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const measure = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 60 && rect.height > 60) {
        setStageSize({
          w: Math.round(rect.width),
          h: Math.round(rect.height),
        });
      }
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const safeCurveY = (x: number): number => {
    const v = model.evalAt(x);
    return Number.isFinite(v) ? Math.max(-45, Math.min(45, v)) : 0;
  };

  // Movable Coral-Pink Point P(x0, f(x0)) on curve (#F43F5E)
  const pMovable = useMovablePoint([config.x, safeCurveY(config.x)], {
    color: '#F43F5E',
    constrain: ([nx]) => {
      const cx = clampX(nx);
      const cy = model.evalAt(cx);
      if (Number.isFinite(cy) && Math.abs(cy) <= 45) {
        return [cx, cy];
      }
      const nudged = cx >= 0 ? cx + 0.08 : cx - 0.08;
      const ny = model.evalAt(nudged);
      return Number.isFinite(ny) ? [nudged, Math.max(-45, Math.min(45, ny))] : [cx, 0];
    },
  });

  // Movable Warm Amber Bounds a and b on X-axis (#F59E0B)
  const aMovable = useMovablePoint([config.bounds[0], 0], {
    color: '#F59E0B',
    constrain: ([nx]) => [clampX(nx), 0],
  });

  const bMovable = useMovablePoint([config.bounds[1], 0], {
    color: '#F59E0B',
    constrain: ([nx]) => [clampX(nx), 0],
  });

  useEffect(() => {
    const nx = Number(pMovable.x.toFixed(3));
    const ny = safeCurveY(nx);
    if (lookAtRef) {
      lookAtRef.current = { x: nx, y: ny };
    }
    if (Math.abs(pMovable.x - config.x) > 1e-3) {
      onPointChange(nx);
      if (userPointerDownRef.current && !autoTeachingActive) {
        onStudentPointDrag?.(nx, ny, model.derivAt(nx));
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pMovable.x]);

  useEffect(() => {
    if (
      Math.abs(aMovable.x - config.bounds[0]) > 1e-3 ||
      Math.abs(bMovable.x - config.bounds[1]) > 1e-3
    ) {
      onBoundsChange([Number(aMovable.x.toFixed(3)), Number(bMovable.x.toFixed(3))]);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [aMovable.x, bMovable.x]);

  useEffect(() => {
    const targetY = safeCurveY(config.x);
    if (Math.abs(pMovable.x - config.x) > 2e-3 || Math.abs(pMovable.y - targetY) > 2e-3) {
      pMovable.setPoint([config.x, targetY]);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [config.x, config.fn, model]);

  useEffect(() => {
    if (Math.abs(aMovable.x - config.bounds[0]) > 2e-3) {
      aMovable.setPoint([config.bounds[0], 0]);
    }
    if (Math.abs(bMovable.x - config.bounds[1]) > 2e-3) {
      bMovable.setPoint([config.bounds[1], 0]);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [config.bounds[0], config.bounds[1]]);

  const px = pMovable.x;
  const rawPy = model.evalAt(px);
  const hasValidPoint = Number.isFinite(rawPy);
  const py = hasValidPoint ? rawPy : 0;
  if (lookAtRef) {
    lookAtRef.current = { x: px, y: py };
  }
  const slope = model.derivAt(px);
  const hasValidTangent = hasValidPoint && Number.isFinite(slope);

  const boundA = aMovable.x;
  const boundB = bMovable.x;
  const hasIntegralHandles = config.layers.integral || config.layers.riemann;

  // Sub-pixel GPU positioning for MiniMirvikPointer right beside active movable point
  useLayoutEffect(() => {
    const stageEl = stageRef.current;
    const anchorEl = pointerAnchorRef.current;
    if (!stageEl || !anchorEl) return;

    const stageRect = stageEl.getBoundingClientRect();
    const handles = stageEl.querySelectorAll('.mafs-movable-point');
    let targetEl: Element | undefined;

    if (hasIntegralHandles && handles.length >= 3) {
      targetEl =
        autoTeachingTarget === 'a'
          ? handles[0]
          : autoTeachingTarget === 'b'
            ? handles[1]
            : handles[2];
    } else if (handles.length >= 1) {
      targetEl = handles[handles.length - 1];
    }

    let leftPx = stageSize.w * 0.5;
    let topPx = stageSize.h * 0.5;

    if (targetEl && stageRect.width > 40) {
      const r = targetEl.getBoundingClientRect();
      leftPx = r.left + r.width * 0.5 - stageRect.left;
      topPx = r.top + r.height * 0.5 - stageRect.top;
    } else {
      const tx = autoTeachingTarget === 'b' ? boundB : autoTeachingTarget === 'a' ? boundA : px;
      const ty = autoTeachingTarget === 'x' ? py : 0;
      leftPx = ((tx - (X_MIN - 0.22)) / (X_MAX - X_MIN + 0.44)) * stageSize.w;
      topPx = (((Y_MAX + 0.22) - ty) / (Y_MAX - Y_MIN + 0.44)) * stageSize.h;
    }

    const safeLeft = Math.max(18, Math.min(stageSize.w - 140, leftPx));
    const safeTop = Math.max(46, Math.min(stageSize.h - 56, topPx));
    anchorEl.style.transform = `translate3d(${safeLeft.toFixed(1)}px, ${safeTop.toFixed(1)}px, 0)`;
  }, [
    autoTeachingActive,
    autoTeachingTarget,
    boundA,
    boundB,
    hasIntegralHandles,
    px,
    py,
    stageSize.h,
    stageSize.w,
  ]);

  const { polygonSegments } = useMemo(
    () =>
      config.layers.integral
        ? computeIntegralAndPolygons(model.evalAt, boundA, boundB, 240)
        : { polygonSegments: [] },
    [boundA, boundB, config.layers.integral, model.evalAt]
  );

  const riemannData = useMemo(
    () =>
      config.layers.riemann
        ? computeMidpointRiemann(model.evalAt, boundA, boundB, config.layers.riemannN)
        : { sum: 0, n: config.layers.riemannN, rectangles: [] },
    [boundA, boundB, config.layers.riemann, config.layers.riemannN, model.evalAt]
  );

  const stepDx = telemetry.slopeStepDx;
  const stepDy = Number.isFinite(slope) ? slope * stepDx : 0;

  return (
    <div
      ref={stageRef}
      onPointerDownCapture={() => {
        userPointerDownRef.current = true;
        onUserPointerInterrupt?.();
      }}
      style={{ touchAction: 'none' }}
      className="relative w-full h-full rounded-[24px] overflow-hidden border border-[#E2E8F0] bg-white shadow-[0_10px_32px_rgba(15,23,42,0.06)]"
    >
      {/* Crisp Daylight Floating Top Badges */}
      <div className="pointer-events-none absolute top-3.5 inset-x-3.5 z-10 flex flex-wrap items-center justify-between gap-2">
        <div className="px-3.5 py-1.5 rounded-2xl bg-white/95 border border-[#DBEAFE] backdrop-blur-md shadow-[0_4px_14px_rgba(37,99,235,0.08)] overflow-visible">
          <Latex math={`f(x) = ${telemetry.fnLatex}`} tone="cyan" className="text-xs sm:text-sm font-semibold" />
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <span className="px-2.5 py-1 rounded-xl bg-[#FFF1F2]/95 border border-[#FECDD3] shadow-xs font-mono text-[11px] font-semibold text-[#BE123C]">
            P({px.toFixed(2)}, {hasValidPoint ? py.toFixed(2) : '—'})
          </span>
          {config.layers.tangent && (
            <span
              className={`px-2.5 py-1 rounded-xl border shadow-xs font-mono text-[11px] font-semibold ${
                telemetry.isNearExtremum
                  ? 'bg-[#DCFCE7] border-[#22C55E] text-[#15803D]'
                  : 'bg-[#ECFDF5]/95 border-[#A7F3D0] text-[#047857]'
              }`}
            >
              f&apos;({px.toFixed(2)}) = {Number.isFinite(slope) ? slope.toFixed(2) : '—'}
            </span>
          )}
          {hasIntegralHandles && (
            <span className="px-2.5 py-1 rounded-xl bg-[#FFFBEB]/95 border border-[#FDE68A] shadow-xs font-mono text-[11px] font-semibold text-[#B45309]">
              Yuza [{boundA.toFixed(2)}, {boundB.toFixed(2)}] = {telemetry.integral.toFixed(2)}
            </span>
          )}
        </div>
      </div>

      {/* Autonomous Mini Mirvik Pointer Overlay (GPU translate3d) */}
      <div
        ref={pointerAnchorRef}
        style={{ top: 0, left: 0, willChange: 'transform' }}
        className="pointer-events-none absolute z-20"
      >
        <MiniMirvikPointer mood={autoTeachingMood} visible={autoTeachingActive} />
      </div>

      <Mafs
        width={stageSize.w}
        height={stageSize.h}
        viewBox={{ x: [X_MIN, X_MAX], y: [Y_MIN, Y_MAX], padding: 0.22 }}
        pan={false}
        zoom={false}
      >
        <Coordinates.Cartesian subdivisions={2} />

        {/* 1. Integral Shaded Area Segments (Warm Honey Amber #F59E0B) */}
        {config.layers.integral &&
          polygonSegments.map((pts, idx) => (
            <Polygon
              key={`int-seg-${idx}`}
              points={pts}
              color="#F59E0B"
              fillOpacity={0.22}
              strokeOpacity={0.65}
              weight={1.6}
            />
          ))}

        {/* 2. Midpoint Riemann Sum Rectangles (#F59E0B) */}
        {config.layers.riemann &&
          riemannData.rectangles.map((rect, idx) => (
            <React.Fragment key={`riem-${idx}`}>
              <Polygon
                points={rect.points}
                color="#F59E0B"
                fillOpacity={0.26}
                strokeOpacity={0.85}
                weight={1.3}
              />
              {riemannData.n <= 24 && (
                <Point
                  x={rect.xm}
                  y={Math.max(-45, Math.min(45, rect.height))}
                  color="#D97706"
                  opacity={0.9}
                />
              )}
            </React.Fragment>
          ))}

        {/* Dashed Boundary Drop Lines at a and b */}
        {hasIntegralHandles && (
          <>
            {Number.isFinite(model.evalAt(boundA)) && (
              <Line.Segment
                point1={[boundA, 0]}
                point2={[boundA, safeCurveY(boundA)]}
                color="#D97706"
                style="dashed"
                weight={1.9}
              />
            )}
            {Number.isFinite(model.evalAt(boundB)) && (
              <Line.Segment
                point1={[boundB, 0]}
                point2={[boundB, safeCurveY(boundB)]}
                color="#D97706"
                style="dashed"
                weight={1.9}
              />
            )}
          </>
        )}

        {/* 3. Derivative Curve f'(x) (Rich Violet #7C3AED) */}
        {config.layers.derivative && (
          <Plot.OfX y={model.plotDerivAt} color="#7C3AED" style="dashed" weight={2.3} opacity={0.85} />
        )}

        {/* 4. Primary Function Curve f(x) (Vibrant Brilliant Royal Blue #2563EB) */}
        <Plot.OfX y={model.plotEvalAt} color="#2563EB" weight={3.5} />

        {/* 5. Fresh Emerald Tangent Line + Δx Slope Triangle (#10B981) */}
        {config.layers.tangent && hasValidTangent && (
          <>
            <Polygon
              points={[
                [px, py],
                [px + stepDx, py],
                [px + stepDx, py + stepDy],
              ]}
              color="#10B981"
              fillOpacity={0.14}
              strokeOpacity={0.4}
              weight={1.1}
            />
            <Line.Segment
              point1={[px, py]}
              point2={[px + stepDx, py]}
              color="#10B981"
              style="dashed"
              weight={2.1}
            />
            <Line.Segment
              point1={[px + stepDx, py]}
              point2={[px + stepDx, py + stepDy]}
              color="#059669"
              weight={2.3}
            />
            <Line.ThroughPoints
              point1={[px, py]}
              point2={[px + 1, py + slope]}
              color="#10B981"
              weight={3.0}
            />
            <MafsText
              x={px + stepDx * 0.5}
              y={py}
              attach={stepDy >= 0 ? 's' : 'n'}
              attachDistance={14}
              color="#047857"
              size={11}
            >
              {`Δx=${stepDx}`}
            </MafsText>
            <MafsText
              x={px + stepDx}
              y={py + stepDy * 0.5}
              attach="e"
              attachDistance={10}
              color="#047857"
              size={11}
            >
              {`Δy=${stepDy.toFixed(2)}`}
            </MafsText>
          </>
        )}

        {/* 6. Movable Bounds a and b on X-Axis (#F59E0B) */}
        {hasIntegralHandles && (
          <>
            {aMovable.element}
            <MafsText x={boundA} y={0} attach="s" attachDistance={16} color="#B45309" size={13}>
              {`a=${boundA.toFixed(2)}`}
            </MafsText>
            {bMovable.element}
            <MafsText x={boundB} y={0} attach="n" attachDistance={16} color="#B45309" size={13}>
              {`b=${boundB.toFixed(2)}`}
            </MafsText>
          </>
        )}

        {/* 7. Movable Coral-Rose Point P(x0, f(x0)) (#F43F5E) */}
        {pMovable.element}
        <MafsText x={px} y={py} attach="nw" attachDistance={15} color="#BE123C" size={13}>
          P
        </MafsText>
      </Mafs>

      {/* Clean Daylight Challenge Bar + Duolingo 3D Green "Tekshirish" Button */}
      {challengeText && (
        <div
          style={{ overflow: 'visible' }}
          className="pointer-events-none absolute bottom-3.5 inset-x-3.5 z-10 flex items-center justify-center overflow-visible"
        >
          <div
            style={{ overflow: 'visible' }}
            className="pointer-events-auto max-w-full px-3.5 py-2 rounded-2xl bg-white/95 border border-[#E2E8F0] backdrop-blur-md shadow-[0_8px_28px_rgba(15,23,42,0.10)] flex items-center justify-between gap-3 text-xs sm:text-[13px] text-[#0F172A] overflow-visible"
          >
            <div
              style={{ overflow: 'visible' }}
              className="flex items-center gap-2.5 min-w-0 overflow-visible"
            >
              <span className="w-7 h-7 rounded-xl bg-[#FFF1F2] border border-[#FECDD3] flex items-center justify-center shrink-0">
                <Target className="w-4 h-4 text-[#F43F5E]" />
              </span>
              <InlineMathText
                text={challengeText}
                mathTone="green"
                className="leading-snug font-medium text-[#1E293B] overflow-visible"
              />
            </div>

            <button
              type="button"
              disabled={isChecking}
              onClick={onCheckChallenge}
              className="h-9 px-4 rounded-xl bg-[#22C55E] hover:bg-[#16A34A] border-b-[3px] border-[#15803D] active:border-b-0 active:translate-y-[2px] disabled:opacity-50 text-white font-extrabold text-xs tracking-wide inline-flex items-center gap-1.5 shrink-0 cursor-pointer transition-all shadow-[0_4px_14px_rgba(34,197,94,0.32)]"
            >
              <CheckCircle2 className="w-4 h-4" />
              <span>Tekshirish</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
