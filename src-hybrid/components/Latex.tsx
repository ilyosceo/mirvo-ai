import React, { useMemo } from 'react';
import katex from 'katex';

export type LatexTone = 'bright' | 'cyan' | 'violet' | 'green' | 'amber' | 'white';

export interface LatexProps {
  math: string;
  displayMode?: boolean;
  tone?: LatexTone;
  className?: string;
}

const TONE_CLASS: Record<LatexTone, string> = {
  bright: 'mirvo-katex-bright text-[#0F172A]',
  cyan: 'mirvo-katex-cyan text-[#1D4ED8]',
  violet: 'mirvo-katex-violet text-[#6D28D9]',
  green: 'mirvo-katex-green text-[#047857]',
  amber: 'mirvo-katex-amber text-[#B45309]',
  white: 'mirvo-katex-white text-white',
};

function normalizeSafeFormula(raw: string): { isMixedText: boolean; cleaned: string } {
  const trimmed = (raw || '').trim();
  if (!trimmed) return { isMixedText: false, cleaned: '' };
  // If string mixes prose and inline `$...$`, render via InlineMathText instead of raw math mode
  if (trimmed.includes('$') && !(trimmed.startsWith('$') && trimmed.endsWith('$') && trimmed.indexOf('$', 1) === trimmed.length - 1)) {
    return { isMixedText: true, cleaned: trimmed };
  }
  const stripped =
    trimmed.startsWith('$$') && trimmed.endsWith('$$') && trimmed.length > 4
      ? trimmed.slice(2, -2).trim()
      : trimmed.startsWith('$') && trimmed.endsWith('$') && trimmed.length > 2
        ? trimmed.slice(1, -1).trim()
        : trimmed;
  return { isMixedText: false, cleaned: stripped };
}

export const InlineMathText: React.FC<{
  text: string;
  mathTone?: LatexTone;
  className?: string;
}> = React.memo(({ text, mathTone = 'cyan', className = '' }) => {
  if (!text || !text.includes('$')) {
    return <span className={className}>{text}</span>;
  }
  const parts = text.split(/(\$[^$]+\$)/g);
  return (
    <span className={`overflow-visible ${className}`} style={{ overflow: 'visible' }}>
      {parts.map((part, idx) => {
        if (part.startsWith('$') && part.endsWith('$') && part.length > 2) {
          return (
            <Latex
              key={idx}
              math={part.slice(1, -1)}
              tone={mathTone}
              className="mx-0.5 overflow-visible"
            />
          );
        }
        return <React.Fragment key={idx}>{part}</React.Fragment>;
      })}
    </span>
  );
});
InlineMathText.displayName = 'InlineMathText';

/**
 * Memoized daylight KaTeX renderer — automatically guards against mixed `$...$` prose so red errors never appear.
 */
export const Latex: React.FC<LatexProps> = React.memo(
  ({ math, displayMode = false, tone = 'bright', className = '' }) => {
    const normalized = useMemo(() => normalizeSafeFormula(math), [math]);

    const html = useMemo(() => {
      if (normalized.isMixedText || !normalized.cleaned) return '';
      try {
        return katex.renderToString(normalized.cleaned, {
          displayMode,
          throwOnError: false,
          strict: 'ignore',
          errorColor: '#1E293B',
        });
      } catch {
        return '';
      }
    }, [displayMode, normalized]);

    if (normalized.isMixedText) {
      return <InlineMathText text={normalized.cleaned} mathTone={tone} className={className} />;
    }

    if (!html) {
      return <code className={`font-mono ${TONE_CLASS[tone]} ${className}`}>{math}</code>;
    }

    return (
      <span
        style={{ overflow: 'visible' }}
        className={`inline-block align-middle overflow-visible ${TONE_CLASS[tone]} ${className}`}
        dangerouslySetInnerHTML={{ __html: html }}
      />
    );
  }
);
Latex.displayName = 'Latex';
