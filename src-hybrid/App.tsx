import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import 'mafs/core.css';
import 'katex/dist/katex.min.css';
import './index.css';
import gsap from 'gsap';
import { Activity, Cpu } from 'lucide-react';
import {
  DEFAULT_BOARD_CONFIG,
  type BoardConfig,
  type BoardLayersConfig,
  type BoardMode,
  type MirvikMood,
} from './types/board';
import {
  compileMathExpression,
  computeBoardTelemetry,
  parseAndValidateBoardJson,
} from './utils/mathEngine';
import { FormulaPanel } from './components/FormulaPanel';
import { JsonEnginePanel } from './components/JsonEnginePanel';
import { MathBoard } from './components/MathBoard';
import { MirvikMascot } from './components/MirvikMascot';

const MOOD_DEFAULT_MESSAGES: Record<MirvikMood, string> = {
  friendly:
    'Salom polvon! Pushti P nuqtani egri chiziq bo‘ylab surib ko‘r — yashil urinma va integral yuzasi qanday o‘zgarishini birga kuzatamiz!',
  angry:
    'Hoy dangasaxon, diqqatni jamla! Grafik qayerda tepalik yoki chuqurchaga chiqishini topa olasanmi?!',
  celebrate:
    'Yashavor! Ana, kalla ishladi — matematik sezging zo‘r ishlayapti!',
  calm:
    'Shoshmasdan kuzat: Riman to‘rtburchaklari soni N ortgani sayin yig‘indi aniq integralga silliq yaqinlashadi.',
};

export const App: React.FC = () => {
  const [config, setConfig] = useState<BoardConfig>(DEFAULT_BOARD_CONFIG);
  const [mood, setMood] = useState<MirvikMood>('friendly');
  const [reactionNonce, setReactionNonce] = useState<number>(0);
  const [statusMessage, setStatusMessage] = useState<string>(MOOD_DEFAULT_MESSAGES.friendly);

  const pageRef = useRef<HTMLDivElement | null>(null);
  const wasNearExtremumRef = useRef<boolean>(false);

  const model = useMemo(() => compileMathExpression(config.fn), [config.fn]);
  const telemetry = useMemo(() => computeBoardTelemetry(config, model), [config, model]);

  // Subtle 60 FPS GSAP panel entrance animation
  useEffect(() => {
    const ctx = gsap.context(() => {
      gsap.fromTo(
        '.mirvo-enter-card',
        { opacity: 0, y: 12 },
        { opacity: 1, y: 0, duration: 0.42, stagger: 0.06, ease: 'power2.out' }
      );
    }, pageRef);
    return () => ctx.revert();
  }, []);

  /**
   * Universal Phase-2-Ready JSON Engine Entry Point: applyBoardJson(input)
   */
  const applyBoardJson = useCallback(
    (input: string | BoardConfig): { ok: boolean; errorUz?: string } => {
      if (typeof input === 'string') {
        const res = parseAndValidateBoardJson(input);
        if (!res.ok || !res.config) {
          return { ok: false, errorUz: res.errorUz };
        }
        setConfig(res.config);
        setMood('friendly');
        setReactionNonce((n) => n + 1);
        setStatusMessage(`JSON dvigatel yangilandi: f(x) = ${res.config.fn}`);
        return { ok: true };
      }

      const probe = compileMathExpression(input.fn);
      if (!probe.ok) {
        return { ok: false, errorUz: probe.errorUz || 'Formula xatosi.' };
      }
      setConfig({
        ...input,
        engine: 'mafs_calculus',
        fn: probe.normalizedExpr,
      });
      return { ok: true };
    },
    []
  );

  // Expose clean bridge on window for Phase 2 (LLM + Modal OmniVoice) & automated diagnostics
  useEffect(() => {
    (
      window as unknown as {
        __MIRVO_HYBRID_ENGINE__?: {
          applyBoardJson: typeof applyBoardJson;
          getConfig: () => BoardConfig;
          getTelemetry: () => typeof telemetry;
        };
      }
    ).__MIRVO_HYBRID_ENGINE__ = {
      applyBoardJson,
      getConfig: () => config,
      getTelemetry: () => telemetry,
    };
  }, [applyBoardJson, config, telemetry]);

  // Automatic celebration when user drags P smoothly onto a local extremum (|f'(x)| < 0.05)
  useEffect(() => {
    if (telemetry.isNearExtremum && !wasNearExtremumRef.current) {
      wasNearExtremumRef.current = true;
      setMood('celebrate');
      setReactionNonce((n) => n + 1);
      setStatusMessage(
        `Yashavor! Ana, kalla ishladi! x = ${telemetry.x.toFixed(2)} nuqtada f'(x) ≈ 0 — mahalliy ekstremumni topding!`
      );
    } else if (!telemetry.isNearExtremum && Math.abs(telemetry.dfx) > 0.09) {
      wasNearExtremumRef.current = false;
    }
  }, [telemetry.dfx, telemetry.isNearExtremum, telemetry.x]);

  const handleApplyFormula = useCallback(
    (nextFn: string, presetPatch?: { x: number; bounds: [number, number] }): string | null => {
      const compiled = compileMathExpression(nextFn);
      if (!compiled.ok) {
        return compiled.errorUz || 'Formula xato kiritildi.';
      }
      wasNearExtremumRef.current = false;
      setConfig((prev) => ({
        ...prev,
        fn: compiled.normalizedExpr,
        x: presetPatch ? presetPatch.x : prev.x,
        bounds: presetPatch ? presetPatch.bounds : prev.bounds,
      }));
      setMood('friendly');
      setStatusMessage(
        `Yangi funksiya chizildi: f(x) = ${compiled.normalizedExpr}. Pushti P nuqtani surib hosila va yuzani tekshir!`
      );
      return null;
    },
    []
  );

  const handleModeChange = useCallback((nextMode: BoardMode) => {
    setConfig((prev) => {
      if (nextMode === 'hybrid') {
        return {
          ...prev,
          mode: 'hybrid',
          layers: { ...prev.layers, derivative: true, tangent: true, integral: true },
        };
      }
      if (nextMode === 'derivative') {
        return {
          ...prev,
          mode: 'derivative',
          layers: {
            ...prev.layers,
            derivative: true,
            tangent: true,
            integral: false,
            riemann: false,
          },
        };
      }
      if (nextMode === 'integral') {
        return {
          ...prev,
          mode: 'integral',
          layers: {
            ...prev.layers,
            derivative: false,
            tangent: false,
            integral: true,
            riemann: true,
          },
        };
      }
      return {
        ...prev,
        mode: 'json',
      };
    });
  }, []);

  const handlePointChange = useCallback((nextX: number) => {
    setConfig((prev) => (prev.x === nextX ? prev : { ...prev, x: nextX }));
  }, []);

  const handleBoundsChange = useCallback((nextBounds: [number, number]) => {
    setConfig((prev) => ({ ...prev, bounds: nextBounds }));
  }, []);

  const handleLayersChange = useCallback((patch: Partial<BoardLayersConfig>) => {
    setConfig((prev) => ({
      ...prev,
      layers: { ...prev.layers, ...patch },
    }));
  }, []);

  const handleMoodSelect = useCallback((nextMood: MirvikMood) => {
    setMood(nextMood);
    setReactionNonce((n) => n + 1);
    setStatusMessage(MOOD_DEFAULT_MESSAGES[nextMood]);
  }, []);

  const handleVerifyExtremum = useCallback(() => {
    if (telemetry.isNearExtremum) {
      setMood('celebrate');
      setReactionNonce((n) => n + 1);
      setStatusMessage(
        `Yashavor! Ana, kalla ishladi! x = ${telemetry.x.toFixed(2)} da f'(x) = ${telemetry.dfx.toFixed(3)} ≈ 0 — urinma tekis gorizontal holatga keldi!`
      );
    } else {
      setMood('angry');
      setReactionNonce((n) => n + 1);
      const slopeTxt = Number.isFinite(telemetry.dfx) ? telemetry.dfx.toFixed(2) : 'aniqlanmagan';
      setStatusMessage(
        `Hoy dangasaxon, hali chiziq qiya turibdi-ku (f'(${telemetry.x.toFixed(2)}) = ${slopeTxt})! Pushti P nuqtani tepalik yoki chuqurchaga olib bor!`
      );
    }
  }, [telemetry.dfx, telemetry.isNearExtremum, telemetry.x]);

  return (
    <div ref={pageRef} className="min-h-screen bg-[#070B14] text-[#F8FAFC] flex flex-col mirvo-hybrid-root">
      {/* Clean Top Engineering Header (Zero Mock Chat / Zero Fake Buttons) */}
      <header className="border-b border-slate-800/90 bg-[#070B14]/95 backdrop-blur-md sticky top-0 z-30">
        <div className="max-w-[1480px] mx-auto px-3 sm:px-5 h-13 py-2.5 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <span className="w-2.5 h-2.5 rounded-full bg-[#38BDF8] shadow-[0_0_12px_#38BDF8]" />
            <h1 className="text-sm sm:text-base font-extrabold tracking-tight text-[#F8FAFC]">
              Mirvo — Gibrid STEM Doska
            </h1>
            <span className="hidden md:inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-[#0F172A] border border-slate-800 text-[11px] font-mono text-[#38BDF8]">
              <Cpu className="w-3 h-3" />
              Mafs + Math.js + KaTeX + GSAP
            </span>
          </div>

          <div className="flex items-center gap-2 text-[11px] font-mono">
            <span className="px-2.5 py-1 rounded-lg bg-[#0F172A] border border-slate-800 text-[#4ADE80] inline-flex items-center gap-1">
              <Activity className="w-3 h-3" />
              60 FPS Interaktiv
            </span>
            <span className="hidden sm:inline px-2.5 py-1 rounded-lg bg-[#0F172A] border border-slate-800 text-slate-300">
              engine: {config.engine}
            </span>
          </div>
        </div>
      </header>

      {/* Responsive Modular Workspace */}
      <main className="flex-1 max-w-[1480px] w-full mx-auto px-3 sm:px-5 py-3.5 sm:py-4 grid grid-cols-1 lg:grid-cols-12 gap-3.5 sm:gap-4 items-start">
        {/* Left 7/12: 60 FPS Mafs Board + Bright KaTeX Formula Panel */}
        <div className="lg:col-span-7 xl:col-span-8 flex flex-col gap-3.5 sm:gap-4 min-w-0">
          <div className="mirvo-enter-card">
            <MathBoard
              config={config}
              model={model}
              telemetry={telemetry}
              onApplyFormula={handleApplyFormula}
              onModeChange={handleModeChange}
              onPointChange={handlePointChange}
              onBoundsChange={handleBoundsChange}
              onLayersChange={handleLayersChange}
            />
          </div>

          <div className="mirvo-enter-card">
            <FormulaPanel telemetry={telemetry} />
          </div>
        </div>

        {/* Right 5/12: GSAP Mirvik Mascot + 15-Line Live JSON Engine */}
        <div className="lg:col-span-5 xl:col-span-4 flex flex-col gap-3.5 sm:gap-4 min-w-0">
          <div className="mirvo-enter-card">
            <MirvikMascot
              mood={mood}
              reactionNonce={reactionNonce}
              statusMessage={statusMessage}
              telemetry={telemetry}
              onMoodSelect={handleMoodSelect}
              onVerifyExtremum={handleVerifyExtremum}
            />
          </div>

          <div className="mirvo-enter-card">
            <JsonEnginePanel
              config={config}
              highlighted={config.mode === 'json'}
              onApplyJson={applyBoardJson}
            />
          </div>
        </div>
      </main>
    </div>
  );
};

export default App;
