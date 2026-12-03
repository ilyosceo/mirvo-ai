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
  type SceneType,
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
  onSceneChange?: (scene: SceneType) => void;
  onLayersChange: (patch: Partial<BoardLayersConfig>) => void;
  onMoodSelect: (mood: MirvikMood) => void;
  onApplyJson: (rawJson: string) => { ok: boolean; errorUz?: string };
}

const SCENE_BUTTONS: Array<{ id: SceneType; label: string }> = [
  { id: 'pythagoras', label: 'Pifagor' },
  { id: 'unit_circle', label: 'Birlik aylana' },
  { id: 'vectors', label: 'Vektorlar' },
  { id: 'functions', label: 'Funksiyalar' },
  { id: 'derivative', label: 'Hosila' },
  { id: 'integral', label: 'Integral' },
  { id: 'chalkboard', label: 'Doska (KaTeX)' },
];

const MODE_TABS: Array<{ id: BoardMode; label: string; icon: React.ReactNode }> = [
  { id: 'hybrid', label: 'Hammasi (Gibrid)', icon: <Layers className="w-3.5 h-3.5" /> },
  { id: 'derivative', label: 'Hosila (Urinma)', icon: <TrendingUp className="w-3.5 h-3.5" /> },
  { id: 'integral', label: 'Integral (Yuza)', icon: <Sigma className="w-3.5 h-3.5" /> },
];

const MOOD_BUTTONS: Array<{ id: MirvikMood; label: string; dotClass: string }> = [
  { id: 'friendly', label: 'Friendly', dotClass: 'bg-[#3B66F5]' },
  { id: 'angry', label: 'Angry', dotClass: 'bg-[#F0442C]' },
  { id: 'teasing', label: 'Teasing', dotClass: 'bg-[#6366F1]' },
  { id: 'thinking', label: 'Thinking', dotClass: 'bg-[#F59E0B]' },
  { id: 'celebrate', label: 'Celebrate', dotClass: 'bg-[#22C55E]' },
  { id: 'deadpan', label: 'Deadpan', dotClass: 'bg-[#64748B]' },
  { id: 'shocked', label: 'Shocked', dotClass: 'bg-[#EC4899]' },
  { id: 'eureka', label: 'Eureka', dotClass: 'bg-[#EAB308]' },
  { id: 'sleepy', label: 'Sleepy', dotClass: 'bg-[#38BDF8]' },
  { id: 'teacher', label: 'Teacher', dotClass: 'bg-[#1D4ED8]' },
];

export const DevInspectorModal: React.FC<DevInspectorModalProps> = ({
  open,
  config,
  telemetry,
  mood,
  onClose,
  onApplyFormula,
  onModeChange,
  onSceneChange,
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
    <div className="fixed inset-0 z-50 bg-[#0F172A]/40 backdrop-blur-sm flex justify-end">
      <div className="w-full max-w-2xl h-full bg-[#F7F8FC] border-l border-[#E2E8F0] flex flex-col overflow-hidden shadow-2xl text-[#0F172A]">
        <div className="shrink-0 px-4 py-3 bg-white border-b border-[#E2E8F0] flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Wrench className="w-4 h-4 text-[#2563EB]" />
            <span className="text-xs sm:text-sm font-extrabold uppercase tracking-wider text-[#0F172A]">
              Developer Panel · engine: {config.engine}
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 rounded-xl bg-[#F1F5F9] hover:bg-[#E2E8F0] text-[#334155] flex items-center justify-center cursor-pointer"
            aria-label="Yopish"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-4 flex flex-col gap-4">
          <section className="bg-white border border-[#E2E8F0] rounded-2xl p-4 flex flex-col gap-3 shadow-xs">
            <form onSubmit={handleFormulaSubmit} className="flex items-center gap-2">
              <div className="relative flex-1">
                <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-xs font-mono font-bold text-[#2563EB] flex items-center gap-1">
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
                  className="w-full h-9 pl-16 pr-3 rounded-xl bg-[#F8FAFC] border border-[#CBD5E1] text-xs font-mono text-[#0F172A] focus:outline-none focus:border-[#2563EB]"
                />
              </div>
              <button
                type="submit"
                className="h-9 px-4 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white font-bold text-xs cursor-pointer"
              >
                Chizish
              </button>
            </form>

            {formulaError && (
              <div className="flex items-center gap-2 px-3 py-2 rounded-xl bg-[#FEF2F2] border border-[#FECACA] text-[#991B1B] text-xs">
                <AlertCircle className="w-4 h-4 text-[#DC2626] shrink-0" />
                <span>{formulaError}</span>
              </div>
            )}

            <div className="flex flex-wrap items-center gap-1.5">
              {FORMULA_PRESETS.map((p) => (
                <button
                  key={p.label}
                  type="button"
                  onClick={() => handlePreset(p)}
                  className="px-2.5 py-1 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] hover:border-[#2563EB] text-[11px] font-mono text-[#334155] cursor-pointer"
                >
                  {p.label}
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-[#F1F5F9]">
              {MODE_TABS.map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => onModeChange(tab.id)}
                  className={`h-7 px-2.5 rounded-lg text-[11px] font-semibold inline-flex items-center gap-1 border cursor-pointer ${
                    config.mode === tab.id
                      ? 'bg-[#2563EB] border-[#2563EB] text-white'
                      : 'bg-[#F8FAFC] border-[#E2E8F0] text-[#334155]'
                  }`}
                >
                  {tab.icon}
                  <span>{tab.label}</span>
                </button>
              ))}

              <button
                type="button"
                onClick={() => onLayersChange({ derivative: !config.layers.derivative })}
                className={`h-7 px-2.5 rounded-lg text-[11px] font-medium border inline-flex items-center gap-1 cursor-pointer ${
                  config.layers.derivative
                    ? 'bg-[#F5F3FF] border-[#7C3AED] text-[#6D28D9]'
                    : 'bg-[#F8FAFC] border-[#E2E8F0] text-[#64748B]'
                }`}
              >
                <Eye className="w-3 h-3" />
                <span>f&apos;(x) shtrix</span>
              </button>

              <button
                type="button"
                onClick={() => onLayersChange({ tangent: !config.layers.tangent })}
                className={`h-7 px-2.5 rounded-lg text-[11px] font-medium border cursor-pointer ${
                  config.layers.tangent
                    ? 'bg-[#ECFDF5] border-[#10B981] text-[#047857]'
                    : 'bg-[#F8FAFC] border-[#E2E8F0] text-[#64748B]'
                }`}
              >
                Urinma + Δx
              </button>

              <button
                type="button"
                onClick={() => onLayersChange({ integral: !config.layers.integral })}
                className={`h-7 px-2.5 rounded-lg text-[11px] font-medium border cursor-pointer ${
                  config.layers.integral
                    ? 'bg-[#FFFBEB] border-[#F59E0B] text-[#B45309]'
                    : 'bg-[#F8FAFC] border-[#E2E8F0] text-[#64748B]'
                }`}
              >
                Yuza [a, b]
              </button>

              <button
                type="button"
                onClick={() => onLayersChange({ riemann: !config.layers.riemann })}
                className={`h-7 px-2.5 rounded-lg text-[11px] font-medium border cursor-pointer ${
                  config.layers.riemann
                    ? 'bg-[#FEF3C7] border-[#D97706] text-[#92400E]'
                    : 'bg-[#F8FAFC] border-[#E2E8F0] text-[#64748B]'
                }`}
              >
                Riman
              </button>

              <label className="h-7 px-2.5 rounded-lg bg-[#FFFBEB] border border-[#FDE68A] inline-flex items-center gap-2 text-[11px] font-mono font-semibold text-[#B45309]">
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
                  className="w-20 accent-[#D97706] cursor-pointer"
                />
              </label>
            </div>
          </section>

          <section className="bg-white border border-[#E2E8F0] rounded-2xl p-3.5 flex items-center justify-between gap-2 flex-wrap shadow-xs">
            <span className="text-xs font-bold text-[#334155]">7-Sahna (scene_type):</span>
            <div className="flex flex-wrap items-center gap-1.5">
              {SCENE_BUTTONS.map((sc) => (
                <button
                  key={sc.id}
                  type="button"
                  onClick={() => onSceneChange?.(sc.id)}
                  className={`h-7 px-2.5 rounded-lg text-[11px] font-semibold border cursor-pointer ${
                    config.scene_type === sc.id
                      ? 'bg-[#2563EB] border-[#2563EB] text-white'
                      : 'bg-[#F8FAFC] border-[#E2E8F0] text-[#334155]'
                  }`}
                >
                  {sc.label}
                </button>
              ))}
            </div>
          </section>

          <section className="bg-white border border-[#E2E8F0] rounded-2xl p-3.5 flex items-center justify-between gap-2 flex-wrap shadow-xs">
            <span className="text-xs font-bold text-[#334155]">Mirvik emotsiya testi:</span>
            <div className="flex flex-wrap items-center gap-1.5">
              {MOOD_BUTTONS.map((btn) => (
                <button
                  key={btn.id}
                  type="button"
                  onClick={() => onMoodSelect(btn.id)}
                  className={`h-7 px-2.5 rounded-lg text-[11px] font-semibold inline-flex items-center gap-1.5 border cursor-pointer ${
                    mood === btn.id
                      ? 'bg-[#EFF6FF] border-[#2563EB] text-[#1D4ED8]'
                      : 'bg-[#F8FAFC] border-[#E2E8F0] text-[#64748B]'
                  }`}
                >
                  <span className={`w-2 h-2 rounded-full ${btn.dotClass}`} />
                  <span>{btn.label}</span>
                </button>
              ))}
            </div>
          </section>

          <FormulaPanel telemetry={telemetry} />
          <JsonEnginePanel config={config} onApplyJson={onApplyJson} />
        </div>
      </div>
    </div>
  );
};
