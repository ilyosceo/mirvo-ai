import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import './index.css';
import type { User } from 'firebase/auth';
import {
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Check,
  Hand,
  History,
  LogOut,
  Mic,
  MicOff,
  RefreshCw,
} from 'lucide-react';
import {
  createMirvoRuntimeRouter,
  createSessionContext,
  type MirvoRuntimeRouter,
  type MirvoToolExecutionEvent,
} from '../src/connectors';
import type { MirvoBundleManifest } from './mirvo-runtime/protocol';
import { injectMirvoRuntimeSdk } from './mirvo-runtime/runtimeSdkInline';
import { VisualHostController } from './mirvo-runtime/VisualHostController';
import {
  fetchRecentMirvoLessons,
  formatFirebaseAuthErrorUz,
  mirvoAuth,
  saveMirvoLessonToFirestore,
  signInWithGoogleMirvo,
  signOutMirvo,
  subscribeMirvoAuth,
  syncMirvoUserProfile,
  type MirvoUserProfile,
  type SavedMirvoLesson,
} from './services/firebaseClient';
import {
  geminiLiveController,
  type RegenerateSimulationAckStatus,
  type RegenerateSimulationRequest,
} from './services/geminiLiveService';
import type { MirvikMood } from './types/board';
import { MirvikGlassAuth } from './components/MirvikGlassAuth';
import { MirvikMascot } from './components/MirvikMascot';

type MirvoStageState = 'ENTRY' | 'LIVE_BRIDGE' | 'LIVE_SIM';

interface SessionSimulationItem {
  id: string;
  title: string;
  analogy: string;
  html: string;
  srcDoc: string;
  manifest: MirvoBundleManifest & { missionUz?: string };
  ready: boolean;
  isRegen: boolean;
}

interface WarmupNodeItem {
  step: number;
  titleUz: string;
  kind: 'input' | 'process' | 'output';
}

interface LessonWarmupData {
  sceneTitleUz: string;
  analogySceneUz: string;
  nodes: WarmupNodeItem[];
  questionUz: string;
  optionA: string;
  optionB: string;
  correctOption: 'A' | 'B';
  explainCorrectUz: string;
}

const IFRAME_READY_TIMEOUT_MS = 3000;
const REGEN_IFRAME_READY_TIMEOUT_MS = 5000;
const MAX_REGENERATIONS_PER_SESSION = 2;
const PREPARE_RETRY_DELAYS_MS = [1000, 2000] as const;
const WAVEFORM_BAR_WEIGHTS = [
  0.22, 0.36, 0.54, 0.78, 0.48, 0.92, 0.66, 0.85, 1.0, 0.82, 0.64, 0.9, 0.5, 0.76, 0.52, 0.34,
  0.2,
] as const;

function inferMoodFromTutorText(text: string): MirvikMood | null {
  const lower = text.toLowerCase();
  if (/topding|qoyil|barakalla|yashang|bingo|to['‘ʻ]?g['‘ʻ]?ri top/i.test(lower)) {
    return 'celebrate';
  }
  if (/ana ko['‘ʻ]?rdingmi|mana qara|ochildi|yondi|e['‘ʻ]?tibor ber/i.test(lower)) {
    return 'eureka';
  }
  if (/\?\s*$/.test(text.trim())) {
    return 'thinking';
  }
  return null;
}

function WarmupNodeIllustration({ kind }: { kind: 'input' | 'process' | 'output' }) {
  if (kind === 'input') {
    const cells = [1, 2, 1, 3, 2, 3, 2, 1, 1, 2, 2, 1, 1, 3, 2, 3];
    return (
      <div className="w-12 h-12 sm:w-14 sm:h-14 rounded-xl bg-[#F8FAFC] border border-[#CBD5E1] p-1 grid grid-cols-4 gap-0.5 shadow-2xs">
        {cells.map((n, i) => {
          const active = n >= 2 && (i === 5 || i === 6 || i === 9 || i === 10);
          return (
            <span
              key={i}
              className={`rounded-[3px] text-[8px] sm:text-[9px] font-bold flex items-center justify-center leading-none ${
                active
                  ? 'bg-[#CCFBF1] text-[#0F766E]'
                  : n === 3
                    ? 'bg-[#DBEAFE] text-[#1D4ED8]'
                    : 'bg-white text-[#475569]'
              }`}
            >
              {n}
            </span>
          );
        })}
      </div>
    );
  }

  if (kind === 'process') {
    return (
      <svg
        className="w-12 h-12 sm:w-14 sm:h-14"
        viewBox="0 0 56 56"
        fill="none"
        aria-hidden="true"
      >
        <line x1="12" y1="14" x2="28" y2="10" stroke="#94A3B8" strokeWidth="1.5" />
        <line x1="12" y1="14" x2="28" y2="28" stroke="#14B8A6" strokeWidth="1.7" />
        <line x1="12" y1="28" x2="28" y2="10" stroke="#94A3B8" strokeWidth="1.5" />
        <line x1="12" y1="28" x2="28" y2="28" stroke="#2563EB" strokeWidth="1.8" />
        <line x1="12" y1="28" x2="28" y2="46" stroke="#14B8A6" strokeWidth="1.6" />
        <line x1="12" y1="42" x2="28" y2="28" stroke="#94A3B8" strokeWidth="1.5" />
        <line x1="12" y1="42" x2="28" y2="46" stroke="#94A3B8" strokeWidth="1.5" />
        <line x1="28" y1="10" x2="44" y2="20" stroke="#14B8A6" strokeWidth="1.7" />
        <line x1="28" y1="28" x2="44" y2="20" stroke="#2563EB" strokeWidth="1.8" />
        <line x1="28" y1="28" x2="44" y2="36" stroke="#14B8A6" strokeWidth="1.7" />
        <line x1="28" y1="46" x2="44" y2="36" stroke="#94A3B8" strokeWidth="1.5" />
        {[14, 28, 42].map((cy) => (
          <circle key={`l-${cy}`} cx="12" cy={cy} r="4" fill="#E0F2FE" stroke="#0284C7" strokeWidth="1.6" />
        ))}
        {[10, 28, 46].map((cy) => (
          <circle key={`m-${cy}`} cx="28" cy={cy} r="4.5" fill="#CCFBF1" stroke="#0D9488" strokeWidth="1.7" />
        ))}
        {[20, 36].map((cy) => (
          <circle key={`r-${cy}`} cx="44" cy={cy} r="4.5" fill="#DBEAFE" stroke="#2563EB" strokeWidth="1.7" />
        ))}
      </svg>
    );
  }

  return (
    <div className="w-12 h-12 sm:w-14 sm:h-14 rounded-2xl bg-gradient-to-br from-[#ECFDF5] to-[#F0FDFA] border border-[#A7F3D0] flex items-center justify-center relative shadow-2xs">
      <div className="w-8 h-8 rounded-full bg-gradient-to-br from-[#10B981] to-[#0D9488] text-white flex items-center justify-center shadow-[0_6px_14px_rgba(16,185,129,0.28)]">
        <Check className="w-4 h-4 stroke-[3]" />
      </div>
    </div>
  );
}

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
  const [micLevel, setMicLevel] = useState<number>(0);
  const [isMicMuted, setIsMicMuted] = useState<boolean>(false);
  const [mirvikMood, setMirvikMood] = useState<MirvikMood>('friendly');
  const [reactionNonce, setReactionNonce] = useState<number>(1);
  const [simulations, setSimulations] = useState<SessionSimulationItem[]>([]);
  const [activeSimIndex, setActiveSimIndex] = useState<number>(0);
  const [activeStepId, setActiveStepId] = useState<string | null>(null);
  const [visitedStepIds, setVisitedStepIds] = useState<string[]>([]);
  const [spotlightNoteUz, setSpotlightNoteUz] = useState<string>('');
  const [hasUserDraggedSim, setHasUserDraggedSim] = useState<boolean>(false);
  const [userActionBadgeUz, setUserActionBadgeUz] = useState<string>('');
  const [warmupData, setWarmupData] = useState<LessonWarmupData | null>(null);
  const [warmupChoice, setWarmupChoice] = useState<'A' | 'B' | null>(null);
  const [regenTargetAnalogy, setRegenTargetAnalogy] = useState<string | null>(null);
  const [mirvikCaption, setMirvikCaption] = useState<string>('');
  const [userCaption, setUserCaption] = useState<string>('');
  const [activeTopic, setActiveTopic] = useState<string>('');
  const [activeUserContext, setActiveUserContext] = useState<string>('');
  const [simBuildFailed, setSimBuildFailed] = useState<boolean>(false);

  const [authReady, setAuthReady] = useState<boolean>(false);
  const [authUser, setAuthUser] = useState<User | null>(null);
  const [authGateOpen, setAuthGateOpen] = useState<boolean>(false);
  const [userProfile, setUserProfile] = useState<MirvoUserProfile | null>(null);
  const [recentLessons, setRecentLessons] = useState<SavedMirvoLesson[]>([]);
  const [googleLinkNotice, setGoogleLinkNotice] = useState<string>('');
  const [googleLinking, setGoogleLinking] = useState<boolean>(false);
  const authInitializedRef = useRef<boolean>(false);

  const iframeElsRef = useRef<Map<string, HTMLIFrameElement>>(new Map());
  const controllersMapRef = useRef<Map<string, VisualHostController>>(new Map());
  const initializedSimIdsRef = useRef<Set<string>>(new Set());
  const readyTimersMapRef = useRef<Map<string, number>>(new Map());
  const simulationsRef = useRef<SessionSimulationItem[]>([]);
  const activeSimIdRef = useRef<string | null>(null);
  const activeTopicRef = useRef<string>('');

  const hostControllerRef = useRef<VisualHostController | null>(null);
  const runtimeRouterRef = useRef<MirvoRuntimeRouter | null>(null);
  const prepareAbortRef = useRef<AbortController | null>(null);
  const warmupAbortRef = useRef<AbortController | null>(null);
  const regenAbortRef = useRef<AbortController | null>(null);
  const regenInFlightRef = useRef<boolean>(false);
  const regenCountRef = useRef<number>(0);
  const userTouchTimerRef = useRef<number | null>(null);
  const spotlightTimerRef = useRef<number | null>(null);
  const warmupDataRef = useRef<LessonWarmupData | null>(null);
  const warmupChoiceRef = useRef<'A' | 'B' | null>(null);
  const activeRunIdRef = useRef<number>(0);
  const prewarmTriggeredRef = useRef<boolean>(false);

  simulationsRef.current = simulations;
  activeTopicRef.current = activeTopic;
  warmupDataRef.current = warmupData;
  warmupChoiceRef.current = warmupChoice;

  const sessionContext = useMemo(() => createSessionContext(), []);

  const clearAllReadyTimers = useCallback(() => {
    readyTimersMapRef.current.forEach((timerId) => {
      window.clearTimeout(timerId);
    });
    readyTimersMapRef.current.clear();
  }, []);

  const clearSingleReadyTimer = useCallback((simId: string) => {
    const timerId = readyTimersMapRef.current.get(simId);
    if (timerId !== undefined) {
      window.clearTimeout(timerId);
      readyTimersMapRef.current.delete(simId);
    }
  }, []);

  const destroyAllControllers = useCallback(() => {
    controllersMapRef.current.forEach((ctrl) => {
      ctrl.destroy();
    });
    controllersMapRef.current.clear();
    initializedSimIdsRef.current.clear();
    iframeElsRef.current.clear();
    hostControllerRef.current = null;
    activeSimIdRef.current = null;
  }, []);

  const clearUserTouchTimer = useCallback(() => {
    if (userTouchTimerRef.current !== null) {
      window.clearTimeout(userTouchTimerRef.current);
      userTouchTimerRef.current = null;
    }
  }, []);

  const clearSpotlightTimer = useCallback(() => {
    if (spotlightTimerRef.current !== null) {
      window.clearTimeout(spotlightTimerRef.current);
      spotlightTimerRef.current = null;
    }
  }, []);

  const showSpotlightBanner = useCallback(
    (noteUz: string, ttlMs = 7500) => {
      const clean = noteUz.trim();
      if (!clean) return;
      clearSpotlightTimer();
      setSpotlightNoteUz(clean);
      spotlightTimerRef.current = window.setTimeout(() => {
        spotlightTimerRef.current = null;
        setSpotlightNoteUz('');
      }, Math.min(12000, Math.max(3500, ttlMs)));
    },
    [clearSpotlightTimer]
  );

  const markVisitedStep = useCallback((stepId: string | null) => {
    if (!stepId) return;
    setActiveStepId(stepId);
    setVisitedStepIds((prev) => (prev.includes(stepId) ? prev : [...prev, stepId]));
  }, []);

  const teardownActiveSession = useCallback(() => {
    activeRunIdRef.current += 1;
    clearAllReadyTimers();
    clearUserTouchTimer();
    clearSpotlightTimer();
    if (prepareAbortRef.current) {
      prepareAbortRef.current.abort();
      prepareAbortRef.current = null;
    }
    if (warmupAbortRef.current) {
      warmupAbortRef.current.abort();
      warmupAbortRef.current = null;
    }
    if (regenAbortRef.current) {
      regenAbortRef.current.abort();
      regenAbortRef.current = null;
    }
    regenInFlightRef.current = false;
    regenCountRef.current = 0;
    geminiLiveController.setSimulationPreparing(false);
    geminiLiveController.disconnect();
    if (runtimeRouterRef.current) {
      runtimeRouterRef.current.detachVisualTarget();
      runtimeRouterRef.current = null;
    }
    destroyAllControllers();
    setSimulations([]);
    setActiveSimIndex(0);
    setActiveStepId(null);
    setVisitedStepIds([]);
    setSpotlightNoteUz('');
    setHasUserDraggedSim(false);
    setUserActionBadgeUz('');
    setWarmupData(null);
    setWarmupChoice(null);
    setRegenTargetAnalogy(null);
    setIsSpeaking(false);
    setAudioLevel(0);
    setMicLevel(0);
    setIsMicMuted(false);
    setMirvikMood('friendly');
    setMirvikCaption('');
    setUserCaption('');
    setActiveTopic('');
    setActiveUserContext('');
    setSimBuildFailed(false);
    prewarmTriggeredRef.current = false;
    setStage('ENTRY');
  }, [clearAllReadyTimers, clearSpotlightTimer, clearUserTouchTimer, destroyAllControllers]);

  // Subscribe to Firebase Auth & hydrate personalized Firestore profile + saved lessons
  useEffect(() => {
    const unsubAuth = subscribeMirvoAuth((nextUser) => {
      if (!authInitializedRef.current) {
        authInitializedRef.current = true;
        setAuthUser(nextUser);
        setAuthGateOpen(!nextUser);
        setAuthReady(true);
      } else {
        setAuthUser(nextUser);
        if (!nextUser) {
          setAuthGateOpen(true);
        }
      }

      if (nextUser) {
        void syncMirvoUserProfile(nextUser).then((prof) => {
          if (prof) setUserProfile(prof);
        });
        void fetchRecentMirvoLessons(nextUser, 4).then((items) => {
          setRecentLessons(items);
        });
      } else {
        setUserProfile(null);
        setRecentLessons([]);
      }
    });

    return () => unsubAuth();
  }, []);

  // Eagerly pre-warm Gemini 4 Live token on ENTRY so even 2-letter topics ("ai") open with 0ms token wait
  useEffect(() => {
    if (stage === 'ENTRY' && authReady && authUser && !authGateOpen && !prewarmTriggeredRef.current) {
      prewarmTriggeredRef.current = true;
      void geminiLiveController.prewarmToken();
    }
  }, [authGateOpen, authReady, authUser, stage]);

  // Subscribe to 60fps AnalyserNode speaking energy, live mic level & speech text from Gemini 4 Live
  useEffect(() => {
    const unsub = geminiLiveController.subscribe({
      onSpeakingChange: (speaking, level) => {
        setIsSpeaking(speaking);
        setAudioLevel(level);
      },
      onMicLevelChange: (level) => {
        setMicLevel(level);
      },
      onMicStateChange: (muted) => {
        setIsMicMuted(muted);
      },
      onStateChange: (nextState) => {
        if (nextState === 'disconnected') {
          setIsSpeaking(false);
          setAudioLevel(0);
          setMicLevel(0);
        }
      },
      onMirvikTranscript: (text) => {
        const clean = String(text || '').replace(/\s+/g, ' ').trim();
        if (!clean) return;
        setMirvikCaption(clean.length > 280 ? `…${clean.slice(-280)}` : clean);
        const inferred = inferMoodFromTutorText(clean);
        if (inferred) {
          setMirvikMood((prev) => (prev === inferred ? prev : inferred));
        }
      },
      onUserTranscript: (text, isFinal) => {
        const clean = String(text || '').replace(/\s+/g, ' ').trim();
        if (!clean) return;
        setUserCaption(clean.length > 180 ? `…${clean.slice(-180)}` : clean);
        setUserActionBadgeUz('');

        // Auto-highlight Warmup Card A or B if the learner speaks their choice out loud!
        const wu = warmupDataRef.current;
        if (isFinal && wu && !warmupChoiceRef.current) {
          const lower = clean.toLowerCase();
          if (/^(a\b|a\s*variant|birinchi)/i.test(lower) || /\bvariant\s*a\b/i.test(lower)) {
            setWarmupChoice('A');
            setMirvikMood(wu.correctOption === 'A' ? 'celebrate' : 'teasing');
            setReactionNonce((n) => n + 1);
          } else if (/^(b\b|b\s*variant|ikkinchi)/i.test(lower) || /\bvariant\s*b\b/i.test(lower)) {
            setWarmupChoice('B');
            setMirvikMood(wu.correctOption === 'B' ? 'celebrate' : 'teasing');
            setReactionNonce((n) => n + 1);
          }
        }
      },
    });
    return () => {
      unsub();
      teardownActiveSession();
    };
  }, [teardownActiveSession]);

  const handleLiveToolExecuted = useCallback(
    (ev: MirvoToolExecutionEvent) => {
      if (!ev.response || ev.response.ok !== true) return;
      const activeSim = simulationsRef.current.find((s) => s.id === activeSimIdRef.current);
      const manifest = activeSim?.manifest;
      if (!manifest) return;

      if (ev.toolName === 'visual_goto' && typeof ev.args.stepId === 'string') {
        const sid = ev.args.stepId.trim();
        markVisitedStep(sid);
        const stepObj = (manifest.steps || []).find((st) => st.id === sid);
        if (stepObj) {
          const focusElId = stepObj.focus?.[0];
          const elNote = focusElId ? manifest.elements?.[focusElId] : '';
          showSpotlightBanner(stepObj.intent || elNote || stepObj.titleUz, 7500);
        }
      } else if (ev.toolName === 'visual_highlight' && Array.isArray(ev.args.ids)) {
        const firstId = String(ev.args.ids[0] || '').trim();
        const elDesc = firstId ? manifest.elements?.[firstId] : '';
        const ttl = Number(ev.args.ttlMs) || 6800;
        if (elDesc) {
          showSpotlightBanner(elDesc, ttl);
        }
      }
    },
    [markVisitedStep, showSpotlightBanner]
  );

  /**
   * Silent iframe pre-mount handshake for both Lesson 1 (3s timeout) and Regenerations (5s timeout):
   * - Never unmounts Lesson 1 during regeneration;
   * - On failure/timeout of regeneration, cleanly dismisses frosted overlay, preserves Lesson 1,
   *   and notifies Mirvik via `notifyRegenerationFailed()`.
   */
  const handleSimIframeLoad = useCallback(
    (sim: SessionSimulationItem) => {
      if (initializedSimIdsRef.current.has(sim.id)) return;
      const runId = activeRunIdRef.current;
      const iframe = iframeElsRef.current.get(sim.id);
      const router = runtimeRouterRef.current;
      if (!iframe || !router) return;

      initializedSimIdsRef.current.add(sim.id);
      clearSingleReadyTimer(sim.id);

      const controller = new VisualHostController();
      controllersMapRef.current.set(sim.id, controller);
      let settled = false;

      const handleMountFailure = () => {
        if (settled) return;
        settled = true;
        clearSingleReadyTimer(sim.id);
        controller.destroy();
        controllersMapRef.current.delete(sim.id);
        initializedSimIdsRef.current.delete(sim.id);
        iframeElsRef.current.delete(sim.id);

        if (activeRunIdRef.current !== runId) return;

        setSimulations((prev) => prev.filter((item) => item.id !== sim.id));

        if (sim.isRegen) {
          regenInFlightRef.current = false;
          setRegenTargetAnalogy(null);
          geminiLiveController.notifyRegenerationFailed(sim.analogy);
        } else {
          setSimBuildFailed(true);
          geminiLiveController.setSimulationPreparing(false);
        }
      };

      const unsubErr = controller.onEvent((ev) => {
        if (ev.type === 'error' && !settled) {
          unsubErr();
          handleMountFailure();
        }
      });

      const timeoutMs = sim.isRegen ? REGEN_IFRAME_READY_TIMEOUT_MS : IFRAME_READY_TIMEOUT_MS;
      const timerId = window.setTimeout(() => {
        unsubErr();
        handleMountFailure();
      }, timeoutMs);
      readyTimersMapRef.current.set(sim.id, timerId);

      void controller
        .connectToIframe(iframe)
        .then(async () => {
          if (settled || activeRunIdRef.current !== runId) {
            unsubErr();
            return;
          }
          settled = true;
          clearSingleReadyTimer(sim.id);
          unsubErr();

          await controller.setMode('interact');
          if (activeRunIdRef.current !== runId) return;

          controller.onEvent((ev) => {
            if (activeRunIdRef.current !== runId || activeSimIdRef.current !== sim.id) return;
            if (ev.type === 'stepEntered' && ev.stepId) {
              geminiLiveController.setCurrentStepId(ev.stepId);
              markVisitedStep(ev.stepId);
            } else if (ev.type === 'paramChanged' && ev.by === 'user') {
              setHasUserDraggedSim(true);
              const firstChangedKey = Object.keys(ev.params || {})[0];
              if (firstChangedKey) {
                const pSpec = sim.manifest.params?.[firstChangedKey];
                const rawVal = ev.params[firstChangedKey];
                const prettyVal = Number.isInteger(rawVal) ? String(rawVal) : rawVal.toFixed(1);
                setUserActionBadgeUz(
                  `Siz ${pSpec?.labelUz || firstChangedKey}ni ${prettyVal}${
                    pSpec?.unit ? ` ${pSpec.unit}` : ''
                  } ga surdingiz`
                );
              }
              clearUserTouchTimer();
              const nextParams = { ...ev.params };
              const nextDerived = { ...ev.derived };
              userTouchTimerRef.current = window.setTimeout(() => {
                userTouchTimerRef.current = null;
                if (activeRunIdRef.current !== runId || activeSimIdRef.current !== sim.id) return;
                setMirvikMood('celebrate');
                setReactionNonce((n) => n + 1);
                geminiLiveController.notifyUserTouchAction(nextParams, nextDerived);
              }, 420);
            }
          });

          activeSimIdRef.current = sim.id;
          hostControllerRef.current = controller;
          router.attachVisualTarget(sim.manifest, controller);

          let resolvedOrderNumber = 1;
          setSimulations((prev) => {
            const next = prev.map((item) => (item.id === sim.id ? { ...item, ready: true } : item));
            const readyList = next.filter((item) => item.ready);
            const idxInAll = next.findIndex((item) => item.id === sim.id);
            resolvedOrderNumber = Math.max(
              1,
              readyList.findIndex((item) => item.id === sim.id) + 1
            );
            if (idxInAll >= 0) {
              setActiveSimIndex(idxInAll);
            }
            return next;
          });

          const latestStepId =
            controller.getLatestState()?.stepId || sim.manifest.steps?.[0]?.id || null;
          geminiLiveController.setCurrentStepId(latestStepId);
          setVisitedStepIds(latestStepId ? [latestStepId] : []);
          setActiveStepId(latestStepId);
          setHasUserDraggedSim(false);
          setUserActionBadgeUz('');

          const firstStep = sim.manifest.steps?.[0];
          const firstFocusId = firstStep?.focus?.[0];
          const initialSpotlight =
            (firstFocusId ? sim.manifest.elements?.[firstFocusId] : '') ||
            firstStep?.intent ||
            '';
          if (initialSpotlight) {
            showSpotlightBanner(initialSpotlight, 8500);
          }

          if (sim.isRegen) {
            regenCountRef.current += 1;
            regenInFlightRef.current = false;
            setRegenTargetAnalogy(null);
            sessionContext.recordAnalogyUsed(sim.analogy);
            geminiLiveController.injectNewSimulationReady(
              sim.manifest,
              sim.analogy,
              resolvedOrderNumber
            );
          } else {
            if (sim.analogy) {
              sessionContext.recordAnalogyUsed(sim.analogy);
            }
            geminiLiveController.injectSimulationReady(sim.manifest);
            setStage('LIVE_SIM');
          }

          setMirvikMood('eureka');
          setReactionNonce((n) => n + 1);
        })
        .catch(() => {
          unsubErr();
          handleMountFailure();
        });
    },
    [clearSingleReadyTimer, clearUserTouchTimer, markVisitedStep, sessionContext, showSpotlightBanner]
  );

  const handleSwitchSimulation = useCallback(
    (targetIdx: number) => {
      const targetSim = simulationsRef.current[targetIdx];
      if (!targetSim || !targetSim.ready || activeSimIdRef.current === targetSim.id) return;

      const targetController = controllersMapRef.current.get(targetSim.id);
      const router = runtimeRouterRef.current;
      if (!targetController || !router) return;

      activeSimIdRef.current = targetSim.id;
      hostControllerRef.current = targetController;
      setActiveSimIndex(targetIdx);
      router.attachVisualTarget(targetSim.manifest, targetController);

      const latestStepId =
        targetController.getLatestState()?.stepId || targetSim.manifest.steps?.[0]?.id || null;
      geminiLiveController.setCurrentStepId(latestStepId);
      setActiveStepId(latestStepId);
      setVisitedStepIds(latestStepId ? [latestStepId] : []);
      setHasUserDraggedSim(false);
      setUserActionBadgeUz('');

      const readyOrder =
        simulationsRef.current.filter((s) => s.ready).findIndex((s) => s.id === targetSim.id) + 1;
      const labelUz = targetIdx === 0 ? 'Asosiy dars' : targetSim.analogy || targetSim.title;
      geminiLiveController.notifySwitchedSimulation(
        targetSim.manifest,
        labelUz,
        Math.max(1, readyOrder)
      );
      setMirvikMood('teacher');
      setReactionNonce((n) => n + 1);
    },
    []
  );

  const handleSelectJourneyStep = useCallback(
    (stepId: string) => {
      const activeSim = simulationsRef.current[activeSimIndex];
      const ctrl = hostControllerRef.current;
      if (!activeSim || !ctrl) return;
      const stepObj = (activeSim.manifest.steps || []).find((st) => st.id === stepId);
      if (!stepObj) return;

      markVisitedStep(stepId);
      geminiLiveController.setCurrentStepId(stepId);
      void ctrl.goto(stepId, { transition: 'animate' });
      if (stepObj.focus && stepObj.focus.length > 0) {
        void ctrl.highlight(stepObj.focus, { style: 'pulse', ttlMs: 5500 });
      }

      const focusNote = stepObj.focus?.[0] ? activeSim.manifest.elements?.[stepObj.focus[0]] : '';
      showSpotlightBanner(stepObj.intent || focusNote || stepObj.titleUz, 7000);
      setMirvikMood('teacher');
      setReactionNonce((n) => n + 1);
      geminiLiveController.sendTextTurn(
        `[STEP_SELECTED] Foydalanuvchi yuqoridagi dars yo‘lakchasidan «${stepObj.titleUz}» (${stepId}) bosqichini bosdi. Darhol 5–7 soniyada aynan shu bosqichdagi jarayonni jonli ko‘rsatib tushuntir va sinab ko‘rishga chorla!`,
        true
      );
    },
    [activeSimIndex, markVisitedStep, showSpotlightBanner]
  );

  const handlePickWarmupOption = useCallback((picked: 'A' | 'B') => {
    const wu = warmupDataRef.current;
    if (!wu || warmupChoiceRef.current) return;
    const isCorrect = picked === wu.correctOption;
    const pickedText = picked === 'A' ? wu.optionA : wu.optionB;
    setWarmupChoice(picked);
    setUserCaption(`${picked}) ${pickedText}`);
    setMirvikMood(isCorrect ? 'celebrate' : 'teasing');
    setReactionNonce((n) => n + 1);
    geminiLiveController.notifyWarmupOptionPicked(
      picked,
      pickedText,
      isCorrect,
      wu.explainCorrectUz
    );
  }, []);

  const handleQuickPromptChip = useCallback(
    (kind: 'example' | 'hint' | 'regen' | 'quiz') => {
      if (kind === 'example') {
        setUserCaption('Hayotiy misol bilan aytib ber');
        setMirvikMood('teacher');
        setReactionNonce((n) => n + 1);
        geminiLiveController.sendTextTurn(
          'Menga shu mavzuni yanada oddiy kundalik hayotiy misol bilan 5–7 soniyada chaqqon tushuntirib ber!',
          false
        );
      } else if (kind === 'hint') {
        setUserCaption('Kichik yordam ber');
        setMirvikMood('teasing');
        setReactionNonce((n) => n + 1);
        geminiLiveController.sendTextTurn(
          'Savolingga topishim uchun 1 ta qisqa hayotiy ishora (podskazka) ber!',
          false
        );
      } else if (kind === 'regen') {
        setUserCaption('Tushunmadim — boshqa misolda ko‘rsat');
        setMirvikMood('teacher');
        setReactionNonce((n) => n + 1);
        geminiLiveController.sendTextTurn(
          'Tushunmadim, buni butunlay boshqa, yanada sodda kundalik hayotiy buyum misolida yangi simulyatsiya chizib tushuntirib ber!',
          false
        );
      } else if (kind === 'quiz') {
        setUserCaption('Meni sinab ko‘r!');
        setMirvikMood('thinking');
        setReactionNonce((n) => n + 1);
        geminiLiveController.sendTextTurn(
          'Hozirgi ochiq simulyatsiya ustida menga qo‘l bilan surib yoki hisoblab topadigan 1 ta qiziq mini-sinov ber!',
          false
        );
      }
    },
    []
  );

  const handleToggleMic = useCallback(() => {
    const nextMuted = geminiLiveController.toggleMicMute();
    setIsMicMuted(nextMuted);
  }, []);

  const handleInputChange = useCallback((val: string) => {
    setInputValue(val);
    if (!prewarmTriggeredRef.current && val.trim().length >= 1) {
      prewarmTriggeredRef.current = true;
      void geminiLiveController.prewarmToken();
    }
  }, []);

  const launchLessonWarmup = useCallback((runId: number, topic: string, userContext: string) => {
    if (warmupAbortRef.current) {
      warmupAbortRef.current.abort();
    }
    const ac = new AbortController();
    warmupAbortRef.current = ac;
    setWarmupData(null);
    setWarmupChoice(null);

    void (async () => {
      try {
        const resp = await fetch('/api/chat', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ mode: 'lesson_warmup', topic, userContext }),
          signal: ac.signal,
        });
        if (!resp.ok || ac.signal.aborted || activeRunIdRef.current !== runId) return;
        const data = (await resp.json()) as { ok?: boolean; warmup?: LessonWarmupData };
        if (ac.signal.aborted || activeRunIdRef.current !== runId || !data.ok || !data.warmup) {
          return;
        }
        setWarmupData(data.warmup);
        geminiLiveController.syncWarmupChallenge(data.warmup);
      } catch {
        // Non-fatal: skeleton falls back cleanly while Hydrogen finishes
      }
    })();
  }, []);

  const launchSimulationPrepare = useCallback((runId: number, topic: string, userContext: string) => {
    if (prepareAbortRef.current) {
      prepareAbortRef.current.abort();
    }
    const ac = new AbortController();
    prepareAbortRef.current = ac;
    setSimBuildFailed(false);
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
              setSimBuildFailed(true);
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
              setSimBuildFailed(true);
              geminiLiveController.setSimulationPreparing(false);
            }
            return;
          }

          const srcDoc = injectMirvoRuntimeSdk(data.html, data.manifest);
          const firstSim: SessionSimulationItem = {
            id: `sim-${runId}-${Date.now()}`,
            title: data.manifest.titleUz || topic,
            analogy: userContext || data.manifest.titleUz || 'Asosiy dars',
            html: data.html,
            srcDoc,
            manifest: data.manifest,
            ready: false,
            isRegen: false,
          };
          setSimulations([firstSim]);
          setActiveSimIndex(0);

          const currentUser = mirvoAuth.currentUser;
          if (currentUser) {
            void saveMirvoLessonToFirestore(currentUser, {
              topic,
              userContext,
              manifest: data.manifest,
              html: data.html,
            }).then((saved) => {
              if (saved) {
                setRecentLessons((prev) => [
                  saved,
                  ...prev.filter((item) => item.id !== saved.id),
                ].slice(0, 4));
                setUserProfile((prev) =>
                  prev ? { ...prev, lastTopic: topic } : prev
                );
              }
            });
          }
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
          if (activeRunIdRef.current === runId) {
            setSimBuildFailed(true);
            geminiLiveController.setSimulationPreparing(false);
          }
          return;
        }
      }
    })();
  }, []);

  /**
   * Voice-triggered mid-lesson simulation regeneration (`regenerate_simulation` tool handler):
   * - Single-flight lock (`regenInFlightRef`) + max 2 regenerations per session (`regenCountRef`);
   * - Keeps current simulation mounted underneath a calm non-blocking frosted overlay;
   * - Validates and silently pre-mounts in hidden iframe (5s timeout fallback) before 300ms crossfade.
   */
  const handleVoiceRegenerateSimulation = useCallback(
    ({ newAnalogy, confusionPoint }: RegenerateSimulationRequest): {
      status: RegenerateSimulationAckStatus;
      remainingRegens?: number;
    } => {
      if (regenInFlightRef.current) {
        return { status: 'already_generating' };
      }
      if (regenCountRef.current >= MAX_REGENERATIONS_PER_SESSION) {
        return { status: 'limit_reached', remainingRegens: 0 };
      }

      const topic = activeTopicRef.current.trim();
      if (!topic) {
        return { status: 'not_ready_yet' };
      }

      const runId = activeRunIdRef.current;
      const cleanAnalogy = newAnalogy.trim().slice(0, 140) || 'Yangi sodda misol';
      const cleanConfusion = confusionPoint.trim().slice(0, 220);

      // Safeguard #2: compact previousSummary strictly capped <= 240 chars
      const previousSummary = simulationsRef.current
        .filter((s) => s.ready)
        .map((s, idx) => `${idx + 1}) ${s.title}${s.analogy ? ` [${s.analogy}]` : ''}`)
        .join('; ')
        .slice(0, 240);

      regenInFlightRef.current = true;
      setRegenTargetAnalogy(cleanAnalogy);
      setMirvikMood('teacher');
      setReactionNonce((n) => n + 1);

      if (regenAbortRef.current) {
        regenAbortRef.current.abort();
      }
      const ac = new AbortController();
      regenAbortRef.current = ac;

      void (async () => {
        const retryDelays = [1200] as const;
        for (let attempt = 0; attempt <= retryDelays.length; attempt++) {
          if (ac.signal.aborted || activeRunIdRef.current !== runId) return;
          try {
            const resp = await fetch('/api/lesson/prepare', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                topic,
                userContext: cleanAnalogy,
                newAnalogy: cleanAnalogy,
                confusionPoint: cleanConfusion,
                previousSummary,
              }),
              signal: ac.signal,
            });

            if (!resp.ok) {
              if (
                resp.status >= 500 &&
                attempt < retryDelays.length &&
                !ac.signal.aborted &&
                activeRunIdRef.current === runId
              ) {
                const okWait = await waitWithAbort(retryDelays[attempt], ac.signal);
                if (okWait) continue;
                return;
              }
              if (activeRunIdRef.current === runId) {
                regenInFlightRef.current = false;
                setRegenTargetAnalogy(null);
                geminiLiveController.notifyRegenerationFailed(cleanAnalogy);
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
                regenInFlightRef.current = false;
                setRegenTargetAnalogy(null);
                geminiLiveController.notifyRegenerationFailed(cleanAnalogy);
              }
              return;
            }

            const srcDoc = injectMirvoRuntimeSdk(data.html, data.manifest);
            const regenSim: SessionSimulationItem = {
              id: `regen-${runId}-${Date.now()}`,
              title: data.manifest.titleUz || cleanAnalogy,
              analogy: cleanAnalogy,
              html: data.html,
              srcDoc,
              manifest: data.manifest,
              ready: false,
              isRegen: true,
            };
            setSimulations((prev) => [...prev, regenSim]);

            const currentUser = mirvoAuth.currentUser;
            if (currentUser) {
              void saveMirvoLessonToFirestore(currentUser, {
                topic,
                userContext: cleanAnalogy,
                manifest: data.manifest,
                html: data.html,
              }).then((saved) => {
                if (saved) {
                  setRecentLessons((prev) =>
                    [saved, ...prev.filter((item) => item.id !== saved.id)].slice(0, 4)
                  );
                }
              });
            }
            return;
          } catch (err) {
            if (isAbortError(err, ac.signal) || activeRunIdRef.current !== runId) {
              return;
            }
            if (attempt < retryDelays.length) {
              const okWait = await waitWithAbort(retryDelays[attempt], ac.signal);
              if (okWait) continue;
              return;
            }
            if (activeRunIdRef.current === runId) {
              regenInFlightRef.current = false;
              setRegenTargetAnalogy(null);
              geminiLiveController.notifyRegenerationFailed(cleanAnalogy);
            }
            return;
          }
        }
      })();

      return {
        status: 'started',
        remainingRegens: Math.max(0, MAX_REGENERATIONS_PER_SESSION - regenCountRef.current - 1),
      };
    },
    []
  );

  const handleRetrySimulation = useCallback(() => {
    if (!activeTopic) return;
    launchSimulationPrepare(activeRunIdRef.current, activeTopic, activeUserContext);
  }, [activeTopic, activeUserContext, launchSimulationPrepare]);

  /**
   * Launches State 2 (`LIVE_BRIDGE`) with completely decoupled parallel Flow A + Flow B:
   * - Synchronously unlocks mobile Web Audio + Mic inside the Submit click gesture;
   * - Flow A: Gemini 4 Live engaging paradox & Q&A on the Right Panel (< 2s);
   * - Flow B: `/api/lesson/prepare` (`gemini-4-hydrogen` MEDIUM) building live in the Left Big Window.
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

      clearAllReadyTimers();
      clearUserTouchTimer();
      clearSpotlightTimer();
      if (prepareAbortRef.current) {
        prepareAbortRef.current.abort();
      }
      if (warmupAbortRef.current) {
        warmupAbortRef.current.abort();
      }
      if (regenAbortRef.current) {
        regenAbortRef.current.abort();
      }
      regenInFlightRef.current = false;
      regenCountRef.current = 0;
      destroyAllControllers();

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
        onToolExecuted: handleLiveToolExecuted,
        onVisualMutation: () => {
          const stepId = hostControllerRef.current?.getLatestState()?.stepId || null;
          if (stepId) {
            geminiLiveController.setCurrentStepId(stepId);
            markVisitedStep(stepId);
          }
          setMirvikMood('eureka');
          setReactionNonce((n) => n + 1);
        },
      });
      runtimeRouterRef.current = router;

      setActiveTopic(topic);
      setActiveUserContext(userContext);
      setSimulations([]);
      setActiveSimIndex(0);
      setActiveStepId(null);
      setVisitedStepIds([]);
      setSpotlightNoteUz('');
      setHasUserDraggedSim(false);
      setUserActionBadgeUz('');
      setWarmupData(null);
      setWarmupChoice(null);
      setRegenTargetAnalogy(null);
      setMirvikCaption('');
      setUserCaption('');
      setMirvikMood('teacher');
      setReactionNonce((n) => n + 1);
      setStage('LIVE_BRIDGE');

      // FLOW A — Right Panel Live Voice + Text Dialogue (Gemini 4 Live)
      void geminiLiveController.connectLiveBridge({
        topic,
        userContext,
        runtimeRouter: router,
        onRegenerateSimulation: handleVoiceRegenerateSimulation,
      });

      // FLOW A2 — ~1.1s Instant Left-Whiteboard Visual Sketch & A/B Prediction Game
      launchLessonWarmup(runId, topic, userContext);

      // FLOW B — Full From-Scratch Interactive SVG Simulation (Gemini 4 Hydrogen)
      launchSimulationPrepare(runId, topic, userContext);
    },
    [
      clearAllReadyTimers,
      clearSpotlightTimer,
      clearUserTouchTimer,
      destroyAllControllers,
      handleLiveToolExecuted,
      handleVoiceRegenerateSimulation,
      inputValue,
      launchLessonWarmup,
      launchSimulationPrepare,
      markVisitedStep,
      sessionContext,
    ]
  );

  const handleOpenSavedLesson = useCallback(
    (saved: SavedMirvoLesson) => {
      geminiLiveController.unlockPlaybackAudio();
      void geminiLiveController.startMicrophoneInGesture();

      const runId = activeRunIdRef.current + 1;
      activeRunIdRef.current = runId;

      clearAllReadyTimers();
      clearUserTouchTimer();
      clearSpotlightTimer();
      if (prepareAbortRef.current) {
        prepareAbortRef.current.abort();
      }
      if (warmupAbortRef.current) {
        warmupAbortRef.current.abort();
      }
      if (regenAbortRef.current) {
        regenAbortRef.current.abort();
      }
      regenInFlightRef.current = false;
      regenCountRef.current = 0;
      destroyAllControllers();

      sessionContext.initSession({
        manifest: saved.manifest,
        personaCluster: 'everyday',
        personaLabelUz: saved.userContext || 'kundalik hayot',
        analogySummaryUz: saved.userContext || 'kundalik hayotiy misol',
      });

      const router = createMirvoRuntimeRouter({
        manifest: null,
        controller: null,
        sessionContext,
        includeGenericVisualTools: true,
        includeUtilityTools: true,
        onToolExecuted: handleLiveToolExecuted,
        onVisualMutation: () => {
          const stepId = hostControllerRef.current?.getLatestState()?.stepId || null;
          if (stepId) {
            geminiLiveController.setCurrentStepId(stepId);
            markVisitedStep(stepId);
          }
          setMirvikMood('eureka');
          setReactionNonce((n) => n + 1);
        },
      });
      runtimeRouterRef.current = router;

      const srcDoc = injectMirvoRuntimeSdk(saved.html, saved.manifest);
      const savedSimItem: SessionSimulationItem = {
        id: `saved-${saved.id}-${Date.now()}`,
        title: saved.title || saved.topic,
        analogy: saved.userContext || saved.title || 'Asosiy dars',
        html: saved.html,
        srcDoc,
        manifest: saved.manifest,
        ready: false,
        isRegen: false,
      };
      setActiveTopic(saved.topic);
      setActiveUserContext(saved.userContext);
      setSimBuildFailed(false);
      setActiveStepId(null);
      setVisitedStepIds([]);
      setSpotlightNoteUz('');
      setHasUserDraggedSim(false);
      setUserActionBadgeUz('');
      setWarmupData(null);
      setWarmupChoice(null);
      setRegenTargetAnalogy(null);
      setMirvikCaption('');
      setUserCaption('');
      setMirvikMood('eureka');
      setReactionNonce((n) => n + 1);
      setSimulations([savedSimItem]);
      setActiveSimIndex(0);
      setStage('LIVE_BRIDGE');

      void geminiLiveController.connectLiveBridge({
        topic: saved.topic,
        userContext: saved.userContext,
        runtimeRouter: router,
        onRegenerateSimulation: handleVoiceRegenerateSimulation,
      });
    },
    [
      clearAllReadyTimers,
      clearSpotlightTimer,
      clearUserTouchTimer,
      destroyAllControllers,
      handleLiveToolExecuted,
      handleVoiceRegenerateSimulation,
      markVisitedStep,
      sessionContext,
    ]
  );

  const handleLinkGuestToGoogle = useCallback(async () => {
    if (googleLinking) return;
    setGoogleLinkNotice('');
    setGoogleLinking(true);
    try {
      const upgraded = await signInWithGoogleMirvo();
      setAuthUser(upgraded);
      const prof = await syncMirvoUserProfile(upgraded);
      if (prof) setUserProfile(prof);
    } catch (err) {
      const msg = formatFirebaseAuthErrorUz(err);
      if (!msg.includes('yopildi')) {
        setGoogleLinkNotice(msg);
      }
    } finally {
      setGoogleLinking(false);
    }
  }, [googleLinking]);

  const handleSignOut = useCallback(async () => {
    setGoogleLinkNotice('');
    teardownActiveSession();
    await signOutMirvo().catch(() => {});
  }, [teardownActiveSession]);

  // =========================================================================
  // STATE 1: `ENTRY` — Liquid-Glass Auth Morph -> Personalized Mirvik Stage
  // =========================================================================
  if (stage === 'ENTRY') {
    if (!authReady) {
      return (
        <main
          className="mirvo-root mirvo-entry-shell w-full flex items-center justify-center"
          style={{
            background:
              'radial-gradient(120% 100% at 50% 0%, #F4FBF7 0%, #EAF6F0 50%, #E2F1EA 100%)',
          }}
        />
      );
    }

    if (!authUser || authGateOpen) {
      return (
        <MirvikGlassAuth
          onAuthenticated={(loggedInUser) => {
            setAuthUser(loggedInUser);
            setAuthGateOpen(false);
          }}
        />
      );
    }

    const learnerFirstName =
      (
        userProfile?.displayName ||
        authUser.displayName ||
        (authUser.email ? authUser.email.split('@')[0] : '')
      )
        .trim()
        .split(/\s+/)[0] || (authUser.isAnonymous ? 'Mehmon' : 'Do‘stim');

    return (
      <main
        className="mirvo-root mirvo-entry-shell relative w-full flex flex-col items-center justify-center overflow-x-hidden"
        style={{
          background:
            'radial-gradient(120% 100% at 50% 0%, #F4FBF7 0%, #EAF6F0 50%, #E2F1EA 100%)',
        }}
      >
        {/* EdTech Emerald-Jade & Warm Sunlight 3D Spheres */}
        <div className="pointer-events-none absolute inset-0 overflow-hidden flex items-center justify-center">
          <div
            className="mirvo-ambient-orb-a absolute w-[200px] h-[200px] sm:w-[310px] sm:h-[310px] rounded-full -translate-x-[140px] sm:-translate-x-[300px] -translate-y-[95px] opacity-85"
            style={{
              background:
                'radial-gradient(circle at 32% 28%, #D1FAE5 0%, #34D399 44%, #0D9488 86%, #065F46 100%)',
              boxShadow:
                '0 32px 64px rgba(6, 95, 70, 0.18), inset -12px -16px 28px rgba(6, 78, 59, 0.3), inset 10px 10px 22px rgba(255, 255, 255, 0.65)',
            }}
          />
          <div
            className="mirvo-ambient-orb-b absolute w-[140px] h-[140px] sm:w-[215px] sm:h-[215px] rounded-full translate-x-[135px] sm:translate-x-[295px] translate-y-[115px] opacity-85"
            style={{
              background:
                'radial-gradient(circle at 30% 28%, #FEF3C7 0%, #FCD34D 45%, #F59E0B 88%, #B45309 100%)',
              boxShadow:
                '0 26px 54px rgba(180, 83, 9, 0.16), inset -10px -14px 24px rgba(146, 64, 14, 0.25), inset 8px 8px 18px rgba(255, 255, 255, 0.65)',
            }}
          />
        </div>

        {/* Top-Right Safe-Area Frosted Profile + Google Account Link Pill */}
        <div
          className="absolute z-20 flex items-center gap-1.5 sm:gap-2 max-w-[calc(100vw-28px)]"
          style={{
            top: 'max(12px, env(safe-area-inset-top))',
            right: 'max(14px, env(safe-area-inset-right))',
          }}
        >
          {authUser.isAnonymous && (
            <button
              type="button"
              disabled={googleLinking}
              onClick={handleLinkGuestToGoogle}
              className="h-9 px-3 sm:px-3.5 rounded-full bg-white/92 hover:bg-white border border-[#C6E7DA] text-[12px] sm:text-[12.5px] font-semibold text-[#0F2922] shadow-[0_6px_16px_rgba(13,148,136,0.1)] flex items-center gap-1.5 active:scale-95 transition-all cursor-pointer disabled:opacity-60 shrink-0"
            >
              <svg className="w-3.5 h-3.5 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                <path
                  fill="#EA4335"
                  d="M12 10.2v3.9h5.5c-.24 1.26-.96 2.33-2.04 3.05l3.3 2.56c1.92-1.77 3.03-4.38 3.03-7.48 0-.72-.06-1.41-.19-2.03H12z"
                />
                <path
                  fill="#34A853"
                  d="M12 22c2.75 0 5.06-.91 6.75-2.47l-3.3-2.56c-.91.61-2.08.98-3.45.98-2.65 0-4.9-1.79-5.7-4.2l-3.41 2.64C4.57 19.73 8.01 22 12 22z"
                />
                <path
                  fill="#FBBC05"
                  d="M6.3 13.75A5.98 5.98 0 0 1 5.98 12c0-.61.11-1.2.32-1.75L2.89 7.61A9.98 9.98 0 0 0 2 12c0 1.61.39 3.13 1.08 4.39l3.22-2.64z"
                />
                <path
                  fill="#4285F4"
                  d="M12 6.05c1.5 0 2.84.52 3.9 1.53l2.92-2.92C17.05 3.02 14.75 2 12 2 8.01 2 4.57 4.27 2.89 7.61l3.41 2.64c.8-2.41 3.05-4.2 5.7-4.2z"
                />
              </svg>
              <span className="sm:hidden">{googleLinking ? '...' : 'Google'}</span>
              <span className="hidden sm:inline">
                {googleLinking ? 'Ulanmoqda...' : 'Google bilan kirish'}
              </span>
            </button>
          )}
          <div
            className="h-9 pl-2 pr-1.5 rounded-full flex items-center gap-1.5 sm:gap-2 min-w-0"
            style={{
              background: 'rgba(255, 255, 255, 0.82)',
              backdropFilter: 'blur(18px)',
              WebkitBackdropFilter: 'blur(18px)',
              border: '1px solid rgba(255, 255, 255, 0.92)',
              boxShadow: '0 8px 20px rgba(6, 78, 59, 0.08)',
            }}
          >
            {authUser.photoURL ? (
              <img
                src={authUser.photoURL}
                alt={learnerFirstName}
                referrerPolicy="no-referrer"
                className="w-6 h-6 rounded-full object-cover shrink-0"
              />
            ) : (
              <span className="w-6 h-6 rounded-full bg-gradient-to-br from-[#10B981] to-[#0D9488] text-white text-[11px] font-bold flex items-center justify-center shrink-0">
                {learnerFirstName.charAt(0).toUpperCase()}
              </span>
            )}
            <span className="text-[12px] sm:text-[12.5px] font-semibold text-[#0F2922] max-w-[88px] sm:max-w-[110px] truncate">
              {learnerFirstName}
            </span>
            <button
              type="button"
              onClick={handleSignOut}
              aria-label="Hisobdan chiqish"
              title="Chiqish"
              className="w-7 h-7 rounded-full hover:bg-black/5 flex items-center justify-center text-[#4F746A] cursor-pointer transition-colors shrink-0"
            >
              <LogOut className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {/* Expanded Liquid-Glass Welcome & Lesson Launcher Card */}
        <div
          className="relative z-10 w-full max-w-xl rounded-[28px] sm:rounded-[36px] px-4 py-6 sm:px-9 sm:py-9 flex flex-col items-center gap-5 sm:gap-6"
          style={{
            background:
              'linear-gradient(155deg, rgba(255, 255, 255, 0.82) 0%, rgba(244, 251, 247, 0.58) 100%)',
            backdropFilter: 'blur(28px) saturate(165%)',
            WebkitBackdropFilter: 'blur(28px) saturate(165%)',
            border: '1px solid rgba(255, 255, 255, 0.88)',
            boxShadow:
              '0 28px 72px rgba(6, 78, 59, 0.11), inset 0 1px 0 rgba(255, 255, 255, 0.95)',
          }}
        >
          <div className="flex flex-col items-center text-center">
            <div className="mirvo-idle-breathe select-none mb-1.5 sm:mb-2 sm:hidden">
              <MirvikMascot
                mood="friendly"
                reactionNonce={1}
                isSpeaking={false}
                mouthLevel={0}
                size={112}
              />
            </div>
            <div className="mirvo-idle-breathe select-none mb-2 hidden sm:block">
              <MirvikMascot
                mood="friendly"
                reactionNonce={1}
                isSpeaking={false}
                mouthLevel={0}
                size={146}
              />
            </div>
            <h1 className="text-[21px] sm:text-[26px] font-bold tracking-tight text-[#0F2922]">
              Salom, {learnerFirstName}!
            </h1>
            <p className="mt-1 text-[13px] sm:text-[13.5px] text-[#47675E] font-medium px-1">
              {recentLessons.length > 0
                ? `Sizda ${recentLessons.length} ta saqlangan simulyatsiya bor — yangi mavzu yozing yoki davom eting`
                : 'Istalgan mavzuni yozing — Mirvik uni jonli simulyatsiya bilan tushuntiradi'}
            </p>
            {googleLinkNotice && (
              <p className="mt-2 text-[12px] sm:text-[12.5px] font-semibold text-[#C2410C] bg-[#FFF7ED] border border-[#FED7AA] rounded-xl px-3 py-1.5">
                {googleLinkNotice}
              </p>
            )}
          </div>

          <form onSubmit={handleSubmit} className="w-full">
            <div
              className="w-full flex items-center gap-2 p-1.5 sm:p-2 rounded-[22px] sm:rounded-[26px] transition-all"
              style={{
                background: 'rgba(255, 255, 255, 0.92)',
                border: '1.5px solid rgba(255, 255, 255, 0.96)',
                boxShadow: '0 12px 32px rgba(6, 78, 59, 0.08)',
              }}
            >
              <input
                type="text"
                value={inputValue}
                onChange={(e) => handleInputChange(e.target.value)}
                placeholder="Mavzu va hayotiy misol..."
                autoComplete="off"
                enterKeyHint="go"
                className="flex-1 min-w-0 h-11 sm:h-12 px-3 sm:px-4 bg-transparent text-[16px] leading-normal text-[#0F2922] placeholder:text-[#7F9E95] focus:outline-none"
              />
              <button
                type="submit"
                disabled={!inputValue.trim()}
                aria-label="Boshlash"
                className="w-11 h-11 sm:w-12 sm:h-12 rounded-[18px] sm:rounded-[20px] active:scale-95 disabled:opacity-35 text-white flex items-center justify-center shrink-0 cursor-pointer transition-all shadow-[0_8px_20px_rgba(13,148,136,0.28)]"
                style={{
                  background: 'linear-gradient(135deg, #10B981 0%, #0D9488 100%)',
                }}
              >
                <ArrowUp className="w-5 h-5" />
              </button>
            </div>
          </form>

          {/* Dynamic Saved Lessons from Cloud Firestore */}
          {recentLessons.length > 0 && (
            <div className="w-full pt-0.5">
              <div className="flex items-center gap-1.5 px-1 mb-2 text-[11.5px] font-semibold text-[#557A70]">
                <History className="w-3.5 h-3.5 text-[#0D9488] shrink-0" />
                Saqlangan simulyatsiyalaringiz
              </div>
              <div className="flex flex-wrap gap-1.5 sm:gap-2">
                {recentLessons.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => handleOpenSavedLesson(item)}
                    className="min-h-[38px] px-3.5 py-1.5 rounded-full bg-white/82 hover:bg-white border border-[#D4ECE2] text-[12px] sm:text-[12.5px] font-semibold text-[#0F2922] shadow-[0_4px_12px_rgba(6,78,59,0.05)] active:scale-95 transition-all cursor-pointer max-w-full sm:max-w-[230px] truncate"
                  >
                    {item.title}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      </main>
    );
  }

  // =========================================================================
  // STATE 2 (`LIVE_BRIDGE`) & STATE 3 (`LIVE_SIM`):
  // - Stage 1 (0..25s): Interactive 3-Node Concept Blueprint + A/B Prediction Mini-Game
  // - Stage 2 (Live Sim): Guided Step Journey Bar + Mission Pill + "Mirvik ko‘rsatyapti" Spotlight
  // - Right Panel: Persistent-Mood 3D Mirvik + Dual Voice Waveform + Speech Card + Quick Chips & Mic
  // =========================================================================
  const liveWaveEnergy = isSpeaking ? Math.max(0.18, audioLevel) : micLevel;
  const isUserTalkingNow = !isSpeaking && !isMicMuted && micLevel > 0.045;
  const auraScaleOuter = 1 + (isSpeaking ? audioLevel * 0.36 : isUserTalkingNow ? micLevel * 0.22 : 0.04);
  const auraScaleInner = 1 + (isSpeaking ? audioLevel * 0.2 : isUserTalkingNow ? micLevel * 0.12 : 0.02);
  const bounceY = isSpeaking ? -(audioLevel * 8) : 0;
  const mascotScale = 1 + (isSpeaking ? audioLevel * 0.05 : 0);
  const isSimRevealed = stage === 'LIVE_SIM';
  const readySimEntries = simulations
    .map((sim, idx) => ({ sim, idx }))
    .filter((entry) => entry.sim.ready);

  const activeSim = isSimRevealed ? simulations[activeSimIndex] || null : null;
  const journeySteps = activeSim?.manifest?.steps || [];
  const activeMissionUz = activeSim?.manifest?.missionUz || '';
  const activeStepIndex = journeySteps.findIndex((st) => st.id === activeStepId);

  return (
    <main
      className="mirvo-root mirvo-live-stage select-none flex flex-col lg:flex-row gap-2.5 sm:gap-4"
      style={{ background: '#F8FAFC' }}
    >
      <style>{`
        @keyframes mirvoIndeterminateSlide {
          0% { transform: translateX(-100%); }
          100% { transform: translateX(250%); }
        }
        @keyframes mirvoFlowPulse {
          0%, 100% { transform: translateX(-4px); opacity: 0.45; }
          50% { transform: translateX(5px); opacity: 1; }
        }
      `}</style>

      {/* Subtle Cool-Slate Cobalt -> Mint Ambient Glow */}
      <div className="pointer-events-none absolute inset-0 overflow-hidden">
        <div
          className="mirvo-ambient-orb-a absolute -top-24 -left-24 w-[420px] h-[420px] rounded-full opacity-45"
          style={{
            background: 'radial-gradient(circle, rgba(37,99,235,0.11) 0%, rgba(37,99,235,0) 72%)',
          }}
        />
        <div
          className="mirvo-ambient-orb-b absolute -bottom-28 -right-24 w-[460px] h-[460px] rounded-full opacity-45"
          style={{
            background: 'radial-gradient(circle, rgba(20,184,166,0.12) 0%, rgba(20,184,166,0) 72%)',
          }}
        />
      </div>

      {/* =====================================================================
          LEFT / MAIN BIG WHITEBOARD (Interactive Warmup Game -> Live Spotlight Sim)
          ===================================================================== */}
      <section className="relative z-10 flex-1 min-w-0 min-h-0 rounded-[22px] sm:rounded-[28px] overflow-hidden border border-[#E2E8F0] bg-white shadow-[0_20px_54px_rgba(15,23,42,0.06)] flex items-center justify-center">
        {/* Top Overlay Bar: Back + Warmup Status OR Guided Step Journey Bar + Mission Pill */}
        <div className="absolute top-2.5 left-2.5 right-2.5 sm:top-3.5 sm:left-3.5 sm:right-3.5 z-40 flex items-center justify-between gap-2 pointer-events-none">
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              onClick={teardownActiveSession}
              aria-label="Orqaga"
              className="pointer-events-auto w-9 h-9 sm:w-10 sm:h-10 rounded-full bg-white/95 hover:bg-white border border-[#E2E8F0] text-[#0F172A] flex items-center justify-center shadow-xs active:scale-95 transition-transform cursor-pointer shrink-0"
            >
              <ArrowLeft className="w-4 h-4" />
            </button>

            {!isSimRevealed && !simBuildFailed && (
              <span className="pointer-events-auto inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-white/94 backdrop-blur-md border border-[#E2E8F0] shadow-xs text-[11.5px] sm:text-[12.5px] font-semibold text-[#0F172A] truncate">
                <span className="w-2.5 h-2.5 rounded-full bg-[#14B8A6] ring-4 ring-[#CCFBF1] animate-pulse shrink-0" />
                <span className="truncate">Simulyatsiya yig‘ilmoqda · Jonli kirish o‘yini</span>
              </span>
            )}

            {readySimEntries.length >= 2 && (
              <div
                role="tablist"
                aria-label="Dars misollari"
                className="mirvo-no-scrollbar pointer-events-auto inline-flex items-center gap-1 p-1 rounded-full bg-white/94 backdrop-blur-md border border-[#E2E8F0] shadow-[0_8px_24px_rgba(15,23,42,0.06)] max-w-[210px] sm:max-w-[280px] overflow-x-auto touch-pan-x"
              >
                {readySimEntries.map(({ sim, idx }, orderIdx) => {
                  const isActiveTab = idx === activeSimIndex;
                  const rawLabel =
                    orderIdx === 0 ? 'Asosiy dars' : sim.analogy || sim.title || 'Yangi misol';
                  const shortLabel = rawLabel.length > 16 ? `${rawLabel.slice(0, 15)}…` : rawLabel;
                  return (
                    <button
                      key={sim.id}
                      type="button"
                      role="tab"
                      aria-selected={isActiveTab}
                      onClick={() => handleSwitchSimulation(idx)}
                      className={`min-h-[30px] px-2.5 py-1 rounded-full text-[11px] sm:text-[11.5px] font-semibold whitespace-nowrap transition-all cursor-pointer ${
                        isActiveTab
                          ? 'bg-[#0F172A] text-white shadow-xs'
                          : 'text-[#475569] hover:text-[#0F172A] hover:bg-[#F1F5F9]'
                      }`}
                    >
                      {orderIdx + 1}. {shortLabel}
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Center Guided Step Journey Bar (`1. ...` | `2. ... (Faol)` | `3. ...`) */}
          {isSimRevealed && journeySteps.length >= 2 && (
            <div
              role="navigation"
              aria-label="Dars bosqichlari"
              className="mirvo-no-scrollbar pointer-events-auto inline-flex items-center gap-1 p-1 rounded-full bg-white/94 backdrop-blur-md border border-[#E2E8F0] shadow-[0_10px_28px_rgba(15,23,42,0.07)] max-w-[calc(100%-52px)] lg:max-w-[54%] overflow-x-auto touch-pan-x"
            >
              {journeySteps.slice(0, 4).map((st, sIdx) => {
                const isCurrent = st.id === activeStepId || (activeStepIndex === -1 && sIdx === 0);
                const isDone =
                  !isCurrent &&
                  (visitedStepIds.includes(st.id) ||
                    (activeStepIndex >= 0 && sIdx < activeStepIndex));
                const cleanTitle = st.titleUz
                  .replace(/^\d+\s*[-.·)]\s*(qadam\s*[-.·:]?\s*)?/i, '')
                  .trim();
                const shortStep =
                  cleanTitle.length > 18 ? `${cleanTitle.slice(0, 17)}…` : cleanTitle || `${sIdx + 1}-qadam`;

                return (
                  <button
                    key={st.id}
                    type="button"
                    onClick={() => handleSelectJourneyStep(st.id)}
                    className={`min-h-[31px] px-2.5 sm:px-3 py-1 rounded-full text-[11px] sm:text-[12px] font-semibold whitespace-nowrap inline-flex items-center gap-1.5 transition-all cursor-pointer ${
                      isCurrent
                        ? 'text-white shadow-[0_6px_16px_rgba(20,184,166,0.28)]'
                        : isDone
                          ? 'bg-[#ECFDF5] text-[#0F766E] hover:bg-[#D1FAE5]'
                          : 'text-[#475569] hover:text-[#0F172A] hover:bg-[#F1F5F9]'
                    }`}
                    style={
                      isCurrent
                        ? {
                            background: 'linear-gradient(135deg, #2563EB 0%, #14B8A6 100%)',
                          }
                        : undefined
                    }
                  >
                    {isDone ? (
                      <Check className="w-3 h-3 stroke-[3] shrink-0" />
                    ) : isCurrent ? (
                      <span className="w-2 h-2 rounded-full bg-white shrink-0" />
                    ) : null}
                    <span>
                      {sIdx + 1}. {shortStep}
                    </span>
                  </button>
                );
              })}
            </div>
          )}

          {/* Top-Right Hands-On Mission Badge */}
          {isSimRevealed && activeMissionUz && (
            <div
              className={`hidden md:flex pointer-events-auto items-center gap-1.5 px-3 py-1.5 rounded-2xl border backdrop-blur-md shadow-xs max-w-[235px] transition-colors ${
                hasUserDraggedSim
                  ? 'bg-[#ECFDF5]/95 border-[#A7F3D0] text-[#065F46]'
                  : 'bg-[#F0FDF9]/95 border-[#CCFBF1] text-[#0F766E]'
              }`}
            >
              {hasUserDraggedSim && <Check className="w-3.5 h-3.5 text-[#10B981] stroke-[3] shrink-0" />}
              <p className="text-[11px] leading-tight font-medium line-clamp-2">
                <span className="font-bold text-[#0F172A]">Topshiriq:</span> {activeMissionUz}
              </p>
            </div>
          )}
        </div>

        {/* Live Spotlight Callout ("Mirvik ko‘rsatyapti: ...") + Tactile Drag Cue */}
        {isSimRevealed && (spotlightNoteUz || !hasUserDraggedSim) && (
          <div className="pointer-events-none absolute top-14 sm:top-16 left-3 sm:left-4 right-3 sm:right-4 z-30 flex flex-wrap items-start justify-between gap-2">
            {spotlightNoteUz ? (
              <div className="max-w-[300px] sm:max-w-[340px] rounded-2xl bg-white/94 backdrop-blur-md border-1.5 border-[#5EEAD4] shadow-[0_12px_28px_rgba(13,148,136,0.14)] px-3.5 py-2 transition-all duration-300">
                <p className="text-[11.5px] sm:text-[12.5px] leading-snug text-[#0F172A]">
                  <span className="font-bold text-[#0F766E]">Mirvik ko‘rsatyapti:</span>{' '}
                  {spotlightNoteUz}
                </p>
              </div>
            ) : (
              <span />
            )}

            {!hasUserDraggedSim && (
              <div className="inline-flex items-center gap-1.5 rounded-full bg-white/94 backdrop-blur-md border border-[#E2E8F0] shadow-[0_8px_22px_rgba(15,23,42,0.08)] px-3 py-1.5 text-[11.5px] sm:text-[12px] font-semibold text-[#0F172A]">
                <Hand className="w-3.5 h-3.5 text-[#0D9488] shrink-0" />
                <span>Surib ko‘ring</span>
              </div>
            )}
          </div>
        )}

        {/* =================================================================
            STAGE 1 (`LIVE_BRIDGE`): ANTI-BOREDOM 3-NODE SKETCH & A/B MINI-GAME
            ================================================================= */}
        {!isSimRevealed && (
          <div
            className="mirvo-no-scrollbar w-full h-full flex flex-col items-center justify-center px-3.5 pt-14 pb-4 sm:px-8 sm:pt-16 sm:pb-8 relative overflow-y-auto bg-[#F8FAFC]"
            style={{
              backgroundImage: 'radial-gradient(rgba(15, 23, 42, 0.08) 1px, transparent 1px)',
              backgroundSize: '22px 22px',
            }}
          >
            <div className="w-full max-w-2xl rounded-[22px] sm:rounded-[26px] bg-white/96 backdrop-blur-sm border border-[#E2E8F0] shadow-[0_18px_48px_rgba(15,23,42,0.06)] p-4 sm:p-7">
              {!simBuildFailed ? (
                warmupData ? (
                  <>
                    <div className="flex items-center justify-between gap-3 mb-3 sm:mb-5">
                      <h2 className="text-[16.5px] sm:text-[21px] font-bold text-[#0F172A] leading-snug">
                        {warmupData.sceneTitleUz}
                      </h2>
                    </div>

                    {/* 3-Node Visual Concept Blueprint Diagram */}
                    <div className="grid grid-cols-3 items-stretch gap-2 sm:gap-3.5 mb-4 sm:mb-6">
                      {warmupData.nodes.map((node, idx) => (
                        <div key={node.step} className="relative flex items-center">
                          <div className="w-full h-full rounded-2xl bg-white border border-[#E2E8F0] shadow-[0_6px_18px_rgba(15,23,42,0.04)] px-2 py-3 sm:px-3.5 sm:py-4 flex flex-col items-center justify-center text-center gap-2">
                            <WarmupNodeIllustration kind={node.kind} />
                            <p className="text-[11px] sm:text-[13px] font-semibold text-[#0F172A] leading-tight line-clamp-2">
                              {node.titleUz}
                            </p>
                          </div>

                          {idx < 2 && (
                            <div
                              aria-hidden="true"
                              className="hidden sm:flex items-center justify-center w-6 -mr-5 z-10 text-[#14B8A6]"
                            >
                              <span
                                className="inline-flex items-center"
                                style={{ animation: 'mirvoFlowPulse 1.6s ease-in-out infinite' }}
                              >
                                <ArrowRight className="w-4 h-4 stroke-[2.5]" />
                              </span>
                            </div>
                          )}
                        </div>
                      ))}
                    </div>

                    <div className="border-t border-[#F1F5F9] pt-3.5 sm:pt-4">
                      <p className="text-[13px] sm:text-[14.5px] text-[#0F172A] leading-snug font-medium">
                        <span className="font-bold">Mirvik savoli:</span> {warmupData.questionUz}
                      </p>
                      <p className="text-[11.5px] sm:text-[12.5px] text-[#64748B] mt-0.5 mb-3">
                        (Ovozda ayting yoki tanlang)
                      </p>

                      {/* Interactive A / B Prediction Cards */}
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 sm:gap-3">
                        {(['A', 'B'] as const).map((optKey) => {
                          const optText = optKey === 'A' ? warmupData.optionA : warmupData.optionB;
                          const isPicked = warmupChoice === optKey;
                          const isRightOption = warmupData.correctOption === optKey;
                          const showRightHighlight =
                            warmupChoice !== null && (isRightOption || isPicked);

                          return (
                            <button
                              key={optKey}
                              type="button"
                              onClick={() => handlePickWarmupOption(optKey)}
                              className={`min-h-[46px] sm:min-h-[52px] px-3.5 py-2.5 rounded-2xl border text-left text-[13px] sm:text-[14px] font-semibold transition-all flex items-center justify-between gap-2 cursor-pointer active:scale-[0.99] ${
                                showRightHighlight && isRightOption
                                  ? 'bg-[#ECFDF5] border-[#10B981] text-[#064E3B] shadow-[0_6px_18px_rgba(16,185,129,0.16)]'
                                  : isPicked && !isRightOption
                                    ? 'bg-[#EFF6FF] border-[#60A5FA] text-[#1E3A8A]'
                                    : 'bg-white hover:bg-[#F0FDFA]/60 border-[#CBD5E1] hover:border-[#14B8A6] text-[#0F172A]'
                              }`}
                            >
                              <span className="leading-snug">
                                {optKey}) {optText}
                              </span>
                              {showRightHighlight && isRightOption && (
                                <span className="w-5 h-5 rounded-full bg-[#10B981] text-white flex items-center justify-center shrink-0">
                                  <Check className="w-3 h-3 stroke-[3]" />
                                </span>
                              )}
                            </button>
                          );
                        })}
                      </div>

                      {warmupChoice && warmupData.explainCorrectUz && (
                        <p className="mt-2.5 text-[12px] sm:text-[12.5px] text-[#0F766E] font-medium bg-[#F0FDFA] border border-[#CCFBF1] rounded-xl px-3 py-2 leading-snug">
                          {warmupData.explainCorrectUz}
                        </p>
                      )}
                    </div>
                  </>
                ) : (
                  /* Ultra-brief ~1s shimmer while lesson_warmup arrives */
                  <div className="space-y-4">
                    <div>
                      <p className="text-[12px] font-semibold text-[#0F766E] mb-1">
                        Hayotiy sahna tayyorlanmoqda
                      </p>
                      <h2 className="text-[18px] sm:text-[22px] font-bold text-[#0F172A] leading-snug line-clamp-2">
                        {activeTopic}
                      </h2>
                    </div>

                    <div className="grid grid-cols-3 gap-2.5 sm:gap-3.5">
                      {[1, 2, 3].map((idx) => (
                        <div
                          key={idx}
                          className="h-24 sm:h-28 rounded-2xl bg-[#F8FAFC] border border-[#E2E8F0] p-3 flex flex-col items-center justify-center gap-2 animate-pulse"
                        >
                          <div className="w-10 h-10 rounded-xl bg-[#E2E8F0]/80" />
                          <div className="w-3/4 h-2.5 rounded-full bg-[#E2E8F0]" />
                        </div>
                      ))}
                    </div>

                    <div className="w-full h-1.5 rounded-full bg-[#E2E8F0] overflow-hidden relative">
                      <div
                        className="h-full w-2/5 rounded-full bg-gradient-to-r from-[#2563EB] to-[#14B8A6]"
                        style={{
                          animation:
                            'mirvoIndeterminateSlide 1.65s cubic-bezier(0.4, 0, 0.2, 1) infinite',
                        }}
                      />
                    </div>
                  </div>
                )
              ) : (
                <div className="text-center py-3">
                  <p className="text-[16px] font-bold text-[#0F172A] mb-1.5">
                    Simulyatsiya serverida yuklama yuqori bo‘ldi
                  </p>
                  <p className="text-[13.5px] text-[#475569] mb-4">
                    Mirvik bilan suhbat uzilmadi — simulyatsiyani bir tugma bilan qayta ishga tushiring.
                  </p>
                  <button
                    type="button"
                    onClick={handleRetrySimulation}
                    className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-[13.5px] font-semibold cursor-pointer active:scale-95 transition-all"
                  >
                    <RefreshCw className="w-4 h-4" />
                    Simulyatsiyani qayta yaratish
                  </button>
                </div>
              )}
            </div>
          </div>
        )}

        {/* Stacked Persistent Simulation Layers (300ms opacity crossfade + 0ms instant tab switch) */}
        {simulations.map((sim, idx) => {
          const isVisible = isSimRevealed && sim.ready && idx === activeSimIndex;
          return (
            <div
              key={sim.id}
              className={`absolute inset-0 transition-opacity duration-300 ease-out ${
                isVisible
                  ? 'opacity-100 z-20 pointer-events-auto'
                  : 'opacity-0 z-10 pointer-events-none'
              }`}
            >
              <iframe
                ref={(el) => {
                  if (el) {
                    iframeElsRef.current.set(sim.id, el);
                  } else {
                    iframeElsRef.current.delete(sim.id);
                  }
                }}
                title={`Mirvo Visual Stage ${idx + 1}`}
                sandbox="allow-scripts"
                srcDoc={sim.srcDoc}
                onLoad={() => handleSimIframeLoad(sim)}
                className={`w-full h-full border-0 block bg-white ${
                  isVisible ? 'pointer-events-auto' : 'pointer-events-none'
                }`}
              />
            </div>
          );
        })}

        {/* Non-Blocking Frosted Regeneration Overlay (keeps active Lesson mounted underneath) */}
        {isSimRevealed && regenTargetAnalogy && (
          <div
            aria-live="polite"
            className="absolute inset-0 z-30 backdrop-blur-md bg-white/65 flex items-center justify-center px-4 sm:px-5 transition-opacity duration-300"
          >
            <div className="w-full max-w-md rounded-[20px] sm:rounded-[24px] bg-white/95 border border-[#E2E8F0] shadow-[0_20px_50px_rgba(15,23,42,0.1)] px-5 py-4 sm:px-6 sm:py-5">
              <div className="inline-flex items-center gap-2 px-2.5 py-1 rounded-full bg-[#F0FDFA] border border-[#CCFBF1] text-[#0F766E] text-[11px] sm:text-[11.5px] font-semibold mb-2">
                <span className="w-2 h-2 rounded-full bg-[#14B8A6] animate-pulse" />
                Yangi misol tayyorlanmoqda
              </div>
              <h3 className="text-[15.5px] sm:text-[18px] font-bold text-[#0F172A] leading-snug mb-3 sm:mb-3.5 line-clamp-2">
                {regenTargetAnalogy}
              </h3>
              <div className="w-full h-1.5 rounded-full bg-[#E2E8F0] overflow-hidden relative">
                <div
                  className="h-full w-2/5 rounded-full bg-gradient-to-r from-[#2563EB] to-[#14B8A6]"
                  style={{
                    animation: 'mirvoIndeterminateSlide 1.6s cubic-bezier(0.4, 0, 0.2, 1) infinite',
                  }}
                />
              </div>
            </div>
          </div>
        )}
      </section>

      {/* =====================================================================
          RIGHT / BOTTOM COMPANION TUTOR PANEL (Persistent Mood + Waveform + Quick Chips)
          ===================================================================== */}
      <aside className="relative z-10 w-full h-[126px] sm:h-[132px] lg:h-auto lg:w-[348px] xl:w-[382px] shrink-0 rounded-[22px] sm:rounded-[28px] border border-[#E2E8F0] bg-white/96 backdrop-blur-md shadow-[0_18px_48px_rgba(15,23,42,0.06)] px-3 py-2 sm:px-4 sm:py-2.5 lg:p-5 flex flex-row lg:flex-col items-center lg:justify-between gap-2.5 sm:gap-3 lg:gap-3.5 overflow-hidden">
        {/* Top Live Status + Dynamic Learner Speech/Touch Pill (Desktop) */}
        <div className="hidden lg:flex w-full flex-col items-center gap-2">
          <span className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-white border border-[#E2E8F0] shadow-2xs text-[12px] font-semibold text-[#0F172A]">
            <span
              className={`w-2.5 h-2.5 rounded-full ${
                isSpeaking
                  ? 'bg-[#10B981] ring-4 ring-[#D1FAE5]'
                  : isMicMuted
                    ? 'bg-[#94A3B8]'
                    : 'bg-[#14B8A6] animate-pulse'
              }`}
            />
            {isSpeaking
              ? 'Mirvik tushuntiryapti'
              : isMicMuted
                ? 'Mikrofon o‘chiq'
                : 'Jonli muloqot · Mikrofon faol'}
          </span>

          {(userActionBadgeUz || userCaption) && (
            <div className="max-w-full rounded-2xl bg-[#EFF6FF]/90 border border-[#DBEAFE] px-3.5 py-1.5 text-center">
              <p className="text-[12px] leading-snug text-[#1E3A8A] font-medium line-clamp-2">
                {userActionBadgeUz ? (
                  userActionBadgeUz
                ) : (
                  <>
                    <span className="font-bold text-[#2563EB]">Siz:</span> «{userCaption}»
                  </>
                )}
              </p>
            </div>
          )}
        </div>

        {/* Expressive 3D Mirvik Mascot + Live Dual Voice Waveform (Desktop center / Mobile left) */}
        <div className="shrink-0 flex flex-col items-center justify-center">
          <div className="relative flex items-center justify-center w-[68px] h-[68px] sm:w-[76px] sm:h-[76px] lg:w-[186px] lg:h-[186px]">
            <div
              className="absolute inset-0 rounded-full transition-transform duration-75 pointer-events-none"
              style={{
                transform: `scale(${auraScaleOuter.toFixed(3)})`,
                background:
                  'radial-gradient(circle, rgba(37,99,235,0.2) 0%, rgba(20,184,166,0.16) 48%, rgba(248,250,252,0) 74%)',
                opacity: isSpeaking || isUserTalkingNow ? 0.95 : 0.48,
              }}
            />
            <div
              className="absolute inset-2 lg:inset-3.5 rounded-full transition-transform duration-75 pointer-events-none"
              style={{
                transform: `scale(${auraScaleInner.toFixed(3)})`,
                background:
                  'radial-gradient(circle, rgba(255,255,255,0.97) 45%, rgba(20,184,166,0.15) 100%)',
                boxShadow:
                  isSpeaking || isUserTalkingNow
                    ? '0 14px 36px rgba(20, 184, 166, 0.2)'
                    : '0 8px 24px rgba(15, 23, 42, 0.07)',
              }}
            />
            <div
              className="relative z-10 transition-transform duration-75 pointer-events-none lg:hidden"
              style={{
                transform: `translate3d(0, ${(bounceY * 0.45).toFixed(1)}px, 0) scale(${mascotScale.toFixed(3)})`,
              }}
            >
              <MirvikMascot
                mood={mirvikMood}
                reactionNonce={reactionNonce}
                isSpeaking={isSpeaking}
                mouthLevel={audioLevel}
                size={60}
              />
            </div>
            <div
              className="relative z-10 transition-transform duration-75 pointer-events-none hidden lg:block"
              style={{
                transform: `translate3d(0, ${bounceY.toFixed(1)}px, 0) scale(${mascotScale.toFixed(3)})`,
              }}
            >
              <MirvikMascot
                mood={mirvikMood}
                reactionNonce={reactionNonce}
                isSpeaking={isSpeaking}
                mouthLevel={audioLevel}
                size={162}
              />
            </div>
          </div>

          {/* 17-Bar Live Dual Voice Equalizer Waveform (Desktop) */}
          <div
            aria-hidden="true"
            className="hidden lg:flex items-center justify-center gap-1 h-7 mt-1"
          >
            {WAVEFORM_BAR_WEIGHTS.map((w, idx) => {
              const activePx = Math.round(4 + liveWaveEnergy * w * 22);
              const barHeight = Math.min(26, Math.max(4, activePx));
              return (
                <span
                  key={idx}
                  className="w-[3px] rounded-full transition-all duration-75"
                  style={{
                    height: `${barHeight}px`,
                    background: isSpeaking
                      ? 'linear-gradient(180deg, #2563EB 0%, #14B8A6 100%)'
                      : isUserTalkingNow
                        ? 'linear-gradient(180deg, #10B981 0%, #0D9488 100%)'
                        : '#CBD5E1',
                    opacity: isSpeaking || isUserTalkingNow ? 0.95 : 0.65,
                  }}
                />
              );
            })}
          </div>
        </div>

        {/* Synchronized Speech Bubble + Quick Interaction Chips & Mic Button */}
        <div className="flex-1 min-w-0 h-full lg:h-auto lg:flex-none lg:w-full flex flex-col justify-between lg:justify-end gap-1.5 lg:gap-3">
          <div
            aria-live="polite"
            className="mirvo-no-scrollbar relative flex-1 lg:flex-none rounded-2xl bg-[#F8FAFC] border border-[#E2E8F0] px-3 py-1.5 sm:px-3.5 sm:py-2 lg:p-3.5 lg:min-h-[108px] lg:max-h-[168px] flex flex-col justify-center overflow-y-auto"
          >
            <div className="flex lg:hidden items-center justify-between gap-2 mb-0.5 shrink-0">
              <div className="flex items-center gap-1.5 shrink-0">
                <span
                  className={`w-2 h-2 rounded-full ${
                    isSpeaking
                      ? 'bg-[#10B981] animate-ping'
                      : isMicMuted
                        ? 'bg-[#94A3B8]'
                        : 'bg-[#14B8A6] animate-pulse'
                  }`}
                />
                <span className="text-[10.5px] font-semibold text-[#475569]">
                  {isSpeaking ? 'Mirvik tushuntiryapti' : isMicMuted ? 'Mikrofon o‘chiq' : 'Mikrofon faol'}
                </span>
              </div>
              {(userActionBadgeUz || userCaption) && (
                <span className="text-[10.5px] text-[#1E40AF] font-medium truncate max-w-[56%]">
                  {userActionBadgeUz || `Siz: «${userCaption}»`}
                </span>
              )}
            </div>
            <p className="text-[12.5px] sm:text-[13.5px] lg:text-[14px] leading-snug lg:leading-relaxed text-[#0F172A] font-medium line-clamp-2 lg:line-clamp-none">
              {mirvikCaption
                ? `«${mirvikCaption}»`
                : isSimRevealed
                  ? '«Simulyatsiyadagi detalni barmog‘ingiz bilan surib ko‘ring — birga sinaymiz!»'
                  : '«Savolga ovozda javob bering yoki chapdagi variantlardan birini tanlang!»'}
            </p>
          </div>

          {/* Hybrid Voice + 1-Tap Action Bar */}
          <div className="flex items-center justify-between gap-1.5">
            <div className="mirvo-no-scrollbar flex items-center gap-1.5 overflow-x-auto min-w-0">
              {!isSimRevealed ? (
                <>
                  <button
                    type="button"
                    onClick={() => handleQuickPromptChip('example')}
                    className="h-7 lg:h-8 px-2.5 lg:px-3 rounded-full bg-white hover:bg-[#F8FAFC] border border-[#CBD5E1] text-[11px] lg:text-[11.5px] font-semibold text-[#1E293B] whitespace-nowrap active:scale-95 transition-all cursor-pointer shrink-0"
                  >
                    Misol bilan ayt
                  </button>
                  <button
                    type="button"
                    onClick={() => handleQuickPromptChip('hint')}
                    className="h-7 lg:h-8 px-2.5 lg:px-3 rounded-full bg-white hover:bg-[#F8FAFC] border border-[#CBD5E1] text-[11px] lg:text-[11.5px] font-semibold text-[#1E293B] whitespace-nowrap active:scale-95 transition-all cursor-pointer shrink-0"
                  >
                    Yordam ber
                  </button>
                </>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={() => handleQuickPromptChip('regen')}
                    className="h-7 lg:h-8 px-2.5 lg:px-3 rounded-full bg-white hover:bg-[#F8FAFC] border border-[#CBD5E1] text-[11px] lg:text-[11.5px] font-semibold text-[#1E293B] whitespace-nowrap active:scale-95 transition-all cursor-pointer shrink-0"
                  >
                    Tushunmadim — boshqa misol
                  </button>
                  <button
                    type="button"
                    onClick={() => handleQuickPromptChip('quiz')}
                    className="h-7 lg:h-8 px-2.5 lg:px-3 rounded-full bg-white hover:bg-[#F8FAFC] border border-[#CBD5E1] text-[11px] lg:text-[11.5px] font-semibold text-[#1E293B] whitespace-nowrap active:scale-95 transition-all cursor-pointer shrink-0"
                  >
                    Meni sinab ko‘r
                  </button>
                </>
              )}
            </div>

            <button
              type="button"
              onClick={handleToggleMic}
              aria-label={isMicMuted ? 'Mikrofonni yoqish' : 'Mikrofonni o‘chirish'}
              title={isMicMuted ? 'Mikrofonni yoqish' : 'Mikrofonni o‘chirish'}
              className={`w-8 h-8 lg:w-9 lg:h-9 rounded-full flex items-center justify-center shrink-0 active:scale-95 transition-all cursor-pointer ${
                isMicMuted
                  ? 'bg-[#F1F5F9] border border-[#CBD5E1] text-[#64748B]'
                  : 'text-white shadow-[0_6px_16px_rgba(37,99,235,0.28)]'
              }`}
              style={
                !isMicMuted
                  ? { background: 'linear-gradient(135deg, #2563EB 0%, #14B8A6 100%)' }
                  : undefined
              }
            >
              {isMicMuted ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
            </button>
          </div>
        </div>
      </aside>
    </main>
  );
};

export default App;
