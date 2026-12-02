import React, { useEffect, useMemo, useRef, useState } from 'react';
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
import type { BoardConfig, BoardTelemetry } from '../types/board';
import {
  computeIntegralAndPolygons,
  computeMidpointRiemann,
  type CompiledMathModel,
} from '../utils/mathEngine';
import { InlineMathText, Latex } from './Latex';

export interface MathBoardProps {
  config: BoardConfig;
  model: CompiledMathModel;
  telemetry: BoardTelemetry;
  challengeText: string;
  isChecking?: boolean;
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
  onCheckChallenge,
  onPointChange,
  onBoundsChange,
}) => {
  const stageRef = useRef<HTMLDivElement | null>(null);
  const [stageSize, setStageSize] = useState<{ w: number; h: number }>({ w: 720, h: 460 });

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

  // Movable Pink Point P(x0, f(x0)) on curve (#F43F5E)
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

  // Movable Yellow Bounds a and b on X-axis (#F59E0B)
  const aMovable = useMovablePoint([config.bounds[0], 0], {
    color: '#F59E0B',
    constrain: ([nx]) => [clampX(nx), 0],
  });

  const bMovable = useMovablePoint([config.bounds[1], 0], {
    color: '#F59E0B',
    constrain: ([nx]) => [clampX(nx), 0],
  });

  useEffect(() => {
    if (Math.abs(pMovable.x - config.x) > 1e-3) {
      onPointChange(Number(pMovable.x.toFixed(3)));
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
  const slope = model.derivAt(px);
  const hasValidTangent = hasValidPoint && Number.isFinite(slope);

  const boundA = aMovable.x;
  const boundB = bMovable.x;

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
      style={{ touchAction: 'none' }}
      className="relative w-full h-full rounded-2xl overflow-hidden border border-slate-800/90 bg-[#0B1120] shadow-xl"
    >
      {/* Minimal Clean Student Top Overlay: Active Function + Current Readout Only */}
      <div className="pointer-events-none absolute top-3 inset-x-3 z-10 flex flex-wrap items-center justify-between gap-2">
        <div className="px-3 py-1.5 rounded-xl bg-[#070B14]/90 border border-[#38BDF8]/35 backdrop-blur-md shadow-md overflow-visible">
          <Latex math={`f(x) = ${telemetry.fnLatex}`} tone="cyan" className="text-xs sm:text-sm" />
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <span className="px-2.5 py-1 rounded-lg bg-[#070B14]/90 border border-[#F43F5E]/45 font-mono text-[11px] text-[#FDA4AF]">
            P({px.toFixed(2)}, {hasValidPoint ? py.toFixed(2) : '—'})
          </span>
          {config.layers.tangent && (
            <span
              className={`px-2.5 py-1 rounded-lg bg-[#070B14]/90 border font-mono text-[11px] ${
                telemetry.isNearExtremum
                  ? 'border-[#4ADE80] text-[#4ADE80] font-bold'
                  : 'border-[#22C55E]/40 text-[#86EFAC]'
              }`}
            >
              f&apos;({px.toFixed(2)}) = {Number.isFinite(slope) ? slope.toFixed(2) : '—'}
            </span>
          )}
          {(config.layers.integral || config.layers.riemann) && (
            <span className="px-2.5 py-1 rounded-lg bg-[#070B14]/90 border border-[#F59E0B]/45 font-mono text-[11px] text-[#FBBF24]">
              Yuza [{boundA.toFixed(2)}, {boundB.toFixed(2)}] = {telemetry.integral.toFixed(2)}
            </span>
          )}
        </div>
      </div>

      <Mafs
        width={stageSize.w}
        height={stageSize.h}
        viewBox={{ x: [X_MIN, X_MAX], y: [Y_MIN, Y_MAX], padding: 0.2 }}
        pan={false}
        zoom={false}
      >
        <Coordinates.Cartesian subdivisions={2} />

        {/* 1. Integral Shaded Area Segments (#F59E0B) */}
        {config.layers.integral &&
          polygonSegments.map((pts, idx) => (
            <Polygon
              key={`int-seg-${idx}`}
              points={pts}
              color="#F59E0B"
              fillOpacity={0.24}
              strokeOpacity={0.6}
              weight={1.5}
            />
          ))}

        {/* 2. Midpoint Riemann Sum Rectangles (#F59E0B) */}
        {config.layers.riemann &&
          riemannData.rectangles.map((rect, idx) => (
            <React.Fragment key={`riem-${idx}`}>
              <Polygon
                points={rect.points}
                color="#F59E0B"
                fillOpacity={0.28}
                strokeOpacity={0.85}
                weight={1.2}
              />
              {riemannData.n <= 24 && (
                <Point
                  x={rect.xm}
                  y={Math.max(-45, Math.min(45, rect.height))}
                  color="#FBBF24"
                  opacity={0.85}
                />
              )}
            </React.Fragment>
          ))}

        {/* Dashed Boundary Drop Lines at a and b */}
        {(config.layers.integral || config.layers.riemann) && (
          <>
            {Number.isFinite(model.evalAt(boundA)) && (
              <Line.Segment
                point1={[boundA, 0]}
                point2={[boundA, safeCurveY(boundA)]}
                color="#F59E0B"
                style="dashed"
                weight={1.8}
              />
            )}
            {Number.isFinite(model.evalAt(boundB)) && (
              <Line.Segment
                point1={[boundB, 0]}
                point2={[boundB, safeCurveY(boundB)]}
                color="#F59E0B"
                style="dashed"
                weight={1.8}
              />
            )}
          </>
        )}

        {/* 3. Derivative Curve f'(x) (Dashed Violet #A78BFA) */}
        {config.layers.derivative && (
          <Plot.OfX y={model.plotDerivAt} color="#A78BFA" style="dashed" weight={2.2} opacity={0.88} />
        )}

        {/* 4. Primary Function Curve f(x) (Cyan #38BDF8, weight=3) */}
        <Plot.OfX y={model.plotEvalAt} color="#38BDF8" weight={3} />

        {/* 5. Emerald Tangent Line + Δx Slope Triangle (#22C55E) */}
        {config.layers.tangent && hasValidTangent && (
          <>
            <Polygon
              points={[
                [px, py],
                [px + stepDx, py],
                [px + stepDx, py + stepDy],
              ]}
              color="#22C55E"
              fillOpacity={0.14}
              strokeOpacity={0.35}
              weight={1}
            />
            <Line.Segment
              point1={[px, py]}
              point2={[px + stepDx, py]}
              color="#22C55E"
              style="dashed"
              weight={2}
            />
            <Line.Segment
              point1={[px + stepDx, py]}
              point2={[px + stepDx, py + stepDy]}
              color="#22C55E"
              weight={2.2}
            />
            <Line.ThroughPoints
              point1={[px, py]}
              point2={[px + 1, py + slope]}
              color="#22C55E"
              weight={2.8}
            />
            <MafsText
              x={px + stepDx * 0.5}
              y={py}
              attach={stepDy >= 0 ? 's' : 'n'}
              attachDistance={14}
              color="#4ADE80"
              size={11}
            >
              {`Δx=${stepDx}`}
            </MafsText>
            <MafsText
              x={px + stepDx}
              y={py + stepDy * 0.5}
              attach="e"
              attachDistance={10}
              color="#4ADE80"
              size={11}
            >
              {`Δy=${stepDy.toFixed(2)}`}
            </MafsText>
          </>
        )}

        {/* 6. Movable Bounds a and b on X-Axis (#F59E0B) */}
        {(config.layers.integral || config.layers.riemann) && (
          <>
            {aMovable.element}
            <MafsText x={boundA} y={0} attach="s" attachDistance={16} color="#FBBF24" size={13}>
              {`a=${boundA.toFixed(2)}`}
            </MafsText>
            {bMovable.element}
            <MafsText x={boundB} y={0} attach="n" attachDistance={16} color="#FBBF24" size={13}>
              {`b=${boundB.toFixed(2)}`}
            </MafsText>
          </>
        )}

        {/* 7. Movable Bright Pink Point P(x0, f(x0)) (#F43F5E) */}
        {pMovable.element}
        <MafsText x={px} y={py} attach="nw" attachDistance={15} color="#FDA4AF" size={13}>
          P
        </MafsText>
      </Mafs>

      {/* Clean 1-Line Lesson Challenge Pill + "Tekshirish" Button (overflow: visible — zero KaTeX scrollbars!) */}
      {challengeText && (
        <div
          style={{ overflow: 'visible' }}
          className="pointer-events-none absolute bottom-3 inset-x-3 z-10 flex items-center justify-center overflow-visible"
        >
          <div
            style={{ overflow: 'visible' }}
            className="pointer-events-auto max-w-full px-3.5 py-2 rounded-2xl bg-[#070B14]/95 border border-slate-700/85 backdrop-blur-md shadow-xl flex items-center justify-between gap-3 text-xs sm:text-[13px] text-[#F8FAFC] overflow-visible"
          >
            <div
              style={{ overflow: 'visible' }}
              className="flex items-center gap-2 min-w-0 overflow-visible"
            >
              <Target className="w-4 h-4 text-[#F43F5E] shrink-0" />
              <InlineMathText
                text={challengeText}
                mathTone="green"
                className="leading-snug overflow-visible"
              />
            </div>

            <button
              type="button"
              disabled={isChecking}
              onClick={onCheckChallenge}
              className="h-8 sm:h-9 px-3.5 rounded-xl bg-[#22C55E] hover:bg-[#16A34A] disabled:opacity-50 active:scale-[0.98] text-[#070B14] font-extrabold text-xs inline-flex items-center gap-1.5 shrink-0 cursor-pointer transition-all shadow-[0_0_14px_rgba(34,197,94,0.28)]"
            >
              <CheckCircle2 className="w-3.5 h-3.5" />
              <span>Tekshirish</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
