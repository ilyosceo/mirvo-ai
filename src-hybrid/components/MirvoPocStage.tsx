import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  CheckCircle2,
  GraduationCap,
  Loader2,
  Lock,
  Mic,
  PhoneOff,
  Play,
  Plus,
  Radio,
  RotateCcw,
  Send,
  Square,
  Stethoscope,
  Unlock,
  Volume2,
  Wrench,
} from 'lucide-react';
import type {
  MirvoBundleManifest,
  ParamMap,
  PersonaBeat,
  PersonaLessonScript,
  VisualRuntimeState,
} from '../mirvo-runtime/protocol';
import { injectMirvoRuntimeSdk } from '../mirvo-runtime/runtimeSdkInline';
import {
  VisualHostController,
  type CommandTraceEntry,
} from '../mirvo-runtime/VisualHostController';
import {
  geminiLiveController,
  type GeminiLiveConnectionState,
  type VisualLiveSessionConfig,
} from '../services/geminiLiveService';
import { MirvikMascot } from './MirvikMascot';
import { MirvoRecallTestPanel } from './MirvoRecallTestPanel';

export type MirvoLessonPhase = 'LESSON' | 'QA' | 'RECALL';

export interface MirvoPocStageProps {
  onExitPoc: () => void;
  isDevMode?: boolean;
}

interface LoadedPocAssets {
  manifest: MirvoBundleManifest;
  rawBundleHtml: string;
}

const LEGACY_CUSTOM_PERSONAS_KEY = 'mirvo_poc_custom_personas_v1';
const CUSTOM_PERSONAS_STORAGE_KEY = 'mirvo_poc_custom_personas_v2';

const QUICK_ROLE_PRESETS = [
  { slug: 'taksichi', label: 'Taksichi' },
  { slug: 'futbolchi', label: 'Futbolchi' },
  { slug: 'oshpaz', label: 'Oshpaz' },
  { slug: 'dasturchi', label: 'Dasturchi' },
] as const;

const PRESET_SLUG_SET = new Set<string>([
  'doctor',
  'student',
  ...QUICK_ROLE_PRESETS.map((p) => p.slug),
]);

const LIVE_QA_SAMPLE_QUESTIONS_UZ = [
  'Qarshilik oshganda nega tok kamayib qolganini boshqacha misolda tushuntirib ber!',
  'O‘ngdagi grafik chizig‘ining qiyaligi nimani bildiradi?',
  'Kuchlanishni ikki baravar oshirsak lampochkaga nima bo‘ladi, doskada ko‘rsat!',
] as const;

function toPersonaSlug(rawText: string): string {
  return rawText
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9а-яёўқғҳ'-]+/gi, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32);
}

function cleanBadgeTitle(rawBadge: string): string {
  return rawBadge.replace(/\s+rejimi$/i, '').trim() || rawBadge;
}

function loadCachedCustomPersonas(): Record<string, PersonaLessonScript> {
  if (typeof window === 'undefined') return {};
  try {
    window.localStorage.removeItem(LEGACY_CUSTOM_PERSONAS_KEY);
    const raw = window.localStorage.getItem(CUSTOM_PERSONAS_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, PersonaLessonScript>;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function saveCachedCustomPersonas(map: Record<string, PersonaLessonScript>) {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(CUSTOM_PERSONAS_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // ignore storage quota
  }
}

/**
 * Full 3-Phase Decoupled 2-Layer Studio (`ohm-law@poc-v1`):
 * - Phase 1 (`LESSON`): 60-90s `Puck` voice micro-lesson (`onended`-synced, sliders locked in `view` mode while playing, 10s Live WS pre-warm, clean Stop button).
 * - Phase 2 (`QA`): Unlocks sliders (`interact` mode) + connects `Gemini 4 Live` (`Puck` voice) aware of the student's exact persona & prior beats.
 * - Phase 3 (`RECALL`): When the student asks about any confusing concept by voice or text, `Gemini 4 Live` autonomously calls
 *   `visual_recall` / `visual_set_params` / `visual_set_labels` over `MessageChannel` (`0` visual regeneration!) and re-explains with a fresh analogy.
 */
export const MirvoPocStage: React.FC<MirvoPocStageProps> = ({
  onExitPoc,
  isDevMode = false,
}) => {
  const [assets, setAssets] = useState<LoadedPocAssets | null>(null);
  const [scriptsById, setScriptsById] = useState<Record<string, PersonaLessonScript>>(() =>
    loadCachedCustomPersonas()
  );
  const [loadErr, setLoadErr] = useState<string | null>(null);

  const [activePersonaId, setActivePersonaId] = useState<string>('doctor');
  const [customPersonaInput, setCustomPersonaInput] = useState<string>('');
  const [adaptingSlug, setAdaptingSlug] = useState<string | null>(null);

  const [phase, setPhase] = useState<MirvoLessonPhase>('LESSON');
  const [activeBeatIdx, setActiveBeatIdx] = useState<number>(0);
  const [beatProgress, setBeatProgress] = useState<number>(0);
  const [measuredTotalSec, setMeasuredTotalSec] = useState<number>(0);
  const [prewarmDone, setPrewarmDone] = useState<boolean>(false);

  const [recallBannerUz, setRecallBannerUz] = useState<string | null>(null);
  const [lastRecalledToolSummary, setLastRecalledToolSummary] = useState<string | null>(null);
  const [recalledStepLabelUz, setRecalledStepLabelUz] = useState<string | null>(null);
  const [qaInputText, setQaInputText] = useState<string>('');
  const [showTestPanel, setShowTestPanel] = useState<boolean>(false);

  // Phase 1 Audio state
  const [isPlayingLesson, setIsPlayingLesson] = useState<boolean>(false);
  const [isLoadingFirstBeatAudio, setIsLoadingFirstBeatAudio] = useState<boolean>(false);
  const [phase1MouthLevel, setPhase1MouthLevel] = useState<number>(0);

  // Phase 2 & 3 Gemini 4 Live state
  const [liveConnState, setLiveConnState] = useState<GeminiLiveConnectionState>(() =>
    geminiLiveController.getState()
  );
  const [isLiveSpeaking, setIsLiveSpeaking] = useState<boolean>(false);
  const [liveMouthLevel, setLiveMouthLevel] = useState<number>(0);
  const [liveUserTranscript, setLiveUserTranscript] = useState<string>('');
  const [liveMirvikTranscript, setLiveMirvikTranscript] = useState<string>('');

  const [runtimeState, setRuntimeState] = useState<VisualRuntimeState | null>(null);
  const [traces, setTraces] = useState<CommandTraceEntry[]>([]);

  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const controller = useMemo(() => new VisualHostController(), []);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const activeSourceRef = useRef<AudioBufferSourceNode | null>(null);
  const cueRafRef = useRef<number | null>(null);
  const abortRunRef = useRef<boolean>(false);
  const audioBufferCacheRef = useRef<Map<string, Promise<AudioBuffer>>>(new Map());

  const isAdaptingPersona = Boolean(adaptingSlug);

  // 1. Load static Layer 1 bundle + built-in Doctor & Student scripts
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const [mRes, bRes, dRes, sRes] = await Promise.all([
          fetch('/poc/ohm-law/manifest.json'),
          fetch('/poc/ohm-law/bundle.html'),
          fetch('/poc/ohm-law/scripts/doctor.uz.json'),
          fetch('/poc/ohm-law/scripts/student.uz.json'),
        ]);
        if (!mRes.ok || !bRes.ok || !dRes.ok || !sRes.ok) {
          throw new Error('Om qonuni dars resurslarini yuklab bo‘lmadi.');
        }
        const [manifest, rawBundleHtml, docScript, stuScript] = await Promise.all([
          mRes.json() as Promise<MirvoBundleManifest>,
          bRes.text(),
          dRes.json() as Promise<PersonaLessonScript>,
          sRes.json() as Promise<PersonaLessonScript>,
        ]);
        if (!cancelled) {
          setAssets({ manifest, rawBundleHtml });
          setScriptsById((prev) => ({
            ...prev,
            doctor: docScript,
            student: stuScript,
          }));
        }
      } catch (e) {
        if (!cancelled) {
          setLoadErr(e instanceof Error ? e.message : String(e));
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const ensureAudioContext = useCallback(async (): Promise<AudioContext> => {
    if (!audioCtxRef.current) {
      const Ctx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      audioCtxRef.current = new Ctx();
    }
    if (audioCtxRef.current.state === 'suspended') {
      await audioCtxRef.current.resume();
    }
    return audioCtxRef.current;
  }, []);

  const stopAudioEngineOnly = useCallback(() => {
    abortRunRef.current = true;
    setIsPlayingLesson(false);
    setIsLoadingFirstBeatAudio(false);
    setPhase1MouthLevel(0);
    setBeatProgress(0);
    if (cueRafRef.current !== null) {
      cancelAnimationFrame(cueRafRef.current);
      cueRafRef.current = null;
    }
    if (activeSourceRef.current) {
      try {
        activeSourceRef.current.onended = null;
        activeSourceRef.current.stop();
      } catch {
        // ignore
      }
      activeSourceRef.current = null;
    }
  }, []);

  const handleStopPhase1Playback = useCallback(async () => {
    stopAudioEngineOnly();
    await controller.setMode('interact');
  }, [controller, stopAudioEngineOnly]);

  // 2. Subscribe to MessageChannel events + Gemini 4 Live events
  useEffect(() => {
    const unsubEvt = controller.onEvent((ev) => {
      if (ev.type === 'ready' || ev.type === 'ack' || ev.type === 'stepEntered') {
        setRuntimeState(ev.state);
      } else if (ev.type === 'paramChanged') {
        setRuntimeState((prev) =>
          prev ? { ...prev, params: ev.params, derived: ev.derived } : prev
        );
        if (ev.by === 'user' && geminiLiveController.getState() === 'connected') {
          geminiLiveController.sendBoardTelemetryContext('Om qonuni', {
            ...ev.params,
            ...ev.derived,
          });
        }
      }
    });

    const unsubTrace = controller.onTrace((entry) => {
      setTraces((prev) => [entry, ...prev].slice(0, 60));
    });

    const unsubLive = geminiLiveController.subscribe({
      onStateChange: (st) => {
        setLiveConnState(st);
        if (st === 'disconnected') {
          setIsLiveSpeaking(false);
          setLiveMouthLevel(0);
        }
      },
      onSpeakingChange: (sp, lvl) => {
        setIsLiveSpeaking(sp);
        setLiveMouthLevel(lvl);
      },
      onUserTranscript: (txt) => {
        setLiveUserTranscript(txt);
      },
      onMirvikTranscript: (txt) => {
        setLiveMirvikTranscript(txt);
      },
    });

    return () => {
      unsubEvt();
      unsubTrace();
      unsubLive();
      stopAudioEngineOnly();
      geminiLiveController.disconnect();
      controller.destroy();
    };
  }, [controller, stopAudioEngineOnly]);

  const injectedSrcDoc = useMemo(() => {
    if (!assets) return '';
    return injectMirvoRuntimeSdk(assets.rawBundleHtml, assets.manifest);
  }, [assets]);

  const currentScript = scriptsById[activePersonaId] || scriptsById.doctor || null;
  const currentBeat: PersonaBeat | null =
    currentScript && currentScript.beats[activeBeatIdx]
      ? currentScript.beats[activeBeatIdx]
      : null;

  const applyBeatToVisual = useCallback(
    async (script: PersonaLessonScript, beatIndex: number, lockView: boolean) => {
      const beat = script.beats[beatIndex];
      if (!beat) return;
      await controller.setMode(lockView ? 'view' : 'interact');
      const mergedLabels = {
        ...script.initialLabels,
        ...(beat.labels || {}),
      };
      await controller.setLabels(mergedLabels);
      await controller.goto(beat.stepId, { transition: 'animate' });
    },
    [controller]
  );

  const handleIframeLoad = useCallback(async () => {
    if (!iframeRef.current || !currentScript) return;
    await controller.connectToIframe(iframeRef.current);
    // Keep sliders unlocked ('interact') before lesson playback starts so curious users can explore immediately!
    await applyBeatToVisual(currentScript, 0, false);
  }, [applyBeatToVisual, controller, currentScript]);

  const resolveBeatAudioBuffer = useCallback(
    (scriptId: string, beat: PersonaBeat): Promise<AudioBuffer> => {
      const cacheKey = `${scriptId}:${beat.id}:${beat.sayUz.slice(0, 32)}`;
      const existing = audioBufferCacheRef.current.get(cacheKey);
      if (existing) return existing;

      const promise = (async () => {
        const ctx = await ensureAudioContext();
        if (beat.audioUrl) {
          const staticResp = await fetch(beat.audioUrl);
          const ct = staticResp.headers.get('content-type') || '';
          if (staticResp.ok && ct.includes('audio')) {
            const arr = await staticResp.arrayBuffer();
            return ctx.decodeAudioData(arr);
          }
        }

        const ttsResp = await fetch('/api/chat', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ mode: 'puck_tts', text: beat.sayUz }),
        });
        if (!ttsResp.ok) {
          throw new Error(`Ovoz yuklash xatosi (${ttsResp.status})`);
        }
        const wavBytes = await ttsResp.arrayBuffer();
        return ctx.decodeAudioData(wavBytes);
      })();

      promise.catch(() => {
        audioBufferCacheRef.current.delete(cacheKey);
      });
      audioBufferCacheRef.current.set(cacheKey, promise);
      return promise;
    },
    [ensureAudioContext]
  );

  const playDecodedBeat = useCallback(
    (buffer: AudioBuffer, beat: PersonaBeat): Promise<number> => {
      return new Promise<number>((resolve) => {
        const ctx = audioCtxRef.current;
        if (!ctx || abortRunRef.current) {
          resolve(0);
          return;
        }

        const analyser = ctx.createAnalyser();
        analyser.fftSize = 256;
        const samples = new Uint8Array(128);

        const src = ctx.createBufferSource();
        src.buffer = buffer;
        src.connect(analyser);
        analyser.connect(ctx.destination);
        activeSourceRef.current = src;

        const dur = Math.max(0.1, buffer.duration);
        const startCtxTime = ctx.currentTime;
        const cues = beat.cues || [];
        const fired = new Set<number>();

        const tick = () => {
          if (abortRunRef.current || activeSourceRef.current !== src) return;
          const elapsed = ctx.currentTime - startCtxTime;
          const progress = Math.min(1, elapsed / dur);
          setBeatProgress(progress);

          analyser.getByteTimeDomainData(samples);
          let sumSq = 0;
          for (let i = 0; i < samples.length; i++) {
            const norm = (samples[i] - 128) / 128;
            sumSq += norm * norm;
          }
          setPhase1MouthLevel(Math.min(1, Math.sqrt(sumSq / samples.length) * 4.8));

          cues.forEach((c, idx) => {
            if (!fired.has(idx) && progress >= c.at) {
              fired.add(idx);
              void controller.sendCommand(c.cmd);
            }
          });

          if (progress < 1) {
            cueRafRef.current = requestAnimationFrame(tick);
          }
        };

        src.onended = () => {
          if (activeSourceRef.current === src) {
            activeSourceRef.current = null;
          }
          setPhase1MouthLevel(0);
          setBeatProgress(1);
          resolve(dur);
        };

        src.start();
        cueRafRef.current = requestAnimationFrame(tick);
      });
    },
    [controller]
  );

  /**
   * Builds the Phase 2/3 `VisualLiveSessionConfig` binding `Gemini 4 Live` tool-calls
   * (`visual_recall`, `visual_set_params`, `visual_set_labels`) directly to `VisualHostController`!
   */
  const buildLiveVisualSessionConfig = useCallback(
    (script: PersonaLessonScript): VisualLiveSessionConfig | undefined => {
      if (!assets) return undefined;
      const manifest = assets.manifest;

      return {
        manifest,
        personaLabelUz: script.personaLabelUz,
        analogySummaryUz: script.analogySummaryUz,
        alreadyPlayedBeats: script.beats.map((b) => ({ stepId: b.stepId, sayUz: b.sayUz })),
        onToolCommand: (toolName, args) => {
          setPhase('RECALL');

          if (toolName === 'visual_recall') {
            const stepId = String(args.stepId || manifest.steps[0].id);
            const stepSpec = manifest.steps.find((s) => s.id === stepId) || manifest.steps[0];
            const paramOverrides: ParamMap = {};
            for (const pk of Object.keys(manifest.params)) {
              if (typeof args[pk] === 'number' && Number.isFinite(args[pk] as number)) {
                paramOverrides[pk] = Number(args[pk]);
              }
            }
            const hlIds = Array.isArray(args.highlightIds)
              ? args.highlightIds.map((x) => String(x)).filter((id) => Boolean(manifest.elements[id]))
              : stepSpec.focus;

            void controller.goto(stepSpec.id, {
              transition: 'animate',
              params: Object.keys(paramOverrides).length > 0 ? paramOverrides : undefined,
            });
            if (hlIds.length > 0) {
              void controller.highlight(hlIds, { style: 'dim-others', ttlMs: 5500 });
            }

            const finalU = paramOverrides.U ?? stepSpec.params.U ?? 12;
            const finalR = Math.max(0.5, paramOverrides.R ?? stepSpec.params.R ?? 4);
            const calcI = Number((finalU / finalR).toFixed(2));
            const calcP = Number(((finalU * finalU) / finalR).toFixed(1));

            setRecalledStepLabelUz(`Doskada ochildi: ${stepSpec.titleUz}`);
            setLastRecalledToolSummary(
              `visual_recall("${stepSpec.id}", [${hlIds.join(', ')}], U=${finalU}V, R=${finalR}Ω → I=${calcI}A)`
            );

            return {
              ok: true,
              stepId: stepSpec.id,
              highlighted: hlIds,
              params: { U: finalU, R: finalR },
              derived: { I: calcI, P: calcP },
            };
          }

          if (toolName === 'visual_set_params') {
            const nextP: ParamMap = {};
            for (const pk of Object.keys(manifest.params)) {
              if (typeof args[pk] === 'number' && Number.isFinite(args[pk] as number)) {
                nextP[pk] = Number(args[pk]);
              }
            }
            void controller.setParams(nextP, 'animate');
            const cur = controller.getLatestState();
            const uVal = nextP.U ?? cur?.params.U ?? 12;
            const rVal = Math.max(0.5, nextP.R ?? cur?.params.R ?? 4);
            const iVal = Number((uVal / rVal).toFixed(2));
            setRecalledStepLabelUz(
              `Mirvik ko‘rsatkichni o‘zgartirdi: U = ${uVal} V, R = ${rVal} Ω → I = ${iVal} A`
            );
            setLastRecalledToolSummary(
              `visual_set_params(U=${uVal}V, R=${rVal}Ω → I=${iVal}A)`
            );
            return {
              ok: true,
              params: { U: uVal, R: rVal },
              derived: { I: iVal, P: Number(((uVal * uVal) / rVal).toFixed(1)) },
            };
          }

          if (toolName === 'visual_set_labels') {
            const slotKey = String(args.slotKey || '');
            const captionUz = String(args.captionUz || '').trim();
            if (slotKey && captionUz) {
              void controller.setLabels({ [slotKey]: captionUz });
              setRecalledStepLabelUz(`Yangi o‘xshatish yorlig‘i: «${captionUz}»`);
              setLastRecalledToolSummary(`visual_set_labels("${slotKey}" = "${captionUz}")`);
              return { ok: true, updatedSlot: slotKey, captionUz };
            }
          }

          return { ok: true };
        },
      };
    },
    [assets, controller]
  );

  const connectPhase2LiveVoice = useCallback(
    async (scriptOverride?: PersonaLessonScript): Promise<boolean> => {
      const script = scriptOverride || currentScript;
      if (!script) return false;
      await controller.setMode('interact');
      setLiveUserTranscript('');
      setLiveMirvikTranscript('');
      const cfg = buildLiveVisualSessionConfig(script);
      return geminiLiveController.connect(undefined, cfg);
    },
    [buildLiveVisualSessionConfig, controller, currentScript]
  );

  const startUninterruptedPhase1Lesson = useCallback(
    async (targetScript?: PersonaLessonScript) => {
      const script = targetScript || currentScript;
      if (!script || isPlayingLesson) return;

      geminiLiveController.disconnect();
      stopAudioEngineOnly();
      abortRunRef.current = false;
      setIsPlayingLesson(true);
      setIsLoadingFirstBeatAudio(true);
      setRecallBannerUz(null);
      setLastRecalledToolSummary(null);
      setRecalledStepLabelUz(null);
      setPhase('LESSON');
      setMeasuredTotalSec(0);
      setPrewarmDone(false);

      await ensureAudioContext();

      const beats = script.beats;
      if (beats[0]) void resolveBeatAudioBuffer(script.scriptId, beats[0]);
      if (beats[1]) void resolveBeatAudioBuffer(script.scriptId, beats[1]);

      let cumulativeSec = 0;

      try {
        for (let i = 0; i < beats.length; i++) {
          if (abortRunRef.current) break;
          setActiveBeatIdx(i);
          setBeatProgress(0);

          if (beats[i + 1]) void resolveBeatAudioBuffer(script.scriptId, beats[i + 1]);
          if (beats[i + 2]) void resolveBeatAudioBuffer(script.scriptId, beats[i + 2]);

          // ~10s before Phase 1 completes, pre-warm Gemini 4 Live WS token!
          if (i >= beats.length - 1) {
            void geminiLiveController.prewarmToken().then(() => setPrewarmDone(true));
          }

          // Lock sliders to 'view' strictly while Phase 1 narration is actively playing
          await applyBeatToVisual(script, i, true);
          const buf = await resolveBeatAudioBuffer(script.scriptId, beats[i]);
          setIsLoadingFirstBeatAudio(false);
          if (abortRunRef.current) break;

          const playedSec = await playDecodedBeat(buf, beats[i]);
          cumulativeSec += playedSec;
          setMeasuredTotalSec(Number(cumulativeSec.toFixed(1)));

          if (!abortRunRef.current && i < beats.length - 1) {
            await new Promise((r) => window.setTimeout(r, 180));
          }
        }

        if (!abortRunRef.current) {
          setIsPlayingLesson(false);
          setPhase1MouthLevel(0);
          setPhase('QA');
          await connectPhase2LiveVoice(script);
        } else {
          await controller.setMode('interact');
        }
      } catch (e) {
        setIsPlayingLesson(false);
        setIsLoadingFirstBeatAudio(false);
        setPhase1MouthLevel(0);
        await controller.setMode('interact');
        setRecallBannerUz(
          `Audio yuklashda xatolik: ${e instanceof Error ? e.message : String(e)}`
        );
      }
    },
    [
      applyBeatToVisual,
      connectPhase2LiveVoice,
      controller,
      currentScript,
      ensureAudioContext,
      isPlayingLesson,
      playDecodedBeat,
      resolveBeatAudioBuffer,
      stopAudioEngineOnly,
    ]
  );

  const handleSelectPersona = useCallback(
    async (nextId: string) => {
      if (isAdaptingPersona) return;
      if (isPlayingLesson) {
        stopAudioEngineOnly();
      }
      if (nextId === activePersonaId) return;
      const nextScript = scriptsById[nextId];
      if (!nextScript) return;
      geminiLiveController.disconnect();
      setActivePersonaId(nextId);
      setRecallBannerUz(null);
      setLastRecalledToolSummary(null);
      setRecalledStepLabelUz(null);
      setActiveBeatIdx(0);
      setPhase('LESSON');
      await applyBeatToVisual(nextScript, 0, false);
    },
    [activePersonaId, applyBeatToVisual, isAdaptingPersona, isPlayingLesson, scriptsById, stopAudioEngineOnly]
  );

  const handleAdaptCustomPersona = useCallback(
    async (rawRoleText: string) => {
      const cleanRole = rawRoleText.trim();
      if (!cleanRole || !assets || isAdaptingPersona) return;

      if (isPlayingLesson) {
        stopAudioEngineOnly();
      }

      const slug = toPersonaSlug(cleanRole);
      if (!slug) return;

      if (scriptsById[slug]) {
        setCustomPersonaInput('');
        await handleSelectPersona(slug);
        return;
      }

      geminiLiveController.disconnect();
      setAdaptingSlug(slug);
      setRecallBannerUz(null);
      setLastRecalledToolSummary(null);
      setRecalledStepLabelUz(null);
      try {
        const resp = await fetch('/api/chat', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            mode: 'persona_script',
            personaPrompt: cleanRole,
            manifest: assets.manifest,
          }),
        });
        const data = (await resp.json()) as {
          ok?: boolean;
          script?: PersonaLessonScript;
          studentMessage?: string;
        };
        if (!resp.ok || !data.ok || !data.script) {
          throw new Error(data.studentMessage || 'Moslashtirishda xatolik bo‘ldi.');
        }

        const adapted: PersonaLessonScript = {
          ...data.script,
          personaId: slug,
          personaBadgeUz: cleanBadgeTitle(data.script.personaBadgeUz || cleanRole),
        };
        setScriptsById((prev) => {
          const updated = { ...prev, [slug]: adapted };
          const customOnly: Record<string, PersonaLessonScript> = {};
          for (const [k, v] of Object.entries(updated)) {
            if (k !== 'doctor' && k !== 'student') customOnly[k] = v;
          }
          saveCachedCustomPersonas(customOnly);
          return updated;
        });

        setCustomPersonaInput('');
        setActivePersonaId(slug);
        setActiveBeatIdx(0);
        setPhase('LESSON');
        await applyBeatToVisual(adapted, 0, false);

        if (adapted.beats[0]) {
          void resolveBeatAudioBuffer(adapted.scriptId, adapted.beats[0]);
        }
      } catch (e) {
        setRecallBannerUz(e instanceof Error ? e.message : String(e));
      } finally {
        setAdaptingSlug(null);
      }
    },
    [
      assets,
      applyBeatToVisual,
      handleSelectPersona,
      isAdaptingPersona,
      isPlayingLesson,
      resolveBeatAudioBuffer,
      scriptsById,
      stopAudioEngineOnly,
    ]
  );

  /**
   * Sends a spoken-equivalent question to `Gemini 4 Live` during Phase 2/3 Q&A.
   * Connects automatically if not yet connected so `visual_recall` tool-call + `Puck` voice run live!
   */
  const handleAskLiveQuestion = useCallback(
    async (questionText: string) => {
      const q = questionText.trim();
      if (!q || isPlayingLesson) return;
      setQaInputText('');
      if (phase === 'LESSON') {
        setPhase('QA');
      }
      if (geminiLiveController.getState() !== 'connected') {
        const ok = await connectPhase2LiveVoice();
        if (!ok) return;
        await new Promise((r) => window.setTimeout(r, 350));
      }
      setLiveUserTranscript(q);
      geminiLiveController.sendTextTurn(q, false);
    },
    [connectPhase2LiveVoice, isPlayingLesson, phase]
  );

  if (loadErr) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center p-6 text-center gap-3">
        <p className="text-sm font-bold text-[#B91C1C]">{loadErr}</p>
        <button
          type="button"
          onClick={onExitPoc}
          className="px-4 py-2 rounded-xl bg-[#161615] text-white text-xs font-bold cursor-pointer"
        >
          Orqaga qaytish
        </button>
      </div>
    );
  }

  if (!assets || !currentScript) {
    return (
      <div className="flex-1 flex items-center justify-center text-xs font-bold text-[#5C5953]">
        Om qonuni jonli laboratoriyasi yuklanmoqda...
      </div>
    );
  }

  // Only render user-typed custom roles that aren't already in built-in or quick presets (zero duplicate chips!)
  const extraCustomPersonas = Object.values(scriptsById).filter(
    (s) => !PRESET_SLUG_SET.has(s.personaId) && s.personaId !== 'futbol-ishqibozi'
  );
  const combinedSpeaking = (isPlayingLesson && !isLoadingFirstBeatAudio) || isLiveSpeaking;
  const combinedMouthLevel = isLiveSpeaking ? liveMouthLevel : phase1MouthLevel;

  return (
    <div className="flex-1 min-h-0 overflow-y-auto bg-[#FBF9F5] text-[#161615] px-2.5 sm:px-5 py-2.5">
      <div className="max-w-6xl mx-auto flex flex-col gap-2.5 pb-6">
        {/* UNIFIED COMPACT CONTROL + NARRATOR HEADER (Fits 100% of board above the fold on 1280x800!) */}
        <div className="rounded-2xl bg-white border border-[#E3DFD7] px-3 py-2.5 flex flex-col gap-2">
          {/* ROW 1: Back + Deduplicated Persona Chips + Compact Custom Role Input */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => {
                  stopAudioEngineOnly();
                  geminiLiveController.disconnect();
                  onExitPoc();
                }}
                className="h-7 px-2.5 rounded-lg bg-[#F2EFE9] hover:bg-[#E5E0D8] border border-[#D6D1C7] text-[11.5px] font-bold inline-flex items-center gap-1 cursor-pointer"
                title="Asosiy doskaga qaytish"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>Orqaga</span>
              </button>

              <button
                type="button"
                disabled={isAdaptingPersona}
                onClick={() => void handleSelectPersona('doctor')}
                className={`h-7 px-2.5 rounded-lg text-[11.5px] font-extrabold inline-flex items-center gap-1 border transition-all cursor-pointer disabled:opacity-50 ${
                  activePersonaId === 'doctor'
                    ? 'bg-[#161615] border-[#161615] text-white'
                    : 'bg-[#FBF9F5] border-[#D6D1C7] text-[#5C5953] hover:text-[#161615]'
                }`}
              >
                <Stethoscope className="w-3.5 h-3.5" />
                <span>Shifokor</span>
              </button>

              <button
                type="button"
                disabled={isAdaptingPersona}
                onClick={() => void handleSelectPersona('student')}
                className={`h-7 px-2.5 rounded-lg text-[11.5px] font-extrabold inline-flex items-center gap-1 border transition-all cursor-pointer disabled:opacity-50 ${
                  activePersonaId === 'student'
                    ? 'bg-[#1B4DFF] border-[#1034B8] text-white'
                    : 'bg-[#FBF9F5] border-[#D6D1C7] text-[#5C5953] hover:text-[#161615]'
                }`}
              >
                <GraduationCap className="w-3.5 h-3.5" />
                <span>O‘quvchi</span>
              </button>

              {QUICK_ROLE_PRESETS.map((preset) => {
                const isSelected = activePersonaId === preset.slug;
                const isThisAdapting = adaptingSlug === preset.slug;
                return (
                  <button
                    key={preset.slug}
                    type="button"
                    disabled={isAdaptingPersona}
                    onClick={() => void handleAdaptCustomPersona(preset.label)}
                    className={`h-7 px-2.5 rounded-lg text-[11.5px] font-bold inline-flex items-center gap-1 border transition-all cursor-pointer disabled:opacity-50 ${
                      isSelected
                        ? 'bg-[#E0562B] border-[#C2410C] text-white font-extrabold'
                        : 'bg-[#FBF9F5] hover:bg-[#F2EFE9] border-[#E3DFD7] text-[#44403C]'
                    }`}
                  >
                    {isThisAdapting && <Loader2 className="w-3 h-3 animate-spin" />}
                    <span>{preset.label}</span>
                  </button>
                );
              })}

              {extraCustomPersonas.map((cp) => (
                <button
                  key={cp.personaId}
                  type="button"
                  disabled={isAdaptingPersona}
                  onClick={() => void handleSelectPersona(cp.personaId)}
                  className={`h-7 px-2.5 rounded-lg text-[11.5px] font-extrabold inline-flex items-center gap-1 border transition-all cursor-pointer disabled:opacity-50 ${
                    activePersonaId === cp.personaId
                      ? 'bg-[#E0562B] border-[#C2410C] text-white'
                      : 'bg-[#FFF7ED] border-[#FED7AA] text-[#9A3412]'
                  }`}
                >
                  <span>{cleanBadgeTitle(cp.personaBadgeUz)}</span>
                </button>
              ))}
            </div>

            <div className="flex items-center gap-1.5 flex-1 sm:flex-initial min-w-[210px] justify-end">
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void handleAdaptCustomPersona(customPersonaInput);
                }}
                className="flex items-center gap-1.5 flex-1 sm:flex-initial"
              >
                <input
                  type="text"
                  disabled={isAdaptingPersona}
                  value={customPersonaInput}
                  onChange={(e) => setCustomPersonaInput(e.target.value)}
                  placeholder="Boshqa kasb (Quruvchi...)"
                  className="w-full sm:w-44 h-7 px-2.5 rounded-lg bg-[#FBF9F5] border border-[#D6D1C7] focus:bg-white focus:border-[#1B4DFF] focus:outline-none text-[11.5px] disabled:opacity-50"
                />
                <button
                  type="submit"
                  disabled={!customPersonaInput.trim() || isAdaptingPersona}
                  className="h-7 px-2.5 rounded-lg bg-[#161615] hover:bg-[#292524] disabled:opacity-40 text-white text-[11.5px] font-extrabold inline-flex items-center gap-1 cursor-pointer shrink-0"
                >
                  {isAdaptingPersona && !PRESET_SLUG_SET.has(adaptingSlug || '') ? (
                    <Loader2 className="w-3 h-3 animate-spin" />
                  ) : (
                    <Plus className="w-3 h-3" />
                  )}
                  <span>Moslash</span>
                </button>
              </form>

              {isDevMode && (
                <button
                  type="button"
                  onClick={() => setShowTestPanel((v) => !v)}
                  className={`h-7 px-2.5 rounded-lg border text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer shrink-0 ${
                    showTestPanel
                      ? 'bg-[#161615] border-[#161615] text-white'
                      : 'bg-[#FBF9F5] border-[#D6D1C7] text-[#161615]'
                  }`}
                >
                  <Wrench className="w-3 h-3" />
                  <span>Dev Pult</span>
                </button>
              )}
            </div>
          </div>

          {/* ROW 2: MirvikMascot + Spoken Subtitle / Live Transcript + Beat Progress + Action CTA */}
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-2.5 pt-2 border-t border-[#F2EFE9]">
            <div className="flex items-center gap-2.5 min-w-0 flex-1">
              <div className="shrink-0 rounded-full bg-[#FBF9F5] border border-[#E3DFD7] p-0.5">
                <MirvikMascot
                  mood={
                    phase === 'RECALL'
                      ? 'eureka'
                      : combinedSpeaking
                        ? 'teacher'
                        : 'friendly'
                  }
                  reactionNonce={activeBeatIdx + (phase === 'RECALL' ? 30 : 1)}
                  isSpeaking={combinedSpeaking}
                  mouthLevel={combinedMouthLevel}
                  size={52}
                />
              </div>

              <div className="flex flex-col gap-1 min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                  <span className="px-2 py-0.5 rounded-md bg-[#FFF7ED] border border-[#FED7AA] font-bold text-[#C2410C]">
                    {currentScript.personaLabelUz}
                  </span>

                  <span
                    className={`px-2 py-0.5 rounded-md border font-bold inline-flex items-center gap-1 ${
                      isPlayingLesson
                        ? 'bg-[#FEF3C7] border-[#F59E0B] text-[#92400E]'
                        : phase === 'QA'
                          ? 'bg-[#CCFBF1] border-[#0F766E] text-[#0F766E]'
                          : phase === 'RECALL'
                            ? 'bg-[#EFF6FF] border-[#1B4DFF] text-[#1D4ED8]'
                            : 'bg-[#F2EFE9] border-[#D6D1C7] text-[#5C5953]'
                    }`}
                  >
                    {isPlayingLesson ? (
                      <>
                        <Lock className="w-3 h-3" />
                        <span>{`Dars ketmoqda (${activeBeatIdx + 1}/${currentScript.beats.length})`}</span>
                      </>
                    ) : phase === 'QA' ? (
                      <>
                        <Unlock className="w-3 h-3" />
                        <span>Savol-javob ochiq</span>
                      </>
                    ) : phase === 'RECALL' ? (
                      <>
                        <RotateCcw className="w-3 h-3" />
                        <span>Doskada qayta ko‘rsatish</span>
                      </>
                    ) : (
                      <span>1 daqiqalik jonli dars</span>
                    )}
                  </span>

                  {recalledStepLabelUz && !isDevMode && (
                    <span className="px-2 py-0.5 rounded-md bg-[#EFF6FF] border border-[#BFDBFE] font-bold text-[#1D4ED8]">
                      {recalledStepLabelUz}
                    </span>
                  )}

                  {isDevMode && (
                    <>
                      <span className="px-2 py-0.5 rounded-md bg-[#F2EFE9] font-mono font-bold text-[#161615]">
                        Puck (Phase 1=2)
                      </span>
                      {measuredTotalSec > 0 && (
                        <span className="px-2 py-0.5 rounded-md bg-[#ECFDF5] border border-[#A7F3D0] font-mono font-bold text-[#047857]">
                          {`${measuredTotalSec}s`}
                        </span>
                      )}
                      {prewarmDone && (
                        <span className="px-2 py-0.5 rounded-md bg-[#EFF6FF] border border-[#BFDBFE] font-mono font-bold text-[#1D4ED8]">
                          WS Pre-warm OK
                        </span>
                      )}
                    </>
                  )}
                </div>

                {isDevMode && lastRecalledToolSummary && (
                  <div className="font-mono text-[10.5px] font-bold text-[#1B4DFF] bg-[#EFF6FF] border border-[#BFDBFE] rounded-md px-2 py-0.5 truncate">
                    {lastRecalledToolSummary}
                  </div>
                )}

                {liveConnState === 'connected' && (liveMirvikTranscript || liveUserTranscript) ? (
                  <div className="rounded-lg bg-[#F0FDFA] border border-[#99F6E4] px-2.5 py-1 text-xs text-[#134E4A] leading-snug">
                    {liveUserTranscript && (
                      <span className="text-[11px] text-[#0F766E] font-semibold mr-2">
                        {`Siz: «${liveUserTranscript}»`}
                      </span>
                    )}
                    {liveMirvikTranscript && (
                      <span className="font-bold text-[#161615]">
                        {`Mirvik: «${liveMirvikTranscript}»`}
                      </span>
                    )}
                  </div>
                ) : recallBannerUz ? (
                  <div className="rounded-lg bg-[#EFF6FF] border border-[#BFDBFE] px-2.5 py-1 text-xs font-medium text-[#1E3A8A] leading-snug">
                    {recallBannerUz}
                  </div>
                ) : (
                  <p className="text-xs sm:text-[13px] font-medium text-[#161615] leading-snug line-clamp-2">
                    «{currentBeat?.sayUz}»
                  </p>
                )}

                {/* Audio-driven 6-Beat Progress Strip */}
                <div className="flex items-center gap-1 pt-0.5">
                  {currentScript.beats.map((b, idx) => {
                    const isDone = idx < activeBeatIdx || phase !== 'LESSON';
                    const isCurr = idx === activeBeatIdx && phase === 'LESSON';
                    return (
                      <div
                        key={b.id}
                        className="flex-1 h-1.5 rounded-full bg-[#EFECE6] overflow-hidden"
                        title={`${idx + 1}-qism`}
                      >
                        <div
                          className="h-full bg-[#E0562B] transition-all duration-150"
                          style={{
                            width: isDone
                              ? '100%'
                              : isCurr
                                ? `${Math.round(beatProgress * 100)}%`
                                : '0%',
                          }}
                        />
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>

            {/* SINGLE CLEAN VOICE / PLAYBACK CONTROLS */}
            <div className="flex items-center gap-1.5 self-end md:self-center shrink-0">
              {isPlayingLesson ? (
                <>
                  <div className="h-9 px-3 rounded-xl bg-[#FEF3C7] border border-[#F59E0B] text-[#92400E] text-xs font-extrabold inline-flex items-center gap-1.5 select-none">
                    {isLoadingFirstBeatAudio ? (
                      <>
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        <span>Tayyorlanmoqda...</span>
                      </>
                    ) : (
                      <>
                        <Volume2 className="w-3.5 h-3.5 animate-pulse" />
                        <span>{`Mirvik gapiryapti (${activeBeatIdx + 1}/${currentScript.beats.length})`}</span>
                      </>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleStopPhase1Playback()}
                    className="h-9 px-3 rounded-xl bg-[#F2EFE9] hover:bg-[#FEE2E2] border border-[#D6D1C7] hover:border-[#FCA5A5] text-[#161615] hover:text-[#B91C1C] text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                    title="Dars ovozini to‘xtatish va slayderlarni ochish"
                  >
                    <Square className="w-3 h-3 fill-current" />
                    <span>To‘xtatish</span>
                  </button>
                </>
              ) : liveConnState === 'connected' ? (
                <div className="flex items-center gap-1.5">
                  <span className="h-9 px-3 rounded-xl bg-[#DCFCE7] border border-[#22C55E] text-[#15803D] text-xs font-extrabold inline-flex items-center gap-1.5">
                    <Radio className="w-3.5 h-3.5 animate-pulse" />
                    <span>Jonli ovoz yoqiq</span>
                  </span>
                  <button
                    type="button"
                    onClick={() => geminiLiveController.disconnect()}
                    className="h-9 px-3 rounded-xl bg-[#EF4444] hover:bg-[#DC2626] text-white text-xs font-extrabold inline-flex items-center gap-1 cursor-pointer"
                  >
                    <PhoneOff className="w-3.5 h-3.5" />
                    <span>Uzish</span>
                  </button>
                </div>
              ) : phase === 'QA' || phase === 'RECALL' ? (
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => void connectPhase2LiveVoice()}
                    className="h-9 px-3.5 rounded-xl bg-[#0F766E] hover:bg-[#115E59] text-white text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer shadow-[0_2px_0_#161615]"
                  >
                    <Mic className="w-3.5 h-3.5" />
                    <span>Mikrofonni Yoqish</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void startUninterruptedPhase1Lesson()}
                    className="h-9 px-3 rounded-xl bg-[#F2EFE9] hover:bg-[#E5E0D8] border border-[#D6D1C7] text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>Darsni qaytarish</span>
                  </button>
                </div>
              ) : (
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={isAdaptingPersona}
                    onClick={() => void startUninterruptedPhase1Lesson()}
                    className="h-9 px-3.5 rounded-xl bg-[#E0562B] hover:bg-[#C2410C] disabled:opacity-40 text-white text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer shadow-[0_2px_0_#161615]"
                  >
                    <Play className="w-3.5 h-3.5 fill-current" />
                    <span>Darsni Boshlash (~1 daq)</span>
                  </button>
                  <button
                    type="button"
                    disabled={isAdaptingPersona}
                    onClick={async () => {
                      setPhase('QA');
                      await connectPhase2LiveVoice();
                    }}
                    className="h-9 px-3 rounded-xl bg-[#F2EFE9] hover:bg-[#CCFBF1] border border-[#D6D1C7] text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                    title="Mirvikdan ovozda yoki yozib savol so‘rash"
                  >
                    <Mic className="w-3.5 h-3.5 text-[#0F766E]" />
                    <span>Savol berish</span>
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* LAYER 1 BESPOKE VISUAL CORE IFRAME (475px desktop -> 100% above the fold on 1280x800; 650px mobile 1-column!) */}
        <div className="rounded-2xl overflow-hidden border-2 border-[#161615] bg-[#FBF9F5] shadow-[0_3px_0_#161615]">
          <iframe
            ref={iframeRef}
            title="Mirvo Om Qonuni Interaktiv Doskasi"
            sandbox="allow-scripts"
            srcDoc={injectedSrcDoc}
            onLoad={() => void handleIframeLoad()}
            className="w-full h-[650px] sm:h-[475px] border-0 block bg-[#FBF9F5]"
          />
        </div>

        {/* POST-LESSON LIVE VOICE + TEXT QUESTION DOCK */}
        <div className="rounded-2xl bg-white border border-[#E3DFD7] p-3.5 flex flex-col gap-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-extrabold">
              <CheckCircle2 className="w-4 h-4 text-[#0F766E] shrink-0" />
              <span>
                Tushunmagan joyingizni so‘rang — Mirvik doskadagi kerakli qadamni ochib, boshqa hayotiy misol bilan tushuntiradi
              </span>
            </div>
            {isDevMode && (
              <span className="font-mono text-[11px] text-[#5C5953]">
                0 vizual regeneratsiya · Gemini 4 Live Tool-Call
              </span>
            )}
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              void handleAskLiveQuestion(qaInputText);
            }}
            className="flex items-center gap-2"
          >
            <input
              type="text"
              disabled={isPlayingLesson}
              value={qaInputText}
              onChange={(e) => setQaInputText(e.target.value)}
              placeholder={
                isPlayingLesson
                  ? 'Dars tugashi bilan (yoki To‘xtatish bosilgach) savol berishingiz mumkin...'
                  : 'Savolingizni yozing yoki mikrofonda ayting...'
              }
              className="flex-1 min-w-0 h-9 px-3.5 rounded-xl bg-[#FBF9F5] border border-[#D6D1C7] focus:bg-white focus:border-[#1B4DFF] focus:outline-none text-xs sm:text-[13px] disabled:opacity-50"
            />
            <button
              type="submit"
              disabled={!qaInputText.trim() || isPlayingLesson}
              className="h-9 px-3.5 rounded-xl bg-[#1B4DFF] hover:bg-[#1034B8] disabled:opacity-40 text-white text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer shrink-0"
            >
              <Send className="w-3.5 h-3.5" />
              <span>So‘rash</span>
            </button>
          </form>

          <div className="flex flex-wrap gap-1.5">
            {LIVE_QA_SAMPLE_QUESTIONS_UZ.map((sampleQ) => (
              <button
                key={sampleQ}
                type="button"
                disabled={isPlayingLesson}
                onClick={() => void handleAskLiveQuestion(sampleQ)}
                className="px-2.5 py-1.5 rounded-xl bg-[#FBF9F5] hover:bg-[#EFF6FF] disabled:opacity-45 border border-[#D6D1C7] hover:border-[#1B4DFF] text-left text-[11.5px] font-semibold text-[#161615] transition-colors cursor-pointer"
              >
                «{sampleQ}»
              </button>
            ))}
          </div>
        </div>

        {/* DEV / PROTOCOL INSPECTOR DRAWER (Only accessible with ?dev=1) */}
        {isDevMode && showTestPanel && (
          <MirvoRecallTestPanel
            manifest={assets.manifest}
            controller={controller}
            runtimeState={runtimeState}
            traces={traces}
            onClearTraces={() => setTraces([])}
            onSimulateRecallScene={(_stepId, noteUz) => {
              stopAudioEngineOnly();
              setPhase('RECALL');
              setRecallBannerUz(noteUz);
            }}
          />
        )}
      </div>
    </div>
  );
};
