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

/**
 * Memoized daylight KaTeX renderer — only re-renders when `math`, `displayMode`, `tone`, or `className` changes.
 */
export const Latex: React.FC<LatexProps> = React.memo(
  ({ math, displayMode = false, tone = 'bright', className = '' }) => {
    const html = useMemo(() => {
      try {
        return katex.renderToString(math || '', {
          displayMode,
          throwOnError: false,
          strict: 'ignore',
        });
      } catch {
        return '';
      }
    }, [displayMode, math]);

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
