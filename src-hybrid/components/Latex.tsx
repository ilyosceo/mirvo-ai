import React, { useMemo } from 'react';
import katex from 'katex';

export type LatexTone = 'bright' | 'cyan' | 'violet' | 'green' | 'amber';

export interface LatexProps {
  math: string;
  displayMode?: boolean;
  tone?: LatexTone;
  className?: string;
}

const TONE_CLASS: Record<LatexTone, string> = {
  bright: 'mirvo-katex-bright text-[#F8FAFC]',
  cyan: 'mirvo-katex-cyan text-[#38BDF8]',
  violet: 'mirvo-katex-violet text-[#C4B5FD]',
  green: 'mirvo-katex-green text-[#4ADE80]',
  amber: 'mirvo-katex-amber text-[#FBBF24]',
};

/**
 * High-contrast dark-mode KaTeX renderer.
 * Guarantees formulas are ALWAYS bright (#F8FAFC / #38BDF8 / #4ADE80 / #FBBF24) and never black-on-black.
 */
export const Latex: React.FC<LatexProps> = ({
  math,
  displayMode = false,
  tone = 'bright',
  className = '',
}) => {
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
      className={`inline-block max-w-full overflow-x-auto align-middle ${TONE_CLASS[tone]} ${className}`}
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
};
