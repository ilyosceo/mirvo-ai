import React from 'react';
import { Calculator } from 'lucide-react';
import type { BoardTelemetry } from '../types/board';
import { Latex } from './Latex';

export interface FormulaPanelProps {
  telemetry: BoardTelemetry;
}

export const FormulaPanel: React.FC<FormulaPanelProps> = ({ telemetry }) => {
  const [a, b] = telemetry.bounds;
  const xStr = telemetry.x.toFixed(2);
  const fxStr = Number.isFinite(telemetry.fx) ? telemetry.fx.toFixed(3) : '\\text{—}';
  const dfxStr = Number.isFinite(telemetry.dfx) ? telemetry.dfx.toFixed(3) : '\\text{—}';
  const intStr = telemetry.integral.toFixed(4);
  const riemStr = telemetry.riemannSum.toFixed(4);
  const errStr = telemetry.riemannError.toFixed(4);

  return (
    <section className="bg-[#0F172A] border border-slate-800/90 rounded-2xl p-3.5 sm:p-4 shadow-xl flex flex-col gap-3">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-xs sm:text-sm font-extrabold uppercase tracking-wider text-[#F8FAFC] inline-flex items-center gap-1.5">
          <Calculator className="w-4 h-4 text-[#38BDF8]" />
          Jonli KaTeX Matematik Panel
        </h2>
        <span className="text-[11px] font-mono px-2.5 py-0.5 rounded-full bg-[#070B14] border border-slate-800 text-slate-300">
          {telemetry.isSymbolicDerivative ? 'Ramziy + Sonli' : 'Markaziy ayirma (h=10⁻⁴)'}
        </span>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-2.5">
        {/* 1. Primary Function f(x) */}
        <div className="rounded-xl bg-[#070B14] border border-slate-800/90 p-3 flex flex-col justify-between gap-1.5">
          <div className="flex items-center justify-between text-[11px] text-slate-400 font-medium">
            <span>Asosiy funksiya</span>
            <span className="font-mono text-[#38BDF8]">f({xStr}) = {fxStr}</span>
          </div>
          <div className="py-0.5">
            <Latex math={`f(x) = ${telemetry.fnLatex}`} tone="cyan" />
          </div>
        </div>

        {/* 2. Symbolic Derivative f'(x) */}
        <div className="rounded-xl bg-[#070B14] border border-slate-800/90 p-3 flex flex-col justify-between gap-1.5">
          <div className="flex items-center justify-between text-[11px] text-slate-400 font-medium">
            <span>Hosila formulasi</span>
            <span className="font-mono text-[#C4B5FD]">
              {telemetry.isSymbolicDerivative ? 'mathjs.derivative' : 'sonli'}
            </span>
          </div>
          <div className="py-0.5">
            <Latex math={`f'(x) = ${telemetry.derivativeLatex}`} tone="violet" />
          </div>
        </div>

        {/* 3. Derivative at Current Point x0 */}
        <div className="rounded-xl bg-[#070B14] border border-slate-800/90 p-3 flex flex-col justify-between gap-1.5">
          <div className="flex items-center justify-between text-[11px] text-slate-400 font-medium">
            <span>Joriy nuqtadagi hosila</span>
            {telemetry.isNearExtremum && (
              <span className="px-1.5 py-0.5 rounded bg-[#22C55E]/20 border border-[#22C55E]/50 text-[#4ADE80] font-bold text-[10px]">
                Ekstremum!
              </span>
            )}
          </div>
          <div className="py-0.5">
            <Latex math={`f'(${xStr}) = ${dfxStr}`} tone="green" />
          </div>
        </div>

        {/* 4. Tangent Line Equation */}
        <div className="rounded-xl bg-[#070B14] border border-slate-800/90 p-3 flex flex-col justify-between gap-1.5">
          <div className="flex items-center justify-between text-[11px] text-slate-400 font-medium">
            <span>Urinma chiziq tenglamasi</span>
            <span className="font-mono text-[#4ADE80]">
              Δx={telemetry.slopeStepDx}, Δy={telemetry.slopeStepDy.toFixed(2)}
            </span>
          </div>
          <div className="py-0.5">
            <Latex math={telemetry.tangentLatex} tone="green" />
          </div>
        </div>

        {/* 5. Definite Integral (Trapezoidal Rule) */}
        <div className="rounded-xl bg-[#070B14] border border-slate-800/90 p-3 flex flex-col justify-between gap-1.5">
          <div className="flex items-center justify-between text-[11px] text-slate-400 font-medium">
            <span>Aniq integral (Trapetsiya)</span>
            <span className="font-mono text-[#FBBF24]">
              [{a.toFixed(2)}, {b.toFixed(2)}]
            </span>
          </div>
          <div className="py-0.5">
            <Latex
              math={`\\int_{${a.toFixed(2)}}^{${b.toFixed(2)}} f(x)\\,dx \\approx ${intStr}`}
              tone="amber"
            />
          </div>
        </div>

        {/* 6. Midpoint Riemann Sum Comparison */}
        <div className="rounded-xl bg-[#070B14] border border-slate-800/90 p-3 flex flex-col justify-between gap-1.5">
          <div className="flex items-center justify-between text-[11px] text-slate-400 font-medium">
            <span>Riman yig‘indisi (N={telemetry.riemannN})</span>
            <span className="font-mono text-slate-300">|Δ| = {errStr}</span>
          </div>
          <div className="py-0.5">
            <Latex
              math={`\\sum_{i=1}^{${telemetry.riemannN}} f(x_i^*)\\Delta x \\approx ${riemStr}`}
              tone="amber"
            />
          </div>
        </div>
      </div>
    </section>
  );
};
