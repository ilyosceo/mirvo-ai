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
import { AlertCircle, Code2, Eye, FunctionSquare, Layers, Sigma, TrendingUp } from 'lucide-react';
import {
  FORMULA_PRESETS,
  type BoardConfig,
  type BoardLayersConfig,
  type BoardMode,
  type BoardTelemetry,
  type FormulaPresetItem,
} from '../types/board';
import {
  compileMathExpression,
  computeIntegralAndPolygons,
  computeMidpointRiemann,
  type CompiledMathModel,
} from '../utils/mathEngine';
import { Latex } from './Latex';

export interface MathBoardProps {
  config: BoardConfig;
  model: CompiledMathModel;
  telemetry: BoardTelemetry;
  onApplyFormula: (nextFn: string, presetPatch?: { x: number; bounds: [number, number] }) => string | null;
  onModeChange: (mode: BoardMode) => void;
  onPointChange: (nextX: number) => void;
  onBoundsChange: (nextBounds: [number, number]) => void;
  onLayersChange: (patch: Partial<BoardLayersConfig>) => void;
}

const MODE_TABS: Array<{ id: BoardMode; label: string; icon: React.ReactNode }> = [
  { id: 'hybrid', label: 'Hammasi (Gibrid)', icon: <Layers className="w-3.5 h-3.5" /> },
  { id: 'derivative', label: 'Hosila (Urinma)', icon: <TrendingUp className="w-3.5 h-3.5" /> },
  { id: 'integral', label: 'Integral (Yuza)', icon: <Sigma className="w-3.5 h-3.5" /> },
  { id: 'json', label: 'JSON Dvigatel', icon: <Code2 className="w-3.5 h-3.5" /> },
];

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
  onApplyFormula,
  onModeChange,
  onPointChange,
  onBoundsChange,
  onLayersChange,
}) => {
  const stageRef = useRef<HTMLDivElement | null>(null);
  const [stageSize, setStageSize] = useState<{ w: number; h: number }>({ w: 720, h: 430 });
  const [draftFn, setDraftFn] = useState<string>(config.fn);
  const [formulaError, setFormulaError] = useState<string | null>(null);

  useEffect(() => {
    setDraftFn(config.fn);
    setFormulaError(null);
  }, [config.fn]);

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
      // Step gently past point discontinuities such as x = 0 in 1/x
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

  // Propagate movable point changes upward to unified BoardConfig state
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

  // Sync movable points when BoardConfig changes via formula input, preset, or JSON Apply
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

  const handleFormulaSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const probe = compileMathExpression(draftFn);
    if (!probe.ok) {
      setFormulaError(probe.errorUz);
      return;
    }
    const err = onApplyFormula(probe.normalizedExpr);
    setFormulaError(err);
  };

  const handleSelectPreset = (preset: FormulaPresetItem) => {
    setDraftFn(preset.fn);
    setFormulaError(null);
    onApplyFormula(preset.fn, { x: preset.x, bounds: preset.bounds });
  };

  const stepDx = telemetry.slopeStepDx;
  const stepDy = Number.isFinite(slope) ? slope * stepDx : 0;

  return (
    <div className="flex flex-col gap-3 bg-[#0F172A] border border-slate-800/90 rounded-2xl p-3 sm:p-4 shadow-xl">
      {/* Formula Input Bar + 5 Pure Formula Fill Presets */}
      <div className="flex flex-col gap-2">
        <form onSubmit={handleFormulaSubmit} className="flex flex-wrap sm:flex-nowrap items-center gap-2">
          <div className="relative flex-1 min-w-[210px]">
            <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-xs font-mono font-bold text-[#38BDF8] flex items-center gap-1">
              <FunctionSquare className="w-3.5 h-3.5" />
              f(x) =
            </span>
            <input
              type="text"
              value={draftFn}
              onChange={(e) => {
                setDraftFn(e.target.value);
                if (formulaError) setFormulaError(null);
              }}
              placeholder="Istalgan formula: sin(x), x^3 - 3*x, abs(x), 1/x..."
              aria-label="Matematik formula kiritish"
              className="w-full h-10 pl-16 pr-3 rounded-xl bg-[#070B14] border border-slate-700/80 text-sm font-mono text-[#F8FAFC] placeholder:text-slate-500 focus:outline-none focus:border-[#38BDF8] transition-colors"
            />
          </div>
          <button
            type="submit"
            className="h-10 px-5 rounded-xl bg-[#38BDF8] hover:bg-[#0EA5E9] active:scale-[0.98] text-[#070B14] font-extrabold text-xs sm:text-sm tracking-wide transition-all cursor-pointer shrink-0 shadow-[0_0_20px_rgba(56,189,248,0.28)]"
          >
            Chizish
          </button>
        </form>

        {formulaError && (
          <div
            role="alert"
            className="flex items-center gap-2 px-3 py-2 rounded-xl bg-rose-950/80 border border-rose-500/60 text-rose-200 text-xs"
          >
            <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />
            <span>{formulaError}</span>
          </div>
        )}

        {/* 5 Quick Formula Fillers (strictly populate input & update mathjs — zero mock replies) */}
        <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
          <span className="text-[11px] text-slate-400 font-medium shrink-0 mr-0.5">Tezkor namuna:</span>
          {FORMULA_PRESETS.map((preset) => {
            const active = config.fn.replace(/\s+/g, '') === preset.fn.replace(/\s+/g, '');
            return (
              <button
                key={preset.label}
                type="button"
                onClick={() => handleSelectPreset(preset)}
                className={`px-2.5 py-1 rounded-lg font-mono text-[11.5px] border transition-all shrink-0 cursor-pointer ${
                  active
                    ? 'bg-[#38BDF8]/20 border-[#38BDF8] text-[#38BDF8] font-semibold'
                    : 'bg-[#070B14]/70 border-slate-800 text-slate-300 hover:border-slate-600 hover:text-white'
                }`}
              >
                {preset.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* 4 Mode Buttons + Layer Switches + Riemann N = 4..60 Slider */}
      <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-2 pt-1 border-t border-slate-800/80">
        <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-1.5">
          {MODE_TABS.map((tab) => {
            const active = config.mode === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => onModeChange(tab.id)}
                className={`h-8 px-3 rounded-xl text-xs font-semibold inline-flex items-center justify-center gap-1.5 border transition-all cursor-pointer ${
                  active
                    ? 'bg-[#38BDF8] border-[#38BDF8] text-[#070B14] shadow-sm'
                    : 'bg-[#070B14]/80 border-slate-800 text-slate-300 hover:border-slate-600 hover:text-white'
                }`}
              >
                {tab.icon}
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>

        {/* Fine-Grained Layer Toggles & Riemann Slider */}
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => onLayersChange({ derivative: !config.layers.derivative })}
            className={`h-7 px-2.5 rounded-lg text-[11px] font-medium border inline-flex items-center gap-1 cursor-pointer transition-colors ${
              config.layers.derivative
                ? 'bg-[#A78BFA]/20 border-[#A78BFA]/70 text-[#DDD6FE]'
                : 'bg-[#070B14]/60 border-slate-800 text-slate-400'
            }`}
          >
            <Eye className="w-3 h-3" />
            <span>f&apos;(x) shtrix</span>
          </button>

          <button
            type="button"
            onClick={() => onLayersChange({ tangent: !config.layers.tangent })}
            className={`h-7 px-2.5 rounded-lg text-[11px] font-medium border inline-flex items-center gap-1 cursor-pointer transition-colors ${
              config.layers.tangent
                ? 'bg-[#22C55E]/20 border-[#22C55E]/70 text-[#86EFAC]'
                : 'bg-[#070B14]/60 border-slate-800 text-slate-400'
            }`}
          >
            <span>Urinma + Δx</span>
          </button>

          <button
            type="button"
            onClick={() => onLayersChange({ integral: !config.layers.integral })}
            className={`h-7 px-2.5 rounded-lg text-[11px] font-medium border inline-flex items-center gap-1 cursor-pointer transition-colors ${
              config.layers.integral
                ? 'bg-[#F59E0B]/20 border-[#F59E0B]/70 text-[#FDE68A]'
                : 'bg-[#070B14]/60 border-slate-800 text-slate-400'
            }`}
          >
            <span>Yuza [a, b]</span>
          </button>

          <button
            type="button"
            onClick={() => onLayersChange({ riemann: !config.layers.riemann })}
            className={`h-7 px-2.5 rounded-lg text-[11px] font-medium border inline-flex items-center gap-1 cursor-pointer transition-colors ${
              config.layers.riemann
                ? 'bg-[#F59E0B]/25 border-[#FBBF24] text-[#FEF08A]'
                : 'bg-[#070B14]/60 border-slate-800 text-slate-400'
            }`}
          >
            <span>Riman</span>
          </button>

          <label className="h-7 px-2.5 rounded-lg bg-[#070B14]/80 border border-slate-800 inline-flex items-center gap-2 text-[11px] font-mono text-[#FBBF24]">
            <span>N={config.layers.riemannN}</span>
            <input
              type="range"
              min={4}
              max={60}
              step={1}
              value={config.layers.riemannN}
              onChange={(e) =>
                onLayersChange({
                  riemann: true,
                  riemannN: Number(e.target.value),
                })
              }
              aria-label="Riman to‘rtburchaklari soni N"
              className="w-20 accent-[#F59E0B] cursor-pointer"
            />
          </label>
        </div>
      </div>

      {/* 60 FPS Mafs Coordinate Canvas (with strict touch-action: none) */}
      <div
        ref={stageRef}
        style={{ touchAction: 'none' }}
        className="relative w-full h-[360px] sm:h-[430px] lg:h-[480px] rounded-xl overflow-hidden border border-slate-800 bg-[#0B1120]"
      >
        {/* Live Top HUD Badges */}
        <div className="pointer-events-none absolute top-2.5 inset-x-3 z-10 flex flex-wrap items-start justify-between gap-2">
          <div className="px-3 py-1.5 rounded-xl bg-[#070B14]/90 border border-[#38BDF8]/35 backdrop-blur-md shadow-md">
            <Latex math={`f(x) = ${telemetry.fnLatex}`} tone="cyan" className="text-xs sm:text-sm" />
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <span className="px-2.5 py-1 rounded-lg bg-[#070B14]/90 border border-[#F43F5E]/45 font-mono text-[11px] text-[#FDA4AF]">
              P({px.toFixed(2)}, {hasValidPoint ? py.toFixed(2) : '—'})
            </span>
            <span
              className={`px-2.5 py-1 rounded-lg bg-[#070B14]/90 border font-mono text-[11px] ${
                telemetry.isNearExtremum
                  ? 'border-[#4ADE80] text-[#4ADE80] font-bold'
                  : 'border-[#22C55E]/40 text-[#86EFAC]'
              }`}
            >
              f&apos;({px.toFixed(2)}) = {Number.isFinite(slope) ? slope.toFixed(2) : '—'}
            </span>
            {(config.layers.integral || config.layers.riemann) && (
              <span className="px-2.5 py-1 rounded-lg bg-[#070B14]/90 border border-[#F59E0B]/45 font-mono text-[11px] text-[#FBBF24]">
                ∫[{boundA.toFixed(2)}, {boundB.toFixed(2)}] = {telemetry.integral.toFixed(3)}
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
                fillOpacity={0.22}
                strokeOpacity={0.55}
                weight={1.5}
              />
            ))}

          {/* 2. Midpoint Riemann Sum Rectangles (#F59E0B, N = 4..60) */}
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
                  <Point x={rect.xm} y={Math.max(-45, Math.min(45, rect.height))} color="#FBBF24" opacity={0.85} />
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

          {/* 3. Symbolic/Numerical Derivative Graph f'(x) (Dashed Violet #A78BFA) */}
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

        {/* Bottom Legend */}
        <div className="pointer-events-none absolute bottom-2 inset-x-3 flex flex-wrap items-center justify-between gap-2 text-[10.5px] font-mono text-slate-300">
          <div className="flex flex-wrap items-center gap-3 bg-[#070B14]/85 px-2.5 py-1 rounded-lg border border-slate-800/90">
            <span className="inline-flex items-center gap-1">
              <i className="w-2.5 h-0.5 bg-[#38BDF8] inline-block" /> f(x)
            </span>
            <span className="inline-flex items-center gap-1">
              <i className="w-2.5 h-0.5 bg-[#A78BFA] inline-block" /> f&apos;(x)
            </span>
            <span className="inline-flex items-center gap-1">
              <i className="w-2.5 h-0.5 bg-[#22C55E] inline-block" /> Urinma
            </span>
            <span className="inline-flex items-center gap-1">
              <i className="w-2 h-2 rounded-full bg-[#F43F5E] inline-block" /> P nuqta
            </span>
            <span className="inline-flex items-center gap-1">
              <i className="w-2 h-2 rounded-full bg-[#F59E0B] inline-block" /> a, b yuza
            </span>
          </div>
          <span className="hidden sm:inline bg-[#070B14]/85 px-2 py-0.5 rounded-md border border-slate-800 text-slate-400">
            P hamda a, b nuqtalarni surib ko‘ring (60 FPS)
          </span>
        </div>
      </div>
    </div>
  );
};
