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
    <section className="bg-white border border-[#E2E8F0] rounded-2xl p-4 shadow-xs flex flex-col gap-3">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-xs sm:text-sm font-extrabold uppercase tracking-wider text-[#0F172A] inline-flex items-center gap-1.5">
          <Calculator className="w-4 h-4 text-[#2563EB]" />
          Jonli KaTeX Matematik Panel
        </h2>
        <span className="text-[11px] font-mono px-2.5 py-0.5 rounded-full bg-[#F1F5F9] border border-[#E2E8F0] text-[#475569]">
          {telemetry.isSymbolicDerivative ? 'Ramziy + Sonli' : 'Markaziy ayirma (h=10⁻⁴)'}
        </span>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
        <div className="rounded-xl bg-[#F8FAFC] border border-[#E2E8F0] p-3 flex flex-col justify-between gap-1.5">
          <div className="flex items-center justify-between text-[11px] text-[#64748B] font-medium">
            <span>Asosiy funksiya</span>
            <span className="font-mono text-[#1D4ED8] font-semibold">f({xStr}) = {fxStr}</span>
          </div>
          <div className="py-0.5">
            <Latex math={`f(x) = ${telemetry.fnLatex}`} tone="cyan" />
          </div>
        </div>

        <div className="rounded-xl bg-[#F8FAFC] border border-[#E2E8F0] p-3 flex flex-col justify-between gap-1.5">
          <div className="flex items-center justify-between text-[11px] text-[#64748B] font-medium">
            <span>Hosila formulasi</span>
            <span className="font-mono text-[#6D28D9]">
              {telemetry.isSymbolicDerivative ? 'mathjs.derivative' : 'sonli'}
            </span>
          </div>
          <div className="py-0.5">
            <Latex math={`f'(x) = ${telemetry.derivativeLatex}`} tone="violet" />
          </div>
        </div>

        <div className="rounded-xl bg-[#F8FAFC] border border-[#E2E8F0] p-3 flex flex-col justify-between gap-1.5">
          <div className="flex items-center justify-between text-[11px] text-[#64748B] font-medium">
            <span>Joriy nuqtadagi hosila</span>
            {telemetry.isNearExtremum && (
              <span className="px-1.5 py-0.5 rounded bg-[#DCFCE7] border border-[#86EFAC] text-[#15803D] font-bold text-[10px]">
                Ekstremum!
              </span>
            )}
          </div>
          <div className="py-0.5">
            <Latex math={`f'(${xStr}) = ${dfxStr}`} tone="green" />
          </div>
        </div>

        <div className="rounded-xl bg-[#F8FAFC] border border-[#E2E8F0] p-3 flex flex-col justify-between gap-1.5">
          <div className="flex items-center justify-between text-[11px] text-[#64748B] font-medium">
            <span>Urinma tenglamasi</span>
            <span className="font-mono text-[#047857]">
              Δx={telemetry.slopeStepDx}, Δy={telemetry.slopeStepDy.toFixed(2)}
            </span>
          </div>
          <div className="py-0.5">
            <Latex math={telemetry.tangentLatex} tone="green" />
          </div>
        </div>

        <div className="rounded-xl bg-[#F8FAFC] border border-[#E2E8F0] p-3 flex flex-col justify-between gap-1.5">
          <div className="flex items-center justify-between text-[11px] text-[#64748B] font-medium">
            <span>Aniq integral</span>
            <span className="font-mono text-[#B45309]">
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

        <div className="rounded-xl bg-[#F8FAFC] border border-[#E2E8F0] p-3 flex flex-col justify-between gap-1.5">
          <div className="flex items-center justify-between text-[11px] text-[#64748B] font-medium">
            <span>Riman (N={telemetry.riemannN})</span>
            <span className="font-mono text-[#475569]">|Δ| = {errStr}</span>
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
