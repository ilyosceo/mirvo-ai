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
import type {
  BoardConfig,
  BoardMode,
  ChalkboardStep,
  FunctionPlotItem,
  MirvikMood,
  RiemannRect,
  SceneType,
} from '../types/board';
import {
  compileMathExpression,
  computeIntegralAndPolygons,
  computeMidpointRiemann,
  findPairIntersections,
  type CompiledMathModel,
} from '../utils/mathEngine';
import { InlineMathText, Latex } from './Latex';
import { MiniMirvikPointer, type MirvikLookAt } from './MirvikMascot';

export interface LiveBoardCoordinatesRef {
  scene_type: SceneType;
  fn: string;
  mode: BoardMode;
  x: number;
  y: number;
  derivative: number;
  a: number;
  b: number;
  c: number;
  integral: number;
  deg: number;
  sin: number;
  cos: number;
  v1: [number, number];
  v2: [number, number];
  sum: [number, number];
  functions: string[];
  isNearExtremum: boolean;
}

export interface InteractivePositionPatch {
  x?: number;
  a?: number;
  b?: number;
  deg?: number;
  v2?: [number, number];
}

export interface MathBoardHandle {
  setInteractivePosition: (patch: InteractivePositionPatch) => void;
}

export interface MathBoardProps {
  config: BoardConfig;
  model: CompiledMathModel;
  autoTeachingActive?: boolean;
  autoTeachingTarget?: 'x' | 'b' | 'a' | 'deg' | 'v2';
  autoTeachingMood?: MirvikMood;
  /** Updated synchronously on every drag frame without triggering parent React re-renders */
  liveBoardRef?: React.MutableRefObject<LiveBoardCoordinatesRef>;
  /** Updated synchronously on every drag frame for 60 FPS Mirvik gaze tracking */
  lookAtRef?: React.MutableRefObject<MirvikLookAt>;
  onUserPointerInterrupt?: () => void;
  onStudentPointDrag?: (val1: number, val2: number, val3: number) => void;
}

const X_MIN = -5.2;
const X_MAX = 5.2;
const Y_MIN = -3.4;
const Y_MAX = 3.6;

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function clampX(x: number): number {
  return clamp(x, X_MIN + 0.25, X_MAX - 0.25);
}

function snapNearInt(v: number, tol = 0.06): number {
  const r = Math.round(v);
  return Math.abs(v - r) <= tol ? r : Number(v.toFixed(2));
}

const SPECIAL_ANGLES_DEG = [
  -180, -150, -135, -120, -90, -60, -45, -30, 0, 30, 45, 60, 90, 120, 135, 150, 180,
];

function snapAngleDeg(rawDeg: number): number {
  for (const sp of SPECIAL_ANGLES_DEG) {
    if (Math.abs(rawDeg - sp) <= 2.2) return sp;
  }
  return Math.round(rawDeg);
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
 * Multi-Function Curves isolated with `React.memo` (1 to 3 functions simultaneously)
 */
const MemoizedMultiPlotList = React.memo<{
  compiledItems: Array<{ expr: string; color: string; plotEvalAt: (x: number) => number }>;
}>(
  ({ compiledItems }) => (
    <>
      {compiledItems.map((item, idx) => (
        <Plot.OfX key={`${idx}-${item.expr}`} y={item.plotEvalAt} color={item.color} weight={3.6} />
      ))}
    </>
  ),
  (prev, next) =>
    prev.compiledItems.length === next.compiledItems.length &&
    prev.compiledItems.every(
      (it, idx) =>
        it.expr === next.compiledItems[idx]?.expr && it.color === next.compiledItems[idx]?.color
    )
);
MemoizedMultiPlotList.displayName = 'MemoizedMultiPlotList';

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

interface SharedSceneProps {
  stageSize: { w: number; h: number };
  config: BoardConfig;
  model: CompiledMathModel;
  autoTeachingActive: boolean;
  userPointerDownRef: React.MutableRefObject<boolean>;
  liveBoardRef?: React.MutableRefObject<LiveBoardCoordinatesRef>;
  lookAtRef?: React.MutableRefObject<MirvikLookAt>;
  onStudentPointDrag?: (val1: number, val2: number, val3: number) => void;
  registerPositionSetter: (fn: (patch: InteractivePositionPatch) => void) => void;
}

/* ============================================================================
   SCENE 1: PYTHAGORAS (`a² + b² = c²` Right Triangle — ZERO parabola/tangent!)
   ============================================================================ */
const PythagorasScene: React.FC<SharedSceneProps> = ({
  stageSize,
  config,
  autoTeachingActive,
  userPointerDownRef,
  liveBoardRef,
  lookAtRef,
  onStudentPointDrag,
  registerPositionSetter,
}) => {
  const aPoint = useMovablePoint([clamp(config.pythagoras.a, 1.0, 6.2), 0], {
    color: '#2563EB',
    constrain: ([nx]) => [snapNearInt(clamp(nx, 1.0, 6.2)), 0],
  });

  const bPoint = useMovablePoint([0, clamp(config.pythagoras.b, 1.0, 5.0)], {
    color: '#7C3AED',
    constrain: ([, ny]) => [0, snapNearInt(clamp(ny, 1.0, 5.0))],
  });

  useEffect(() => {
    aPoint.setPoint([clamp(config.pythagoras.a, 1.0, 6.2), 0]);
    bPoint.setPoint([0, clamp(config.pythagoras.b, 1.0, 5.0)]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [config.pythagoras.a, config.pythagoras.b]);

  useEffect(() => {
    registerPositionSetter((patch) => {
      if (typeof patch.a === 'number' && Number.isFinite(patch.a)) {
        aPoint.setPoint([clamp(patch.a, 1.0, 6.2), 0]);
      }
      if (typeof patch.b === 'number' && Number.isFinite(patch.b)) {
        bPoint.setPoint([0, clamp(patch.b, 1.0, 5.0)]);
      }
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [registerPositionSetter]);

  const legA = Number(aPoint.x.toFixed(2));
  const legB = Number(bPoint.y.toFixed(2));
  const cSq = legA * legA + legB * legB;
  const hypC = Math.sqrt(cSq);
  const isCleanTriple =
    Math.abs(legA - Math.round(legA)) < 0.03 &&
    Math.abs(legB - Math.round(legB)) < 0.03 &&
    Math.abs(hypC - Math.round(hypC)) < 0.03;

  const prevAbRef = useRef<{ a: number; b: number }>({ a: legA, b: legB });
  useEffect(() => {
    if (
      Math.abs(legA - prevAbRef.current.a) > 1e-3 ||
      Math.abs(legB - prevAbRef.current.b) > 1e-3
    ) {
      const movedVal = Math.abs(legA - prevAbRef.current.a) >= Math.abs(legB - prevAbRef.current.b)
        ? legA
        : legB;
      prevAbRef.current = { a: legA, b: legB };
      if (userPointerDownRef.current && !autoTeachingActive) {
        onStudentPointDrag?.(movedVal, legA === movedVal ? legB : legA, hypC);
      }
    }
  }, [legA, legB, hypC, autoTeachingActive, onStudentPointDrag, userPointerDownRef]);

  if (liveBoardRef) {
    liveBoardRef.current = {
      ...liveBoardRef.current,
      scene_type: 'pythagoras',
      a: legA,
      b: legB,
      c: Number(hypC.toFixed(3)),
      isNearExtremum: isCleanTriple,
    };
  }

  if (lookAtRef) {
    lookAtRef.current = { x: (legA - 2.5) * 0.8, y: (legB - 2.0) * 0.8 };
  }

  const sq = Math.min(0.36, legA * 0.25, legB * 0.25);

  return (
    <>
      <div className="pointer-events-none absolute top-3.5 left-3.5 z-10 max-w-[calc(100%-120px)] sm:max-w-[56%]">
        <div
          className={`px-3.5 py-2 rounded-2xl border shadow-xs text-xs sm:text-[13px] font-extrabold transition-colors ${
            isCleanTriple
              ? 'bg-[#DCFCE7]/95 border-[#22C55E] text-[#15803D]'
              : 'bg-white/95 border-[#E2E8F0] text-[#0F172A]'
          }`}
        >
          <span>
            {`${legA.toFixed(1)}² + ${legB.toFixed(1)}² = ${cSq.toFixed(2)}`}
          </span>
          <span className="mx-2 text-[#94A3B8]">·</span>
          <span className="text-[#059669]">{`c = √${cSq.toFixed(2)} = ${hypC.toFixed(2)}`}</span>
        </div>
      </div>

      <Mafs
        width={stageSize.w}
        height={stageSize.h}
        viewBox={{ x: [-1.1, 7.1], y: [-1.0, 5.7], padding: 0.22 }}
        pan={false}
        zoom={false}
      >
        <MemoizedCartesianGrid />

        {/* Right-angle marker at (0, 0) */}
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

        {/* Filled Right Triangle */}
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

        {/* Legs a, b and Hypotenuse c */}
        <Line.Segment point1={[0, 0]} point2={[legA, 0]} color="#2563EB" weight={4.2} />
        <Line.Segment point1={[0, 0]} point2={[0, legB]} color="#7C3AED" weight={4.2} />
        <Line.Segment point1={[legA, 0]} point2={[0, legB]} color="#10B981" weight={4.4} />

        {/* Live Length Labels */}
        <MafsText x={legA * 0.5} y={0} attach="s" attachDistance={20} color="#1D4ED8" size={14}>
          {`a = ${legA.toFixed(1)}`}
        </MafsText>
        <MafsText x={0} y={legB * 0.5} attach="w" attachDistance={18} color="#6D28D9" size={14}>
          {`b = ${legB.toFixed(1)}`}
        </MafsText>
        <MafsText
          x={legA * 0.5}
          y={legB * 0.5}
          attach="ne"
          attachDistance={18}
          color="#047857"
          size={14}
        >
          {`c = ${hypC.toFixed(2)}`}
        </MafsText>

        {aPoint.element}
        {bPoint.element}
      </Mafs>
    </>
  );
};

/* ============================================================================
   SCENE 2: UNIT CIRCLE (`sin(θ)` Red Vertical + `cos(θ)` Blue Horizontal)
   ============================================================================ */
const UnitCircleScene: React.FC<SharedSceneProps> = ({
  stageSize,
  config,
  autoTeachingActive,
  userPointerDownRef,
  liveBoardRef,
  lookAtRef,
  onStudentPointDrag,
  registerPositionSetter,
}) => {
  const initRad = (config.theta_deg * Math.PI) / 180;
  const thetaPoint = useMovablePoint([Math.cos(initRad), Math.sin(initRad)], {
    color: '#0F172A',
    constrain: ([nx, ny]) => {
      if (Math.hypot(nx, ny) < 1e-4) return [1, 0];
      const rawDeg = (Math.atan2(ny, nx) * 180) / Math.PI;
      const snappedDeg = snapAngleDeg(rawDeg);
      const rad = (snappedDeg * Math.PI) / 180;
      return [Math.cos(rad), Math.sin(rad)];
    },
  });

  useEffect(() => {
    const r = (config.theta_deg * Math.PI) / 180;
    thetaPoint.setPoint([Math.cos(r), Math.sin(r)]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [config.theta_deg]);

  useEffect(() => {
    registerPositionSetter((patch) => {
      if (typeof patch.deg === 'number' && Number.isFinite(patch.deg)) {
        const r = (patch.deg * Math.PI) / 180;
        thetaPoint.setPoint([Math.cos(r), Math.sin(r)]);
      }
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [registerPositionSetter]);

  const cosVal = thetaPoint.x;
  const sinVal = thetaPoint.y;
  const rawAngleRad = Math.atan2(sinVal, cosVal);
  const normAngleRad = rawAngleRad < 0 ? rawAngleRad + 2 * Math.PI : rawAngleRad;
  const displayDeg = Math.round((normAngleRad * 180) / Math.PI) % 360;

  const prevDegRef = useRef<number>(displayDeg);
  useEffect(() => {
    if (Math.abs(displayDeg - prevDegRef.current) >= 1) {
      prevDegRef.current = displayDeg;
      if (userPointerDownRef.current && !autoTeachingActive) {
        onStudentPointDrag?.(displayDeg, sinVal, cosVal);
      }
    }
  }, [displayDeg, sinVal, cosVal, autoTeachingActive, onStudentPointDrag, userPointerDownRef]);

  if (liveBoardRef) {
    liveBoardRef.current = {
      ...liveBoardRef.current,
      scene_type: 'unit_circle',
      deg: displayDeg,
      sin: Number(sinVal.toFixed(3)),
      cos: Number(cosVal.toFixed(3)),
      isNearExtremum: false,
    };
  }

  if (lookAtRef) {
    lookAtRef.current = { x: cosVal * 2.2, y: sinVal * 2.2 };
  }

  const sectorPoints = useMemo(() => {
    const pts: Array<[number, number]> = [[0, 0]];
    const r = 0.26;
    const steps = 24;
    for (let i = 0; i <= steps; i++) {
      const a = (normAngleRad * i) / steps;
      pts.push([r * Math.cos(a), r * Math.sin(a)]);
    }
    return pts;
  }, [normAngleRad]);

  return (
    <>
      <div className="pointer-events-none absolute top-3.5 left-3.5 z-10 flex flex-wrap items-center gap-1.5 max-w-[calc(100%-120px)] sm:max-w-[58%]">
        <span className="px-3 py-1.5 rounded-2xl bg-white/95 border border-[#E2E8F0] shadow-xs text-xs sm:text-[13px] font-extrabold text-[#0F172A]">
          {`θ = ${displayDeg}° (${normAngleRad.toFixed(2)} rad)`}
        </span>
        <span className="px-3 py-1.5 rounded-2xl bg-[#EFF6FF]/95 border border-[#BFDBFE] shadow-xs text-xs sm:text-[13px] font-extrabold text-[#1D4ED8]">
          {`cos(θ) = ${cosVal.toFixed(2)}`}
        </span>
        <span className="px-3 py-1.5 rounded-2xl bg-[#FEF2F2]/95 border border-[#FECACA] shadow-xs text-xs sm:text-[13px] font-extrabold text-[#DC2626]">
          {`sin(θ) = ${sinVal.toFixed(2)}`}
        </span>
      </div>

      <Mafs
        width={stageSize.w}
        height={stageSize.h}
        viewBox={{ x: [-1.85, 1.85], y: [-1.42, 1.42], padding: 0.18 }}
        pan={false}
        zoom={false}
      >
        <MemoizedCartesianGrid />

        {/* Unit Circle r = 1 */}
        <Circle
          center={[0, 0]}
          radius={1}
          color="#64748B"
          fillOpacity={0.04}
          weight={2.4}
        />

        {/* Angle Sector θ */}
        {displayDeg > 2 && (
          <Polygon
            points={sectorPoints}
            color="#F59E0B"
            fillOpacity={0.22}
            strokeOpacity={0.65}
            weight={1.5}
          />
        )}

        {/* Blue Horizontal cos(θ) */}
        <Line.Segment point1={[0, 0]} point2={[cosVal, 0]} color="#2563EB" weight={4.4} />

        {/* Red Vertical sin(θ) */}
        <Line.Segment point1={[cosVal, 0]} point2={[cosVal, sinVal]} color="#EF4444" weight={4.4} />

        {/* Radius r = 1 */}
        <Line.Segment point1={[0, 0]} point2={[cosVal, sinVal]} color="#0F172A" weight={2.6} />

        {/* Labels */}
        {Math.abs(cosVal) > 0.18 && (
          <MafsText
            x={cosVal * 0.5}
            y={0}
            attach={sinVal >= 0 ? 's' : 'n'}
            attachDistance={16}
            color="#1D4ED8"
            size={13}
          >
            cos θ
          </MafsText>
        )}
        {Math.abs(sinVal) > 0.18 && (
          <MafsText
            x={cosVal}
            y={sinVal * 0.5}
            attach={cosVal >= 0 ? 'e' : 'w'}
            attachDistance={18}
            color="#DC2626"
            size={13}
          >
            sin θ
          </MafsText>
        )}

        {thetaPoint.element}
      </Mafs>
    </>
  );
};

/* ============================================================================
   SCENE 3: VECTORS (`v₁`, `v₂`, and Resultant `v₁ + v₂` Parallelogram)
   ============================================================================ */
const VectorsScene: React.FC<SharedSceneProps> = ({
  stageSize,
  config,
  autoTeachingActive,
  userPointerDownRef,
  liveBoardRef,
  lookAtRef,
  onStudentPointDrag,
  registerPositionSetter,
}) => {
  const v1Point = useMovablePoint(config.vectors.v1, {
    color: '#2563EB',
    constrain: ([nx, ny]) => [snapNearInt(clamp(nx, -4.5, 4.5)), snapNearInt(clamp(ny, -3.2, 3.2))],
  });

  const v2Point = useMovablePoint(config.vectors.v2, {
    color: '#EA580C',
    constrain: ([nx, ny]) => [snapNearInt(clamp(nx, -4.5, 4.5)), snapNearInt(clamp(ny, -3.2, 3.2))],
  });

  useEffect(() => {
    v1Point.setPoint(config.vectors.v1);
    v2Point.setPoint(config.vectors.v2);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    config.vectors.v1[0],
    config.vectors.v1[1],
    config.vectors.v2[0],
    config.vectors.v2[1],
  ]);

  useEffect(() => {
    registerPositionSetter((patch) => {
      if (patch.v2 && patch.v2.length >= 2) {
        v2Point.setPoint([clamp(patch.v2[0], -4.5, 4.5), clamp(patch.v2[1], -3.2, 3.2)]);
      }
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [registerPositionSetter]);

  const v1: [number, number] = [Number(v1Point.x.toFixed(2)), Number(v1Point.y.toFixed(2))];
  const v2: [number, number] = [Number(v2Point.x.toFixed(2)), Number(v2Point.y.toFixed(2))];
  const sum: [number, number] = [
    Number((v1[0] + v2[0]).toFixed(2)),
    Number((v1[1] + v2[1]).toFixed(2)),
  ];

  const len1 = Math.hypot(v1[0], v1[1]);
  const len2 = Math.hypot(v2[0], v2[1]);
  const lenSum = Math.hypot(sum[0], sum[1]);

  const prevSumRef = useRef<number>(sum[0] + sum[1]);
  useEffect(() => {
    const cur = sum[0] + sum[1];
    if (Math.abs(cur - prevSumRef.current) > 1e-2) {
      prevSumRef.current = cur;
      if (userPointerDownRef.current && !autoTeachingActive) {
        onStudentPointDrag?.(sum[0], sum[1], lenSum);
      }
    }
  }, [sum, lenSum, autoTeachingActive, onStudentPointDrag, userPointerDownRef]);

  if (liveBoardRef) {
    liveBoardRef.current = {
      ...liveBoardRef.current,
      scene_type: 'vectors',
      v1,
      v2,
      sum,
      isNearExtremum: false,
    };
  }

  if (lookAtRef) {
    lookAtRef.current = { x: clamp(sum[0], -4, 4), y: clamp(sum[1], -3, 3) };
  }

  return (
    <>
      <div className="pointer-events-none absolute top-3.5 left-3.5 z-10 flex flex-wrap items-center gap-1.5 max-w-[calc(100%-120px)] sm:max-w-[60%]">
        <span className="px-2.5 py-1.5 rounded-xl bg-[#EFF6FF]/95 border border-[#BFDBFE] shadow-xs text-[11.5px] sm:text-xs font-extrabold text-[#1D4ED8]">
          {`v₁(${v1[0].toFixed(1)}, ${v1[1].toFixed(1)}) · |v₁|=${len1.toFixed(2)}`}
        </span>
        <span className="px-2.5 py-1.5 rounded-xl bg-[#FFF7ED]/95 border border-[#FED7AA] shadow-xs text-[11.5px] sm:text-xs font-extrabold text-[#C2410C]">
          {`v₂(${v2[0].toFixed(1)}, ${v2[1].toFixed(1)}) · |v₂|=${len2.toFixed(2)}`}
        </span>
        <span className="px-2.5 py-1.5 rounded-xl bg-[#ECFDF5]/95 border border-[#A7F3D0] shadow-xs text-[11.5px] sm:text-xs font-extrabold text-[#047857]">
          {`v₁+v₂(${sum[0].toFixed(1)}, ${sum[1].toFixed(1)}) · |v₁+v₂|=${lenSum.toFixed(2)}`}
        </span>
      </div>

      <Mafs
        width={stageSize.w}
        height={stageSize.h}
        viewBox={{ x: [-5.4, 5.4], y: [-3.8, 4.0], padding: 0.22 }}
        pan={false}
        zoom={false}
      >
        <MemoizedCartesianGrid />

        {/* Green Dashed Parallelogram */}
        <Line.Segment point1={v1} point2={sum} color="#10B981" style="dashed" weight={2.0} />
        <Line.Segment point1={v2} point2={sum} color="#10B981" style="dashed" weight={2.0} />

        {/* Resultant Sum Vector v1 + v2 */}
        <Vector tail={[0, 0]} tip={sum} color="#10B981" weight={4.0} />
        <Point x={sum[0]} y={sum[1]} color="#10B981" />
        <MafsText x={sum[0]} y={sum[1]} attach="ne" attachDistance={15} color="#047857" size={13}>
          v₁ + v₂
        </MafsText>

        {/* Movable Vectors v1 and v2 */}
        <Vector tail={[0, 0]} tip={v1} color="#2563EB" weight={3.4} />
        <Vector tail={[0, 0]} tip={v2} color="#EA580C" weight={3.4} />

        <MafsText x={v1[0]} y={v1[1]} attach="nw" attachDistance={14} color="#1D4ED8" size={13}>
          v₁
        </MafsText>
        <MafsText x={v2[0]} y={v2[1]} attach="se" attachDistance={14} color="#C2410C" size={13}>
          v₂
        </MafsText>

        {v1Point.element}
        {v2Point.element}
      </Mafs>
    </>
  );
};

/* ============================================================================
   SCENE 4: MULTI-FUNCTIONS (`1..3` Curves + Intersections, ZERO Tangent/Qiyalik!)
   ============================================================================ */
const DEFAULT_FN_COLORS = ['#2563EB', '#EA580C', '#7C3AED'] as const;

const MultiFunctionsScene: React.FC<SharedSceneProps> = ({
  stageSize,
  config,
  autoTeachingActive,
  userPointerDownRef,
  liveBoardRef,
  lookAtRef,
  onStudentPointDrag,
  registerPositionSetter,
}) => {
  const sourceItems: FunctionPlotItem[] =
    config.functions && config.functions.length > 0
      ? config.functions.slice(0, 3)
      : [{ fn: config.fn || 'sin(x)', color: DEFAULT_FN_COLORS[0] }];

  const compiledItems = useMemo(
    () =>
      sourceItems.map((item, idx) => {
        const compiled = compileMathExpression(item.fn);
        return {
          expr: compiled.normalizedExpr,
          latex: compiled.fnLatex,
          color: item.color || DEFAULT_FN_COLORS[idx % DEFAULT_FN_COLORS.length],
          evalAt: compiled.evalAt,
          plotEvalAt: compiled.plotEvalAt,
        };
      }),
    [sourceItems]
  );

  // Automatic pairwise intersections when 2+ functions are plotted
  const intersections = useMemo(() => {
    if (compiledItems.length < 2) return [];
    const found: Array<[number, number]> = [];
    for (let i = 0; i < compiledItems.length; i++) {
      for (let j = i + 1; j < compiledItems.length; j++) {
        const pts = findPairIntersections(
          compiledItems[i].evalAt,
          compiledItems[j].evalAt,
          X_MIN + 0.2,
          X_MAX - 0.2,
          Y_MAX - 0.1
        );
        for (const p of pts) {
          if (!found.some(([ex, ey]) => Math.hypot(ex - p[0], ey - p[1]) < 0.1)) {
            found.push(p);
          }
        }
      }
    }
    return found.slice(0, 8);
  }, [compiledItems]);

  const primaryEval = compiledItems[0].evalAt;
  const safePrimaryY = (x: number) => {
    const y = primaryEval(x);
    return Number.isFinite(y) ? clamp(y, -45, 45) : 0;
  };

  // Single-function explorer point P(x, y) (NO tangent, NO Qiyalik!)
  const showSingleExplorer = compiledItems.length === 1;
  const explorerPoint = useMovablePoint([config.x, safePrimaryY(config.x)], {
    color: '#2563EB',
    constrain: ([nx]) => {
      const cx = clampX(nx);
      return [cx, safePrimaryY(cx)];
    },
  });

  useEffect(() => {
    explorerPoint.setPoint([config.x, safePrimaryY(config.x)]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [config.x, compiledItems[0].expr]);

  useEffect(() => {
    registerPositionSetter((patch) => {
      if (typeof patch.x === 'number' && Number.isFinite(patch.x)) {
        const cx = clampX(patch.x);
        explorerPoint.setPoint([cx, safePrimaryY(cx)]);
      }
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [registerPositionSetter, compiledItems[0].expr]);

  const px = Number(explorerPoint.x.toFixed(2));
  const py = Number(safePrimaryY(px).toFixed(2));

  const prevXRef = useRef<number>(px);
  useEffect(() => {
    if (showSingleExplorer && Math.abs(px - prevXRef.current) > 1e-2) {
      prevXRef.current = px;
      if (userPointerDownRef.current && !autoTeachingActive) {
        onStudentPointDrag?.(px, py, 0);
      }
    }
  }, [px, py, showSingleExplorer, autoTeachingActive, onStudentPointDrag, userPointerDownRef]);

  if (liveBoardRef) {
    liveBoardRef.current = {
      ...liveBoardRef.current,
      scene_type: 'functions',
      fn: compiledItems[0].expr,
      x: px,
      y: py,
      functions: compiledItems.map((c) => c.expr),
      isNearExtremum: false,
    };
  }

  if (lookAtRef) {
    if (showSingleExplorer) {
      lookAtRef.current = { x: px, y: py };
    } else if (intersections.length > 0) {
      lookAtRef.current = { x: intersections[0][0], y: intersections[0][1] };
    } else {
      lookAtRef.current = { x: 0, y: 0 };
    }
  }

  return (
    <>
      <div className="pointer-events-none absolute top-3.5 left-3.5 z-10 flex flex-wrap items-center gap-1.5 max-w-[calc(100%-120px)] sm:max-w-[58%]">
        {compiledItems.map((item, idx) => (
          <span
            key={`${idx}-${item.expr}`}
            className="px-3 py-1.5 rounded-2xl bg-white/95 border border-[#E2E8F0] shadow-xs text-xs font-bold text-[#0F172A] inline-flex items-center gap-1.5"
          >
            <span
              className="w-2.5 h-2.5 rounded-full shrink-0"
              style={{ backgroundColor: item.color }}
            />
            <Latex math={`y = ${item.latex}`} />
          </span>
        ))}
        {showSingleExplorer && (
          <span className="px-3 py-1.5 rounded-2xl bg-[#EFF6FF]/95 border border-[#BFDBFE] shadow-xs text-xs font-extrabold text-[#1D4ED8]">
            {`Nuqta: (${px.toFixed(2)}, ${py.toFixed(2)})`}
          </span>
        )}
        {!showSingleExplorer && intersections.length > 0 && (
          <span className="px-3 py-1.5 rounded-2xl bg-[#ECFDF5]/95 border border-[#A7F3D0] shadow-xs text-xs font-extrabold text-[#047857]">
            {`Kesishish: ${intersections.length} ta nuqta`}
          </span>
        )}
      </div>

      <Mafs
        width={stageSize.w}
        height={stageSize.h}
        viewBox={{ x: [X_MIN, X_MAX], y: [Y_MIN, Y_MAX], padding: 0.22 }}
        pan={false}
        zoom={false}
      >
        <MemoizedCartesianGrid />
        <MemoizedMultiPlotList compiledItems={compiledItems} />

        {/* Intersection markers when 2+ functions cross */}
        {intersections.map(([ix, iy], idx) => (
          <React.Fragment key={`int-${idx}`}>
            <Point x={ix} y={iy} color="#10B981" />
            <MafsText x={ix} y={iy} attach="ne" attachDistance={15} color="#047857" size={12}>
              {`(${ix.toFixed(2)}, ${iy.toFixed(2)})`}
            </MafsText>
          </React.Fragment>
        ))}

        {/* Clean coordinate explorer on 1-function plots (ZERO tangent, ZERO Qiyalik!) */}
        {showSingleExplorer && explorerPoint.element}
      </Mafs>
    </>
  );
};

/* ============================================================================
   SCENE 5 & 6: CALCULUS (`derivative` OR `integral` — Isolated Clean Scenes)
   ============================================================================ */
const CalculusScene: React.FC<SharedSceneProps & { calculusType: 'derivative' | 'integral' }> = ({
  calculusType,
  stageSize,
  config,
  model,
  autoTeachingActive,
  userPointerDownRef,
  liveBoardRef,
  lookAtRef,
  onStudentPointDrag,
  registerPositionSetter,
}) => {
  const isIntegral = calculusType === 'integral';
  const showDerivativeCurve = !isIntegral && config.layers.derivative;
  const showRiemannBars = isIntegral && config.layers.riemann;

  const safeCurveY = (x: number): number => {
    const v = model.evalAt(x);
    return Number.isFinite(v) ? clamp(v, -45, 45) : 0;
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
      return Number.isFinite(ny) ? [nudged, clamp(ny, -45, 45)] : [cx, 0];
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

  useEffect(() => {
    pMovable.setPoint([config.x, safeCurveY(config.x)]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [config.x, config.fn, model]);

  useEffect(() => {
    aMovable.setPoint([config.bounds[0], 0]);
    bMovable.setPoint([config.bounds[1], 0]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [config.bounds[0], config.bounds[1], config.fn]);

  useEffect(() => {
    registerPositionSetter((patch) => {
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
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [registerPositionSetter, model]);

  const lastDragXRef = useRef<number>(config.x);
  useEffect(() => {
    const nx = Number(pMovable.x.toFixed(3));
    if (!isIntegral && Math.abs(nx - lastDragXRef.current) > 1e-3) {
      lastDragXRef.current = nx;
      if (userPointerDownRef.current && !autoTeachingActive) {
        onStudentPointDrag?.(nx, safeCurveY(nx), model.derivAt(nx));
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pMovable.x, isIntegral, autoTeachingActive, model]);

  const isSinIntegral = model.normalizedExpr === 'sin(x)';
  const lastDragBRef = useRef<number>(config.bounds[1]);
  useEffect(() => {
    const nb = Number(bMovable.x.toFixed(3));
    if (isIntegral && Math.abs(nb - lastDragBRef.current) > 1e-3) {
      lastDragBRef.current = nb;
      if (userPointerDownRef.current && !autoTeachingActive) {
        onStudentPointDrag?.(nb, 0, isSinIntegral ? 1 : 0);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bMovable.x, isIntegral, isSinIntegral, autoTeachingActive]);

  const px = pMovable.x;
  const rawPy = model.evalAt(px);
  const hasValidPoint = Number.isFinite(rawPy);
  const py = hasValidPoint ? rawPy : 0;
  const slope = !isIntegral ? model.derivAt(px) : 0;
  const hasValidTangent = !isIntegral && hasValidPoint && Number.isFinite(slope);
  const isNearExtremum = !isIntegral && Number.isFinite(slope) && Math.abs(slope) < 0.05;

  const boundA = aMovable.x;
  const boundB = bMovable.x;

  const { integral, polygonSegments } = useMemo(
    () =>
      isIntegral
        ? computeIntegralAndPolygons(model.evalAt, boundA, boundB, 96)
        : { integral: 0, polygonSegments: [] },
    [boundA, boundB, isIntegral, model.evalAt]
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
      ...liveBoardRef.current,
      scene_type: calculusType,
      fn: model.normalizedExpr,
      mode: isIntegral ? 'integral' : 'derivative',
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
    lookAtRef.current = isIntegral
      ? { x: boundB, y: safeCurveY(boundB) * 0.5 }
      : { x: px, y: py };
  }

  const safeSlope = Number.isFinite(slope) ? slope : 0;
  const tangentHalfSpan = 1.35 / Math.hypot(1, safeSlope);
  const tanX1 = px - tangentHalfSpan;
  const tanY1 = py - safeSlope * tangentHalfSpan;
  const tanX2 = px + tangentHalfSpan;
  const tanY2 = py + safeSlope * tangentHalfSpan;

  return (
    <>
      <div className="pointer-events-none absolute top-3.5 left-3.5 z-10 flex flex-wrap items-center gap-2 max-w-[calc(100%-120px)] sm:max-w-[55%]">
        <span className="px-3 py-1.5 rounded-2xl bg-white/95 border border-[#E2E8F0] shadow-xs text-xs font-bold text-[#0F172A]">
          <Latex math={`f(x) = ${model.fnLatex}`} />
        </span>

        {!isIntegral ? (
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
        ) : (
          <span className="px-3.5 py-1.5 rounded-2xl bg-[#FFFBEB]/95 border border-[#FDE68A] shadow-xs text-xs sm:text-[13px] font-extrabold text-[#B45309]">
            {`Bo‘yalgan yuza [${boundA.toFixed(2)}, ${boundB.toFixed(2)}]: ${integral.toFixed(2)}`}
          </span>
        )}
      </div>

      <Mafs
        width={stageSize.w}
        height={stageSize.h}
        viewBox={{ x: [X_MIN, X_MAX], y: [Y_MIN, Y_MAX], padding: 0.22 }}
        pan={false}
        zoom={false}
      >
        <MemoizedCartesianGrid />

        {isIntegral && <LightweightIntegralArea segments={polygonSegments} />}
        {showRiemannBars && <SinglePathRiemannBars rectangles={riemannData.rectangles} />}

        {isIntegral && Number.isFinite(model.evalAt(boundA)) && (
          <Line.Segment
            point1={[boundA, 0]}
            point2={[boundA, safeCurveY(boundA)]}
            color="#D97706"
            style="dashed"
            weight={2.0}
          />
        )}
        {isIntegral && Number.isFinite(model.evalAt(boundB)) && (
          <Line.Segment
            point1={[boundB, 0]}
            point2={[boundB, safeCurveY(boundB)]}
            color="#D97706"
            style="dashed"
            weight={2.2}
          />
        )}

        <MemoizedFunctionCurves
          expr={model.normalizedExpr}
          showDerivative={showDerivativeCurve}
          plotEvalAt={model.plotEvalAt}
          plotDerivAt={model.plotDerivAt}
        />

        {hasValidTangent && (
          <Line.Segment
            point1={[tanX1, tanY1]}
            point2={[tanX2, tanY2]}
            color={isNearExtremum ? '#16A34A' : '#10B981'}
            weight={isNearExtremum ? 4.4 : 3.4}
          />
        )}

        {isIntegral ? (
          <>
            {aMovable.element}
            {bMovable.element}
            <MafsText x={boundA} y={0} attach="s" attachDistance={18} color="#B45309" size={13}>
              {`a = ${boundA.toFixed(2)}`}
            </MafsText>
            <MafsText x={boundB} y={0} attach="s" attachDistance={18} color="#B45309" size={13}>
              {`b = ${boundB.toFixed(2)}`}
            </MafsText>
          </>
        ) : (
          <>
            {pMovable.element}
            <MafsText x={px} y={py} attach="nw" attachDistance={15} color="#BE123C" size={14}>
              P
            </MafsText>
          </>
        )}
      </Mafs>
    </>
  );
};

/* ============================================================================
   SCENE 7: CHALKBOARD (Step-by-Step KaTeX Board for Algebra/Combinatorics/Theory)
   ============================================================================ */
function stripOuterDollar(raw: string): string {
  const s = raw.trim();
  if (s.startsWith('$$') && s.endsWith('$$') && s.length > 4) return s.slice(2, -2).trim();
  if (s.startsWith('$') && s.endsWith('$') && s.length > 2) return s.slice(1, -1).trim();
  return s;
}

const ChalkboardScene: React.FC<{
  steps: ChalkboardStep[];
  liveBoardRef?: React.MutableRefObject<LiveBoardCoordinatesRef>;
  lookAtRef?: React.MutableRefObject<MirvikLookAt>;
}> = ({ steps, liveBoardRef, lookAtRef }) => {
  if (liveBoardRef) {
    liveBoardRef.current = {
      ...liveBoardRef.current,
      scene_type: 'chalkboard',
      isNearExtremum: false,
    };
  }
  if (lookAtRef) {
    lookAtRef.current = { x: 0, y: 0 };
  }

  const displaySteps: ChalkboardStep[] =
    steps && steps.length > 0
      ? steps
      : [
          {
            title: ' Bosqichma-bosqich yechim',
            formula: 'ax^2 + bx + c = 0 \\implies D = b^2 - 4ac',
            note: 'Mirvik savolingiz bo‘yicha formulalarni shu doskaga tartib bilan yozib beradi.',
          },
        ];

  return (
    <div
      style={{ touchAction: 'pan-y' }}
      className="w-full h-full overflow-y-auto bg-[radial-gradient(#E2E8F0_1px,transparent_1px)] [background-size:20px_20px] bg-[#FDFEFE] px-4 sm:px-8 pt-24 sm:pt-20 pb-6 flex flex-col items-center"
    >
      <div className="w-full max-w-3xl my-auto flex flex-col gap-3.5">
        {displaySteps.map((step, idx) => (
          <div
            key={idx}
            className="rounded-2xl bg-white border border-[#E2E8F0] shadow-[0_6px_22px_rgba(15,23,42,0.04)] px-4 sm:px-6 py-4 flex flex-col gap-2.5"
          >
            <div className="flex items-center gap-2.5">
              <span className="w-6 h-6 rounded-full bg-[#EFF6FF] border border-[#BFDBFE] text-[#1D4ED8] text-xs font-extrabold flex items-center justify-center shrink-0">
                {idx + 1}
              </span>
              <h3 className="text-sm sm:text-[15px] font-extrabold text-[#0F172A]">
                <InlineMathText text={step.title} mathTone="cyan" />
              </h3>
            </div>

            {step.formula && (
              <div className="w-full overflow-x-auto py-2 px-3 rounded-xl bg-[#F8FAFC] border border-[#F1F5F9] text-center">
                <Latex
                  math={stripOuterDollar(step.formula)}
                  displayMode
                  tone="bright"
                  className="text-base sm:text-lg"
                />
              </div>
            )}

            {step.note && (
              <p className="text-xs sm:text-[13.5px] text-[#475569] leading-relaxed">
                <InlineMathText text={step.note} mathTone="green" />
              </p>
            )}
          </div>
        ))}
      </div>
    </div>
  );
};

/* ============================================================================
   MULTI-SCENE MAFS ROUTER (`MathBoard`)
   ============================================================================ */
export const MathBoard = forwardRef<MathBoardHandle, MathBoardProps>(
  (
    {
      config,
      model,
      autoTeachingActive = false,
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
    const positionSetterRef = useRef<((patch: InteractivePositionPatch) => void) | null>(null);
    const [stageSize, setStageSize] = useState<{ w: number; h: number }>({ w: 960, h: 580 });

    const registerPositionSetter = useMemo(
      () => (fn: (patch: InteractivePositionPatch) => void) => {
        positionSetterRef.current = fn;
      },
      []
    );

    useImperativeHandle(
      ref,
      () => ({
        setInteractivePosition: (patch) => {
          positionSetterRef.current?.(patch);
        },
      }),
      []
    );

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

    // Track active `.mafs-movable-point` DOM element during autonomous teaching choreography
    useLayoutEffect(() => {
      if (!autoTeachingActive || config.scene_type === 'chalkboard') return;
      let rafId = 0;
      const syncPointer = () => {
        const stageEl = stageRef.current;
        const anchorEl = pointerAnchorRef.current;
        if (stageEl && anchorEl) {
          const stageRect = stageEl.getBoundingClientRect();
          const handles = stageEl.querySelectorAll('.mafs-movable-point');
          const targetEl = handles.length > 0 ? handles[handles.length - 1] : undefined;
          if (targetEl && stageRect.width > 40) {
            const r = targetEl.getBoundingClientRect();
            const leftPx = clamp(r.left + r.width * 0.5 - stageRect.left, 18, stageSize.w - 80);
            const topPx = clamp(r.top + r.height * 0.5 - stageRect.top, 48, stageSize.h - 48);
            anchorEl.style.transform = `translate3d(${leftPx.toFixed(1)}px, ${topPx.toFixed(1)}px, 0)`;
          }
        }
        rafId = requestAnimationFrame(syncPointer);
      };
      rafId = requestAnimationFrame(syncPointer);
      return () => cancelAnimationFrame(rafId);
    }, [autoTeachingActive, config.scene_type, stageSize.h, stageSize.w]);

    const sharedProps: SharedSceneProps = {
      stageSize,
      config,
      model,
      autoTeachingActive,
      userPointerDownRef,
      liveBoardRef,
      lookAtRef,
      onStudentPointDrag,
      registerPositionSetter,
    };

    const sceneType: SceneType = config.scene_type || 'functions';

    return (
      <div
        ref={stageRef}
        onPointerDownCapture={() => {
          userPointerDownRef.current = true;
          onUserPointerInterrupt?.();
        }}
        style={{ touchAction: sceneType === 'chalkboard' ? 'pan-y' : 'none' }}
        className="relative w-full h-full rounded-[24px] overflow-hidden border border-[#E2E8F0] bg-white shadow-[0_8px_30px_rgba(15,23,42,0.05)]"
      >
        {/* Autonomous Mini Mirvik Pointer */}
        {sceneType !== 'chalkboard' && (
          <div
            ref={pointerAnchorRef}
            style={{ top: 0, left: 0, willChange: 'transform' }}
            className="pointer-events-none absolute z-20"
          >
            <MiniMirvikPointer mood={autoTeachingMood} visible={autoTeachingActive} />
          </div>
        )}

        {sceneType === 'pythagoras' ? (
          <PythagorasScene {...sharedProps} />
        ) : sceneType === 'unit_circle' ? (
          <UnitCircleScene {...sharedProps} />
        ) : sceneType === 'vectors' ? (
          <VectorsScene {...sharedProps} />
        ) : sceneType === 'derivative' ? (
          <CalculusScene {...sharedProps} calculusType="derivative" />
        ) : sceneType === 'integral' ? (
          <CalculusScene {...sharedProps} calculusType="integral" />
        ) : sceneType === 'chalkboard' ? (
          <ChalkboardScene
            steps={config.steps}
            liveBoardRef={liveBoardRef}
            lookAtRef={lookAtRef}
          />
        ) : (
          <MultiFunctionsScene {...sharedProps} />
        )}
      </div>
    );
  }
);
MathBoard.displayName = 'MathBoard';
