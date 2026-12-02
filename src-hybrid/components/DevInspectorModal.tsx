import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  Eye,
  FunctionSquare,
  Layers,
  Sigma,
  TrendingUp,
  Wrench,
  X,
} from 'lucide-react';
import {
  FORMULA_PRESETS,
  type BoardConfig,
  type BoardLayersConfig,
  type BoardMode,
  type BoardTelemetry,
  type FormulaPresetItem,
  type MirvikMood,
} from '../types/board';
import { compileMathExpression } from '../utils/mathEngine';
import { FormulaPanel } from './FormulaPanel';
import { JsonEnginePanel } from './JsonEnginePanel';

export interface DevInspectorModalProps {
  open: boolean;
  config: BoardConfig;
  telemetry: BoardTelemetry;
  mood: MirvikMood;
  onClose: () => void;
  onApplyFormula: (nextFn: string, presetPatch?: { x: number; bounds: [number, number] }) => string | null;
  onModeChange: (mode: BoardMode) => void;
  onLayersChange: (patch: Partial<BoardLayersConfig>) => void;
  onMoodSelect: (mood: MirvikMood) => void;
  onApplyJson: (rawJson: string) => { ok: boolean; errorUz?: string };
}

const MODE_TABS: Array<{ id: BoardMode; label: string; icon: React.ReactNode }> = [
  { id: 'hybrid', label: 'Hammasi (Gibrid)', icon: <Layers className="w-3.5 h-3.5" /> },
  { id: 'derivative', label: 'Hosila (Urinma)', icon: <TrendingUp className="w-3.5 h-3.5" /> },
  { id: 'integral', label: 'Integral (Yuza)', icon: <Sigma className="w-3.5 h-3.5" /> },
];

const MOOD_BUTTONS: Array<{ id: MirvikMood; label: string; dotClass: string }> = [
  { id: 'friendly', label: 'Samimiy', dotClass: 'bg-[#38BDF8]' },
  { id: 'angry', label: 'Jahldor', dotClass: 'bg-[#F43F5E]' },
  { id: 'celebrate', label: 'Quvonchli', dotClass: 'bg-[#4ADE80]' },
  { id: 'calm', label: 'Bosiq', dotClass: 'bg-[#A78BFA]' },
];

export const DevInspectorModal: React.FC<DevInspectorModalProps> = ({
  open,
  config,
  telemetry,
  mood,
  onClose,
  onApplyFormula,
  onModeChange,
  onLayersChange,
  onMoodSelect,
  onApplyJson,
}) => {
  const [draftFn, setDraftFn] = useState<string>(config.fn);
  const [formulaError, setFormulaError] = useState<string | null>(null);

  useEffect(() => {
    setDraftFn(config.fn);
    setFormulaError(null);
  }, [config.fn]);

  if (!open) return null;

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

  const handlePreset = (preset: FormulaPresetItem) => {
    setDraftFn(preset.fn);
    setFormulaError(null);
    onApplyFormula(preset.fn, { x: preset.x, bounds: preset.bounds });
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/65 backdrop-blur-sm flex justify-end">
      <div className="w-full max-w-2xl h-full bg-[#070B14] border-l border-slate-800 flex flex-col overflow-hidden shadow-2xl">
        <div className="shrink-0 px-4 py-3 bg-[#0F172A] border-b border-slate-800 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Wrench className="w-4 h-4 text-[#38BDF8]" />
            <span className="text-xs sm:text-sm font-extrabold uppercase tracking-wider text-white">
              Developer Panel (Mafs + Math.js + KaTeX + GSAP · engine: {config.engine})
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 flex items-center justify-center cursor-pointer"
            aria-label="Yopish"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-4 flex flex-col gap-4">
          {/* Formula Bar + Presets + Layer Controls */}
          <section className="bg-[#0F172A] border border-slate-800 rounded-2xl p-3.5 flex flex-col gap-3">
            <form onSubmit={handleFormulaSubmit} className="flex items-center gap-2">
              <div className="relative flex-1">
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
                  className="w-full h-9 pl-16 pr-3 rounded-xl bg-[#070B14] border border-slate-700 text-xs font-mono text-white focus:outline-none focus:border-[#38BDF8]"
                />
              </div>
              <button
                type="submit"
                className="h-9 px-4 rounded-xl bg-[#38BDF8] hover:bg-[#0EA5E9] text-[#070B14] font-bold text-xs cursor-pointer"
              >
                Chizish
              </button>
            </form>

            {formulaError && (
              <div className="flex items-center gap-2 px-3 py-2 rounded-xl bg-rose-950/80 border border-rose-500/60 text-rose-200 text-xs">
                <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />
                <span>{formulaError}</span>
              </div>
            )}

            <div className="flex flex-wrap items-center gap-1.5">
              {FORMULA_PRESETS.map((p) => (
                <button
                  key={p.label}
                  type="button"
                  onClick={() => handlePreset(p)}
                  className="px-2.5 py-1 rounded-lg bg-[#070B14] border border-slate-800 hover:border-slate-600 text-[11px] font-mono text-slate-300 cursor-pointer"
                >
                  {p.label}
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-slate-800">
              {MODE_TABS.map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => onModeChange(tab.id)}
                  className={`h-7 px-2.5 rounded-lg text-[11px] font-semibold inline-flex items-center gap-1 border cursor-pointer ${
                    config.mode === tab.id
                      ? 'bg-[#38BDF8] border-[#38BDF8] text-[#070B14]'
                      : 'bg-[#070B14] border-slate-800 text-slate-300'
                  }`}
                >
                  {tab.icon}
                  <span>{tab.label}</span>
                </button>
              ))}

              <button
                type="button"
                onClick={() => onLayersChange({ derivative: !config.layers.derivative })}
                className={`h-7 px-2.5 rounded-lg text-[11px] border inline-flex items-center gap-1 cursor-pointer ${
                  config.layers.derivative
                    ? 'bg-[#A78BFA]/20 border-[#A78BFA] text-[#DDD6FE]'
                    : 'bg-[#070B14] border-slate-800 text-slate-400'
                }`}
              >
                <Eye className="w-3 h-3" />
                <span>f&apos;(x) shtrix</span>
              </button>

              <button
                type="button"
                onClick={() => onLayersChange({ tangent: !config.layers.tangent })}
                className={`h-7 px-2.5 rounded-lg text-[11px] border cursor-pointer ${
                  config.layers.tangent
                    ? 'bg-[#22C55E]/20 border-[#22C55E] text-[#86EFAC]'
                    : 'bg-[#070B14] border-slate-800 text-slate-400'
                }`}
              >
                Urinma + Δx
              </button>

              <button
                type="button"
                onClick={() => onLayersChange({ integral: !config.layers.integral })}
                className={`h-7 px-2.5 rounded-lg text-[11px] border cursor-pointer ${
                  config.layers.integral
                    ? 'bg-[#F59E0B]/20 border-[#F59E0B] text-[#FDE68A]'
                    : 'bg-[#070B14] border-slate-800 text-slate-400'
                }`}
              >
                Yuza [a, b]
              </button>

              <button
                type="button"
                onClick={() => onLayersChange({ riemann: !config.layers.riemann })}
                className={`h-7 px-2.5 rounded-lg text-[11px] border cursor-pointer ${
                  config.layers.riemann
                    ? 'bg-[#F59E0B]/25 border-[#FBBF24] text-[#FEF08A]'
                    : 'bg-[#070B14] border-slate-800 text-slate-400'
                }`}
              >
                Riman
              </button>

              <label className="h-7 px-2.5 rounded-lg bg-[#070B14] border border-slate-800 inline-flex items-center gap-2 text-[11px] font-mono text-[#FBBF24]">
                <span>N={config.layers.riemannN}</span>
                <input
                  type="range"
                  min={4}
                  max={60}
                  step={1}
                  value={config.layers.riemannN}
                  onChange={(e) =>
                    onLayersChange({ riemann: true, riemannN: Number(e.target.value) })
                  }
                  className="w-20 accent-[#F59E0B] cursor-pointer"
                />
              </label>
            </div>
          </section>

          {/* Manual Emotion Test Buttons */}
          <section className="bg-[#0F172A] border border-slate-800 rounded-2xl p-3.5 flex items-center justify-between gap-2 flex-wrap">
            <span className="text-xs font-bold text-slate-300">Mirvik emotsiya testi:</span>
            <div className="flex flex-wrap items-center gap-1.5">
              {MOOD_BUTTONS.map((btn) => (
                <button
                  key={btn.id}
                  type="button"
                  onClick={() => onMoodSelect(btn.id)}
                  className={`h-7 px-2.5 rounded-lg text-[11px] font-semibold inline-flex items-center gap-1.5 border cursor-pointer ${
                    mood === btn.id
                      ? 'bg-slate-800 border-slate-500 text-white'
                      : 'bg-[#070B14] border-slate-800 text-slate-400'
                  }`}
                >
                  <span className={`w-2 h-2 rounded-full ${btn.dotClass}`} />
                  <span>{btn.label}</span>
                </button>
              ))}
            </div>
          </section>

          {/* Diagnostic KaTeX Panel */}
          <FormulaPanel telemetry={telemetry} />

          {/* 15-Line Live JSON Engine */}
          <JsonEnginePanel config={config} onApplyJson={onApplyJson} />
        </div>
      </div>
    </div>
  );
};
