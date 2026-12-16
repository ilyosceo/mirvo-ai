import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import './index.css';
import type { User } from 'firebase/auth';
import { ArrowLeft, ArrowUp, Check, History, LogOut, Mic, RefreshCw } from 'lucide-react';
import {
  createMirvoRuntimeRouter,
  createSessionContext,
  type MirvoRuntimeRouter,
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
  manifest: MirvoBundleManifest;
  ready: boolean;
  isRegen: boolean;
}

const IFRAME_READY_TIMEOUT_MS = 3000;
const REGEN_IFRAME_READY_TIMEOUT_MS = 5000;
const MAX_REGENERATIONS_PER_SESSION = 2;
const PREPARE_RETRY_DELAYS_MS = [1000, 2000] as const;

const SIM_BUILD_STAGES = [
  {
    titleUz: 'Kundalik hayotdagi eng tanish misol tanlanmoqda',
    subUz: 'Mavzuni quruq qoida emas, real hayotiy sahnaga bog‘layapmiz',
  },
  {
    titleUz: 'Ilmiy qonuniyat va formulalar hisoblanmoqda',
    subUz: 'Aniq bog‘lanishlar, birliklar va harakat yo‘nalishi tekshirilmoqda',
  },
  {
    titleUz: 'Qo‘l bilan suriladigan interaktiv obyektlar chizilmoqda',
    subUz: 'Barmoq yoki sichqoncha bilan o‘ynab ko‘radigan detallar yig‘ilmoqda',
  },
  {
    titleUz: 'Jonli simulyatsiya katta oynaga ulanmoqda',
    subUz: 'Tayyor bo‘lishi bilan aynan shu oynada ochiladi',
  },
] as const;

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
  const [simulations, setSimulations] = useState<SessionSimulationItem[]>([]);
  const [activeSimIndex, setActiveSimIndex] = useState<number>(0);
  const [regenTargetAnalogy, setRegenTargetAnalogy] = useState<string | null>(null);
  const [mirvikCaption, setMirvikCaption] = useState<string>('');
  const [userCaption, setUserCaption] = useState<string>('');
  const [activeTopic, setActiveTopic] = useState<string>('');
  const [activeUserContext, setActiveUserContext] = useState<string>('');
  const [buildElapsedSec, setBuildElapsedSec] = useState<number>(0);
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
  const regenAbortRef = useRef<AbortController | null>(null);
  const regenInFlightRef = useRef<boolean>(false);
  const regenCountRef = useRef<number>(0);
  const userTouchTimerRef = useRef<number | null>(null);
  const activeRunIdRef = useRef<number>(0);
  const prewarmTriggeredRef = useRef<boolean>(false);

  simulationsRef.current = simulations;
  activeTopicRef.current = activeTopic;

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

  const teardownActiveSession = useCallback(() => {
    activeRunIdRef.current += 1;
    clearAllReadyTimers();
    clearUserTouchTimer();
    if (prepareAbortRef.current) {
      prepareAbortRef.current.abort();
      prepareAbortRef.current = null;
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
    setRegenTargetAnalogy(null);
    setIsSpeaking(false);
    setAudioLevel(0);
    setMirvikMood('friendly');
    setMirvikCaption('');
    setUserCaption('');
    setActiveTopic('');
    setActiveUserContext('');
    setBuildElapsedSec(0);
    setSimBuildFailed(false);
    prewarmTriggeredRef.current = false;
    setStage('ENTRY');
  }, [clearAllReadyTimers, clearUserTouchTimer, destroyAllControllers]);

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

  // Smooth live progress ticker while Gemini 4 Hydrogen (MEDIUM) builds the simulation
  useEffect(() => {
    if (stage !== 'LIVE_BRIDGE' || simBuildFailed) return;
    const startedAt = Date.now();
    const timer = window.setInterval(() => {
      setBuildElapsedSec((Date.now() - startedAt) / 1000);
    }, 250);
    return () => window.clearInterval(timer);
  }, [stage, simBuildFailed]);

  // Subscribe to 60fps AnalyserNode speaking energy & live speech text from Gemini 4 Live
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
      onMirvikTranscript: (text) => {
        const clean = String(text || '').replace(/\s+/g, ' ').trim();
        if (!clean) return;
        setMirvikCaption(clean.length > 280 ? `…${clean.slice(-280)}` : clean);
      },
      onUserTranscript: (text) => {
        const clean = String(text || '').replace(/\s+/g, ' ').trim();
        if (!clean) return;
        setUserCaption(clean.length > 180 ? `…${clean.slice(-180)}` : clean);
      },
    });
    return () => {
      unsub();
      teardownActiveSession();
    };
  }, [teardownActiveSession]);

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
            } else if (ev.type === 'paramChanged' && ev.by === 'user') {
              clearUserTouchTimer();
              const nextParams = { ...ev.params };
              const nextDerived = { ...ev.derived };
              userTouchTimerRef.current = window.setTimeout(() => {
                userTouchTimerRef.current = null;
                if (activeRunIdRef.current !== runId || activeSimIdRef.current !== sim.id) return;
                setMirvikMood('shocked');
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
    [clearSingleReadyTimer, clearUserTouchTimer, sessionContext]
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

  const handleInputChange = useCallback((val: string) => {
    setInputValue(val);
    if (!prewarmTriggeredRef.current && val.trim().length >= 3) {
      prewarmTriggeredRef.current = true;
      void geminiLiveController.prewarmToken();
    }
  }, []);

  const launchSimulationPrepare = useCallback((runId: number, topic: string, userContext: string) => {
    if (prepareAbortRef.current) {
      prepareAbortRef.current.abort();
    }
    const ac = new AbortController();
    prepareAbortRef.current = ac;
    setSimBuildFailed(false);
    setBuildElapsedSec(0);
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
      if (prepareAbortRef.current) {
        prepareAbortRef.current.abort();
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

      setActiveTopic(topic);
      setActiveUserContext(userContext);
      setSimulations([]);
      setActiveSimIndex(0);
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

      // FLOW B — Left Big Window High-Craft Simulation Pipeline (Gemini 4 Hydrogen MEDIUM)
      launchSimulationPrepare(runId, topic, userContext);
    },
    [
      clearAllReadyTimers,
      clearUserTouchTimer,
      destroyAllControllers,
      handleVoiceRegenerateSimulation,
      inputValue,
      launchSimulationPrepare,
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
      if (prepareAbortRef.current) {
        prepareAbortRef.current.abort();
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
      setBuildElapsedSec(0);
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
      clearUserTouchTimer,
      destroyAllControllers,
      handleVoiceRegenerateSimulation,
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
  // Split Stage:
  // - Left / Main Big Window: Trustworthy Live Simulation Creation Blueprint -> Interactive Simulation
  // - Right Companion Panel: Mirvik Mascot + Live Streaming Speech Text & Active Dialogue
  // =========================================================================
  const auraScaleOuter = 1 + (isSpeaking ? audioLevel * 0.36 : 0.04);
  const auraScaleInner = 1 + (isSpeaking ? audioLevel * 0.2 : 0.02);
  const bounceY = isSpeaking ? -(audioLevel * 8) : 0;
  const mascotScale = 1 + (isSpeaking ? audioLevel * 0.05 : 0);
  const isSimRevealed = stage === 'LIVE_SIM';
  const hasInitialPendingBundle = simulations.length > 0;
  const readySimEntries = simulations
    .map((sim, idx) => ({ sim, idx }))
    .filter((entry) => entry.sim.ready);

  const activeBuildStageIdx = hasInitialPendingBundle
    ? 3
    : buildElapsedSec < 8
      ? 0
      : buildElapsedSec < 19
        ? 1
        : buildElapsedSec < 32
          ? 2
          : 3;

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
          LEFT / MAIN BIG SIMULATION WINDOW (Creation Blueprint -> Live SVG)
          ===================================================================== */}
      <section className="relative z-10 flex-1 min-w-0 min-h-0 rounded-[22px] sm:rounded-[28px] overflow-hidden border border-[#E2E8F0] bg-white shadow-[0_20px_54px_rgba(15,23,42,0.06)] flex items-center justify-center">
        {/* Top Overlay Bar: Back Button + Conditional Instant Lesson Switcher (hidden when <= 1 lesson) */}
        <div className="absolute top-2.5 left-2.5 right-2.5 sm:top-3.5 sm:left-3.5 sm:right-3.5 z-40 flex items-center justify-between gap-2 pointer-events-none">
          <button
            type="button"
            onClick={teardownActiveSession}
            aria-label="Orqaga"
            className="pointer-events-auto w-10 h-10 rounded-full bg-white/94 hover:bg-white border border-[#E2E8F0] text-[#0F172A] flex items-center justify-center shadow-xs active:scale-95 transition-transform cursor-pointer shrink-0"
          >
            <ArrowLeft className="w-4 h-4" />
          </button>

          {readySimEntries.length >= 2 && (
            <div
              role="tablist"
              aria-label="Dars misollari"
              className="mirvo-no-scrollbar pointer-events-auto inline-flex items-center gap-1 p-1 rounded-full bg-white/92 backdrop-blur-md border border-[#E2E8F0] shadow-[0_8px_24px_rgba(15,23,42,0.06)] max-w-[calc(100%-52px)] overflow-x-auto touch-pan-x"
            >
              {readySimEntries.map(({ sim, idx }, orderIdx) => {
                const isActiveTab = idx === activeSimIndex;
                const rawLabel =
                  orderIdx === 0 ? 'Asosiy dars' : sim.analogy || sim.title || 'Yangi misol';
                const shortLabel = rawLabel.length > 18 ? `${rawLabel.slice(0, 17)}…` : rawLabel;
                return (
                  <button
                    key={sim.id}
                    type="button"
                    role="tab"
                    aria-selected={isActiveTab}
                    onClick={() => handleSwitchSimulation(idx)}
                    className={`min-h-[32px] px-2.5 sm:px-3 py-1 rounded-full text-[11.5px] sm:text-[12px] font-semibold whitespace-nowrap transition-all cursor-pointer ${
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

        {/* Initial Lesson 1 Creation View (visible ONLY before Lesson 1 reveals) */}
        {!isSimRevealed && (
          <div
            className="mirvo-no-scrollbar w-full h-full flex flex-col items-center justify-center px-3.5 pt-14 pb-4 sm:px-10 sm:py-8 relative overflow-y-auto bg-[#F8FAFC]"
            style={{
              backgroundImage:
                'radial-gradient(rgba(15, 23, 42, 0.07) 1px, transparent 1px)',
              backgroundSize: '24px 24px',
            }}
          >
            <div className="w-full max-w-xl rounded-[20px] sm:rounded-[24px] bg-white/95 backdrop-blur-sm border border-[#E2E8F0] shadow-[0_16px_44px_rgba(15,23,42,0.06)] p-4 sm:p-7">
              {!simBuildFailed ? (
                <>
                  <div className="flex items-center gap-2 mb-2.5 sm:mb-3">
                    <span className="inline-flex items-center gap-2 px-2.5 sm:px-3 py-1 rounded-full bg-[#F0FDFA] border border-[#CCFBF1] text-[#0F766E] text-[11.5px] sm:text-[12px] font-semibold tracking-wide">
                      <span className="w-2 h-2 rounded-full bg-[#14B8A6] animate-pulse" />
                      Interaktiv simulyatsiya yaratilmoqda
                    </span>
                  </div>

                  <h2 className="text-[17px] sm:text-[22px] font-bold text-[#0F172A] leading-snug mb-3.5 sm:mb-4 line-clamp-2">
                    {activeTopic}
                  </h2>

                  {/* Calm Indeterminate Cobalt -> Mint Shimmer Bar (Zero fake %, zero countdown) */}
                  <div className="w-full h-1.5 rounded-full bg-[#E2E8F0] overflow-hidden mb-4 sm:mb-5 relative">
                    <div
                      className="h-full w-2/5 rounded-full bg-gradient-to-r from-[#2563EB] to-[#14B8A6]"
                      style={{
                        animation: 'mirvoIndeterminateSlide 1.75s cubic-bezier(0.4, 0, 0.2, 1) infinite',
                      }}
                    />
                  </div>

                  {/* Step-by-Step Live Creation Stages */}
                  <div className="space-y-1.5 sm:space-y-2.5">
                    {SIM_BUILD_STAGES.map((step, idx) => {
                      const isDone = idx < activeBuildStageIdx;
                      const isCurrent = idx === activeBuildStageIdx;
                      return (
                        <div
                          key={step.titleUz}
                          className={`flex items-start gap-2.5 sm:gap-3 rounded-xl sm:rounded-2xl px-3 py-2 sm:px-3.5 sm:py-2.5 transition-all duration-300 ${
                            isCurrent
                              ? 'bg-[#F8FAFC] border border-[#E2E8F0]'
                              : 'border border-transparent'
                          } ${idx > activeBuildStageIdx ? 'opacity-45' : 'opacity-100'}`}
                        >
                          <div
                            className={`mt-0.5 w-5 h-5 rounded-full shrink-0 flex items-center justify-center text-[11px] font-bold ${
                              isDone
                                ? 'bg-[#14B8A6] text-white'
                                : isCurrent
                                  ? 'bg-[#2563EB] text-white animate-pulse'
                                  : 'bg-[#E2E8F0] text-[#64748B]'
                            }`}
                          >
                            {isDone ? <Check className="w-3 h-3 stroke-[3]" /> : idx + 1}
                          </div>
                          <div className="min-w-0">
                            <p className="text-[13px] sm:text-[14px] font-semibold text-[#0F172A] leading-snug">
                              {step.titleUz}
                            </p>
                            {isCurrent && (
                              <p className="text-[11.5px] sm:text-[12px] text-[#475569] mt-0.5 leading-snug">
                                {step.subUz}
                              </p>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </>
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
          RIGHT / BOTTOM COMPANION DOCK (Zero-Shift Mobile Height + Desktop Side Panel)
          ===================================================================== */}
      <aside className="relative z-10 w-full h-[108px] sm:h-[116px] lg:h-auto lg:w-[340px] xl:w-[376px] shrink-0 rounded-[22px] sm:rounded-[28px] border border-[#E2E8F0] bg-white/94 backdrop-blur-md shadow-[0_18px_48px_rgba(15,23,42,0.06)] px-3 py-2.5 sm:px-5 sm:py-3.5 lg:p-6 flex flex-row lg:flex-col items-center lg:justify-between gap-2.5 sm:gap-3.5 lg:gap-4 overflow-hidden">
        {/* Top Live Status + Dynamic Learner Speech Bubble (Desktop) */}
        <div className="hidden lg:flex w-full flex-col gap-2.5">
          <div className="flex items-center justify-between">
            <span className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-[#F8FAFC] border border-[#E2E8F0] text-[12px] font-semibold text-[#1E293B]">
              <span
                className={`w-2 h-2 rounded-full ${
                  isSpeaking ? 'bg-[#2563EB] animate-ping' : 'bg-[#14B8A6] animate-pulse'
                }`}
              />
              {isSpeaking ? 'Mirvik gapiryapti' : 'Mirvik sizni tinglayapti'}
            </span>
          </div>

          {userCaption && (
            <div className="w-full rounded-2xl bg-[#EFF6FF]/85 border border-[#DBEAFE] px-3.5 py-2.5 flex items-start gap-2">
              <Mic className="w-3.5 h-3.5 text-[#2563EB] mt-0.5 shrink-0" />
              <p className="text-[12.5px] leading-snug text-[#1E3A8A] font-medium line-clamp-2">
                <span className="font-semibold">Siz:</span> «{userCaption}»
              </p>
            </div>
          )}
        </div>

        {/* Audio-Reactive Mirvik Mascot */}
        <div className="relative shrink-0 flex items-center justify-center w-[72px] h-[72px] sm:w-[82px] sm:h-[82px] lg:w-[196px] lg:h-[196px]">
          <div
            className="absolute inset-0 rounded-full transition-transform duration-75 pointer-events-none"
            style={{
              transform: `scale(${auraScaleOuter.toFixed(3)})`,
              background:
                'radial-gradient(circle, rgba(37,99,235,0.2) 0%, rgba(20,184,166,0.15) 48%, rgba(248,250,252,0) 74%)',
              opacity: isSpeaking ? 0.95 : 0.45,
            }}
          />
          <div
            className="absolute inset-2.5 lg:inset-4 rounded-full transition-transform duration-75 pointer-events-none"
            style={{
              transform: `scale(${auraScaleInner.toFixed(3)})`,
              background:
                'radial-gradient(circle, rgba(255,255,255,0.96) 45%, rgba(20,184,166,0.14) 100%)',
              boxShadow: isSpeaking
                ? '0 14px 36px rgba(37, 99, 235, 0.18)'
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
              mood={isSpeaking ? mirvikMood : 'friendly'}
              reactionNonce={reactionNonce}
              isSpeaking={isSpeaking}
              mouthLevel={audioLevel}
              size={64}
            />
          </div>
          <div
            className="relative z-10 transition-transform duration-75 pointer-events-none hidden lg:block"
            style={{
              transform: `translate3d(0, ${bounceY.toFixed(1)}px, 0) scale(${mascotScale.toFixed(3)})`,
            }}
          >
            <MirvikMascot
              mood={isSpeaking ? mirvikMood : 'friendly'}
              reactionNonce={reactionNonce}
              isSpeaking={isSpeaking}
              mouthLevel={audioLevel}
              size={168}
            />
          </div>
        </div>

        {/* Live Writing + Speaking Tutor Box (Locked Mobile Height -> Zero Canvas Shift) */}
        <div
          aria-live="polite"
          className="mirvo-no-scrollbar flex-1 min-w-0 h-full lg:h-auto lg:flex-none lg:w-full rounded-2xl bg-[#F8FAFC] border border-[#E2E8F0] px-3 py-2 sm:px-4 sm:py-2.5 lg:p-4 lg:min-h-[144px] flex flex-col justify-center overflow-y-auto"
        >
          <div className="flex lg:hidden items-center justify-between gap-2 mb-0.5 shrink-0">
            <div className="flex items-center gap-1.5 shrink-0">
              <span
                className={`w-2 h-2 rounded-full ${
                  isSpeaking ? 'bg-[#2563EB] animate-ping' : 'bg-[#14B8A6] animate-pulse'
                }`}
              />
              <span className="text-[11px] font-semibold text-[#475569]">
                {isSpeaking ? 'Mirvik gapiryapti' : 'Tinglayapti'}
              </span>
            </div>
            {userCaption && (
              <span className="text-[11px] text-[#1E40AF] font-medium truncate max-w-[58%]">
                Siz: «{userCaption}»
              </span>
            )}
          </div>
          <p className="text-[13px] sm:text-[14.5px] lg:text-[15px] leading-snug lg:leading-relaxed text-[#0F172A] font-medium line-clamp-3 lg:line-clamp-none">
            {mirvikCaption ||
              (isSimRevealed
                ? 'Simulyatsiyadagi obyektni barmog‘ingiz bilan surib ko‘ring — birga sinaymiz!'
                : 'Ovozda bemalol javob bering yoki savol so‘rang — Mirvik siz bilan jonli muloqotda...')}
          </p>
        </div>
      </aside>
    </main>
  );
};

export default App;
