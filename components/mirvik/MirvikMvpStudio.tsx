import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Coins,
  Flame,
  Hand,
  HelpCircle,
  Loader2,
  Mic,
  Play,
  RotateCcw,
  Send,
  Sparkles,
  Square,
  Volume2,
  VolumeX,
} from 'lucide-react';
import {
  HOSILA_ALT_SCENARIOS,
  HOSILA_RADAR_STEPS,
  INSTANT_JSON_MATH_PRESETS,
} from '../../data/hosilaLessons';
import {
  mirvikAudio,
  startMirvikVadRecorder,
  type VadRecordingHandle,
} from '../../lib/mirvikAudioLipsync';
import type { MirvikMafsTurnResponse } from '../../lib/mirvikMafsOrchestrator';
import type { MirvikMood, MirvikReaction } from '../../lib/mirvikTutorEngine';
import {
  applyPatienceOutcome,
  createInitialSessionState,
  type HosilaScenarioId,
  type MirvikSessionState,
} from '../../lib/patienceEngine';
import { safeParseJsonOrNull } from '../../lib/safeFetchJson';
import {
  formatCostUsd,
  formatCostUzsApprox,
  formatTokenCount,
  mergeTokenUsage,
  ZERO_TOKEN_USAGE,
} from '../../lib/tokenUsage';
import type { MathBoardSpec } from '../../types/mathBoard';
import type { TokenUsageInfo } from '../../types/tutor';
import { KaTeXBlock } from '../KaTeXBlock';
import { MirvikMascot } from '../MirvikMascot';
import { MathBoard, type BoardInteractionEvent } from './MathBoard';

export type TurnStage = 'IDLE_START' | 'SPEAKING' | 'LISTENING' | 'THINKING' | 'REACTING';

function renderSpeechWithInlineMath(text: string): React.ReactNode {
  if (!text.includes('$')) return text;
  const parts = text.split(/(\$[^$]+\$)/g);
  return parts.map((part, i) => {
    if (part.startsWith('$') && part.endsWith('$') && part.length > 2) {
      return (
        <span key={i} className="inline-block mx-0.5 align-middle text-[#93C5FD]">
          <KaTeXBlock latex={part.slice(1, -1)} />
        </span>
      );
    }
    return <React.Fragment key={i}>{part}</React.Fragment>;
  });
}

export const MirvikMvpStudio: React.FC = () => {
  const [isDesktop, setIsDesktop] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 1024 : true
  );
  const [turnStage, setTurnStage] = useState<TurnStage>('IDLE_START');
  const [stepIdx, setStepIdx] = useState<number>(0);
  const [boardSpec, setBoardSpec] = useState<MathBoardSpec>(HOSILA_RADAR_STEPS[0].board);
  const [speechDisplay, setSpeechDisplay] = useState<string>(
    HOSILA_RADAR_STEPS[0].speechDisplay
  );
  const [quickReplies, setQuickReplies] = useState<string[]>(
    HOSILA_RADAR_STEPS[0].quickReplies
  );
  const [studentTranscript, setStudentTranscript] = useState<string | null>(null);

  const [sessionState, setSessionState] = useState<MirvikSessionState>(() =>
    createInitialSessionState('friend')
  );
  const [mirvikMood, setMirvikMood] = useState<MirvikMood>('idle');
  const [mirvikReaction, setMirvikReaction] = useState<MirvikReaction>('wave');
  const [isSpeakingAudio, setIsSpeakingAudio] = useState<boolean>(false);
  const [mouthIntensity, setMouthIntensity] = useState<number>(0);
  const [muted, setMuted] = useState<boolean>(false);

  const [vadActive, setVadActive] = useState<boolean>(false);
  const [micRms, setMicRms] = useState<number>(0);
  const [textInput, setTextInput] = useState<string>('');
  const [newTopicOpen, setNewTopicOpen] = useState<boolean>(false);
  const [newTopicQuery, setNewTopicQuery] = useState<string>('');
  const [history, setHistory] = useState<Array<{ role: 'student' | 'mirvik'; text: string }>>([]);

  const [tokenUsage, setTokenUsage] = useState<TokenUsageInfo>(ZERO_TOKEN_USAGE);
  const [lastModel, setLastModel] = useState<string>('qwen3.8-omni-flash');
  const [showReceipt, setShowReceipt] = useState<boolean>(false);

  const vadRef = useRef<VadRecordingHandle | null>(null);
  const lastActivityAtRef = useRef<number>(Date.now());
  const nudgedForIdleRef = useRef<boolean>(false);
  const mutedRef = useRef<boolean>(muted);
  mutedRef.current = muted;

  // Responsive breakpoint listener (desktop points "right", mobile points "up" toward top board!)
  useEffect(() => {
    const onResize = () => setIsDesktop(window.innerWidth >= 1024);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  // Wire WebAudio RMS Lip-Sync callback once
  useEffect(() => {
    mirvikAudio.setLipSyncListener((speaking, intensity) => {
      setIsSpeakingAudio(speaking);
      setMouthIntensity(intensity);
    });
    return () => {
      mirvikAudio.stop();
      mirvikAudio.setLipSyncListener(null);
      vadRef.current?.cancel();
    };
  }, []);

  const markUserActivity = useCallback(() => {
    lastActivityAtRef.current = Date.now();
    nudgedForIdleRef.current = false;
  }, []);

  // 15-second idle nudge detector (active ONLY during LISTENING, never during SPEAKING/THINKING)
  useEffect(() => {
    if (turnStage !== 'LISTENING') return;
    const id = window.setInterval(() => {
      const idleSec = (Date.now() - lastActivityAtRef.current) / 1000;
      if (idleSec >= 15 && !nudgedForIdleRef.current && !vadActive) {
        nudgedForIdleRef.current = true;
        const tr = applyPatienceOutcome(sessionState, 'idle_timeout');
        setSessionState(tr.state);
        setMirvikMood(tr.mirvikMood);
        setMirvikReaction(tr.reaction);
        setSpeechDisplay('Uxlab qoldingmi, polvon? Barmog‘ingni qimirlat — nuqtani surib ko‘r!');
        void mirvikAudio.playInstantReaction('nudge', mutedRef.current);
      }
    }, 1500);
    return () => window.clearInterval(id);
  }, [sessionState, turnStage, vadActive]);

  const playHosilaStep = useCallback(
    (idx: number) => {
      const clamped = Math.max(0, Math.min(HOSILA_RADAR_STEPS.length - 1, idx));
      const step = HOSILA_RADAR_STEPS[clamped];
      vadRef.current?.cancel();
      setVadActive(false);
      markUserActivity();

      setStepIdx(clamped);
      setBoardSpec(step.board);
      setSpeechDisplay(step.speechDisplay);
      setQuickReplies(step.quickReplies);
      setStudentTranscript(null);
      setMirvikMood(step.mirvikMood);
      setMirvikReaction(step.reaction || null);
      setTurnStage('SPEAKING');

      void mirvikAudio.speakMirvikTurn({
        speechTts: step.speechTts,
        ttsMood: step.ttsMood,
        cachedAudioUrl: step.cachedAudioUrl,
        muted: mutedRef.current,
        onDone: () => {
          setTurnStage('LISTENING');
          setMirvikMood('curious');
          setMirvikReaction(null);
          markUserActivity();
        },
      });
    },
    [markUserActivity]
  );

  const activateAltScenario = useCallback(
    (scen: Exclude<HosilaScenarioId, 'radar'>, nextPatienceState: MirvikSessionState) => {
      const spec = HOSILA_ALT_SCENARIOS[scen];
      vadRef.current?.cancel();
      setVadActive(false);
      markUserActivity();

      setSessionState(nextPatienceState);
      setBoardSpec(spec.board);
      setSpeechDisplay(spec.speechDisplay);
      setQuickReplies(spec.quickReplies);
      setMirvikMood('thinking');
      setMirvikReaction(null);
      setTurnStage('SPEAKING');

      void mirvikAudio.speakMirvikTurn({
        speechTts: spec.speechTts,
        ttsMood: 'calm',
        cachedAudioUrl: spec.cachedAudioUrl,
        muted: mutedRef.current,
        onDone: () => {
          setTurnStage('LISTENING');
          setMirvikMood('explaining');
          markUserActivity();
        },
      });
    },
    [markUserActivity]
  );

  const sendOrchestratorTurn = useCallback(
    async (opts: {
      mode?: 'turn' | 'new_topic';
      studentText?: string;
      audioBase64?: string;
      boardEvent?: BoardInteractionEvent | null;
      confused?: boolean;
    }) => {
      vadRef.current?.cancel();
      setVadActive(false);
      mirvikAudio.stop();
      markUserActivity();

      // Fast deterministic local handling if "Tushunmadim" or 3rd-fail hits a pre-cached Hosila alt scenario!
      if (opts.confused || (opts.boardEvent && !opts.boardEvent.isCorrect && sessionState.consecutiveFails + 1 >= 3)) {
        const tr = applyPatienceOutcome(
          sessionState,
          opts.confused ? 'confused' : 'wrong'
        );
        if (tr.state.currentScenario !== 'radar') {
          activateAltScenario(tr.state.currentScenario, tr.state);
          return;
        }
      }

      // Play 50ms instant latency-masking reaction right as THINKING starts!
      setTurnStage('THINKING');
      setMirvikMood('thinking');
      setMirvikReaction(null);

      if (opts.boardEvent) {
        const previewTr = applyPatienceOutcome(
          sessionState,
          opts.boardEvent.isCorrect ? 'correct' : 'wrong'
        );
        setSessionState(previewTr.state);
        setMirvikMood(previewTr.mirvikMood);
        setMirvikReaction(previewTr.reaction);
        void mirvikAudio.playInstantReaction(previewTr.instantReaction, mutedRef.current);
      } else {
        void mirvikAudio.playInstantReaction('think', mutedRef.current);
      }

      try {
        const res = await fetch('/api/tutor/mirvik-mafs', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            mode: opts.mode || 'turn',
            studentText: opts.studentText,
            audioBase64: opts.audioBase64,
            boardEvent: opts.boardEvent || null,
            confused: opts.confused || false,
            sessionState,
            currentBoard: boardSpec,
            history,
          }),
        });

        const data = await safeParseJsonOrNull<MirvikMafsTurnResponse & { error?: string }>(res);
        if (!res.ok || !data || data.error) {
          throw new Error(data?.error || `HTTP ${res.status}`);
        }

        if (data.tokenUsage) {
          setTokenUsage((prev) => mergeTokenUsage(prev, data.tokenUsage));
          setLastModel(data.modelUsed || 'qwen3.8-omni-flash');
        }

        setSessionState(data.state);
        if (data.studentTranscriptUz) {
          setStudentTranscript(data.studentTranscriptUz);
        } else if (opts.studentText) {
          setStudentTranscript(opts.studentText);
        }

        setHistory((prev) => {
          const next = [...prev];
          const sTxt = data.studentTranscriptUz || opts.studentText;
          if (sTxt) next.push({ role: 'student', text: sTxt });
          next.push({ role: 'mirvik', text: data.speechDisplay });
          return next.slice(-8);
        });

        if (data.board) {
          setBoardSpec(data.board);
        }
        setSpeechDisplay(data.speechDisplay);
        setQuickReplies(data.quickReplies);
        setMirvikMood(data.mirvik.mood);
        setMirvikReaction(data.mirvik.reaction);
        setTurnStage('REACTING');

        await mirvikAudio.speakMirvikTurn({
          speechTts: data.speechTts,
          ttsMood: data.ttsMood,
          muted: mutedRef.current,
          onDone: () => {
            setTurnStage('LISTENING');
            setMirvikMood('curious');
            setMirvikReaction(null);
            markUserActivity();
          },
        });
      } catch {
        setTurnStage('LISTENING');
        setMirvikMood('oops');
        setSpeechDisplay(
          'Aloqa biroz sekinlashdi, lekin doska ishlayapti — nuqtani surib sinashda davom et!'
        );
      }
    },
    [activateAltScenario, boardSpec, history, markUserActivity, sessionState]
  );

  const handleBoardAction = useCallback(
    (ev: BoardInteractionEvent) => {
      markUserActivity();
      // Special instant transition on Step 1 ("drag_q_to_p" Aha! bridge -> jumps straight into cached Step 2!)
      if (ev.action === 'drag_aha' && ev.isCorrect && boardSpec.id === 'hosila-radar-1') {
        const tr = applyPatienceOutcome(sessionState, 'correct');
        setSessionState(tr.state);
        playHosilaStep(2);
        return;
      }

      void sendOrchestratorTurn({ boardEvent: ev });
    },
    [boardSpec.id, markUserActivity, playHosilaStep, sendOrchestratorTurn, sessionState]
  );

  const handleInterruptToListen = () => {
    mirvikAudio.stop();
    setTurnStage('LISTENING');
    setMirvikMood('curious');
    setMirvikReaction(null);
    markUserActivity();
  };

  const handleToggleVadMic = async () => {
    // STRICT RULE: Never open microphone while SPEAKING!
    if (turnStage === 'SPEAKING' || turnStage === 'REACTING') {
      handleInterruptToListen();
      return;
    }
    if (turnStage === 'THINKING') return;

    if (vadActive && vadRef.current) {
      setVadActive(false);
      const handle = vadRef.current;
      vadRef.current = null;
      const b64 = await handle.stopNow();
      if (b64) {
        await sendOrchestratorTurn({ audioBase64: b64 });
      }
      return;
    }

    mirvikAudio.unlockFromGesture();
    markUserActivity();
    try {
      const vad = await startMirvikVadRecorder({
        silenceMs: 900,
        onLevel: (rms) => setMicRms(rms),
        onAutoSilenceStop: (wavB64) => {
          setVadActive(false);
          vadRef.current = null;
          void sendOrchestratorTurn({ audioBase64: wavB64 });
        },
      });
      vadRef.current = vad;
      setVadActive(true);
      setMirvikMood('curious');
    } catch {
      setSpeechDisplay('Mikrofonga ruxsat berilmadi — pastdagi maydonga yozib yuborishing mumkin!');
    }
  };

  const handleQuickReply = (label: string) => {
    mirvikAudio.unlockFromGesture();
    markUserActivity();
    if (label.includes('Keyingi qadam')) {
      playHosilaStep(stepIdx + 1);
      return;
    }
    if (label.includes('Sinov masalasiga')) {
      playHosilaStep(3);
      return;
    }
    if (label.includes('Asosiy sinovga')) {
      setSessionState((s) => ({ ...s, currentScenario: 'radar' }));
      playHosilaStep(3);
      return;
    }
    if (label.includes('Radar misoliga')) {
      setSessionState((s) => ({ ...s, currentScenario: 'radar' }));
      playHosilaStep(0);
      return;
    }
    if (label.includes('Baklajka')) {
      activateAltScenario('baklajka', { ...sessionState, currentScenario: 'baklajka' });
      return;
    }
    if (label.includes('Reels')) {
      activateAltScenario('reels', { ...sessionState, currentScenario: 'reels' });
      return;
    }
    if (label.toLowerCase().includes('tushunmadim') || label.includes('Boshqa hayotiy misol')) {
      void sendOrchestratorTurn({ confused: true });
      return;
    }
    void sendOrchestratorTurn({ studentText: label });
  };

  const patienceColor = useMemo(() => {
    if (sessionState.patience >= 70) return 'bg-emerald-500';
    if (sessionState.patience >= 40) return 'bg-amber-500';
    return 'bg-rose-500';
  }, [sessionState.patience]);

  const effectivePointTo: 'right' | 'up' | 'none' =
    turnStage === 'SPEAKING' || turnStage === 'REACTING'
      ? isDesktop
        ? 'right'
        : 'up'
      : 'none';

  return (
    <div className="h-[100dvh] w-full flex flex-col bg-[#060A12] text-white overflow-hidden select-none">
      {/* Compact Top Bar (Zero Scroll, Mobile-First) */}
      <header className="h-11 shrink-0 px-3 sm:px-4 bg-[#0B1120] border-b border-white/10 flex items-center justify-between gap-2 z-20">
        <div className="flex items-center gap-2 min-w-0">
          <span className="inline-flex items-center gap-1.5 font-extrabold text-[13px] tracking-tight text-white shrink-0">
            <span className="w-2.5 h-2.5 rounded-full bg-[#38BDF8] shadow-[0_0_10px_#38BDF8]" />
            Mirvik STEM
          </span>

          {/* 4-Step Hosila Dots */}
          <div className="flex items-center gap-1 bg-white/5 px-2 py-1 rounded-full border border-white/10">
            {HOSILA_RADAR_STEPS.map((s, idx) => (
              <button
                key={s.stepIndex}
                type="button"
                onClick={() => {
                  mirvikAudio.unlockFromGesture();
                  playHosilaStep(idx);
                }}
                title={s.titleUz}
                className={`h-2 rounded-full transition-all cursor-pointer ${
                  idx === stepIdx && boardSpec.scenario === 'radar'
                    ? 'w-5 bg-[#38BDF8]'
                    : 'w-2 bg-white/25 hover:bg-white/50'
                }`}
              />
            ))}
          </div>

          {/* Instant 20-line JSON Preset Switcher (Desktop & Tablet) */}
          <div className="hidden md:flex items-center gap-1 overflow-x-auto">
            {INSTANT_JSON_MATH_PRESETS.map((preset) => (
              <button
                key={preset.id}
                type="button"
                onClick={() => {
                  mirvikAudio.unlockFromGesture();
                  setBoardSpec(preset.spec);
                  setSpeechDisplay(preset.introDisplay);
                  setTurnStage('SPEAKING');
                  void mirvikAudio.speakMirvikTurn({
                    speechTts: preset.introTts,
                    ttsMood: 'friendly',
                    muted: mutedRef.current,
                    onDone: () => setTurnStage('LISTENING'),
                  });
                }}
                className={`px-2.5 py-0.5 rounded-full text-[11px] font-medium border transition-colors cursor-pointer ${
                  boardSpec.id === preset.spec.id
                    ? 'bg-[#2563EB] border-[#3B82F6] text-white'
                    : 'bg-white/5 border-white/10 text-[#94A3B8] hover:text-white'
                }`}
              >
                {preset.labelUz}
              </button>
            ))}
          </div>
        </div>

        {/* Right Controls: AI JSON Topic + Patience Gauge + Cost Receipt + Mute */}
        <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setNewTopicOpen((v) => !v)}
            className="h-7 px-2.5 rounded-full bg-[#1E293B] hover:bg-[#334155] border border-white/10 text-[11px] font-semibold text-[#BAE6FD] inline-flex items-center gap-1 cursor-pointer"
          >
            <Sparkles className="w-3 h-3 text-[#38BDF8]" />
            <span className="hidden sm:inline">Yangi mavzu</span>
          </button>

          {/* Patience Meter ("Sabr shkalasi") */}
          <div
            title={`Mirvik sabr shkalasi: ${sessionState.patience}% | Ketma-ket to‘g‘ri: ${sessionState.streakCorrect}`}
            className="flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-white/5 border border-white/10"
          >
            <Flame
              className={`w-3.5 h-3.5 ${
                sessionState.patience < 40 ? 'text-rose-400 animate-pulse' : 'text-amber-400'
              }`}
            />
            <div className="w-10 sm:w-14 h-1.5 rounded-full bg-white/10 overflow-hidden">
              <div
                className={`h-full transition-all duration-300 ${patienceColor}`}
                style={{ width: `${sessionState.patience}%` }}
              />
            </div>
            <span className="text-[10.5px] font-mono text-[#CBD5E1]">
              {sessionState.patience}%
            </span>
          </div>

          {/* Exact Token & Cost Receipt */}
          <div className="relative">
            <button
              type="button"
              onClick={() => setShowReceipt((v) => !v)}
              className="h-7 px-2 rounded-full bg-white/5 hover:bg-white/10 border border-white/10 text-[10.5px] font-mono text-emerald-300 inline-flex items-center gap-1 cursor-pointer"
            >
              <Coins className="w-3 h-3 text-amber-400" />
              <span>{formatCostUsd(tokenUsage.cost_usd)}</span>
            </button>
            {showReceipt && (
              <div className="absolute right-0 top-9 w-64 bg-[#0F172A] border border-white/15 rounded-2xl p-3 shadow-2xl z-40 text-[11px]">
                <div className="font-bold text-white mb-1.5 flex items-center justify-between">
                  <span>Mirvik Xarajat Cheki</span>
                  <span className="text-[10px] text-[#38BDF8]">{lastModel}</span>
                </div>
                <div className="space-y-1 text-[#CBD5E1] font-mono">
                  <div className="flex justify-between">
                    <span>Kesh dars & reaksiya:</span>
                    <span className="text-emerald-400">$0.0000 (0 so‘m)</span>
                  </div>
                  <div className="flex justify-between">
                    <span>Jonli AI tokenlar:</span>
                    <span>{formatTokenCount(tokenUsage.total_tokens)} tok</span>
                  </div>
                  <div className="flex justify-between pt-1 border-t border-white/10 font-bold text-white">
                    <span>Jami:</span>
                    <span className="text-emerald-400">
                      {formatCostUsd(tokenUsage.cost_usd)} ({formatCostUzsApprox(tokenUsage.cost_usd)})
                    </span>
                  </div>
                </div>
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={() => {
              const next = !muted;
              setMuted(next);
              if (next) mirvikAudio.stop();
            }}
            className="w-7 h-7 rounded-full bg-white/5 hover:bg-white/10 flex items-center justify-center text-[#CBD5E1] cursor-pointer"
            aria-label="Ovoz"
          >
            {muted ? <VolumeX className="w-3.5 h-3.5 text-rose-400" /> : <Volume2 className="w-3.5 h-3.5" />}
          </button>
        </div>
      </header>

      {/* Instant 20-Line AI JSON Topic Generator Bar */}
      {newTopicOpen && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const q = newTopicQuery.trim();
            if (!q) return;
            setNewTopicOpen(false);
            setNewTopicQuery('');
            mirvikAudio.unlockFromGesture();
            void sendOrchestratorTurn({ mode: 'new_topic', studentText: q });
          }}
          className="px-3 py-2 bg-[#0F172A] border-b border-white/10 flex items-center gap-2 z-20"
        >
          <input
            type="text"
            value={newTopicQuery}
            onChange={(e) => setNewTopicQuery(e.target.value)}
            placeholder="Istalgan matematik funksiya yoki mavzuni yozing (masalan: Kub funksiya, Logarifm, Kosinus)..."
            className="flex-1 h-8 px-3 rounded-full bg-[#1E293B] border border-white/15 text-xs text-white placeholder:text-[#64748B] focus:outline-none focus:border-[#38BDF8]"
          />
          <button
            type="submit"
            className="h-8 px-3.5 rounded-full bg-[#2563EB] hover:bg-[#1D4ED8] text-xs font-semibold text-white cursor-pointer"
          >
            JSON Doska Ochish
          </button>
        </form>
      )}

      {/* MAIN ZERO-SCROLL SPLIT WORKSPACE:
          Mobile (<1024px): flex-col -> Top 58% MathBoard, Bottom 42% Mirvik
          Desktop (>=1024px): flex-row-reverse -> Left 36% Mirvik, Right 64% MathBoard */}
      <div className="flex-1 min-h-0 flex flex-col lg:flex-row-reverse overflow-hidden">
        {/* Interactive 60 FPS Mafs MathBoard (58% height on mobile, 64% width on desktop) */}
        <section className="flex-[58] lg:flex-[64] min-h-0 min-w-0 relative border-b lg:border-b-0 lg:border-l border-white/10">
          <MathBoard
            spec={boardSpec}
            disabled={turnStage === 'THINKING'}
            onUserActivity={markUserActivity}
            onBoardAction={handleBoardAction}
          />
        </section>

        {/* Mirvik Character + Speech + 4-State Turn Manager Panel (42% height on mobile, 36% width on desktop) */}
        <section className="flex-[42] lg:flex-[36] min-h-0 min-w-0 bg-gradient-to-b from-[#0B1222] to-[#070B14] px-3.5 py-2.5 sm:p-4 flex flex-col justify-between gap-2 overflow-hidden">
          {/* Top Row: Animated Mirvik Mascot + Turn State Badge */}
          <div className="flex items-start gap-3 min-h-0">
            <div className="flex flex-col items-center gap-1 shrink-0">
              <MirvikMascot
                mood={mirvikMood}
                speaking={isSpeakingAudio}
                mouthIntensity={mouthIntensity}
                lookAt={isDesktop ? [0.7, 0.05] : [0, 0.65]}
                pointTo={effectivePointTo}
                reaction={mirvikReaction}
                size={isDesktop ? 76 : 58}
                onClick={() => {
                  mirvikAudio.unlockFromGesture();
                  if (turnStage === 'IDLE_START') {
                    playHosilaStep(0);
                  } else if (turnStage === 'SPEAKING' || turnStage === 'REACTING') {
                    handleInterruptToListen();
                  }
                }}
              />
              <span
                className={`px-2 py-0.5 rounded-full text-[9.5px] font-bold uppercase tracking-wider ${
                  turnStage === 'SPEAKING' || turnStage === 'REACTING'
                    ? 'bg-[#2563EB]/25 text-[#93C5FD] border border-[#3B82F6]/40'
                    : turnStage === 'THINKING'
                      ? 'bg-amber-500/20 text-amber-300 border border-amber-400/40'
                      : vadActive
                        ? 'bg-rose-500/25 text-rose-300 border border-rose-400/50 animate-pulse'
                        : 'bg-emerald-500/20 text-emerald-300 border border-emerald-400/30'
                }`}
              >
                {turnStage === 'IDLE_START'
                  ? 'Tayyor'
                  : turnStage === 'SPEAKING' || turnStage === 'REACTING'
                    ? 'Gapiryapti'
                    : turnStage === 'THINKING'
                      ? 'O‘ylayapti'
                      : vadActive
                        ? 'Eshityapti'
                        : 'Navbat sizda'}
              </span>
            </div>

            {/* Live Speech Bubble */}
            <div className="flex-1 min-w-0 max-h-full overflow-y-auto bg-white/[0.05] border border-white/10 rounded-2xl rounded-tl-sm px-3.5 py-2.5">
              {studentTranscript && (
                <div className="mb-1.5 text-[11px] text-[#93C5FD] font-medium truncate">
                  🎤 Siz: “{studentTranscript}”
                </div>
              )}
              {turnStage === 'THINKING' ? (
                <div className="flex items-center gap-2 text-xs text-[#93C5FD] py-1">
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Mirvik javob tayyorlayapti...</span>
                </div>
              ) : (
                <p className="m-0 text-[12.5px] sm:text-[13.5px] leading-snug text-[#F1F5F9]">
                  {renderSpeechWithInlineMath(speechDisplay)}
                </p>
              )}
            </div>
          </div>

          {/* Quick Replies / Step Controls */}
          <div className="flex items-center gap-1.5 overflow-x-auto py-0.5 no-scrollbar">
            {turnStage === 'IDLE_START' ? (
              <button
                type="button"
                onClick={() => {
                  mirvikAudio.unlockFromGesture();
                  playHosilaStep(0);
                }}
                className="w-full h-10 rounded-2xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white font-bold text-[13px] inline-flex items-center justify-center gap-2 shadow-[0_8px_24px_rgba(37,99,235,0.4)] cursor-pointer transition-transform active:scale-98"
              >
                <Play className="w-4 h-4 fill-current" />
                <span>Mirvik bilan 5 daqiqalik darsni boshlash!</span>
              </button>
            ) : turnStage === 'SPEAKING' || turnStage === 'REACTING' ? (
              <button
                type="button"
                onClick={handleInterruptToListen}
                className="w-full h-9 rounded-full bg-white/10 hover:bg-white/15 border border-white/15 text-xs font-semibold text-white inline-flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Hand className="w-3.5 h-3.5 text-[#FACC15]" />
                <span>To‘xta / Savolim bor</span>
              </button>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => void sendOrchestratorTurn({ confused: true })}
                  className="shrink-0 px-3 py-1.5 rounded-full bg-amber-500/20 hover:bg-amber-500/30 border border-amber-400/40 text-amber-200 text-[11.5px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                >
                  <HelpCircle className="w-3.5 h-3.5" />
                  <span>Tushunmadim</span>
                </button>
                {quickReplies.map((qr) => (
                  <button
                    key={qr}
                    type="button"
                    onClick={() => handleQuickReply(qr)}
                    className="shrink-0 px-3 py-1.5 rounded-full bg-white/[0.07] hover:bg-white/[0.14] border border-white/10 text-[#E2E8F0] text-[11.5px] font-medium cursor-pointer"
                  >
                    {qr}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => playHosilaStep(stepIdx)}
                  title="Qayta eshitish"
                  className="shrink-0 w-7 h-7 rounded-full bg-white/5 hover:bg-white/10 flex items-center justify-center text-[#94A3B8] cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                </button>
              </>
            )}
          </div>

          {/* Turn-Taking Voice Mic (VAD) + Text Input Bar (Strictly disabled during SPEAKING!) */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const t = textInput.trim();
              if (!t || turnStage === 'THINKING') return;
              setTextInput('');
              mirvikAudio.unlockFromGesture();
              void sendOrchestratorTurn({ studentText: t });
            }}
            className="flex items-center gap-2"
          >
            <button
              type="button"
              disabled={turnStage === 'THINKING'}
              onClick={() => void handleToggleVadMic()}
              className={`h-10 px-3.5 rounded-full font-bold text-xs inline-flex items-center gap-1.5 shrink-0 transition-all cursor-pointer ${
                vadActive
                  ? 'bg-rose-600 text-white shadow-[0_0_20px_rgba(225,29,72,0.5)]'
                  : turnStage === 'SPEAKING' || turnStage === 'REACTING'
                    ? 'bg-white/5 text-[#64748B] border border-white/10'
                    : 'bg-[#2563EB] hover:bg-[#1D4ED8] text-white shadow-sm'
              }`}
            >
              {vadActive ? (
                <>
                  <Square className="w-3.5 h-3.5 fill-current" />
                  <span>Tinglayapman ({Math.min(99, Math.round(micRms * 400))}%)</span>
                </>
              ) : (
                <>
                  <Mic className="w-4 h-4" />
                  <span>Gapir</span>
                </>
              )}
            </button>

            <input
              type="text"
              value={textInput}
              onChange={(e) => setTextInput(e.target.value)}
              disabled={turnStage === 'SPEAKING' || turnStage === 'REACTING' || turnStage === 'THINKING' || vadActive}
              placeholder={
                turnStage === 'SPEAKING' || turnStage === 'REACTING'
                  ? 'Mirvik gapiryapti (mikrofon exo bo‘lmasligi uchun o‘chiq)...'
                  : vadActive
                    ? 'Gapiring — 0.9s jim qolsangiz o‘zi yuboradi...'
                    : 'Mirvikka javob yoki savol yozing...'
              }
              className="flex-1 min-w-0 h-10 px-3.5 rounded-full bg-white/[0.06] border border-white/12 text-xs text-white placeholder:text-[#64748B] focus:outline-none focus:border-[#38BDF8] disabled:opacity-55"
            />

            <button
              type="submit"
              disabled={!textInput.trim() || turnStage === 'THINKING' || vadActive}
              className="w-10 h-10 rounded-full bg-[#38BDF8] hover:bg-[#0EA5E9] disabled:bg-white/10 disabled:text-[#64748B] text-[#060A12] flex items-center justify-center shrink-0 cursor-pointer transition-colors"
              aria-label="Yuborish"
            >
              <Send className="w-4 h-4" />
            </button>
          </form>
        </section>
      </div>
    </div>
  );
};
