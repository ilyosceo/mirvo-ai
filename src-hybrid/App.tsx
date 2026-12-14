import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import './index.css';
import { ArrowLeft, ArrowUp } from 'lucide-react';
import {
  createMirvoRuntimeRouter,
  createSessionContext,
  type MirvoRuntimeRouter,
} from '../src/connectors';
import type { MirvoBundleManifest } from './mirvo-runtime/protocol';
import { injectMirvoRuntimeSdk } from './mirvo-runtime/runtimeSdkInline';
import { VisualHostController } from './mirvo-runtime/VisualHostController';
import { geminiLiveController } from './services/geminiLiveService';
import type { MirvikMood } from './types/board';
import { MirvikMascot } from './components/MirvikMascot';

type MirvoStageState = 'ENTRY' | 'LIVE_BRIDGE' | 'LIVE_SIM';

interface PreparedVisualBundle {
  id: string;
  manifest: MirvoBundleManifest;
  srcDoc: string;
}

const IFRAME_READY_TIMEOUT_MS = 3000;
const PREPARE_RETRY_DELAYS_MS = [1000, 2000] as const;

function waitWithAbort(ms: number, signal: AbortSignal): Promise<boolean> {
  if (signal.aborted) return Promise.resolve(false);
  return new Promise<boolean>((resolve) => {
    const onAbort = () => {
      window.clearTimeout(timer);
      resolve(false);
    };
    const timer = window.setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve(true);
    }, ms);
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

function isAbortError(err: unknown, signal: AbortSignal): boolean {
  if (signal.aborted) return true;
  return err instanceof DOMException
    ? err.name === 'AbortError'
    : Boolean(err && typeof err === 'object' && (err as { name?: string }).name === 'AbortError');
}

/**
 * Splits a single natural user input into `{ topic, userContext }` without hardcoding any domain.
 */
function parseTopicAndContext(rawInput: string): { topic: string; userContext: string } {
  const clean = rawInput.trim();
  const sepMatch = clean.match(/^(.+?)\s*(?:—|--|\||:|,|bilan|misolida)\s+(.+)$/i);
  if (sepMatch && sepMatch[1].trim().length >= 3 && sepMatch[2].trim().length >= 3) {
    return {
      topic: sepMatch[1].trim(),
      userContext: sepMatch[2].trim(),
    };
  }
  return {
    topic: clean,
    userContext: '',
  };
}

/**
 * Mirvo Core 3-State MVP Flow:
 * 1. `ENTRY`: Minimalist full-viewport landing (ONLY Mirvik + 1 large 16px input + Submit).
 * 2. `LIVE_BRIDGE`: Text-free 100dvh audio-reactive Mirvik stage (Gemini 4 Live muted-mic)
 *    running in parallel with background `/api/lesson/prepare` (Cache -> Gemini 4 Hydrogen).
 * 3. `LIVE_SIM`: Silent iframe pre-mount -> 3s ready ack guard -> zero-cutoff `[SIMULATION_READY]`
 *    injection -> 500ms GPU-composited reveal with Mirvik driving the view-only simulation via
 *    NON_BLOCKING MessageChannel tools.
 */
export const App: React.FC = () => {
  const [stage, setStage] = useState<MirvoStageState>('ENTRY');
  const [inputValue, setInputValue] = useState<string>('');
  const [isSpeaking, setIsSpeaking] = useState<boolean>(false);
  const [audioLevel, setAudioLevel] = useState<number>(0);
  const [mirvikMood, setMirvikMood] = useState<MirvikMood>('friendly');
  const [reactionNonce, setReactionNonce] = useState<number>(1);
  const [preparedBundle, setPreparedBundle] = useState<PreparedVisualBundle | null>(null);
  const [mirvikCaption, setMirvikCaption] = useState<string>('');
  const captionHideTimerRef = useRef<number | null>(null);

  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const hostControllerRef = useRef<VisualHostController | null>(null);
  const runtimeRouterRef = useRef<MirvoRuntimeRouter | null>(null);
  const prepareAbortRef = useRef<AbortController | null>(null);
  const readyTimeoutRef = useRef<number | null>(null);
  const userTouchTimerRef = useRef<number | null>(null);
  const activeRunIdRef = useRef<number>(0);
  const prewarmTriggeredRef = useRef<boolean>(false);

  const sessionContext = useMemo(() => createSessionContext(), []);

  const clearReadyTimer = useCallback(() => {
    if (readyTimeoutRef.current !== null) {
      window.clearTimeout(readyTimeoutRef.current);
      readyTimeoutRef.current = null;
    }
  }, []);

  const clearUserTouchTimer = useCallback(() => {
    if (userTouchTimerRef.current !== null) {
      window.clearTimeout(userTouchTimerRef.current);
      userTouchTimerRef.current = null;
    }
  }, []);

  const teardownActiveSession = useCallback(() => {
    activeRunIdRef.current += 1;
    clearReadyTimer();
    clearUserTouchTimer();
    if (prepareAbortRef.current) {
      prepareAbortRef.current.abort();
      prepareAbortRef.current = null;
    }
    geminiLiveController.setSimulationPreparing(false);
    geminiLiveController.disconnect();
    if (runtimeRouterRef.current) {
      runtimeRouterRef.current.detachVisualTarget();
      runtimeRouterRef.current = null;
    }
    if (hostControllerRef.current) {
      hostControllerRef.current.destroy();
      hostControllerRef.current = null;
    }
    setPreparedBundle(null);
    setIsSpeaking(false);
    setAudioLevel(0);
    setMirvikMood('friendly');
    setMirvikCaption('');
    prewarmTriggeredRef.current = false;
    setStage('ENTRY');
  }, [clearReadyTimer, clearUserTouchTimer]);

  // Subscribe to 60fps AnalyserNode speaking energy from Gemini 4 Live
  useEffect(() => {
    const unsub = geminiLiveController.subscribe({
      onSpeakingChange: (speaking, level) => {
        setIsSpeaking(speaking);
        setAudioLevel(level);
      },
      onStateChange: (nextState) => {
        if (nextState === 'disconnected') {
          setIsSpeaking(false);
          setAudioLevel(0);
        }
      },
      onMirvikTranscript: (text, isFinal) => {
        if (captionHideTimerRef.current !== null) {
          window.clearTimeout(captionHideTimerRef.current);
          captionHideTimerRef.current = null;
        }
        const clean = String(text || '').replace(/\s+/g, ' ').trim();
        if (!clean) return;
        setMirvikCaption(clean.length > 240 ? `…${clean.slice(-240)}` : clean);
        if (isFinal) {
          captionHideTimerRef.current = window.setTimeout(() => {
            captionHideTimerRef.current = null;
            setMirvikCaption('');
          }, 7000);
        }
      },
    });
    return () => {
      unsub();
      if (captionHideTimerRef.current !== null) {
        window.clearTimeout(captionHideTimerRef.current);
        captionHideTimerRef.current = null;
      }
      teardownActiveSession();
    };
  }, [teardownActiveSession]);

  /**
   * Safety Guard #3: Silent iframe pre-mount handshake with strict 3-second ready timeout
   * and error fallback. Never reveals a broken iframe — stays smoothly in `LIVE_BRIDGE`.
   */
  const handleHiddenIframeLoad = useCallback(() => {
    const runId = activeRunIdRef.current;
    const iframe = iframeRef.current;
    const bundle = preparedBundle;
    const router = runtimeRouterRef.current;
    if (!iframe || !bundle || !router) return;

    clearReadyTimer();
    if (hostControllerRef.current) {
      hostControllerRef.current.destroy();
      hostControllerRef.current = null;
    }

    const controller = new VisualHostController();
    hostControllerRef.current = controller;
    let settled = false;

    const failSilentlyToVoice = () => {
      if (settled) return;
      settled = true;
      clearReadyTimer();
      controller.destroy();
      if (hostControllerRef.current === controller) {
        hostControllerRef.current = null;
      }
      if (activeRunIdRef.current === runId) {
        setPreparedBundle(null);
        geminiLiveController.setSimulationPreparing(false);
      }
    };

    const unsubErr = controller.onEvent((ev) => {
      if (ev.type === 'error' && !settled) {
        unsubErr();
        failSilentlyToVoice();
      }
    });

    readyTimeoutRef.current = window.setTimeout(() => {
      unsubErr();
      failSilentlyToVoice();
    }, IFRAME_READY_TIMEOUT_MS);

    void controller
      .connectToIframe(iframe)
      .then(async () => {
        if (settled || activeRunIdRef.current !== runId) {
          unsubErr();
          return;
        }
        settled = true;
        clearReadyTimer();
        unsubErr();

        // Unlock direct-touch SVG interaction ('interact' mode, zero HTML sliders), hot-bind visual target, reveal & inject context!
        await controller.setMode('interact');
        if (activeRunIdRef.current !== runId) return;

        router.attachVisualTarget(bundle.manifest, controller);
        controller.onEvent((ev) => {
          if (activeRunIdRef.current !== runId) return;
          if (ev.type === 'stepEntered' && ev.stepId) {
            geminiLiveController.setCurrentStepId(ev.stepId);
          } else if (ev.type === 'paramChanged' && ev.by === 'user') {
            clearUserTouchTimer();
            const nextParams = { ...ev.params };
            const nextDerived = { ...ev.derived };
            userTouchTimerRef.current = window.setTimeout(() => {
              userTouchTimerRef.current = null;
              if (activeRunIdRef.current !== runId) return;
              setMirvikMood('shocked');
              setReactionNonce((n) => n + 1);
              geminiLiveController.notifyUserTouchAction(nextParams, nextDerived);
            }, 420);
          }
        });

        const latestStepId = controller.getLatestState()?.stepId || bundle.manifest.steps?.[0]?.id || null;
        geminiLiveController.setCurrentStepId(latestStepId);
        geminiLiveController.injectSimulationReady(bundle.manifest);
        setMirvikMood('eureka');
        setReactionNonce((n) => n + 1);
        setStage('LIVE_SIM');
      })
      .catch(() => {
        unsubErr();
        failSilentlyToVoice();
      });
  }, [clearReadyTimer, clearUserTouchTimer, preparedBundle]);

  const handleInputChange = useCallback((val: string) => {
    setInputValue(val);
    if (!prewarmTriggeredRef.current && val.trim().length >= 3) {
      prewarmTriggeredRef.current = true;
      void geminiLiveController.prewarmToken();
    }
  }, []);

  /**
   * Launches State 2 (`LIVE_BRIDGE`) with completely decoupled parallel Flow A + Flow B:
   * - Synchronously unlocks mobile Web Audio inside the Submit click gesture;
   * - Flow A: Gemini 4 Live muted-mic voice hook (< 2s);
   * - Flow B: `/api/lesson/prepare` (Cache -> Gemini 4 Hydrogen) with AbortController.
   */
  const handleSubmit = useCallback(
    (e: React.FormEvent) => {
      e.preventDefault();
      const trimmed = inputValue.trim();
      if (!trimmed) return;

      // Mobile Audio + Mic Gesture Unlock synchronously inside Submit tap handler
      geminiLiveController.unlockPlaybackAudio();
      void geminiLiveController.startMicrophoneInGesture();

      const { topic, userContext } = parseTopicAndContext(trimmed);
      const runId = activeRunIdRef.current + 1;
      activeRunIdRef.current = runId;

      clearReadyTimer();
      if (prepareAbortRef.current) {
        prepareAbortRef.current.abort();
      }
      if (hostControllerRef.current) {
        hostControllerRef.current.destroy();
        hostControllerRef.current = null;
      }

      sessionContext.initSession({
        manifest: null,
        personaCluster: 'everyday',
        personaLabelUz: userContext || 'kundalik hayot',
        analogySummaryUz: userContext || 'kundalik hayotiy misol',
      });

      const router = createMirvoRuntimeRouter({
        manifest: null,
        controller: null,
        sessionContext,
        includeGenericVisualTools: true,
        includeUtilityTools: true,
        onVisualMutation: () => {
          const stepId = hostControllerRef.current?.getLatestState()?.stepId || null;
          if (stepId) {
            geminiLiveController.setCurrentStepId(stepId);
          }
          setMirvikMood('eureka');
          setReactionNonce((n) => n + 1);
        },
      });
      runtimeRouterRef.current = router;

      setPreparedBundle(null);
      setMirvikMood('teacher');
      setReactionNonce((n) => n + 1);
      setStage('LIVE_BRIDGE');

      // FLOW A — Instant Engaging Voice (Gemini 4 Live, mic muted, zero reconnect)
      void geminiLiveController.connectLiveBridge({
        topic,
        userContext,
        runtimeRouter: router,
      });

      // FLOW B — Completely Decoupled 100% Fresh From-Scratch Simulation Pipeline (Gemini 4 Hydrogen)
      // Retries up to 2 times (1s, 2s) on transient network blips — never retries AbortError.
      const ac = new AbortController();
      prepareAbortRef.current = ac;
      geminiLiveController.setSimulationPreparing(true);

      void (async () => {
        for (let attempt = 0; attempt <= PREPARE_RETRY_DELAYS_MS.length; attempt++) {
          if (ac.signal.aborted || activeRunIdRef.current !== runId) return;
          try {
            const resp = await fetch('/api/lesson/prepare', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ topic, userContext }),
              signal: ac.signal,
            });
            if (!resp.ok) {
              // Retry transient 5xx responses if attempts remain; otherwise exit cleanly to voice mode
              if (
                resp.status >= 500 &&
                attempt < PREPARE_RETRY_DELAYS_MS.length &&
                !ac.signal.aborted &&
                activeRunIdRef.current === runId
              ) {
                const okWait = await waitWithAbort(PREPARE_RETRY_DELAYS_MS[attempt], ac.signal);
                if (okWait) continue;
                return;
              }
              if (activeRunIdRef.current === runId) {
                geminiLiveController.setSimulationPreparing(false);
              }
              return;
            }
            const data = (await resp.json()) as {
              ok?: boolean;
              status?: string;
              manifest?: MirvoBundleManifest;
              html?: string;
            };
            if (
              activeRunIdRef.current !== runId ||
              !data.ok ||
              data.status !== 'lesson_ready' ||
              !data.manifest ||
              !data.html
            ) {
              if (activeRunIdRef.current === runId) {
                geminiLiveController.setSimulationPreparing(false);
              }
              return;
            }

            // Mount hidden pre-warm iframe (`opacity: 0`) — layout transitions ONLY after `ready` ack!
            const srcDoc = injectMirvoRuntimeSdk(data.html, data.manifest);
            setPreparedBundle({
              id: `sim-${runId}-${Date.now()}`,
              manifest: data.manifest,
              srcDoc,
            });
            return;
          } catch (err) {
            if (isAbortError(err, ac.signal) || activeRunIdRef.current !== runId) {
              return;
            }
            if (attempt < PREPARE_RETRY_DELAYS_MS.length) {
              const okWait = await waitWithAbort(PREPARE_RETRY_DELAYS_MS[attempt], ac.signal);
              if (okWait) continue;
              return;
            }
            // Exhausted transient retries: silently stay in LIVE_BRIDGE voice mode (never show broken UI)
            if (activeRunIdRef.current === runId) {
              geminiLiveController.setSimulationPreparing(false);
            }
            return;
          }
        }
      })();
    },
    [clearReadyTimer, inputValue, sessionContext]
  );

  // =========================================================================
  // STATE 1: `ENTRY` — Strictly ONLY 2 centered elements (Mirvik + Input Box)
  // =========================================================================
  if (stage === 'ENTRY') {
    return (
      <main className="mirvo-root mirvo-entry-shell w-full flex flex-col items-center justify-center">
        <div className="w-full max-w-xl flex flex-col items-center gap-8">
          <div className="mirvo-idle-breathe select-none">
            <MirvikMascot
              mood="friendly"
              reactionNonce={1}
              isSpeaking={false}
              mouthLevel={0}
              size={144}
            />
          </div>

          <form onSubmit={handleSubmit} className="w-full">
            <div className="w-full flex items-center gap-2.5 p-2 rounded-[26px] bg-white border border-[#E3DFD7] shadow-[0_14px_40px_rgba(22,22,21,0.06)] focus-within:border-[#161615] transition-colors">
              <input
                type="text"
                value={inputValue}
                onChange={(e) => handleInputChange(e.target.value)}
                placeholder="Mavzu va hayotiy misol..."
                autoComplete="off"
                className="flex-1 min-w-0 h-12 px-4 bg-transparent text-[16px] leading-normal text-[#161615] placeholder:text-[#8A857C] focus:outline-none"
              />
              <button
                type="submit"
                disabled={!inputValue.trim()}
                aria-label="Boshlash"
                className="w-12 h-12 rounded-[20px] bg-[#161615] hover:bg-[#2B2A28] active:scale-95 disabled:opacity-30 text-[#FAF8F5] flex items-center justify-center shrink-0 cursor-pointer transition-all"
              >
                <ArrowUp className="w-5 h-5" />
              </button>
            </div>
          </form>
        </div>
      </main>
    );
  }

  // =========================================================================
  // STATE 2 (`LIVE_BRIDGE`) & STATE 3 (`LIVE_SIM`):
  // Text-free 100dvh visual stage, audio-reactive Mirvik, silent pre-mount,
  // 500ms GPU-composited reveal, subtle Back/Close button.
  // =========================================================================
  const auraScaleOuter = 1 + (isSpeaking ? audioLevel * 0.42 : 0.04);
  const auraScaleInner = 1 + (isSpeaking ? audioLevel * 0.24 : 0.02);
  const bounceY = isSpeaking ? -(audioLevel * 10) : 0;
  const mascotScale = 1 + (isSpeaking ? audioLevel * 0.06 : 0);
  const isSimRevealed = stage === 'LIVE_SIM';

  return (
    <main className="mirvo-root mirvo-live-stage select-none">
      {/* Subtle Ambient Background Motion (zero text, alive presence) */}
      <div className="pointer-events-none absolute inset-0 overflow-hidden">
        <div
          className="mirvo-ambient-orb-a absolute -top-24 -left-24 w-[420px] h-[420px] rounded-full opacity-55"
          style={{
            background: 'radial-gradient(circle, rgba(224,86,43,0.16) 0%, rgba(224,86,43,0) 72%)',
          }}
        />
        <div
          className="mirvo-ambient-orb-b absolute -bottom-28 -right-24 w-[460px] h-[460px] rounded-full opacity-55"
          style={{
            background: 'radial-gradient(circle, rgba(27,77,255,0.14) 0%, rgba(27,77,255,0) 72%)',
          }}
        />
      </div>

      {/* Subtle Top-Corner Back/Close Button (clean abort of Hydrogen + Live WS + AudioContext) */}
      <button
        type="button"
        onClick={teardownActiveSession}
        aria-label="Orqaga"
        className="absolute z-30 w-10 h-10 rounded-full bg-white/80 hover:bg-white border border-[#E3DFD7] text-[#161615] flex items-center justify-center shadow-xs active:scale-95 transition-transform cursor-pointer"
        style={{
          top: 'max(14px, env(safe-area-inset-top))',
          left: 'max(14px, env(safe-area-inset-left))',
        }}
      >
        <ArrowLeft className="w-4 h-4" />
      </button>

      {/* Pre-Mounted Sandboxed View-Only Simulation Layer (invisible until `ready` ack!) */}
      {preparedBundle && (
        <div
          className={`mirvo-sim-layer absolute inset-0 z-10 flex items-center justify-center p-3 sm:p-6 ${
            isSimRevealed ? 'mirvo-sim-layer--visible' : 'mirvo-sim-layer--hidden'
          }`}
        >
          <div className="w-full h-full max-w-6xl max-h-[88dvh] rounded-[28px] overflow-hidden border border-[#E3DFD7] bg-[#FAF8F5] shadow-[0_24px_64px_rgba(22,22,21,0.08)]">
            <iframe
              key={preparedBundle.id}
              ref={iframeRef}
              title="Mirvo Visual Stage"
              sandbox="allow-scripts"
              srcDoc={preparedBundle.srcDoc}
              onLoad={handleHiddenIframeLoad}
              className={`w-full h-full border-0 block bg-[#FAF8F5] ${
                isSimRevealed ? 'pointer-events-auto' : 'pointer-events-none'
              }`}
            />
          </div>
        </div>
      )}

      {/* Audio-Reactive Mirvik Companion (Glides smoothly via GPU transform from Center -> Corner) */}
      <div
        className={`mirvo-companion-anchor pointer-events-none z-20 ${
          isSimRevealed ? 'mirvo-companion-anchor--corner' : 'mirvo-companion-anchor--center'
        }`}
      >
        <div className="relative flex items-center justify-center w-[220px] h-[220px]">
          {/* Outer Organic Audio Aura */}
          <div
            className="absolute inset-0 rounded-full transition-transform duration-75"
            style={{
              transform: `scale(${auraScaleOuter.toFixed(3)})`,
              background:
                'radial-gradient(circle, rgba(224,86,43,0.22) 0%, rgba(27,77,255,0.12) 48%, rgba(250,248,245,0) 74%)',
              opacity: isSpeaking ? 0.95 : 0.45,
            }}
          />
          {/* Inner Warm Voice Pulse Ring */}
          <div
            className="absolute inset-5 rounded-full transition-transform duration-75"
            style={{
              transform: `scale(${auraScaleInner.toFixed(3)})`,
              background:
                'radial-gradient(circle, rgba(255,255,255,0.92) 45%, rgba(224,86,43,0.16) 100%)',
              boxShadow: isSpeaking
                ? '0 14px 40px rgba(224, 86, 43, 0.18)'
                : '0 10px 28px rgba(22, 22, 21, 0.08)',
            }}
          />
          {/* Lively 60fps Audio-Driven Mirvik */}
          <div
            className="relative z-10 transition-transform duration-75"
            style={{
              transform: `translate3d(0, ${bounceY.toFixed(1)}px, 0) scale(${mascotScale.toFixed(3)})`,
            }}
          >
            <MirvikMascot
              mood={isSpeaking ? mirvikMood : 'friendly'}
              reactionNonce={reactionNonce}
              isSpeaking={isSpeaking}
              mouthLevel={audioLevel}
              size={156}
            />
          </div>
        </div>
      </div>

      {/* Live Mirvik caption: text appears while he speaks (talking + writing AI tutor feel) */}
      {mirvikCaption && (
        <div
          aria-live="polite"
          className="absolute z-30 pointer-events-none flex justify-center"
          style={{
            left: 'max(16px, env(safe-area-inset-left))',
            right: isSimRevealed
              ? 'max(156px, calc(env(safe-area-inset-right) + 150px))'
              : 'max(16px, env(safe-area-inset-right))',
            bottom: isSimRevealed
              ? 'max(18px, env(safe-area-inset-bottom))'
              : 'max(18vh, env(safe-area-inset-bottom))',
          }}
        >
          <p className="max-w-[640px] rounded-2xl bg-white/92 border border-[#E3DFD7] shadow-[0_10px_30px_rgba(22,22,21,0.08)] px-4 py-3 text-[15px] leading-snug text-[#161615] text-center">
            {mirvikCaption}
          </p>
        </div>
      )}
    </main>
  );
};

export default App;
