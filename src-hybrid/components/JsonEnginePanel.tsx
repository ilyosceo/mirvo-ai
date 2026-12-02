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

  return (
    <section
      className={`bg-white rounded-2xl p-4 shadow-xs flex flex-col gap-2.5 border transition-all ${
        highlighted ? 'border-[#2563EB] ring-2 ring-[#2563EB]/20' : 'border-[#E2E8F0]'
      }`}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Code2 className="w-4 h-4 text-[#2563EB]" />
          <h2 className="text-xs sm:text-sm font-extrabold uppercase tracking-wider text-[#0F172A]">
            15 Qatorlik JSON Dvigatel
          </h2>
        </div>

        <div className="flex items-center gap-1.5">
          {isDirty && (
            <button
              type="button"
              onClick={() => {
                setEditorText(canonicalJson);
                setIsDirty(false);
                setErrorUz(null);
              }}
              className="h-7 px-2 rounded-lg bg-[#F1F5F9] border border-[#CBD5E1] text-[11px] text-[#334155] inline-flex items-center gap-1 cursor-pointer"
            >
              <RotateCcw className="w-3 h-3" />
              <span>Sinxronlash</span>
            </button>
          )}
          <span className="text-[10.5px] font-mono px-2 py-0.5 rounded-md bg-[#EFF6FF] border border-[#DBEAFE] text-[#1D4ED8]">
            {isDirty ? 'tahrirlanmoqda' : 'jonli sync'}
          </span>
        </div>
      </div>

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
        className="w-full rounded-xl bg-[#0F172A] border border-[#334155] focus:border-[#38BDF8] focus:outline-none p-3 font-mono text-xs leading-relaxed text-[#E2E8F0] resize-y"
      />

      {errorUz && (
        <div
          role="alert"
          className="flex items-start gap-2 px-3 py-2 rounded-xl bg-[#FEF2F2] border border-[#FECACA] text-[#991B1B] text-xs"
        >
          <AlertTriangle className="w-4 h-4 text-[#DC2626] shrink-0 mt-0.5" />
          <span>{errorUz}</span>
        </div>
      )}

      <div className="flex items-center justify-end pt-0.5">
        <button
          type="button"
          onClick={handleApply}
          className="h-9 px-4 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white font-bold text-xs inline-flex items-center gap-1.5 cursor-pointer transition-all"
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
