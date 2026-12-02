import React, {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  Coordinates,
  Line,
  Mafs,
  Plot,
  Polygon,
  Text as MafsText,
  useMovablePoint,
  useTransformContext,
  vec,
} from 'mafs';
import type { BoardConfig, BoardMode, MirvikMood, RiemannRect } from '../types/board';
import {
  computeIntegralAndPolygons,
  computeMidpointRiemann,
  type CompiledMathModel,
} from '../utils/mathEngine';
import { MiniMirvikPointer, type MirvikLookAt } from './MirvikMascot';

export interface LiveBoardCoordinatesRef {
  fn: string;
  mode: BoardMode;
  x: number;
  y: number;
  derivative: number;
  a: number;
  b: number;
  integral: number;
  isNearExtremum: boolean;
}

export interface MathBoardHandle {
  setInteractivePosition: (patch: { x?: number; a?: number; b?: number }) => void;
}

export interface MathBoardProps {
  config: BoardConfig;
  model: CompiledMathModel;
  autoTeachingActive?: boolean;
  autoTeachingTarget?: 'x' | 'b' | 'a';
  autoTeachingMood?: MirvikMood;
  /** Updated synchronously on every drag frame without triggering parent React re-renders */
  liveBoardRef?: React.MutableRefObject<LiveBoardCoordinatesRef>;
  /** Updated synchronously on every drag frame for 60 FPS Mirvik gaze tracking */
  lookAtRef?: React.MutableRefObject<MirvikLookAt>;
  onUserPointerInterrupt?: () => void;
  onStudentPointDrag?: (x: number, fx: number, dfx: number) => void;
}

const X_MIN = -5.2;
const X_MAX = 5.2;
const Y_MIN = -3.4;
const Y_MAX = 3.6;

function clampX(x: number): number {
  return Math.max(X_MIN + 0.25, Math.min(X_MAX - 0.25, x));
}

/**
 * Clean spacious Cartesian Grid (no dense sub-grid clutter!) isolated with `React.memo`.
 */
const MemoizedCartesianGrid = React.memo(() => <Coordinates.Cartesian subdivisions={false} />);
MemoizedCartesianGrid.displayName = 'MemoizedCartesianGrid';

/**
 * Primary Curve isolated with `React.memo` — NEVER recomputed while dragging points!
 */
const MemoizedFunctionCurves = React.memo<{
  expr: string;
  showDerivative: boolean;
  plotEvalAt: (x: number) => number;
  plotDerivAt: (x: number) => number;
}>(
  ({ showDerivative, plotEvalAt, plotDerivAt }) => (
    <>
      {showDerivative && (
        <Plot.OfX y={plotDerivAt} color="#7C3AED" style="dashed" weight={2.2} opacity={0.75} />
      )}
      <Plot.OfX y={plotEvalAt} color="#2563EB" weight={3.8} />
    </>
  ),
  (prev, next) => prev.expr === next.expr && prev.showDerivative === next.showDerivative
);
MemoizedFunctionCurves.displayName = 'MemoizedFunctionCurves';

/**
 * Single SVG `<path>` for all Riemann rectangles (1 DOM element, zero orange dots).
 */
const SinglePathRiemannBars: React.FC<{ rectangles: RiemannRect[] }> = ({ rectangles }) => {
  const { userTransform, viewTransform } = useTransformContext();
  const d = useMemo(() => {
    if (rectangles.length === 0) return '';
    const fullTransform = vec.matrixMult(viewTransform, userTransform);
    let path = '';
    for (let i = 0; i < rectangles.length; i++) {
      const pts = rectangles[i].points;
      const [p0x, p0y] = vec.transform(pts[0], fullTransform);
      const [p1x, p1y] = vec.transform(pts[1], fullTransform);
      const [p2x, p2y] = vec.transform(pts[2], fullTransform);
      const [p3x, p3y] = vec.transform(pts[3], fullTransform);
      path += `M${p0x.toFixed(1)},${p0y.toFixed(1)}L${p1x.toFixed(1)},${p1y.toFixed(1)}L${p2x.toFixed(1)},${p2y.toFixed(1)}L${p3x.toFixed(1)},${p3y.toFixed(1)}Z`;
    }
    return path;
  }, [rectangles, userTransform, viewTransform]);

  if (!d) return null;

  return (
    <path
      d={d}
      fill="#F59E0B"
      fillOpacity={0.22}
      stroke="#D97706"
      strokeOpacity={0.75}
      strokeWidth={1.2}
    />
  );
};

const LightweightIntegralArea: React.FC<{
  segments: Array<Array<[number, number]>>;
}> = ({ segments }) => {
  const { userTransform, viewTransform } = useTransformContext();

  if (segments.length === 0) return null;
  if (segments.length === 1) {
    return (
      <Polygon
        points={segments[0]}
        color="#F59E0B"
        fillOpacity={0.22}
        strokeOpacity={0.6}
        weight={1.5}
      />
    );
  }

  const fullTransform = vec.matrixMult(viewTransform, userTransform);
  let d = '';
  for (const seg of segments) {
    if (seg.length < 3) continue;
    for (let i = 0; i < seg.length; i++) {
      const [sx, sy] = vec.transform(seg[i], fullTransform);
      d += `${i === 0 ? 'M' : 'L'}${sx.toFixed(1)},${sy.toFixed(1)}`;
    }
    d += 'Z';
  }
  return (
    <path
      d={d}
      fill="#F59E0B"
      fillOpacity={0.22}
      stroke="#F59E0B"
      strokeOpacity={0.6}
      strokeWidth={1.5}
    />
  );
};

export const MathBoard = forwardRef<MathBoardHandle, MathBoardProps>(
  (
    {
      config,
      model,
      autoTeachingActive = false,
      autoTeachingTarget = 'x',
      autoTeachingMood = 'teacher',
      liveBoardRef,
      lookAtRef,
      onUserPointerInterrupt,
      onStudentPointDrag,
    },
    ref
  ) => {
    const stageRef = useRef<HTMLDivElement | null>(null);
    const pointerAnchorRef = useRef<HTMLDivElement | null>(null);
    const userPointerDownRef = useRef<boolean>(false);
    const [stageSize, setStageSize] = useState<{ w: number; h: number }>({ w: 960, h: 580 });

    // Single-concept visual focus:
    // - `integral`: ONLY curve + shaded area + single handle `b` (no P, no tangent, no Δx/Δy)
    // - `derivative`: ONLY curve + point `P` + clean short see-saw tangent bar (no infinite line, no Δx/Δy clutter)
    const isIntegralOnly = config.mode === 'integral';
    const isDerivativeOnly = config.mode === 'derivative';

    const showPointP = !isIntegralOnly;
    const showTangent = !isIntegralOnly && (isDerivativeOnly || config.layers.tangent);
    const showDerivativeCurve = !isIntegralOnly && config.layers.derivative;
    const showIntegralArea = !isDerivativeOnly && (isIntegralOnly || config.layers.integral);
    const showRiemannBars = !isDerivativeOnly && config.layers.riemann;
    const showBoundsAB = showIntegralArea || showRiemannBars;
    const showMovableA = showBoundsAB && !isIntegralOnly;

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
          const nw = Math.round(rect.width);
          const nh = Math.round(rect.height);
          setStageSize((prev) => (prev.w === nw && prev.h === nh ? prev : { w: nw, h: nh }));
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

    const aMovable = useMovablePoint([config.bounds[0], 0], {
      color: '#F59E0B',
      constrain: ([nx]) => [clampX(nx), 0],
    });

    const bMovable = useMovablePoint([config.bounds[1], 0], {
      color: '#F59E0B',
      constrain: ([nx]) => [clampX(nx), 0],
    });

    useImperativeHandle(
      ref,
      () => ({
        setInteractivePosition: (patch) => {
          if (typeof patch.x === 'number' && Number.isFinite(patch.x)) {
            const cx = clampX(patch.x);
            pMovable.setPoint([cx, safeCurveY(cx)]);
          }
          if (typeof patch.a === 'number' && Number.isFinite(patch.a)) {
            aMovable.setPoint([clampX(patch.a), 0]);
          }
          if (typeof patch.b === 'number' && Number.isFinite(patch.b)) {
            bMovable.setPoint([clampX(patch.b), 0]);
          }
        },
      }),
      // eslint-disable-next-line react-hooks/exhaustive-deps
      [model]
    );

    useEffect(() => {
      pMovable.setPoint([config.x, safeCurveY(config.x)]);
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [config.x, config.fn, model]);

    useEffect(() => {
      aMovable.setPoint([config.bounds[0], 0]);
      bMovable.setPoint([config.bounds[1], 0]);
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [config.bounds[0], config.bounds[1], config.fn]);

    // Student drag reflex on P (derivative mode)
    const lastDragXRef = useRef<number>(config.x);
    useEffect(() => {
      const nx = Number(pMovable.x.toFixed(3));
      if (Math.abs(nx - lastDragXRef.current) > 1e-3) {
        lastDragXRef.current = nx;
        if (showPointP && userPointerDownRef.current && !autoTeachingActive) {
          const ny = safeCurveY(nx);
          onStudentPointDrag?.(nx, ny, model.derivAt(nx));
        }
      }
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [pMovable.x, showPointP, autoTeachingActive, model]);

    // Student drag reflex on bound `b` (integral mode)
    const lastDragBRef = useRef<number>(config.bounds[1]);
    useEffect(() => {
      const nb = Number(bMovable.x.toFixed(3));
      if (Math.abs(nb - lastDragBRef.current) > 1e-3) {
        lastDragBRef.current = nb;
        if (isIntegralOnly && userPointerDownRef.current && !autoTeachingActive) {
          onStudentPointDrag?.(nb, 0, 0);
        }
      }
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [bMovable.x, isIntegralOnly, autoTeachingActive]);

    const px = pMovable.x;
    const rawPy = model.evalAt(px);
    const hasValidPoint = Number.isFinite(rawPy);
    const py = hasValidPoint ? rawPy : 0;
    const slope = showPointP ? model.derivAt(px) : 0;
    const hasValidTangent = showTangent && hasValidPoint && Number.isFinite(slope);
    const isNearExtremum = showPointP && Number.isFinite(slope) && Math.abs(slope) < 0.05;

    const boundA = isIntegralOnly ? config.bounds[0] : aMovable.x;
    const boundB = bMovable.x;

    const { integral, polygonSegments } = useMemo(
      () =>
        showBoundsAB
          ? computeIntegralAndPolygons(model.evalAt, boundA, boundB, 96)
          : { integral: 0, polygonSegments: [] },
      [boundA, boundB, showBoundsAB, model.evalAt]
    );

    const riemannData = useMemo(
      () =>
        showRiemannBars
          ? computeMidpointRiemann(model.evalAt, boundA, boundB, config.layers.riemannN)
          : { sum: 0, n: config.layers.riemannN, rectangles: [] },
      [boundA, boundB, showRiemannBars, config.layers.riemannN, model.evalAt]
    );

    if (liveBoardRef) {
      liveBoardRef.current = {
        fn: model.normalizedExpr,
        mode: config.mode,
        x: Number(px.toFixed(3)),
        y: Number(py.toFixed(3)),
        derivative: Number.isFinite(slope) ? Number(slope.toFixed(3)) : 0,
        a: Number(boundA.toFixed(3)),
        b: Number(boundB.toFixed(3)),
        integral: Number(integral.toFixed(3)),
        isNearExtremum,
      };
    }

    if (lookAtRef) {
      if (isIntegralOnly) {
        lookAtRef.current = { x: boundB, y: safeCurveY(boundB) * 0.5 };
      } else {
        lookAtRef.current = { x: px, y: py };
      }
    }

    useLayoutEffect(() => {
      if (!autoTeachingActive) return;
      const stageEl = stageRef.current;
      const anchorEl = pointerAnchorRef.current;
      if (!stageEl || !anchorEl) return;

      const stageRect = stageEl.getBoundingClientRect();
      const handles = stageEl.querySelectorAll('.mafs-movable-point');
      const targetEl = handles.length > 0 ? handles[handles.length - 1] : undefined;

      let leftPx = stageSize.w * 0.5;
      let topPx = stageSize.h * 0.5;

      if (targetEl && stageRect.width > 40) {
        const r = targetEl.getBoundingClientRect();
        leftPx = r.left + r.width * 0.5 - stageRect.left;
        topPx = r.top + r.height * 0.5 - stageRect.top;
      } else {
        const tx = autoTeachingTarget === 'b' ? boundB : px;
        const ty = autoTeachingTarget === 'x' && showPointP ? py : 0;
        leftPx = ((tx - (X_MIN - 0.22)) / (X_MAX - X_MIN + 0.44)) * stageSize.w;
        topPx = ((Y_MAX + 0.22 - ty) / (Y_MAX - Y_MIN + 0.44)) * stageSize.h;
      }

      const safeLeft = Math.max(18, Math.min(stageSize.w - 80, leftPx));
      const safeTop = Math.max(48, Math.min(stageSize.h - 48, topPx));
      anchorEl.style.transform = `translate3d(${safeLeft.toFixed(1)}px, ${safeTop.toFixed(1)}px, 0)`;
    }, [
      autoTeachingActive,
      autoTeachingTarget,
      boundB,
      px,
      py,
      showPointP,
      stageSize.h,
      stageSize.w,
    ]);

    // Clean short "see-saw" tangent bar centered on P (constant visual length ~2.8 units)
    const safeSlope = Number.isFinite(slope) ? slope : 0;
    const tangentHalfSpan = 1.35 / Math.hypot(1, safeSlope);
    const tanX1 = px - tangentHalfSpan;
    const tanY1 = py - safeSlope * tangentHalfSpan;
    const tanX2 = px + tangentHalfSpan;
    const tanY2 = py + safeSlope * tangentHalfSpan;

    return (
      <div
        ref={stageRef}
        onPointerDownCapture={() => {
          userPointerDownRef.current = true;
          onUserPointerInterrupt?.();
        }}
        style={{ touchAction: 'none' }}
        className="relative w-full h-full rounded-[24px] overflow-hidden border border-[#E2E8F0] bg-white shadow-[0_8px_30px_rgba(15,23,42,0.05)]"
      >
        {/* ONE Single Human-Friendly Status Pill at Top-Left (Zero Technical Noise!) */}
        <div className="pointer-events-none absolute top-3.5 left-3.5 z-10 flex items-center gap-2">
          {showPointP && showTangent && (
            <span
              className={`px-3.5 py-1.5 rounded-2xl border shadow-xs text-xs sm:text-[13px] font-extrabold transition-colors ${
                isNearExtremum
                  ? 'bg-[#DCFCE7] border-[#22C55E] text-[#15803D]'
                  : 'bg-white/95 border-[#E2E8F0] text-[#1E293B]'
              }`}
            >
              {isNearExtremum
                ? '✓ Cho‘qqi topildi! (Qiyalik = 0)'
                : `Qiyalik: ${safeSlope >= 0 ? '+' : ''}${safeSlope.toFixed(2)}`}
            </span>
          )}

          {showBoundsAB && (
            <span className="px-3.5 py-1.5 rounded-2xl bg-[#FFFBEB]/95 border border-[#FDE68A] shadow-xs text-xs sm:text-[13px] font-extrabold text-[#B45309]">
              Bo‘yalgan yuza: {integral.toFixed(2)}
            </span>
          )}
        </div>

        {/* Autonomous Mini Mirvik Pointer */}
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
          <MemoizedCartesianGrid />

          {/* 1. Integral Area + Optional Single-Path Riemann Bars */}
          {showIntegralArea && <LightweightIntegralArea segments={polygonSegments} />}
          {showRiemannBars && <SinglePathRiemannBars rectangles={riemannData.rectangles} />}

          {showBoundsAB && Number.isFinite(model.evalAt(boundB)) && (
            <Line.Segment
              point1={[boundB, 0]}
              point2={[boundB, safeCurveY(boundB)]}
              color="#D97706"
              style="dashed"
              weight={2.2}
            />
          )}

          {/* 2. Primary Smooth Function Curve */}
          <MemoizedFunctionCurves
            expr={model.normalizedExpr}
            showDerivative={showDerivativeCurve}
            plotEvalAt={model.plotEvalAt}
            plotDerivAt={model.plotDerivAt}
          />

          {/* 3. Clean Short See-Saw Tangent Bar on P (No infinite line or Δx/Δy clutter!) */}
          {hasValidTangent && (
            <Line.Segment
              point1={[tanX1, tanY1]}
              point2={[tanX2, tanY2]}
              color={isNearExtremum ? '#16A34A' : '#10B981'}
              weight={isNearExtremum ? 4.4 : 3.4}
            />
          )}

          {/* 4. Single Clear Movable Bound `b` in Integral Mode */}
          {showBoundsAB && (
            <>
              {showMovableA && aMovable.element}
              {bMovable.element}
              <MafsText x={boundB} y={0} attach="s" attachDistance={18} color="#B45309" size={13}>
                {`b = ${boundB.toFixed(2)}`}
              </MafsText>
            </>
          )}

          {/* 5. Single Clear Movable Point `P` in Derivative Mode */}
          {showPointP && (
            <>
              {pMovable.element}
              <MafsText x={px} y={py} attach="nw" attachDistance={15} color="#BE123C" size={14}>
                P
              </MafsText>
            </>
          )}
        </Mafs>
      </div>
    );
  }
);
MathBoard.displayName = 'MathBoard';
