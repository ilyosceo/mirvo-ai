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
import { CheckCircle2, Target } from 'lucide-react';
import type { BoardConfig, BoardMode, MirvikMood, RiemannRect } from '../types/board';
import {
  computeIntegralAndPolygons,
  computeMidpointRiemann,
  type CompiledMathModel,
} from '../utils/mathEngine';
import { InlineMathText, Latex } from './Latex';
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
  challengeText: string;
  isChecking?: boolean;
  autoTeachingActive?: boolean;
  autoTeachingTarget?: 'x' | 'b' | 'a';
  autoTeachingMood?: MirvikMood;
  /** Updated synchronously on every drag frame without triggering parent React re-renders */
  liveBoardRef?: React.MutableRefObject<LiveBoardCoordinatesRef>;
  /** Updated synchronously on every drag frame for 60 FPS Mirvik pupil tracking */
  lookAtRef?: React.MutableRefObject<MirvikLookAt>;
  onUserPointerInterrupt?: () => void;
  onStudentPointDrag?: (x: number, fx: number, dfx: number) => void;
  onCheckChallenge: () => void;
}

const X_MIN = -5.2;
const X_MAX = 5.2;
const Y_MIN = -3.4;
const Y_MAX = 3.6;

function clampX(x: number): number {
  return Math.max(X_MIN + 0.25, Math.min(X_MAX - 0.25, x));
}

/**
 * Static Cartesian Grid isolated with `React.memo` — never re-renders during drag.
 */
const MemoizedCartesianGrid = React.memo(() => <Coordinates.Cartesian subdivisions={2} />);
MemoizedCartesianGrid.displayName = 'MemoizedCartesianGrid';

/**
 * Function & Derivative Curves isolated with `React.memo`:
 * ONLY re-renders when `expr` or `showDerivative` changes — NEVER when `P`, `a`, or `b` moves!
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
        <Plot.OfX y={plotDerivAt} color="#7C3AED" style="dashed" weight={2.3} opacity={0.85} />
      )}
      <Plot.OfX y={plotEvalAt} color="#2563EB" weight={3.5} />
    </>
  ),
  (prev, next) => prev.expr === next.expr && prev.showDerivative === next.showDerivative
);
MemoizedFunctionCurves.displayName = 'MemoizedFunctionCurves';

/**
 * Renders ALL Riemann rectangles as ONE single SVG `<path>` element (zero orange dots, 1 DOM node instead of 50!).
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
      fillOpacity={0.26}
      stroke="#D97706"
      strokeOpacity={0.82}
      strokeWidth={1.25}
    />
  );
};

/**
 * Renders the Integral Shaded Area as a single `<Polygon>` (or single `<path>` if multi-segment).
 */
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
        strokeOpacity={0.65}
        weight={1.6}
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
      strokeOpacity={0.65}
      strokeWidth={1.6}
    />
  );
};

/**
 * Memoized Bottom Challenge Bar so KaTeX inside `challengeText` NEVER re-renders while dragging points.
 */
const MemoizedChallengeBar = React.memo<{
  challengeText: string;
  isChecking: boolean;
  onCheckChallenge: () => void;
}>(({ challengeText, isChecking, onCheckChallenge }) => {
  if (!challengeText) return null;
  return (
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
  );
});
MemoizedChallengeBar.displayName = 'MemoizedChallengeBar';

export const MathBoard = forwardRef<MathBoardHandle, MathBoardProps>(
  (
    {
      config,
      model,
      challengeText,
      isChecking = false,
      autoTeachingActive = false,
      autoTeachingTarget = 'x',
      autoTeachingMood = 'teacher',
      liveBoardRef,
      lookAtRef,
      onUserPointerInterrupt,
      onStudentPointDrag,
      onCheckChallenge,
    },
    ref
  ) => {
    const stageRef = useRef<HTMLDivElement | null>(null);
    const pointerAnchorRef = useRef<HTMLDivElement | null>(null);
    const userPointerDownRef = useRef<boolean>(false);
    const [stageSize, setStageSize] = useState<{ w: number; h: number }>({ w: 720, h: 460 });

    // Strict mode decluttering:
    // - `integral`: hide P, P(x,y), f'(x), and tangent completely; show only a, b, and Yuza
    // - `derivative`: hide a, b, and Yuza completely; show only P and tangent
    const isIntegralOnly = config.mode === 'integral';
    const isDerivativeOnly = config.mode === 'derivative';

    const showPointP = !isIntegralOnly;
    const showTangent = !isIntegralOnly && (isDerivativeOnly || config.layers.tangent);
    const showDerivativeCurve = !isIntegralOnly && config.layers.derivative;
    const showIntegralArea = !isDerivativeOnly && (isIntegralOnly || config.layers.integral);
    const showRiemannBars = !isDerivativeOnly && config.layers.riemann;
    const showBoundsAB = showIntegralArea || showRiemannBars;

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

    // Imperative handle so GSAP autonomous choreography moves Mafs points directly (0 App.tsx re-renders!)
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

    // Sync external config resets (e.g. LLM `board_update` or Dev panel) into Mafs handles
    useEffect(() => {
      const targetY = safeCurveY(config.x);
      pMovable.setPoint([config.x, targetY]);
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [config.x, config.fn, model]);

    useEffect(() => {
      aMovable.setPoint([config.bounds[0], 0]);
      bMovable.setPoint([config.bounds[1], 0]);
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [config.bounds[0], config.bounds[1], config.fn]);

    // Trigger 0ms student drag reflex ONLY when student is physically dragging P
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

    const px = pMovable.x;
    const rawPy = model.evalAt(px);
    const hasValidPoint = Number.isFinite(rawPy);
    const py = hasValidPoint ? rawPy : 0;
    const slope = showPointP ? model.derivAt(px) : 0;
    const hasValidTangent = showTangent && hasValidPoint && Number.isFinite(slope);
    const isNearExtremum = showPointP && Number.isFinite(slope) && Math.abs(slope) < 0.05;

    const boundA = aMovable.x;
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

    // Keep live refs updated synchronously on every frame — ZERO parent re-renders!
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

    // Sub-pixel GPU positioning for MiniMirvikPointer right beside active movable point
    useLayoutEffect(() => {
      if (!autoTeachingActive) return;
      const stageEl = stageRef.current;
      const anchorEl = pointerAnchorRef.current;
      if (!stageEl || !anchorEl) return;

      const stageRect = stageEl.getBoundingClientRect();
      const handles = stageEl.querySelectorAll('.mafs-movable-point');
      let targetEl: Element | undefined;

      if (showBoundsAB && showPointP && handles.length >= 3) {
        targetEl =
          autoTeachingTarget === 'a'
            ? handles[0]
            : autoTeachingTarget === 'b'
              ? handles[1]
              : handles[2];
      } else if (showBoundsAB && !showPointP && handles.length >= 2) {
        targetEl = autoTeachingTarget === 'a' ? handles[0] : handles[1];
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
        const ty = autoTeachingTarget === 'x' && showPointP ? py : 0;
        leftPx = ((tx - (X_MIN - 0.22)) / (X_MAX - X_MIN + 0.44)) * stageSize.w;
        topPx = ((Y_MAX + 0.22 - ty) / (Y_MAX - Y_MIN + 0.44)) * stageSize.h;
      }

      const safeLeft = Math.max(18, Math.min(stageSize.w - 140, leftPx));
      const safeTop = Math.max(46, Math.min(stageSize.h - 56, topPx));
      anchorEl.style.transform = `translate3d(${safeLeft.toFixed(1)}px, ${safeTop.toFixed(1)}px, 0)`;
    }, [
      autoTeachingActive,
      autoTeachingTarget,
      boundA,
      boundB,
      px,
      py,
      showBoundsAB,
      showPointP,
      stageSize.h,
      stageSize.w,
    ]);

    const safeSlope = Number.isFinite(slope) ? slope : 0;
    const stepDx = Math.abs(safeSlope) > 2.2 ? 0.5 : 1.0;
    const stepDy = safeSlope * stepDx;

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
        {/* Clean Mode-Filtered Top HUD (Memoized KaTeX formula + only relevant badges) */}
        <div className="pointer-events-none absolute top-3.5 inset-x-3.5 z-10 flex flex-wrap items-center justify-between gap-2">
          <div className="px-3.5 py-1.5 rounded-2xl bg-white/95 border border-[#DBEAFE] backdrop-blur-md shadow-[0_4px_14px_rgba(37,99,235,0.08)] overflow-visible">
            <Latex
              math={`f(x) = ${model.fnLatex}`}
              tone="cyan"
              className="text-xs sm:text-sm font-semibold"
            />
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {showPointP && (
              <span className="px-2.5 py-1 rounded-xl bg-[#FFF1F2]/95 border border-[#FECDD3] shadow-xs font-mono text-[11px] font-semibold text-[#BE123C]">
                P({px.toFixed(2)}, {hasValidPoint ? py.toFixed(2) : '—'})
              </span>
            )}
            {showPointP && showTangent && (
              <span
                className={`px-2.5 py-1 rounded-xl border shadow-xs font-mono text-[11px] font-semibold ${
                  isNearExtremum
                    ? 'bg-[#DCFCE7] border-[#22C55E] text-[#15803D]'
                    : 'bg-[#ECFDF5]/95 border-[#A7F3D0] text-[#047857]'
                }`}
              >
                f&apos;({px.toFixed(2)}) = {Number.isFinite(slope) ? slope.toFixed(2) : '—'}
              </span>
            )}
            {showBoundsAB && (
              <span className="px-2.5 py-1 rounded-xl bg-[#FFFBEB]/95 border border-[#FDE68A] shadow-xs font-mono text-[11px] font-semibold text-[#B45309]">
                Yuza [{boundA.toFixed(2)}, {boundB.toFixed(2)}] = {integral.toFixed(2)}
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
          <MemoizedCartesianGrid />

          {/* 1. Lightweight Single-Element Integral Shaded Area */}
          {showIntegralArea && <LightweightIntegralArea segments={polygonSegments} />}

          {/* 2. Single-Path Riemann Sum Bars (1 SVG <path> element, ZERO orange dots!) */}
          {showRiemannBars && <SinglePathRiemannBars rectangles={riemannData.rectangles} />}

          {/* Dashed Boundary Drop Lines at a and b */}
          {showBoundsAB && (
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

          {/* 3 & 4. Memoized Static Function & Derivative Curves (NEVER re-sampled during drag!) */}
          <MemoizedFunctionCurves
            expr={model.normalizedExpr}
            showDerivative={showDerivativeCurve}
            plotEvalAt={model.plotEvalAt}
            plotDerivAt={model.plotDerivAt}
          />

          {/* 5. Fresh Emerald Tangent Line + Δx Slope Triangle (#10B981) — ONLY when relevant */}
          {hasValidTangent && (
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
                point2={[px + 1, py + safeSlope]}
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

          {/* 6. Movable Bounds a and b on X-Axis (#F59E0B) — Hidden in `derivative` mode */}
          {showBoundsAB && (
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

          {/* 7. Movable Coral-Rose Point P (#F43F5E) — Hidden in `integral` mode */}
          {showPointP && (
            <>
              {pMovable.element}
              <MafsText x={px} y={py} attach="nw" attachDistance={15} color="#BE123C" size={13}>
                P
              </MafsText>
            </>
          )}
        </Mafs>

        {/* Memoized Daylight Challenge Bar + "Tekshirish" Button */}
        <MemoizedChallengeBar
          challengeText={challengeText}
          isChecking={isChecking}
          onCheckChallenge={onCheckChallenge}
        />
      </div>
    );
  }
);
MathBoard.displayName = 'MathBoard';
