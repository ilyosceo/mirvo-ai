import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import './index.css';
import type { User } from 'firebase/auth';
import { ArrowLeft, ArrowUp, Check, History, LogOut, RefreshCw, Sparkles } from 'lucide-react';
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
import { geminiLiveController } from './services/geminiLiveService';
import type { MirvikMood } from './types/board';
import { MirvikGlassAuth } from './components/MirvikGlassAuth';
import { MirvikMascot } from './components/MirvikMascot';

type MirvoStageState = 'ENTRY' | 'LIVE_BRIDGE' | 'LIVE_SIM';

interface PreparedVisualBundle {
  id: string;
  manifest: MirvoBundleManifest;
  srcDoc: string;
}

const IFRAME_READY_TIMEOUT_MS = 3000;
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
  const [preparedBundle, setPreparedBundle] = useState<PreparedVisualBundle | null>(null);
  const [mirvikCaption, setMirvikCaption] = useState<string>('');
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
    setActiveTopic('');
    setActiveUserContext('');
    setBuildElapsedSec(0);
    setSimBuildFailed(false);
    prewarmTriggeredRef.current = false;
    setStage('ENTRY');
  }, [clearReadyTimer, clearUserTouchTimer]);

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
    });
    return () => {
      unsub();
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
        setSimBuildFailed(true);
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
          setPreparedBundle({
            id: `sim-${runId}-${Date.now()}`,
            manifest: data.manifest,
            srcDoc,
          });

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

      clearReadyTimer();
      clearUserTouchTimer();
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

      setActiveTopic(topic);
      setActiveUserContext(userContext);
      setPreparedBundle(null);
      setMirvikCaption('');
      setMirvikMood('teacher');
      setReactionNonce((n) => n + 1);
      setStage('LIVE_BRIDGE');

      // FLOW A — Right Panel Live Voice + Text Dialogue (Gemini 4 Live)
      void geminiLiveController.connectLiveBridge({
        topic,
        userContext,
        runtimeRouter: router,
      });

      // FLOW B — Left Big Window High-Craft Simulation Pipeline (Gemini 4 Hydrogen MEDIUM)
      launchSimulationPrepare(runId, topic, userContext);
    },
    [clearReadyTimer, clearUserTouchTimer, inputValue, launchSimulationPrepare, sessionContext]
  );

  const handleOpenSavedLesson = useCallback(
    (saved: SavedMirvoLesson) => {
      geminiLiveController.unlockPlaybackAudio();
      void geminiLiveController.startMicrophoneInGesture();

      const runId = activeRunIdRef.current + 1;
      activeRunIdRef.current = runId;

      clearReadyTimer();
      clearUserTouchTimer();
      if (prepareAbortRef.current) {
        prepareAbortRef.current.abort();
      }
      if (hostControllerRef.current) {
        hostControllerRef.current.destroy();
        hostControllerRef.current = null;
      }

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
      setActiveTopic(saved.topic);
      setActiveUserContext(saved.userContext);
      setSimBuildFailed(false);
      setBuildElapsedSec(0);
      setMirvikCaption('');
      setMirvikMood('eureka');
      setReactionNonce((n) => n + 1);
      setPreparedBundle({
        id: `saved-${saved.id}-${Date.now()}`,
        manifest: saved.manifest,
        srcDoc,
      });
      setStage('LIVE_BRIDGE');

      void geminiLiveController.connectLiveBridge({
        topic: saved.topic,
        userContext: saved.userContext,
        runtimeRouter: router,
      });
    },
    [clearReadyTimer, clearUserTouchTimer, sessionContext]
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
        className="mirvo-root mirvo-entry-shell relative w-full flex flex-col items-center justify-center px-4 py-8 overflow-hidden"
        style={{
          background:
            'radial-gradient(120% 100% at 50% 0%, #F4FBF7 0%, #EAF6F0 50%, #E2F1EA 100%)',
        }}
      >
        {/* EdTech Emerald-Jade & Warm Sunlight 3D Spheres */}
        <div className="pointer-events-none absolute inset-0 overflow-hidden flex items-center justify-center">
          <div
            className="mirvo-ambient-orb-a absolute w-[240px] h-[240px] sm:w-[310px] sm:h-[310px] rounded-full -translate-x-[185px] sm:-translate-x-[300px] -translate-y-[105px] opacity-85"
            style={{
              background:
                'radial-gradient(circle at 32% 28%, #D1FAE5 0%, #34D399 44%, #0D9488 86%, #065F46 100%)',
              boxShadow:
                '0 32px 64px rgba(6, 95, 70, 0.18), inset -12px -16px 28px rgba(6, 78, 59, 0.3), inset 10px 10px 22px rgba(255, 255, 255, 0.65)',
            }}
          />
          <div
            className="mirvo-ambient-orb-b absolute w-[160px] h-[160px] sm:w-[215px] sm:h-[215px] rounded-full translate-x-[170px] sm:translate-x-[295px] translate-y-[120px] opacity-85"
            style={{
              background:
                'radial-gradient(circle at 30% 28%, #FEF3C7 0%, #FCD34D 45%, #F59E0B 88%, #B45309 100%)',
              boxShadow:
                '0 26px 54px rgba(180, 83, 9, 0.16), inset -10px -14px 24px rgba(146, 64, 14, 0.25), inset 8px 8px 18px rgba(255, 255, 255, 0.65)',
            }}
          />
        </div>

        {/* Top-Right Frosted Profile + Prominent Google Account Link Pill */}
        <div className="absolute top-4 right-4 z-20 flex items-center gap-2">
          {authUser.isAnonymous && (
            <button
              type="button"
              disabled={googleLinking}
              onClick={handleLinkGuestToGoogle}
              className="h-9 px-3.5 rounded-full bg-white/90 hover:bg-white border border-[#C6E7DA] text-[12.5px] font-semibold text-[#0F2922] shadow-[0_6px_16px_rgba(13,148,136,0.1)] flex items-center gap-1.5 active:scale-95 transition-all cursor-pointer disabled:opacity-60"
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
              {googleLinking ? 'Ulanmoqda...' : 'Google bilan kirish'}
            </button>
          )}
          <div
            className="h-9 pl-2 pr-1.5 rounded-full flex items-center gap-2"
            style={{
              background: 'rgba(255, 255, 255, 0.78)',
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
                className="w-6 h-6 rounded-full object-cover"
              />
            ) : (
              <span className="w-6 h-6 rounded-full bg-gradient-to-br from-[#10B981] to-[#0D9488] text-white text-[11px] font-bold flex items-center justify-center">
                {learnerFirstName.charAt(0).toUpperCase()}
              </span>
            )}
            <span className="text-[12.5px] font-semibold text-[#0F2922] max-w-[110px] truncate">
              {learnerFirstName}
            </span>
            <button
              type="button"
              onClick={handleSignOut}
              aria-label="Hisobdan chiqish"
              title="Chiqish"
              className="w-6 h-6 rounded-full hover:bg-black/5 flex items-center justify-center text-[#4F746A] cursor-pointer transition-colors"
            >
              <LogOut className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {/* Expanded Liquid-Glass Welcome & Lesson Launcher Card */}
        <div
          className="relative z-10 w-full max-w-xl rounded-[36px] px-5 py-7 sm:px-9 sm:py-9 flex flex-col items-center gap-6"
          style={{
            background:
              'linear-gradient(155deg, rgba(255, 255, 255, 0.8) 0%, rgba(244, 251, 247, 0.56) 100%)',
            backdropFilter: 'blur(28px) saturate(165%)',
            WebkitBackdropFilter: 'blur(28px) saturate(165%)',
            border: '1px solid rgba(255, 255, 255, 0.88)',
            boxShadow:
              '0 28px 72px rgba(6, 78, 59, 0.11), inset 0 1px 0 rgba(255, 255, 255, 0.95)',
          }}
        >
          <div className="flex flex-col items-center text-center">
            <div className="mirvo-idle-breathe select-none mb-2">
              <MirvikMascot
                mood="friendly"
                reactionNonce={1}
                isSpeaking={false}
                mouthLevel={0}
                size={146}
              />
            </div>
            <h1 className="text-[23px] sm:text-[26px] font-bold tracking-tight text-[#0F2922]">
              Salom, {learnerFirstName}!
            </h1>
            <p className="mt-1 text-[13.5px] text-[#47675E] font-medium">
              {recentLessons.length > 0
                ? `Sizda ${recentLessons.length} ta saqlangan simulyatsiya bor — yangi mavzu yozing yoki davom eting`
                : 'Istalgan mavzuni yozing — Mirvik uni jonli simulyatsiya bilan tushuntiradi'}
            </p>
            {googleLinkNotice && (
              <p className="mt-2 text-[12.5px] font-semibold text-[#C2410C] bg-[#FFF7ED] border border-[#FED7AA] rounded-xl px-3 py-1.5">
                {googleLinkNotice}
              </p>
            )}
          </div>

          <form onSubmit={handleSubmit} className="w-full">
            <div
              className="w-full flex items-center gap-2.5 p-2 rounded-[26px] transition-all"
              style={{
                background: 'rgba(255, 255, 255, 0.9)',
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
                className="flex-1 min-w-0 h-12 px-4 bg-transparent text-[16px] leading-normal text-[#0F2922] placeholder:text-[#7F9E95] focus:outline-none"
              />
              <button
                type="submit"
                disabled={!inputValue.trim()}
                aria-label="Boshlash"
                className="w-12 h-12 rounded-[20px] active:scale-95 disabled:opacity-35 text-white flex items-center justify-center shrink-0 cursor-pointer transition-all shadow-[0_8px_20px_rgba(13,148,136,0.28)]"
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
            <div className="w-full pt-1">
              <div className="flex items-center gap-1.5 px-1 mb-2 text-[11.5px] font-semibold text-[#557A70]">
                <History className="w-3.5 h-3.5 text-[#0D9488]" />
                Saqlangan simulyatsiyalaringiz
              </div>
              <div className="flex flex-wrap gap-2">
                {recentLessons.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => handleOpenSavedLesson(item)}
                    className="px-3.5 py-2 rounded-full bg-white/80 hover:bg-white border border-[#D4ECE2] text-[12.5px] font-semibold text-[#0F2922] shadow-[0_4px_12px_rgba(6,78,59,0.05)] active:scale-95 transition-all cursor-pointer max-w-[230px] truncate"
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

  const activeBuildStageIdx = preparedBundle
    ? 3
    : buildElapsedSec < 8
      ? 0
      : buildElapsedSec < 19
        ? 1
        : buildElapsedSec < 32
          ? 2
          : 3;

  const smoothProgressPct = isSimRevealed
    ? 100
    : preparedBundle
      ? 96
      : Math.min(93, Math.round(94 * (1 - Math.exp(-buildElapsedSec / 18))));

  return (
    <main className="mirvo-root mirvo-live-stage select-none flex flex-col lg:flex-row gap-3 sm:gap-4 p-3 sm:p-5">
      {/* Subtle EdTech Emerald & Sunlight Ambient Background Motion */}
      <div className="pointer-events-none absolute inset-0 overflow-hidden">
        <div
          className="mirvo-ambient-orb-a absolute -top-24 -left-24 w-[420px] h-[420px] rounded-full opacity-55"
          style={{
            background: 'radial-gradient(circle, rgba(16,185,129,0.16) 0%, rgba(16,185,129,0) 72%)',
          }}
        />
        <div
          className="mirvo-ambient-orb-b absolute -bottom-28 -right-24 w-[460px] h-[460px] rounded-full opacity-55"
          style={{
            background: 'radial-gradient(circle, rgba(245,158,11,0.14) 0%, rgba(245,158,11,0) 72%)',
          }}
        />
      </div>

      {/* =====================================================================
          LEFT / MAIN BIG SIMULATION WINDOW (Creation Blueprint -> Live SVG)
          ===================================================================== */}
      <section className="relative z-10 flex-1 min-w-0 min-h-0 rounded-[28px] overflow-hidden border border-[#D4E8DF] bg-[#F6FBF8] shadow-[0_22px_60px_rgba(6,78,59,0.07)] flex items-center justify-center">
        {/* Top-Left Back Button */}
        <button
          type="button"
          onClick={teardownActiveSession}
          aria-label="Orqaga"
          className="absolute top-3.5 left-3.5 z-30 w-10 h-10 rounded-full bg-white/90 hover:bg-white border border-[#E3DFD7] text-[#161615] flex items-center justify-center shadow-xs active:scale-95 transition-transform cursor-pointer"
        >
          <ArrowLeft className="w-4 h-4" />
        </button>

        {/* Live Creation Blueprint View (visible while Hydrogen MEDIUM builds the simulation) */}
        {!isSimRevealed && (
          <div
            className="w-full h-full flex flex-col items-center justify-center px-5 py-8 sm:px-10 relative overflow-hidden"
            style={{
              backgroundImage:
                'radial-gradient(rgba(22, 22, 21, 0.07) 1px, transparent 1px)',
              backgroundSize: '24px 24px',
            }}
          >
            <div className="w-full max-w-xl rounded-[24px] bg-white/92 backdrop-blur-sm border border-[#E3DFD7] shadow-[0_16px_44px_rgba(22,22,21,0.06)] p-5 sm:p-7">
              {!simBuildFailed ? (
                <>
                  <div className="flex items-center justify-between gap-3 mb-3">
                    <span className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-[#ECFDF5] border border-[#A7F3D0] text-[#047857] text-[12px] font-semibold tracking-wide">
                      <Sparkles className="w-3.5 h-3.5 text-[#F59E0B] animate-pulse" />
                      Interaktiv simulyatsiya yaratilmoqda
                    </span>
                    <span className="text-[12px] font-semibold text-[#557A70] tabular-nums">
                      {smoothProgressPct}%
                    </span>
                  </div>

                  <h2 className="text-[19px] sm:text-[22px] font-bold text-[#0F2922] leading-snug mb-4 line-clamp-2">
                    {activeTopic}
                  </h2>

                  {/* Smooth EdTech Emerald Progress Bar */}
                  <div className="w-full h-2 rounded-full bg-[#E2F1EA] overflow-hidden mb-5">
                    <div
                      className="h-full rounded-full bg-gradient-to-r from-[#10B981] via-[#0D9488] to-[#F59E0B] transition-all duration-300 ease-out"
                      style={{ width: `${Math.max(6, smoothProgressPct)}%` }}
                    />
                  </div>

                  {/* Step-by-Step Live Creation Stages */}
                  <div className="space-y-2.5">
                    {SIM_BUILD_STAGES.map((step, idx) => {
                      const isDone = idx < activeBuildStageIdx;
                      const isCurrent = idx === activeBuildStageIdx;
                      return (
                        <div
                          key={step.titleUz}
                          className={`flex items-start gap-3 rounded-2xl px-3.5 py-2.5 transition-all duration-300 ${
                            isCurrent
                              ? 'bg-[#F0FAF5] border border-[#C6E7DA]'
                              : 'border border-transparent'
                          } ${idx > activeBuildStageIdx ? 'opacity-45' : 'opacity-100'}`}
                        >
                          <div
                            className={`mt-0.5 w-5 h-5 rounded-full shrink-0 flex items-center justify-center text-[11px] font-bold ${
                              isDone
                                ? 'bg-[#10B981] text-white'
                                : isCurrent
                                  ? 'bg-[#F59E0B] text-white animate-pulse'
                                  : 'bg-[#E2ECE7] text-[#68877E]'
                            }`}
                          >
                            {isDone ? <Check className="w-3 h-3 stroke-[3]" /> : idx + 1}
                          </div>
                          <div className="min-w-0">
                            <p className="text-[13.5px] sm:text-[14px] font-semibold text-[#0F2922] leading-snug">
                              {step.titleUz}
                            </p>
                            {isCurrent && (
                              <p className="text-[12px] text-[#4F746A] mt-0.5 leading-snug">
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
                  <p className="text-[16px] font-bold text-[#161615] mb-1.5">
                    Simulyatsiya serverida yuklama yuqori bo‘ldi
                  </p>
                  <p className="text-[13.5px] text-[#6B665E] mb-4">
                    Mirvik bilan suhbat uzilmadi — simulyatsiyani bir tugma bilan qayta ishga tushiring.
                  </p>
                  <button
                    type="button"
                    onClick={handleRetrySimulation}
                    className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#161615] hover:bg-[#2B2A28] text-[#FAF8F5] text-[13.5px] font-semibold cursor-pointer active:scale-95 transition-all"
                  >
                    <RefreshCw className="w-4 h-4" />
                    Simulyatsiyani qayta yaratish
                  </button>
                </div>
              )}
            </div>
          </div>
        )}

        {/* Pre-Mounted & Revealed Interactive Co-Playable Simulation Iframe */}
        {preparedBundle && (
          <div
            className={`absolute inset-0 z-20 transition-all duration-500 ease-out ${
              isSimRevealed
                ? 'opacity-100 scale-100 pointer-events-auto'
                : 'opacity-0 scale-[0.985] pointer-events-none'
            }`}
          >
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
        )}
      </section>

      {/* =====================================================================
          RIGHT COMPANION PANEL (Mirvik Mascot + Live Speaking & Writing Dialogue)
          ===================================================================== */}
      <aside className="relative z-10 w-full lg:w-[340px] xl:w-[376px] shrink-0 rounded-[28px] border border-[#D4E8DF] bg-white/88 backdrop-blur-md shadow-[0_18px_48px_rgba(6,78,59,0.06)] px-4 py-3.5 sm:p-6 flex flex-row lg:flex-col items-center lg:justify-between gap-3.5 lg:gap-5 overflow-hidden">
        {/* Top Live Status Badge (Desktop) */}
        <div className="hidden lg:flex w-full items-center justify-between">
          <span className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-[#F2FAF6] border border-[#C6E7DA] text-[12px] font-semibold text-[#1E473C]">
            <span
              className={`w-2 h-2 rounded-full ${
                isSpeaking ? 'bg-[#F59E0B] animate-ping' : 'bg-[#10B981] animate-pulse'
              }`}
            />
            {isSpeaking ? 'Mirvik gapiryapti' : 'Mirvik sizni tinglayapti'}
          </span>
        </div>

        {/* Audio-Reactive Mirvik Mascot */}
        <div className="relative shrink-0 flex items-center justify-center w-[88px] h-[88px] lg:w-[196px] lg:h-[196px]">
          <div
            className="absolute inset-0 rounded-full transition-transform duration-75 pointer-events-none"
            style={{
              transform: `scale(${auraScaleOuter.toFixed(3)})`,
              background:
                'radial-gradient(circle, rgba(16,185,129,0.24) 0%, rgba(245,158,11,0.14) 48%, rgba(244,251,247,0) 74%)',
              opacity: isSpeaking ? 0.95 : 0.48,
            }}
          />
          <div
            className="absolute inset-3 lg:inset-4 rounded-full transition-transform duration-75 pointer-events-none"
            style={{
              transform: `scale(${auraScaleInner.toFixed(3)})`,
              background:
                'radial-gradient(circle, rgba(255,255,255,0.95) 45%, rgba(16,185,129,0.16) 100%)',
              boxShadow: isSpeaking
                ? '0 14px 36px rgba(16, 185, 129, 0.2)'
                : '0 8px 24px rgba(6, 78, 59, 0.07)',
            }}
          />
          <div
            className="relative z-10 transition-transform duration-75 pointer-events-none lg:hidden"
            style={{
              transform: `translate3d(0, ${(bounceY * 0.5).toFixed(1)}px, 0) scale(${mascotScale.toFixed(3)})`,
            }}
          >
            <MirvikMascot
              mood={isSpeaking ? mirvikMood : 'friendly'}
              reactionNonce={reactionNonce}
              isSpeaking={isSpeaking}
              mouthLevel={audioLevel}
              size={72}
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

        {/* Live Writing + Speaking Tutor Box */}
        <div
          aria-live="polite"
          className="flex-1 lg:flex-none lg:w-full rounded-2xl bg-[#F4FBF7] border border-[#D4E8DF] px-4 py-3 lg:p-4 min-h-[72px] lg:min-h-[156px] flex flex-col justify-center"
        >
          <div className="flex lg:hidden items-center gap-1.5 mb-1">
            <span
              className={`w-2 h-2 rounded-full ${
                isSpeaking ? 'bg-[#F59E0B] animate-ping' : 'bg-[#10B981] animate-pulse'
              }`}
            />
            <span className="text-[11px] font-semibold text-[#33544B]">
              {isSpeaking ? 'Mirvik gapiryapti' : 'Mirvik sizni tinglayapti'}
            </span>
          </div>
          <p className="text-[14px] sm:text-[15px] leading-relaxed text-[#0F2922] font-medium">
            {mirvikCaption ||
              (isSimRevealed
                ? 'Simulyatsiyadagi obyektni barmog‘ingiz yoki sichqoncha bilan surib ko‘ring — birga sinaymiz!'
                : 'Ovozda bemalol javob bering yoki savol so‘rang — Mirvik siz bilan jonli muloqotda...')}
          </p>
        </div>
      </aside>
    </main>
  );
};

export default App;
