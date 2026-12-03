import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Circle,
  Coordinates,
  Line,
  Mafs,
  Plot,
  Point,
  Polygon,
  Text as MafsText,
  Vector,
  useMovablePoint,
  useTransformContext,
  vec,
} from 'mafs';
import {
  DEFAULT_SESSION_METRICS,
  type MirvikMood,
  type RiemannRect,
  type SessionBoardMetrics,
  type StreamDrawEvent,
} from '../types/board';
import {
  compileMathExpression,
  computeIntegralAndPolygons,
  computeMidpointRiemann,
  findPairIntersections,
} from '../utils/mathEngine';
import { InlineMathText, Latex } from './Latex';
import {
  FlyingMirvikArtist,
  type FlyingMirvikArtistHandle,
  type MirvikLookAt,
} from './MirvikMascot';

export interface GenerativeMathBoardProps {
  sessionId: string;
  draws: StreamDrawEvent[];
  /** True while session is actively streaming from `/api/chat`; false for historical restored blocks */
  animateNewDraws?: boolean;
  artistMood?: MirvikMood;
  initialMetrics?: Partial<SessionBoardMetrics>;
  /** Updated synchronously at 60 FPS on every drag frame (zero parent React re-renders!) */
  metricsRef?: React.MutableRefObject<SessionBoardMetrics>;
  lookAtRef?: React.MutableRefObject<MirvikLookAt>;
  onMetricsCommit?: (metrics: SessionBoardMetrics) => void;
  onStudentPointDrag?: (v1: number, v2: number, v3: number) => void;
  onAllDrawsRevealed?: () => void;
}

interface ViewBounds {
  xMin: number;
  xMax: number;
  yMin: number;
  yMax: number;
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function numParam(v: unknown, fallback: number): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

function snapStep(v: number, step = 0.5, tol = 0.07): number {
  const snapped = Math.round(v / step) * step;
  return Math.abs(v - snapped) <= tol ? Number(snapped.toFixed(2)) : Number(v.toFixed(2));
}

const SPECIAL_ANGLES = [
  -180, -150, -135, -120, -90, -60, -45, -30, 0, 30, 45, 60, 90, 120, 135, 150, 180,
];

function snapAngle(deg: number): number {
  for (const sp of SPECIAL_ANGLES) {
    if (Math.abs(deg - sp) <= 2.5) return sp;
  }
  return Math.round(deg);
}

const MemoizedGrid = React.memo<{ ySubdivisions: boolean }>(({ ySubdivisions }) => (
  <Coordinates.Cartesian
    subdivisions={false}
    yAxis={ySubdivisions ? undefined : { lines: false, labels: () => '' }}
  />
));
MemoizedGrid.displayName = 'MemoizedGrid';

/**
 * Memoized Curve Primitive (`"curve"`) — never recomputes when points are dragged!
 */
const CurvePrimitive = React.memo<{
  fnExpr: string;
  color: string;
  dashed: boolean;
}>(
  ({ fnExpr, color, dashed }) => {
    const compiled = useMemo(() => compileMathExpression(fnExpr), [fnExpr]);
    return (
      <Plot.OfX
        y={compiled.plotEvalAt}
        color={color}
        style={dashed ? 'dashed' : 'solid'}
        weight={3.8}
      />
    );
  },
  (a, b) => a.fnExpr === b.fnExpr && a.color === b.color && a.dashed === b.dashed
);
CurvePrimitive.displayName = 'CurvePrimitive';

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
      fillOpacity={0.2}
      stroke="#D97706"
      strokeOpacity={0.7}
      strokeWidth={1.2}
    />
  );
};

/* ============================================================================
   ISOLATED STATEFUL PRIMITIVE COMPONENTS (100% React-Hook-Safe under streaming!)
   ============================================================================ */

const MovablePointPrimitive: React.FC<{
  params: Record<string, unknown>;
  fallbackCurveFn: string | null;
  hasTangent: boolean;
  onUpdate: (patch: Partial<SessionBoardMetrics>, lookAt: MirvikLookAt) => void;
}> = ({ params, fallbackCurveFn, hasTangent, onUpdate }) => {
  const constrainMode = String(params.constrain || '').toLowerCase();
  const isCircle = constrainMode === 'circle';
  const isXAxis = constrainMode === 'x_axis';
  const isFree = constrainMode === 'free';
  const curveExpr =
    typeof params.fn === 'string' && params.fn.trim()
      ? params.fn.trim()
      : !isCircle && !isXAxis && !isFree
        ? fallbackCurveFn
        : null;

  const compiled = useMemo(
    () => (curveExpr ? compileMathExpression(curveExpr) : null),
    [curveExpr]
  );

  const radius = clamp(numParam(params.radius, 2.0), 0.8, 3.0);
  const startDeg = numParam(params.deg, 45);
  const startX = clamp(numParam(params.x, 1.2), -5.5, 5.5);
  const startY = compiled
    ? clamp(compiled.evalAt(startX) || 0, -40, 40)
    : isXAxis
      ? 0
      : numParam(params.y, 1.0);

  const initPt: [number, number] = isCircle
    ? [
        radius * Math.cos((startDeg * Math.PI) / 180),
        radius * Math.sin((startDeg * Math.PI) / 180),
      ]
    : [startX, startY];

  const color =
    typeof params.color === 'string' && params.color.startsWith('#') ? params.color : '#F43F5E';
  const label = typeof params.label === 'string' && params.label.trim() ? params.label.trim() : 'P';

  const movable = useMovablePoint(initPt, {
    color,
    constrain: ([nx, ny]) => {
      if (isCircle) {
        if (Math.hypot(nx, ny) < 1e-4) return [radius, 0];
        const rawDeg = (Math.atan2(ny, nx) * 180) / Math.PI;
        const snapped = snapAngle(rawDeg);
        const rad = (snapped * Math.PI) / 180;
        return [radius * Math.cos(rad), radius * Math.sin(rad)];
      }
      if (isXAxis) {
        return [snapStep(clamp(nx, -6.5, 7.5), 0.5, 0.08), 0];
      }
      if (compiled) {
        const cx = clamp(nx, -5.0, 5.0);
        const cy = compiled.evalAt(cx);
        return [cx, Number.isFinite(cy) ? clamp(cy, -40, 40) : 0];
      }
      return [snapStep(clamp(nx, -5.5, 5.5), 0.5, 0.08), snapStep(clamp(ny, -3.5, 3.5), 0.5, 0.08)];
    },
  });

  const px = movable.x;
  const py = movable.y;
  const slope = compiled ? compiled.derivAt(px) : 0;

  useEffect(() => {
    if (isCircle) {
      const rawRad = Math.atan2(py, px);
      const normRad = rawRad < 0 ? rawRad + 2 * Math.PI : rawRad;
      const deg = Math.round((normRad * 180) / Math.PI) % 360;
      onUpdate(
        {
          x: Number((px / radius).toFixed(3)),
          y: Number((py / radius).toFixed(3)),
          angle_deg: deg,
        },
        { x: px, y: py }
      );
    } else {
      onUpdate(
        {
          x: Number(px.toFixed(3)),
          y: Number(py.toFixed(3)),
          number: Number(px.toFixed(3)),
          slope: Number.isFinite(slope) ? Number(slope.toFixed(3)) : 0,
        },
        { x: px, y: py }
      );
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [px, py, slope, isCircle, radius]);

  // Optional Unit-Circle visuals when `constrain === "circle"`
  if (isCircle) {
    return (
      <>
        <Circle center={[0, 0]} radius={radius} color="#64748B" fillOpacity={0.04} weight={2.3} />
        <Line.Segment point1={[0, 0]} point2={[px, 0]} color="#2563EB" weight={4.0} />
        <Line.Segment point1={[px, 0]} point2={[px, py]} color="#EF4444" weight={4.0} />
        <Line.Segment point1={[0, 0]} point2={[px, py]} color="#0F172A" weight={2.4} />
        {Math.abs(px) > 0.3 && (
          <MafsText x={px * 0.5} y={0} attach="s" attachDistance={15} color="#1D4ED8" size={12}>
            cos θ
          </MafsText>
        )}
        {Math.abs(py) > 0.3 && (
          <MafsText x={px} y={py * 0.5} attach="e" attachDistance={16} color="#DC2626" size={12}>
            sin θ
          </MafsText>
        )}
        {movable.element}
      </>
    );
  }

  const safeSlope = Number.isFinite(slope) ? slope : 0;
  const nearZeroSlope = Math.abs(safeSlope) < 0.06;
  const halfSpan = 1.35 / Math.hypot(1, safeSlope);

  return (
    <>
      {hasTangent && compiled && (
        <Line.Segment
          point1={[px - halfSpan, py - safeSlope * halfSpan]}
          point2={[px + halfSpan, py + safeSlope * halfSpan]}
          color={nearZeroSlope ? '#16A34A' : '#10B981'}
          weight={nearZeroSlope ? 4.4 : 3.4}
        />
      )}
      {movable.element}
      <MafsText x={px} y={py} attach="nw" attachDistance={15} color="#BE123C" size={13}>
        {label}
      </MafsText>
    </>
  );
};

const AreaPrimitive: React.FC<{
  params: Record<string, unknown>;
  fallbackCurveFn: string | null;
  onUpdate: (patch: Partial<SessionBoardMetrics>, lookAt: MirvikLookAt) => void;
}> = ({ params, fallbackCurveFn, onUpdate }) => {
  const fnExpr =
    typeof params.fn === 'string' && params.fn.trim()
      ? params.fn.trim()
      : fallbackCurveFn || 'sin(x)';
  const compiled = useMemo(() => compileMathExpression(fnExpr), [fnExpr]);

  const initA = clamp(numParam(params.a, 0), -5.0, 5.0);
  const initB = clamp(numParam(params.b, 2.0), -5.0, 5.0);
  const showRiemann = Boolean(params.riemann);

  const bMovable = useMovablePoint([initB, 0], {
    color: '#F59E0B',
    constrain: ([nx]) => [snapStep(clamp(nx, -5.0, 5.0), 0.5, 0.06), 0],
  });

  const boundB = bMovable.x;
  const { integral, polygonSegments } = useMemo(
    () => computeIntegralAndPolygons(compiled.evalAt, initA, boundB, 96),
    [compiled.evalAt, initA, boundB]
  );

  const riemann = useMemo(
    () =>
      showRiemann
        ? computeMidpointRiemann(compiled.evalAt, initA, boundB, 16)
        : { sum: 0, n: 16, rectangles: [] },
    [compiled.evalAt, initA, boundB, showRiemann]
  );

  useEffect(() => {
    onUpdate(
      {
        x: Number(boundB.toFixed(3)),
        area: Number(integral.toFixed(3)),
      },
      { x: boundB, y: (compiled.evalAt(boundB) || 0) * 0.5 }
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [boundB, integral]);

  const yb = compiled.evalAt(boundB);

  return (
    <>
      {polygonSegments.map((seg, i) => (
        <Polygon
          key={i}
          points={seg}
          color="#F59E0B"
          fillOpacity={0.22}
          strokeOpacity={0.6}
          weight={1.5}
        />
      ))}
      {showRiemann && <SinglePathRiemannBars rectangles={riemann.rectangles} />}
      {Number.isFinite(yb) && (
        <Line.Segment
          point1={[boundB, 0]}
          point2={[boundB, clamp(yb, -40, 40)]}
          color="#D97706"
          style="dashed"
          weight={2.2}
        />
      )}
      {bMovable.element}
      <MafsText x={boundB} y={0} attach="s" attachDistance={18} color="#B45309" size={13}>
        {`b = ${boundB.toFixed(2)}`}
      </MafsText>
    </>
  );
};

const NumberLinePrimitive: React.FC<{
  params: Record<string, unknown>;
  onUpdate: (patch: Partial<SessionBoardMetrics>, lookAt: MirvikLookAt) => void;
}> = ({ params, onUpdate }) => {
  const minVal = Math.floor(clamp(numParam(params.min, -7), -15, 0));
  const maxVal = Math.ceil(clamp(numParam(params.max, 9), 2, 20));
  const startVal = clamp(numParam(params.start, 0), minVal, maxVal);
  const rawJumps = Array.isArray(params.jumps) ? params.jumps : [];
  const jumps = rawJumps.map((j) => Number(j)).filter((n) => Number.isFinite(n) && Math.abs(n) > 0);
  const initHandle = clamp(numParam(params.handle_x, startVal), minVal, maxVal);

  const handle = useMovablePoint([initHandle, 0], {
    color: '#2563EB',
    constrain: ([nx]) => [snapStep(clamp(nx, minVal, maxVal), 0.5, 0.12), 0],
  });

  useEffect(() => {
    onUpdate(
      {
        number: Number(handle.x.toFixed(2)),
        x: Number(handle.x.toFixed(2)),
      },
      { x: handle.x * 0.5, y: 0 }
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [handle.x]);

  // Precompute stacked jump vectors above the number line so positive and negative steps are crystal clear!
  const jumpSegments = useMemo(() => {
    const list: Array<{
      from: number;
      to: number;
      delta: number;
      yLevel: number;
      color: string;
    }> = [];
    let cur = startVal;
    jumps.slice(0, 5).forEach((delta, idx) => {
      const next = clamp(cur + delta, minVal - 1, maxVal + 1);
      list.push({
        from: cur,
        to: next,
        delta,
        yLevel: 0.65 + idx * 0.58,
        color: delta >= 0 ? '#2563EB' : '#EF4444',
      });
      cur = next;
    });
    return list;
  }, [jumps, maxVal, minVal, startVal]);

  const ticks: number[] = [];
  const step = maxVal - minVal > 18 ? 2 : 1;
  for (let t = minVal; t <= maxVal; t += step) {
    ticks.push(t);
  }

  return (
    <>
      {/* Bold Number Line Axis */}
      <Line.Segment point1={[minVal - 0.5, 0]} point2={[maxVal + 0.5, 0]} color="#0F172A" weight={3} />

      {ticks.map((t) => (
        <React.Fragment key={t}>
          <Line.Segment point1={[t, -0.14]} point2={[t, 0.14]} color="#334155" weight={2} />
          <MafsText x={t} y={-0.18} attach="s" attachDistance={12} color="#334155" size={12}>
            {String(t)}
          </MafsText>
        </React.Fragment>
      ))}

      {/* Stacked Jump Arrows (`+5` right in blue, `-3` left in coral!) */}
      {jumpSegments.map((seg, idx) => (
        <React.Fragment key={idx}>
          <Line.Segment
            point1={[seg.from, 0]}
            point2={[seg.from, seg.yLevel]}
            color={seg.color}
            style="dashed"
            weight={1.5}
          />
          <Vector
            tail={[seg.from, seg.yLevel]}
            tip={[seg.to, seg.yLevel]}
            color={seg.color}
            weight={3.6}
          />
          <Line.Segment
            point1={[seg.to, seg.yLevel]}
            point2={[seg.to, 0]}
            color={seg.color}
            style="dashed"
            weight={1.5}
          />
          <MafsText
            x={(seg.from + seg.to) * 0.5}
            y={seg.yLevel}
            attach="n"
            attachDistance={13}
            color={seg.color}
            size={13}
          >
            {seg.delta >= 0 ? `+${seg.delta}` : `${seg.delta}`}
          </MafsText>
        </React.Fragment>
      ))}

      {/* Student Movable Marker `M` */}
      {handle.element}
      <MafsText x={handle.x} y={0} attach="s" attachDistance={28} color="#1D4ED8" size={13}>
        {`M = ${handle.x}`}
      </MafsText>
    </>
  );
};

const TrianglePrimitive: React.FC<{
  params: Record<string, unknown>;
  onUpdate: (patch: Partial<SessionBoardMetrics>, lookAt: MirvikLookAt) => void;
}> = ({ params, onUpdate }) => {
  const initA = clamp(numParam(params.a, 3), 1, 6.2);
  const initB = clamp(numParam(params.b, 4), 1, 5.0);
  const showRightAngle = params.show_right_angle !== false;

  const aPt = useMovablePoint([initA, 0], {
    color: '#2563EB',
    constrain: ([nx]) => [snapStep(clamp(nx, 1, 6.2), 0.5, 0.08), 0],
  });

  const bPt = useMovablePoint([0, initB], {
    color: '#7C3AED',
    constrain: ([, ny]) => [0, snapStep(clamp(ny, 1, 5.0), 0.5, 0.08)],
  });

  const legA = Number(aPt.x.toFixed(2));
  const legB = Number(bPt.y.toFixed(2));
  const hypC = Math.hypot(legA, legB);

  useEffect(() => {
    onUpdate(
      {
        leg_a: legA,
        leg_b: legB,
        hypotenuse: Number(hypC.toFixed(3)),
      },
      { x: legA * 0.4, y: legB * 0.4 }
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [legA, legB, hypC]);

  const sq = Math.min(0.36, legA * 0.25, legB * 0.25);

  return (
    <>
      {showRightAngle && (
        <Polygon
          points={[
            [0, 0],
            [sq, 0],
            [sq, sq],
            [0, sq],
          ]}
          color="#64748B"
          fillOpacity={0.18}
          weight={1.6}
        />
      )}
      <Polygon
        points={[
          [0, 0],
          [legA, 0],
          [0, legB],
        ]}
        color="#2563EB"
        fillOpacity={0.12}
        strokeOpacity={0}
      />
      <Line.Segment point1={[0, 0]} point2={[legA, 0]} color="#2563EB" weight={4.0} />
      <Line.Segment point1={[0, 0]} point2={[0, legB]} color="#7C3AED" weight={4.0} />
      <Line.Segment point1={[legA, 0]} point2={[0, legB]} color="#10B981" weight={4.2} />

      <MafsText x={legA * 0.5} y={0} attach="s" attachDistance={18} color="#1D4ED8" size={13}>
        {`a = ${legA.toFixed(1)}`}
      </MafsText>
      <MafsText x={0} y={legB * 0.5} attach="w" attachDistance={18} color="#6D28D9" size={13}>
        {`b = ${legB.toFixed(1)}`}
      </MafsText>
      <MafsText
        x={legA * 0.5}
        y={legB * 0.5}
        attach="ne"
        attachDistance={16}
        color="#047857"
        size={13}
      >
        {`c = ${hypC.toFixed(2)}`}
      </MafsText>

      {aPt.element}
      {bPt.element}
    </>
  );
};

const VectorPrimitive: React.FC<{
  id: string;
  params: Record<string, unknown>;
  onTipChange: (id: string, tip: [number, number]) => void;
}> = ({ id, params, onTipChange }) => {
  const rawTail = Array.isArray(params.tail) ? params.tail : [0, 0];
  const rawTip = Array.isArray(params.tip) ? params.tip : [2, 1.5];
  const tail: [number, number] = [numParam(rawTail[0], 0), numParam(rawTail[1], 0)];
  const initTip: [number, number] = [
    clamp(numParam(rawTip[0], 2), -5, 5),
    clamp(numParam(rawTip[1], 1.5), -3.5, 3.5),
  ];
  const color =
    typeof params.color === 'string' && params.color.startsWith('#') ? params.color : '#2563EB';
  const label = typeof params.label === 'string' ? params.label : '';
  const isMovable = params.movable !== false;

  const tipPoint = useMovablePoint(initTip, {
    color,
    constrain: ([nx, ny]) => [
      snapStep(clamp(nx, -5, 5), 0.5, 0.08),
      snapStep(clamp(ny, -3.5, 3.5), 0.5, 0.08),
    ],
  });

  const activeTip: [number, number] = isMovable ? [tipPoint.x, tipPoint.y] : initTip;

  useEffect(() => {
    onTipChange(id, [
      Number((activeTip[0] - tail[0]).toFixed(2)),
      Number((activeTip[1] - tail[1]).toFixed(2)),
    ]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTip[0], activeTip[1], id]);

  return (
    <>
      <Vector tail={tail} tip={activeTip} color={color} weight={3.6} />
      {label && (
        <MafsText
          x={activeTip[0]}
          y={activeTip[1]}
          attach="ne"
          attachDistance={14}
          color={color}
          size={13}
        >
          {label}
        </MafsText>
      )}
      {isMovable && tipPoint.element}
    </>
  );
};

/* ============================================================================
   MAIN PROGRESSIVE COMPOSABLE BOARD (`MathBoard`)
   ============================================================================ */
export const MathBoard: React.FC<GenerativeMathBoardProps> = ({
  draws,
  animateNewDraws = false,
  artistMood = 'teacher',
  initialMetrics,
  metricsRef,
  lookAtRef,
  onMetricsCommit,
  onStudentPointDrag,
  onAllDrawsRevealed,
}) => {
  const stageRef = useRef<HTMLDivElement | null>(null);
  const artistRef = useRef<FlyingMirvikArtistHandle | null>(null);
  const userPointerDownRef = useRef<boolean>(false);
  const [stageSize, setStageSize] = useState<{ w: number; h: number }>({ w: 900, h: 430 });

  // Progressive reveal set: historical sessions show all `draws` immediately; live streaming sessions reveal step-by-step as Mirvik flies & draws!
  const [revealedIds, setRevealedIds] = useState<string[]>(() =>
    animateNewDraws ? [] : draws.map((d) => d.id)
  );
  const queuedIdsRef = useRef<Set<string>>(
    new Set(animateNewDraws ? [] : draws.map((d) => d.id))
  );
  const drawQueueRef = useRef<StreamDrawEvent[]>([]);
  const isAnimatingQueueRef = useRef<boolean>(false);

  const localMetricsRef = useRef<SessionBoardMetrics>({
    ...DEFAULT_SESSION_METRICS,
    ...initialMetrics,
  });
  const [liveBadgeState, setLiveBadgeState] = useState<SessionBoardMetrics>(() => ({
    ...DEFAULT_SESSION_METRICS,
    ...initialMetrics,
  }));
  const vecMapRef = useRef<Record<string, [number, number]>>({});
  const [resultantSum, setResultantSum] = useState<[number, number] | null>(null);

  // Sync ref external handle immediately
  if (metricsRef) {
    metricsRef.current = localMetricsRef.current;
  }

  // Determine smart ViewBox based on drawn primitives
  const viewBounds: ViewBounds = useMemo(() => {
    const hasTriangle = draws.some((d) => d.primitive === 'triangle');
    const nlDraw = draws.find((d) => d.primitive === 'number_line');
    const has2dShapes = draws.some((d) =>
      ['curve', 'triangle', 'area', 'tangent'].includes(d.primitive)
    );

    if (hasTriangle) {
      return { xMin: -1.2, xMax: 7.2, yMin: -1.1, yMax: 5.7 };
    }
    if (nlDraw && !has2dShapes) {
      const minV = clamp(numParam(nlDraw.params.min, -7), -15, -2);
      const maxV = clamp(numParam(nlDraw.params.max, 9), 4, 20);
      return { xMin: minV - 1, xMax: maxV + 1, yMin: -1.3, yMax: 2.9 };
    }
    return { xMin: -5.4, xMax: 5.4, yMin: -3.5, yMax: 3.7 };
  }, [draws]);

  const worldToPixel = useCallback(
    (wx: number, wy: number): [number, number] => {
      const { xMin, xMax, yMin, yMax } = viewBounds;
      const px = ((wx - xMin) / (xMax - xMin)) * stageSize.w;
      const py = ((yMax - wy) / (yMax - yMin)) * stageSize.h;
      return [
        clamp(px, 32, Math.max(64, stageSize.w - 90)),
        clamp(py, 54, Math.max(70, stageSize.h - 46)),
      ];
    },
    [stageSize.h, stageSize.w, viewBounds]
  );

  // Enqueue newly arrived `draws` for live Flying Mirvik drawing animation!
  useEffect(() => {
    if (!animateNewDraws) {
      setRevealedIds(draws.map((d) => d.id));
      return;
    }

    let added = false;
    for (const d of draws) {
      if (!queuedIdsRef.current.has(d.id)) {
        queuedIdsRef.current.add(d.id);
        drawQueueRef.current.push(d);
        added = true;
      }
    }

    if (!added || isAnimatingQueueRef.current) return;

    const runQueue = async () => {
      isAnimatingQueueRef.current = true;
      while (drawQueueRef.current.length > 0) {
        const nextDraw = drawQueueRef.current.shift()!;
        const [tx, ty] = worldToPixel(nextDraw.focus[0], nextDraw.focus[1]);
        if (artistRef.current) {
          await artistRef.current.flyAndDraw(tx, ty, nextDraw.narration);
        }
        setRevealedIds((prev) => (prev.includes(nextDraw.id) ? prev : [...prev, nextDraw.id]));
      }
      artistRef.current?.stepAside(Math.max(40, stageSize.w - 72), 20);
      isAnimatingQueueRef.current = false;
      onAllDrawsRevealed?.();
    };

    void runQueue();
  }, [animateNewDraws, draws, onAllDrawsRevealed, stageSize.w, worldToPixel]);

  useEffect(() => {
    const handlePointerUp = () => {
      if (userPointerDownRef.current) {
        userPointerDownRef.current = false;
        onMetricsCommit?.({ ...localMetricsRef.current });
      }
    };
    window.addEventListener('pointerup', handlePointerUp, { passive: true });
    window.addEventListener('pointercancel', handlePointerUp, { passive: true });
    return () => {
      window.removeEventListener('pointerup', handlePointerUp);
      window.removeEventListener('pointercancel', handlePointerUp);
    };
  }, [onMetricsCommit]);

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

  const handleMetricPatch = useCallback(
    (patch: Partial<SessionBoardMetrics>, lookAt: MirvikLookAt) => {
      const merged: SessionBoardMetrics = {
        ...localMetricsRef.current,
        ...patch,
      };
      localMetricsRef.current = merged;
      if (metricsRef) {
        metricsRef.current = merged;
      }
      if (lookAtRef) {
        lookAtRef.current = lookAt;
      }
      setLiveBadgeState(merged);
      if (userPointerDownRef.current) {
        onStudentPointDrag?.(merged.x, merged.y, merged.slope);
      }
    },
    [lookAtRef, metricsRef, onStudentPointDrag]
  );

  const handleVectorTipChange = useCallback(
    (id: string, delta: [number, number]) => {
      vecMapRef.current[id] = delta;
      const entries = Object.values(vecMapRef.current);
      const sx = Number(entries.reduce((acc, v) => acc + v[0], 0).toFixed(2));
      const sy = Number(entries.reduce((acc, v) => acc + v[1], 0).toFixed(2));
      if (entries.length >= 2) {
        setResultantSum([sx, sy]);
      }
      handleMetricPatch({ vec_sum_x: sx, vec_sum_y: sy }, { x: sx * 0.6, y: sy * 0.6 });
    },
    [handleMetricPatch]
  );

  const visibleDraws = useMemo(
    () => draws.filter((d) => revealedIds.includes(d.id)),
    [draws, revealedIds]
  );

  const curveDraws = useMemo(
    () => visibleDraws.filter((d) => d.primitive === 'curve'),
    [visibleDraws]
  );
  const noteCards = useMemo(
    () => visibleDraws.filter((d) => d.primitive === 'note_card'),
    [visibleDraws]
  );
  const hasTangent = useMemo(
    () => visibleDraws.some((d) => d.primitive === 'tangent'),
    [visibleDraws]
  );
  const hasArea = useMemo(() => visibleDraws.some((d) => d.primitive === 'area'), [visibleDraws]);
  const hasNumberLine = useMemo(
    () => visibleDraws.some((d) => d.primitive === 'number_line'),
    [visibleDraws]
  );
  const hasTriangle = useMemo(
    () => visibleDraws.some((d) => d.primitive === 'triangle'),
    [visibleDraws]
  );
  const hasCirclePoint = useMemo(
    () =>
      visibleDraws.some(
        (d) =>
          d.primitive === 'movable_point' &&
          String(d.params.constrain || '').toLowerCase() === 'circle'
      ),
    [visibleDraws]
  );

  const primaryCurveFn = useMemo(() => {
    const first = curveDraws[0];
    return first && typeof first.params.fn === 'string' ? first.params.fn : null;
  }, [curveDraws]);

  // Automatic curve intersections if 2+ curves are drawn
  const curveIntersections = useMemo(() => {
    if (curveDraws.length < 2) return [];
    const models = curveDraws.map((c) => compileMathExpression(String(c.params.fn || '0')));
    const pts: Array<[number, number]> = [];
    for (let i = 0; i < models.length; i++) {
      for (let j = i + 1; j < models.length; j++) {
        const found = findPairIntersections(models[i].evalAt, models[j].evalAt, -5, 5, 3.5);
        pts.push(...found);
      }
    }
    return pts.slice(0, 6);
  }, [curveDraws]);

  const isPureNumberLine =
    hasNumberLine &&
    curveDraws.length === 0 &&
    !hasTriangle &&
    !visibleDraws.some((d) => d.primitive === 'vector');

  const hasExplicitMovablePoint = useMemo(
    () => visibleDraws.some((d) => d.primitive === 'movable_point'),
    [visibleDraws]
  );
  const needsAutoCurveExplorer =
    curveDraws.length > 0 &&
    !hasExplicitMovablePoint &&
    !hasArea &&
    !hasNumberLine &&
    !hasTriangle;

  return (
    <div className="flex flex-col gap-2.5 w-full">
      {/* Interactive Mafs Canvas */}
      <div
        ref={stageRef}
        onPointerDownCapture={() => {
          userPointerDownRef.current = true;
        }}
        style={{ touchAction: 'none' }}
        className={`relative w-full ${
          isPureNumberLine ? 'h-[260px] sm:h-[290px]' : 'h-[360px] sm:h-[430px]'
        } rounded-[22px] overflow-hidden border border-[#E2E8F0] bg-white shadow-[0_6px_24px_rgba(15,23,42,0.04)]`}
      >
        {/* Top-Left Live Interactive Telemetry Pill */}
        <div className="pointer-events-none absolute top-3 left-3 z-10 flex flex-wrap items-center gap-1.5 max-w-[85%]">
          {curveDraws.map((c, idx) => {
            const expr = String(c.params.fn || 'x');
            const col =
              typeof c.params.color === 'string' && c.params.color.startsWith('#')
                ? c.params.color
                : idx === 0
                  ? '#2563EB'
                  : '#EA580C';
            const compiled = compileMathExpression(expr);
            return (
              <span
                key={c.id}
                className="px-2.5 py-1 rounded-xl bg-white/95 border border-[#E2E8F0] shadow-xs text-xs font-bold text-[#0F172A] inline-flex items-center gap-1.5"
              >
                <span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: col }} />
                <Latex math={`y = ${compiled.fnLatex}`} />
              </span>
            );
          })}

          {hasTriangle && (
            <span className="px-3 py-1 rounded-xl bg-white/95 border border-[#E2E8F0] shadow-xs text-xs font-extrabold text-[#0F172A]">
              {`${liveBadgeState.leg_a.toFixed(1)}² + ${liveBadgeState.leg_b.toFixed(1)}² = ${(
                liveBadgeState.leg_a ** 2 +
                liveBadgeState.leg_b ** 2
              ).toFixed(2)} · c = ${liveBadgeState.hypotenuse.toFixed(2)}`}
            </span>
          )}

          {hasCirclePoint && (
            <span className="px-3 py-1 rounded-xl bg-white/95 border border-[#E2E8F0] shadow-xs text-xs font-extrabold text-[#0F172A]">
              {`θ = ${liveBadgeState.angle_deg}° · cos = ${liveBadgeState.x.toFixed(2)} · sin = ${liveBadgeState.y.toFixed(2)}`}
            </span>
          )}

          {hasTangent && (
            <span className="px-3 py-1 rounded-xl bg-[#ECFDF5]/95 border border-[#A7F3D0] shadow-xs text-xs font-extrabold text-[#047857]">
              {`Nuqta x=${liveBadgeState.x.toFixed(2)} · Qiyalik: ${
                liveBadgeState.slope >= 0 ? '+' : ''
              }${liveBadgeState.slope.toFixed(2)}`}
            </span>
          )}

          {hasArea && (
            <span className="px-3 py-1 rounded-xl bg-[#FFFBEB]/95 border border-[#FDE68A] shadow-xs text-xs font-extrabold text-[#B45309]">
              {`Bo‘yalgan yuza: ${liveBadgeState.area.toFixed(2)}`}
            </span>
          )}

          {hasNumberLine && (
            <span className="px-3 py-1 rounded-xl bg-[#EFF6FF]/95 border border-[#BFDBFE] shadow-xs text-xs font-extrabold text-[#1D4ED8]">
              {`Tanlangan son: M = ${liveBadgeState.number}`}
            </span>
          )}

          {!hasTangent && !hasArea && !hasCirclePoint && curveDraws.length > 0 && (
            <span className="px-3 py-1 rounded-xl bg-[#EFF6FF]/95 border border-[#BFDBFE] shadow-xs text-xs font-extrabold text-[#1D4ED8]">
              {`Nuqta: (${liveBadgeState.x.toFixed(2)}, ${liveBadgeState.y.toFixed(2)})`}
            </span>
          )}

          {resultantSum && (
            <span className="px-3 py-1 rounded-xl bg-[#ECFDF5]/95 border border-[#A7F3D0] shadow-xs text-xs font-extrabold text-[#047857]">
              {`v₁ + v₂ = (${resultantSum[0]}, ${resultantSum[1]})`}
            </span>
          )}
        </div>

        {/* Live GSAP Flying Artist Mirvik */}
        <FlyingMirvikArtist ref={artistRef} mood={artistMood} />

        <Mafs
          width={stageSize.w}
          height={stageSize.h}
          viewBox={{
            x: [viewBounds.xMin, viewBounds.xMax],
            y: [viewBounds.yMin, viewBounds.yMax],
            padding: 0.2,
          }}
          pan={false}
          zoom={false}
        >
          <MemoizedGrid ySubdivisions={!isPureNumberLine} />

          {/* 1. Curves */}
          {curveDraws.map((d, idx) => (
            <CurvePrimitive
              key={d.id}
              fnExpr={String(d.params.fn || 'sin(x)')}
              color={
                typeof d.params.color === 'string' && d.params.color.startsWith('#')
                  ? d.params.color
                  : idx === 0
                    ? '#2563EB'
                    : '#EA580C'
              }
              dashed={String(d.params.style || '') === 'dashed'}
            />
          ))}

          {/* Curve intersections */}
          {curveIntersections.map(([ix, iy], idx) => (
            <React.Fragment key={`ix-${idx}`}>
              <Point x={ix} y={iy} color="#10B981" />
              <MafsText x={ix} y={iy} attach="ne" attachDistance={14} color="#047857" size={11}>
                {`(${ix.toFixed(2)}, ${iy.toFixed(2)})`}
              </MafsText>
            </React.Fragment>
          ))}

          {/* 2. Areas */}
          {visibleDraws
            .filter((d) => d.primitive === 'area')
            .map((d) => (
              <AreaPrimitive
                key={d.id}
                params={d.params}
                fallbackCurveFn={primaryCurveFn}
                onUpdate={handleMetricPatch}
              />
            ))}

          {/* 3. Number Lines */}
          {visibleDraws
            .filter((d) => d.primitive === 'number_line')
            .map((d) => (
              <NumberLinePrimitive key={d.id} params={d.params} onUpdate={handleMetricPatch} />
            ))}

          {/* 4. Triangles */}
          {visibleDraws
            .filter((d) => d.primitive === 'triangle')
            .map((d) => (
              <TrianglePrimitive key={d.id} params={d.params} onUpdate={handleMetricPatch} />
            ))}

          {/* 5. Vectors + Resultant Sum */}
          {visibleDraws
            .filter((d) => d.primitive === 'vector')
            .map((d) => (
              <VectorPrimitive
                key={d.id}
                id={d.id}
                params={d.params}
                onTipChange={handleVectorTipChange}
              />
            ))}
          {resultantSum && (
            <>
              <Vector tail={[0, 0]} tip={resultantSum} color="#10B981" weight={4.0} />
              <Point x={resultantSum[0]} y={resultantSum[1]} color="#10B981" />
            </>
          )}

          {/* 6. Movable Points (+ linked Tangent if present, or auto-explorer if LLM drew curves without a handle!) */}
          {visibleDraws
            .filter((d) => d.primitive === 'movable_point')
            .map((d) => (
              <MovablePointPrimitive
                key={d.id}
                params={d.params}
                fallbackCurveFn={primaryCurveFn}
                hasTangent={hasTangent}
                onUpdate={handleMetricPatch}
              />
            ))}
          {needsAutoCurveExplorer && primaryCurveFn && (
            <MovablePointPrimitive
              key="auto-curve-explorer"
              params={{ x: 1.0, fn: primaryCurveFn, constrain: 'curve', label: 'P' }}
              fallbackCurveFn={primaryCurveFn}
              hasTangent={hasTangent}
              onUpdate={handleMetricPatch}
            />
          )}
        </Mafs>
      </div>

      {/* Drawn Note Cards (`"note_card"` primitives revealed progressively below the canvas) */}
      {noteCards.length > 0 && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
          {noteCards.map((card, idx) => {
            const title = String(card.params.title || `${idx + 1}-qoida`);
            const formula =
              typeof card.params.formula === 'string' ? card.params.formula.trim() : '';
            const text =
              typeof card.params.text === 'string' && card.params.text.trim()
                ? card.params.text.trim()
                : card.narration;

            return (
              <div
                key={card.id}
                className="rounded-2xl bg-white border border-[#E2E8F0] shadow-xs px-4 py-3 flex flex-col gap-1.5 animate-[fadeIn_280ms_ease-out]"
              >
                <div className="flex items-center gap-2">
                  <span className="w-5 h-5 rounded-full bg-[#EFF6FF] border border-[#BFDBFE] text-[#1D4ED8] text-[11px] font-extrabold flex items-center justify-center shrink-0">
                    {idx + 1}
                  </span>
                  <span className="text-xs sm:text-[13px] font-extrabold text-[#0F172A]">
                    <InlineMathText text={title} mathTone="cyan" />
                  </span>
                </div>
                {formula && (
                  <div className="py-1.5 px-3 rounded-xl bg-[#F8FAFC] border border-[#F1F5F9] overflow-x-auto text-center">
                    <Latex math={formula} displayMode tone="bright" className="text-sm sm:text-base" />
                  </div>
                )}
                {text && (
                  <p className="text-xs text-[#475569] leading-relaxed">
                    <InlineMathText text={text} mathTone="green" />
                  </p>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
