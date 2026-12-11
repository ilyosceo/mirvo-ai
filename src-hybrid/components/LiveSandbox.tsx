import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import gsap from 'gsap';
import { RefreshCw, Sparkles, Wrench } from 'lucide-react';
import {
  createMirvoRuntimeRouter,
  type MirvoRuntimeRouter,
} from '../../src/connectors';
import type { MirvoBundleManifest } from '../mirvo-runtime/protocol';
import { injectMirvoRuntimeSdk } from '../mirvo-runtime/runtimeSdkInline';
import { VisualHostController } from '../mirvo-runtime/VisualHostController';
import { requestSandboxAutoFix } from '../services/mirvikLlmService';
import type { MirvikLookAt } from './MirvikMascot';

export interface LiveSandboxProps {
  sessionId: string;
  topicPrompt: string;
  title?: string;
  html: string | null;
  isStreaming: boolean;
  manifest?: MirvoBundleManifest | null;
  lookAtRef?: React.MutableRefObject<MirvikLookAt>;
  onTelemetry?: (payload: Record<string, unknown>) => void;
  onHtmlRepaired?: (fixedHtml: string) => void;
  onRetryDraw?: () => void;
  onRuntimeRouterReady?: (router: MirvoRuntimeRouter) => void;
}

const SKETCH_STAGES_UZ = [
  '1/3 · Mavzu uchun fizik va vizual sahna chizilmoqda...',
  '2/3 · Qo‘l bilan boshqariladigan slayder va tugmalar ulanmoqda...',
  '3/3 · Jonli hisoblagich va ko‘rsatkichlar sayqallanmoqda...',
] as const;

/**
 * Injects a lightweight `<head>` runtime error bridge (`MIRVO_SANDBOX_ERROR`)
 * before any user/generated script executes inside `<iframe sandbox="allow-scripts">`.
 */
export function injectSandboxErrorGuard(rawHtml: string, sessionId: string): string {
  const safeSid = JSON.stringify(sessionId);
  const guardScript = `<script>
(function(){
  var SID = ${safeSid};
  window.onerror = function(msg, src, line) {
    try {
      window.parent.postMessage({
        type: 'MIRVO_SANDBOX_ERROR',
        sessionId: SID,
        error: String(msg) + ' (line ' + (line || 0) + ')'
      }, '*');
    } catch (e) {}
  };
  window.addEventListener('unhandledrejection', function(ev) {
    try {
      window.parent.postMessage({
        type: 'MIRVO_SANDBOX_ERROR',
        sessionId: SID,
        error: String(ev && ev.reason ? ev.reason : 'Unhandled rejection')
      }, '*');
    } catch (e) {}
  });
})();
</script>`;

  if (/<head[^>]*>/i.test(rawHtml)) {
    return rawHtml.replace(/<head[^>]*>/i, (match) => `${match}\n${guardScript}`);
  }
  if (/<html[^>]*>/i.test(rawHtml)) {
    return rawHtml.replace(/<html[^>]*>/i, (match) => `${match}\n<head>${guardScript}</head>`);
  }
  return `<!DOCTYPE html><html lang="uz"><head><meta charset="UTF-8">${guardScript}</head><body>${rawHtml}</body></html>`;
}

/**
 * Animated Blueprint Sketch Progress View shown while `hook` is speaking
 * and `sandbox.html` is streaming in the background (~8–14s).
 */
const MirvikSketchingCanvas: React.FC<{ topicPrompt: string }> = ({ topicPrompt }) => {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const artistRef = useRef<HTMLDivElement | null>(null);
  const stroke1Ref = useRef<SVGPathElement | null>(null);
  const stroke2Ref = useRef<SVGPathElement | null>(null);
  const [stageIdx, setStageIdx] = useState<number>(0);

  useEffect(() => {
    const interval = window.setInterval(() => {
      setStageIdx((prev) => (prev + 1) % SKETCH_STAGES_UZ.length);
    }, 3400);
    return () => window.clearInterval(interval);
  }, []);

  useEffect(() => {
    const ctx = gsap.context(() => {
      if (artistRef.current) {
        gsap.to(artistRef.current, {
          keyframes: [
            { x: -95, y: -26, rotation: -6, duration: 1.15, ease: 'sine.inOut' },
            { x: 18, y: 22, rotation: 5, duration: 1.15, ease: 'sine.inOut' },
            { x: 105, y: -18, rotation: -4, duration: 1.15, ease: 'sine.inOut' },
            { x: 0, y: 0, rotation: 0, duration: 1.1, ease: 'sine.inOut' },
          ],
          repeat: -1,
        });
      }

      if (stroke1Ref.current) {
        gsap.fromTo(
          stroke1Ref.current,
          { strokeDashoffset: 480 },
          { strokeDashoffset: 0, duration: 2.3, repeat: -1, yoyo: true, ease: 'power1.inOut' }
        );
      }

      if (stroke2Ref.current) {
        gsap.fromTo(
          stroke2Ref.current,
          { strokeDashoffset: 360 },
          { strokeDashoffset: 0, duration: 2.7, repeat: -1, yoyo: true, ease: 'sine.inOut' }
        );
      }
    }, rootRef);

    return () => ctx.revert();
  }, []);

  return (
    <div
      ref={rootRef}
      className="relative w-full h-[520px] rounded-2xl border border-[#DBEAFE] bg-[radial-gradient(#CBD5E1_1px,transparent_1px)] [background-size:20px_20px] bg-[#F8FAFC] overflow-hidden flex flex-col items-center justify-center p-6 select-none"
    >
      {/* Blueprint Sketch Lines */}
      <svg
        viewBox="0 0 560 240"
        className="w-full max-w-xl h-48 overflow-visible opacity-90"
        fill="none"
      >
        <line
          x1="40"
          y1="195"
          x2="520"
          y2="195"
          stroke="#CBD5E1"
          strokeWidth="2.5"
          strokeDasharray="6 6"
        />
        <line
          x1="70"
          y1="30"
          x2="70"
          y2="210"
          stroke="#CBD5E1"
          strokeWidth="2.5"
          strokeDasharray="6 6"
        />
        <path
          ref={stroke1Ref}
          d="M 75 180 C 150 60, 240 200, 330 95 S 455 75, 505 135"
          stroke="#2563EB"
          strokeWidth="4"
          strokeLinecap="round"
          strokeDasharray="480"
        />
        <path
          ref={stroke2Ref}
          d="M 110 155 L 235 85 L 390 155 Z"
          stroke="#10B981"
          strokeWidth="3"
          strokeLinejoin="round"
          strokeDasharray="360"
          opacity="0.7"
        />
        <rect
          x="120"
          y="212"
          width="320"
          height="12"
          rx="6"
          fill="#E2E8F0"
        />
        <circle cx="250" cy="218" r="9" fill="#2563EB" />
      </svg>

      {/* Gliding Sketching Mirvik + Marker Wand */}
      <div
        ref={artistRef}
        style={{ willChange: 'transform' }}
        className="pointer-events-none -mt-20 mb-6 flex items-center gap-2"
      >
        <svg width="26" height="26" viewBox="0 0 24 24" fill="none" className="drop-shadow-xs">
          <path
            d="M4 20L8.5 18.5L19.2 7.8C19.8 7.2 19.8 6.2 19.2 5.6L18.4 4.8C17.8 4.2 16.8 4.2 16.2 4.8L5.5 15.5L4 20Z"
            fill="#2563EB"
            stroke="#1E3A8A"
            strokeWidth="1.6"
          />
          <circle cx="4.3" cy="19.7" r="2" fill="#F59E0B" />
        </svg>
        <div className="w-16 h-16 rounded-full bg-white border-2 border-[#BFDBFE] shadow-[0_10px_28px_rgba(37,99,235,0.18)] p-1.5 flex items-center justify-center">
          <img
            src="/mirvik/teacher.webp"
            alt="Mirvik chizyapti"
            draggable={false}
            className="w-full h-full object-contain"
          />
        </div>
      </div>

      {/* Status Pill */}
      <div className="rounded-2xl bg-white/95 backdrop-blur-sm border border-[#E2E8F0] shadow-sm px-5 py-3 text-center max-w-md flex flex-col items-center gap-1.5">
        <div className="inline-flex items-center gap-2 text-sm font-extrabold text-[#1D4ED8]">
          <Sparkles className="w-4 h-4 animate-pulse" />
          <span>Mirvik doskani chizyapti...</span>
        </div>
        <p className="text-xs font-semibold text-[#475569]">{SKETCH_STAGES_UZ[stageIdx]}</p>
        <p className="text-[11px] text-[#94A3B8] truncate max-w-full">«{topicPrompt}»</p>
      </div>
    </div>
  );
};

/**
 * Infinite-Domain Sandboxed Simulation Runner (`<iframe sandbox="allow-scripts" srcDoc={...}>`):
 * - Displays animated blueprint sketch while `sandbox.html` is streaming;
 * - Injects `window.onerror` bridge into `<head>` and automatically self-heals once via `fix_code` if needed;
 * - Relays `MIRVO_TELEMETRY` events from the simulation to Mirvik gaze & session state.
 */
export const LiveSandbox: React.FC<LiveSandboxProps> = ({
  sessionId,
  topicPrompt,
  title,
  html,
  isStreaming,
  manifest = null,
  lookAtRef,
  onTelemetry,
  onHtmlRepaired,
  onRetryDraw,
  onRuntimeRouterReady,
}) => {
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const hostControllerRef = useRef<VisualHostController | null>(null);
  const [activeHtml, setActiveHtml] = useState<string | null>(html);
  const [isRepairing, setIsRepairing] = useState<boolean>(false);
  const [reloadNonce, setReloadNonce] = useState<number>(0);
  const autoFixAttemptedRef = useRef<boolean>(false);

  useEffect(() => {
    setActiveHtml(html);
  }, [html]);

  useEffect(() => {
    return () => {
      hostControllerRef.current?.destroy();
      hostControllerRef.current = null;
    };
  }, []);

  const injectedHtml = useMemo(() => {
    if (!activeHtml) return '';
    const withGuard = injectSandboxErrorGuard(activeHtml, sessionId);
    return manifest ? injectMirvoRuntimeSdk(withGuard, manifest) : withGuard;
  }, [activeHtml, manifest, sessionId]);

  const handleSandboxIframeLoad = useCallback(async () => {
    if (!manifest || !iframeRef.current) return;
    hostControllerRef.current?.destroy();
    const ctrl = new VisualHostController();
    hostControllerRef.current = ctrl;
    ctrl.onEvent((ev) => {
      if (ev.type === 'paramChanged') {
        onTelemetry?.({ ...ev.params, ...ev.derived });
      }
    });
    await ctrl.connectToIframe(iframeRef.current);
    const router = createMirvoRuntimeRouter({
      manifest,
      controller: ctrl,
    });
    onRuntimeRouterReady?.(router);
  }, [manifest, onRuntimeRouterReady, onTelemetry]);

  useEffect(() => {
    const handleMessage = (event: MessageEvent) => {
      const iframeWin = iframeRef.current?.contentWindow;
      const data = event.data as Record<string, unknown> | null;
      if (!data || typeof data !== 'object') return;

      const matchesWindow = Boolean(iframeWin && event.source === iframeWin);
      const matchesSid = data.sessionId === sessionId;
      if (!matchesWindow && !matchesSid) return;

      if (data.type === 'MIRVO_TELEMETRY') {
        const payload =
          data.payload && typeof data.payload === 'object'
            ? (data.payload as Record<string, unknown>)
            : {};
        onTelemetry?.(payload);
        if (lookAtRef) {
          // Subtle lively gaze shift as student drags simulation controls
          const vals = Object.values(payload).filter((v): v is number => typeof v === 'number');
          if (vals.length > 0) {
            lookAtRef.current = {
              x: ((vals[0] % 7) - 3.5) * 0.8,
              y: vals.length > 1 ? ((vals[1] % 5) - 2.5) * 0.6 : 0,
            };
          }
        }
        return;
      }

      if (data.type === 'MIRVO_SANDBOX_ERROR' && activeHtml && !autoFixAttemptedRef.current) {
        autoFixAttemptedRef.current = true;
        const errMsg = String(data.error || 'Runtime error');
        setIsRepairing(true);
        void requestSandboxAutoFix({
          html: activeHtml,
          error: errMsg,
          topicPrompt,
        }).then((repaired) => {
          setIsRepairing(false);
          if (repaired) {
            setActiveHtml(repaired);
            onHtmlRepaired?.(repaired);
          }
        });
      }
    };

    window.addEventListener('message', handleMessage);
    return () => window.removeEventListener('message', handleMessage);
  }, [activeHtml, lookAtRef, onHtmlRepaired, onTelemetry, sessionId, topicPrompt]);

  if (!activeHtml) {
    if (isStreaming) {
      return <MirvikSketchingCanvas topicPrompt={topicPrompt} />;
    }
    return (
      <div className="w-full rounded-2xl border border-[#DBEAFE] bg-[#F8FAFC] p-6 sm:p-8 flex flex-col items-center justify-center text-center gap-3">
        <div className="w-12 h-12 rounded-2xl bg-white border border-[#BFDBFE] shadow-xs flex items-center justify-center text-[#2563EB]">
          <RefreshCw className="w-5 h-5" />
        </div>
        <div className="space-y-1 max-w-md">
          <p className="text-sm font-extrabold text-[#0F172A]">
            Interaktiv doska chizmasi yakunlanmay qoldi
          </p>
          <p className="text-xs text-[#64748B] leading-relaxed">
            Internet yoki server yuklamasi tufayli simulyatsiya uzilib qoldi. Bitta tugma bilan
            doskani qayta chizdirishingiz mumkin.
          </p>
        </div>
        {onRetryDraw && (
          <button
            type="button"
            onClick={onRetryDraw}
            className="mt-1 h-9 px-4 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer transition-colors shadow-xs"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Doskani qayta chizish</span>
          </button>
        )}
      </div>
    );
  }

  return (
    <div className="relative w-full rounded-2xl overflow-hidden border border-[#E2E8F0] bg-[#F8FAFC] shadow-[0_6px_24px_rgba(15,23,42,0.04)]">
      {/* Compact Simulation Top Strip */}
      <div className="h-9 px-3.5 bg-white border-b border-[#E2E8F0] flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <span className="w-2 h-2 rounded-full bg-[#10B981] shrink-0" />
          <span className="text-xs font-extrabold text-[#0F172A] truncate">
            {title || 'Jonli Interaktiv Simulyatsiya'}
          </span>
        </div>

        <button
          type="button"
          onClick={() => setReloadNonce((n) => n + 1)}
          title="Simulyatsiyani boshlang‘ich holatga qaytarish"
          className="h-6 px-2.5 rounded-lg bg-[#F8FAFC] hover:bg-[#EFF6FF] border border-[#E2E8F0] text-[11px] font-bold text-[#475569] hover:text-[#1D4ED8] inline-flex items-center gap-1 cursor-pointer transition-colors"
        >
          <RefreshCw className="w-3 h-3" />
          <span>Qayta tiklash</span>
        </button>
      </div>

      {/* Sandboxed Live HTML/SVG/Canvas Simulation */}
      <iframe
        key={`${sessionId}-${reloadNonce}`}
        ref={iframeRef}
        title={title || topicPrompt}
        sandbox="allow-scripts"
        srcDoc={injectedHtml}
        onLoad={() => void handleSandboxIframeLoad()}
        className="w-full h-[520px] rounded-b-2xl border-0 bg-[#F8FAFC] block"
      />

      {/* Polite Self-Healing Overlay while Auto-Fix runs (Never shows a broken screen!) */}
      {isRepairing && (
        <div className="absolute inset-0 z-20 bg-white/90 backdrop-blur-xs flex flex-col items-center justify-center gap-2.5 p-4 text-center">
          <div className="w-10 h-10 rounded-2xl bg-[#EFF6FF] border border-[#BFDBFE] flex items-center justify-center text-[#2563EB]">
            <Wrench className="w-5 h-5 animate-bounce" />
          </div>
          <p className="text-xs sm:text-sm font-extrabold text-[#0F172A]">
            Mirvik interaktiv simulyatsiyani avtomatik sozlayapti...
          </p>
        </div>
      )}
    </div>
  );
};
