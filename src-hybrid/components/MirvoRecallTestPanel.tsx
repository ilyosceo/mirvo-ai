import React, { useState } from 'react';
import {
  Crosshair,
  Eraser,
  Lock,
  RotateCcw,
  ShieldAlert,
  Sliders,
  Tag,
  Terminal,
  Unlock,
  Zap,
} from 'lucide-react';
import type {
  HighlightStyle,
  MirvoBundleManifest,
  VisualRuntimeState,
} from '../mirvo-runtime/protocol';
import type {
  CommandTraceEntry,
  VisualHostController,
} from '../mirvo-runtime/VisualHostController';

export interface MirvoRecallTestPanelProps {
  manifest: MirvoBundleManifest;
  controller: VisualHostController;
  runtimeState: VisualRuntimeState | null;
  traces: CommandTraceEntry[];
  onClearTraces: () => void;
  onSimulateRecallScene?: (stepId: string, noteUz: string) => void;
}

const PARAM_PRESETS: Array<{ label: string; U: number; R: number }> = [
  { label: '12V / 4Ω (3.0A)', U: 12, R: 4 },
  { label: '24V / 4Ω (6.0A)', U: 24, R: 4 },
  { label: '12V / 8Ω (1.5A)', U: 12, R: 8 },
  { label: '18V / 2Ω (9.0A)', U: 18, R: 2 },
  { label: '6V / 12Ω (0.5A)', U: 6, R: 12 },
];

export const MirvoRecallTestPanel: React.FC<MirvoRecallTestPanelProps> = ({
  manifest,
  controller,
  runtimeState,
  traces,
  onClearTraces,
  onSimulateRecallScene,
}) => {
  const [transitionMode, setTransitionMode] = useState<'animate' | 'snap'>('animate');
  const [hlStyle, setHlStyle] = useState<HighlightStyle>('pulse');
  const [selectedSlot, setSelectedSlot] = useState<string>('resistor.caption');
  const [customLabelText, setCustomLabelText] = useState<string>('Toraygan maktab koridori');

  const safeSlots = Object.entries(manifest.slots).filter(([, spec]) => spec.analogySafe);
  const elementEntries = Object.entries(manifest.elements);

  const handleApplyCustomSlot = () => {
    if (!customLabelText.trim()) return;
    void controller.setLabels({ [selectedSlot]: customLabelText.trim() });
  };

  const handleTestForbiddenTermGuard = () => {
    // Deliberately attempt to overwrite an immutable scientific term (analogySafe: false)
    void controller.setLabels({ 'battery.term': 'Yurak Nasosi (Noto‘g‘ri!)' });
  };

  const handleTestUnknownStepGuard = () => {
    void controller.goto('s99-nonexistent', { transition: transitionMode });
  };

  return (
    <aside className="w-full rounded-2xl bg-white border border-[#E3DFD7] p-4 flex flex-col gap-4 text-xs text-[#161615]">
      <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-[#EFECE6]">
        <div className="flex items-center gap-2">
          <Terminal className="w-4 h-4 text-[#E0562B]" />
          <h3 className="font-display text-sm font-extrabold tracking-tight">
            Phase 3 Recall & MessageChannel Sinov Pulti
          </h3>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() =>
              void controller.setMode(runtimeState?.mode === 'interact' ? 'view' : 'interact')
            }
            className={`h-7 px-2.5 rounded-lg font-bold inline-flex items-center gap-1.5 border cursor-pointer transition-colors ${
              runtimeState?.mode === 'interact'
                ? 'bg-[#CCFBF1] border-[#0F766E] text-[#0F766E]'
                : 'bg-[#FEF3C7] border-[#D97706] text-[#92400E]'
            }`}
          >
            {runtimeState?.mode === 'interact' ? (
              <>
                <Unlock className="w-3.5 h-3.5" />
                <span>Mode: interact (Ochiq)</span>
              </>
            ) : (
              <>
                <Lock className="w-3.5 h-3.5" />
                <span>Mode: view (Qulflangan)</span>
              </>
            )}
          </button>

          <button
            type="button"
            onClick={() => void controller.reset()}
            className="h-7 px-2.5 rounded-lg bg-[#F2EFE9] hover:bg-[#E5E0D8] border border-[#D6D1C7] font-bold inline-flex items-center gap-1 cursor-pointer"
          >
            <RotateCcw className="w-3 h-3" />
            <span>Reset</span>
          </button>
        </div>
      </div>

      {/* 1. GOTO STEP CHECKPOINTS */}
      <div className="flex flex-col gap-2">
        <div className="flex items-center justify-between">
          <span className="font-mono text-[11px] font-bold text-[#5C5953] uppercase tracking-wider">
            1. goto(stepId) — Sahna Qayta Chaqiruvi (No Regen)
          </span>
          <div className="inline-flex rounded-lg border border-[#D6D1C7] overflow-hidden text-[11px] font-bold">
            <button
              type="button"
              onClick={() => setTransitionMode('animate')}
              className={`px-2 py-0.5 cursor-pointer ${
                transitionMode === 'animate' ? 'bg-[#161615] text-white' : 'bg-[#FBF9F5]'
              }`}
            >
              animate
            </button>
            <button
              type="button"
              onClick={() => setTransitionMode('snap')}
              className={`px-2 py-0.5 cursor-pointer ${
                transitionMode === 'snap' ? 'bg-[#161615] text-white' : 'bg-[#FBF9F5]'
              }`}
            >
              snap
            </button>
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5">
          {manifest.steps.map((st, idx) => {
            const active = runtimeState?.stepId === st.id;
            return (
              <button
                key={st.id}
                type="button"
                onClick={() => {
                  void controller.goto(st.id, { transition: transitionMode });
                  onSimulateRecallScene?.(
                    st.id,
                    `Phase 3 Recall → "${st.id}" sahnasiga sakrab yangi so‘z bilan qayta tushuntirish`
                  );
                }}
                className={`px-2.5 py-2 rounded-xl border text-left transition-all cursor-pointer ${
                  active
                    ? 'bg-[#1B4DFF] border-[#1034B8] text-white font-bold'
                    : 'bg-[#FBF9F5] hover:bg-[#F2EFE9] border-[#E3DFD7] text-[#161615]'
                }`}
              >
                <div className="font-mono text-[10px] opacity-80">{`${idx + 1}. ${st.id}`}</div>
                <div className="truncate font-semibold mt-0.5">
                  {`U=${st.params.U}V · R=${st.params.R}Ω`}
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* 2. HIGHLIGHT TARGET ELEMENTS */}
      <div className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="font-mono text-[11px] font-bold text-[#5C5953] uppercase tracking-wider inline-flex items-center gap-1">
            <Crosshair className="w-3.5 h-3.5 text-[#1B4DFF]" />
            <span>2. highlight([data-m-id])</span>
          </span>

          <div className="flex items-center gap-1.5">
            {(['pulse', 'ring', 'dim-others'] as HighlightStyle[]).map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => setHlStyle(st)}
                className={`px-2 py-0.5 rounded-md border font-mono text-[10.5px] cursor-pointer ${
                  hlStyle === st
                    ? 'bg-[#E0562B] border-[#C2410C] text-white font-bold'
                    : 'bg-[#FBF9F5] border-[#D6D1C7] text-[#5C5953]'
                }`}
              >
                {st}
              </button>
            ))}
            <button
              type="button"
              onClick={() => void controller.clearHighlight()}
              title="Highlightni tozalash"
              className="px-2 py-0.5 rounded-md bg-[#F2EFE9] hover:bg-[#E5E0D8] border border-[#D6D1C7] text-[10.5px] font-bold inline-flex items-center gap-1 cursor-pointer"
            >
              <Eraser className="w-3 h-3" />
              <span>Tozalash</span>
            </button>
          </div>
        </div>

        <div className="flex flex-wrap gap-1.5">
          {elementEntries.map(([elId, desc]) => (
            <button
              key={elId}
              type="button"
              title={desc}
              onClick={() => void controller.highlight([elId], { style: hlStyle, ttlMs: 4200 })}
              className="px-2.5 py-1 rounded-lg bg-[#FBF9F5] hover:bg-[#EFF6FF] border border-[#D6D1C7] hover:border-[#1B4DFF] font-mono text-[11px] font-semibold text-[#161615] cursor-pointer transition-colors"
            >
              #{elId}
            </button>
          ))}
        </div>
      </div>

      {/* 3. SET PARAMS & SET CONTEXTUAL LABELS */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        <div className="rounded-xl bg-[#FBF9F5] border border-[#E3DFD7] p-3 flex flex-col gap-2">
          <div className="font-mono text-[11px] font-bold text-[#5C5953] inline-flex items-center gap-1">
            <Sliders className="w-3.5 h-3.5 text-[#1B4DFF]" />
            <span>3. setParams(U, R)</span>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {PARAM_PRESETS.map((p) => (
              <button
                key={p.label}
                type="button"
                onClick={() => void controller.setParams({ U: p.U, R: p.R }, transitionMode)}
                className="px-2.5 py-1 rounded-lg bg-white hover:bg-[#EFF6FF] border border-[#D6D1C7] font-mono text-[11px] font-semibold cursor-pointer"
              >
                {p.label}
              </button>
            ))}
          </div>
        </div>

        <div className="rounded-xl bg-[#FBF9F5] border border-[#E3DFD7] p-3 flex flex-col gap-2">
          <div className="font-mono text-[11px] font-bold text-[#5C5953] inline-flex items-center gap-1">
            <Tag className="w-3.5 h-3.5 text-[#E0562B]" />
            <span>4. setLabels(analogySafe)</span>
          </div>
          <div className="flex items-center gap-1.5">
            <select
              value={selectedSlot}
              onChange={(e) => setSelectedSlot(e.target.value)}
              className="h-8 px-2 rounded-lg bg-white border border-[#D6D1C7] font-mono text-[11px] focus:outline-none"
            >
              {safeSlots.map(([slotKey]) => (
                <option key={slotKey} value={slotKey}>
                  {slotKey}
                </option>
              ))}
            </select>
            <input
              type="text"
              value={customLabelText}
              onChange={(e) => setCustomLabelText(e.target.value)}
              placeholder="Analogiya yorlig‘i..."
              className="flex-1 min-w-0 h-8 px-2.5 rounded-lg bg-white border border-[#D6D1C7] text-xs focus:outline-none focus:border-[#1B4DFF]"
            />
            <button
              type="button"
              onClick={handleApplyCustomSlot}
              className="h-8 px-2.5 rounded-lg bg-[#161615] hover:bg-[#292524] text-white font-bold text-[11px] cursor-pointer shrink-0"
            >
              Yozish
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
            <button
              type="button"
              onClick={handleTestForbiddenTermGuard}
              className="px-2 py-1 rounded-md bg-[#FFF1F2] hover:bg-[#FFE4E6] border border-[#FECDD3] text-[#BE123C] text-[10.5px] font-bold inline-flex items-center gap-1 cursor-pointer"
            >
              <ShieldAlert className="w-3 h-3" />
              <span>Himoya testi: battery.term ni buzish</span>
            </button>
            <button
              type="button"
              onClick={handleTestUnknownStepGuard}
              className="px-2 py-1 rounded-md bg-[#FFF1F2] hover:bg-[#FFE4E6] border border-[#FECDD3] text-[#BE123C] text-[10.5px] font-bold inline-flex items-center gap-1 cursor-pointer"
            >
              <Zap className="w-3 h-3" />
              <span>Xato step testi: s99</span>
            </button>
          </div>
        </div>
      </div>

      {/* 5. LIVE MESSAGECHANNEL ACK / TELEMETRY LOG */}
      <div className="rounded-xl bg-[#161615] text-[#F5F5F4] p-3 flex flex-col gap-1.5">
        <div className="flex items-center justify-between text-[10.5px] font-mono text-[#A8A29E]">
          <span>
            MESSAGECHANNEL PORT LOG ·{' '}
            {runtimeState
              ? `step=${runtimeState.stepId} | U=${runtimeState.params.U}V | R=${runtimeState.params.R}Ω | I=${runtimeState.derived.I}A | P=${runtimeState.derived.P}W`
              : 'ulanmoqda...'}
          </span>
          <button
            type="button"
            onClick={onClearTraces}
            className="underline hover:text-white cursor-pointer"
          >
            Tozalash
          </button>
        </div>

        <div className="max-h-36 overflow-y-auto font-mono text-[11px] flex flex-col gap-1 pr-1">
          {traces.length === 0 ? (
            <div className="text-[#78716C]">Hali buyruq yuborilmadi...</div>
          ) : (
            traces.map((tr) => (
              <div
                key={tr.id}
                className={`leading-snug break-all ${
                  tr.direction === 'cmd'
                    ? 'text-[#93C5FD]'
                    : tr.ok === false
                      ? 'text-[#FDA4AF]'
                      : tr.direction === 'ack'
                        ? 'text-[#6EE7B7]'
                        : 'text-[#FDE68A]'
                }`}
              >
                {tr.summary}
              </div>
            ))
          )}
        </div>
      </div>
    </aside>
  );
};
