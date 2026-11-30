import React, { useEffect, useState } from 'react';
import { AlertTriangle, Check, Code2, Play, RotateCcw } from 'lucide-react';
import type { BoardConfig } from '../types/board';
import { formatBoardConfigJson } from '../utils/mathEngine';

export interface JsonEnginePanelProps {
  config: BoardConfig;
  highlighted?: boolean;
  onApplyJson: (rawJson: string) => { ok: boolean; errorUz?: string };
}

export const JsonEnginePanel: React.FC<JsonEnginePanelProps> = ({
  config,
  highlighted = false,
  onApplyJson,
}) => {
  const canonicalJson = formatBoardConfigJson(config);
  const [editorText, setEditorText] = useState<string>(canonicalJson);
  const [isDirty, setIsDirty] = useState<boolean>(false);
  const [errorUz, setErrorUz] = useState<string | null>(null);
  const [appliedBadge, setAppliedBadge] = useState<boolean>(false);

  // Real-time two-way sync whenever board state updates (unless user is mid-edit)
  useEffect(() => {
    if (!isDirty) {
      setEditorText(canonicalJson);
      setErrorUz(null);
    }
  }, [canonicalJson, isDirty]);

  const handleApply = () => {
    const res = onApplyJson(editorText);
    if (!res.ok) {
      setErrorUz(res.errorUz || 'JSON ma’lumotida xatolik bor.');
      setAppliedBadge(false);
      return;
    }
    setErrorUz(null);
    setIsDirty(false);
    setAppliedBadge(true);
    window.setTimeout(() => setAppliedBadge(false), 1800);
  };

  const handleResetToLive = () => {
    setEditorText(canonicalJson);
    setIsDirty(false);
    setErrorUz(null);
  };

  return (
    <section
      className={`bg-[#0F172A] rounded-2xl p-3.5 sm:p-4 shadow-xl flex flex-col gap-2.5 border transition-all ${
        highlighted
          ? 'border-[#38BDF8] ring-2 ring-[#38BDF8]/25'
          : 'border-slate-800/90'
      }`}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Code2 className="w-4 h-4 text-[#38BDF8]" />
          <h2 className="text-xs sm:text-sm font-extrabold uppercase tracking-wider text-[#F8FAFC]">
            15 Qatorlik JSON Dvigatel
          </h2>
        </div>

        <div className="flex items-center gap-1.5">
          {isDirty && (
            <button
              type="button"
              onClick={handleResetToLive}
              title="Doskaning joriy holatidan qayta o‘qish"
              className="h-7 px-2 rounded-lg bg-[#070B14] border border-slate-700 text-[11px] text-slate-300 hover:text-white inline-flex items-center gap-1 cursor-pointer"
            >
              <RotateCcw className="w-3 h-3" />
              <span>Sinxronlash</span>
            </button>
          )}
          <span className="text-[10.5px] font-mono px-2 py-0.5 rounded-md bg-[#070B14] border border-slate-800 text-[#38BDF8]">
            {isDirty ? 'tahrirlanmoqda' : 'jonli sync'}
          </span>
        </div>
      </div>

      <p className="text-[11.5px] text-slate-400 leading-relaxed">
        Doskada nuqtani sursangiz JSON real vaqtda yangilanadi. Istalgan qiymatni (masalan,{' '}
        <code className="text-[#38BDF8] font-mono">&quot;fn&quot;: &quot;0.5 * x^2 - 1&quot;</code>)
        o‘zgartirib <strong className="text-slate-200">JSON ni qo‘llash</strong> tugmasini bosing.
      </p>

      <textarea
        value={editorText}
        onChange={(e) => {
          setEditorText(e.target.value);
          setIsDirty(true);
          if (errorUz) setErrorUz(null);
        }}
        spellCheck={false}
        rows={14}
        aria-label="BoardConfig JSON muharriri"
        className="w-full rounded-xl bg-[#070B14] border border-slate-800 focus:border-[#38BDF8] focus:outline-none p-3 font-mono text-xs leading-relaxed text-[#E2E8F0] resize-y"
      />

      {errorUz && (
        <div
          role="alert"
          className="flex items-start gap-2 px-3 py-2 rounded-xl bg-rose-950/85 border border-rose-500/60 text-rose-200 text-xs"
        >
          <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
          <span>{errorUz}</span>
        </div>
      )}

      <div className="flex items-center justify-between gap-2 pt-0.5">
        <span className="text-[11px] font-mono text-slate-400">
          applyBoardJson(config) · LLM/Modal tayyor
        </span>

        <button
          type="button"
          onClick={handleApply}
          className="h-9 px-4 rounded-xl bg-[#38BDF8] hover:bg-[#0EA5E9] active:scale-[0.98] text-[#070B14] font-extrabold text-xs inline-flex items-center gap-1.5 cursor-pointer transition-all shadow-[0_0_18px_rgba(56,189,248,0.28)]"
        >
          {appliedBadge ? (
            <>
              <Check className="w-3.5 h-3.5" />
              <span>Qo‘llandi!</span>
            </>
          ) : (
            <>
              <Play className="w-3.5 h-3.5 fill-current" />
              <span>JSON ni qo‘llash</span>
            </>
          )}
        </button>
      </div>
    </section>
  );
};
