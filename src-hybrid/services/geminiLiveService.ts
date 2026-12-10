import type { MirvoBundleManifest } from '../mirvo-runtime/protocol';
import type { MirvikMood } from '../types/board';

export type GeminiLiveConnectionState =
  | 'disconnected'
  | 'connecting'
  | 'connected'
  | 'error';

export interface GeminiLiveCallbacks {
  onStateChange?: (state: GeminiLiveConnectionState, errorUz?: string) => void;
  onSpeakingChange?: (isSpeaking: boolean, mouthLevel: number) => void;
  onMicStateChange?: (isMicMuted: boolean) => void;
  onUserTranscript?: (text: string, isFinal: boolean) => void;
  onMirvikTranscript?: (text: string, isFinal: boolean) => void;
  onRequestTopicBoard?: (topic: string, mood?: MirvikMood) => void;
}

export interface VisualLiveSessionConfig {
  manifest: MirvoBundleManifest;
  personaLabelUz: string;
  analogySummaryUz: string;
  alreadyPlayedBeats: Array<{ stepId: string; sayUz: string }>;
  onToolCommand: (
    toolName: string,
    args: Record<string, unknown>
  ) => Promise<Record<string, unknown>> | Record<string, unknown>;
}

const CONSTRAINED_WS_BASE =
  'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1alpha.GenerativeService.BidiGenerateContentConstrained';

const COLLOQUIAL_UZBEK_LIVE_PROMPT = `Sen MIRVIK — tirik insondek samimiy, jaydari va sodda O‘ZBEK tilida gaplashadigan jonli ustozsan!

ENG QAT'IY MULOQOT QOIDALARI:
1. KITOBIY / BADIIY / AI REKLAMA TILI QAT'IYAN TAQIQLANADI!
   Hech qachon "hech o‘ylab ko‘rganmisiz", "ko‘zni qamashtirgudek", "buning siri oddiy", "keling birgalikda kashf etamiz", "ajoyib savol" kabi sun’iy jumlalarni ISHLATMA!
2. Xuddi yonma-yon o‘tirgan yaqin ustoz-aka kabi ODDIY JONLI OG‘ZAKI O‘ZBEK TILIDA gapir:
   Masalan: "Qara, oddiy batareya bilan lampochkani uladik deylik. Kuchlanishni oshirsam chiroqqa nima bo‘ladi deb o‘ylaysan?"
3. MA’RUZA O‘QIMA! Har safar MAKSIMUM 1–2 ta qisqa gap ayt va darhol o‘quvchidan qisqa fikr/javob so‘rab suhbatga tort!
4. O‘quvchi gapni bo‘lsa yoki savol bersa, darhol moslashib tabiiy suhbatni davom ettir.`;

function buildVisualRecallToolsAndPrompt(cfg: VisualLiveSessionConfig) {
  const m = cfg.manifest;
  const stepEnum = m.steps.map((s) => s.id);
  const elEnum = Object.keys(m.elements);
  const safeSlotEnum = Object.entries(m.slots)
    .filter(([, sp]) => sp.analogySafe)
    .map(([k]) => k);

  const paramProps: Record<string, unknown> = {};
  for (const [pk, spec] of Object.entries(m.params)) {
    paramProps[pk] = {
      type: 'NUMBER',
      description: `${spec.labelUz} (${spec.min}..${spec.max} ${spec.unit})`,
    };
  }

  const tools = [
    {
      functionDeclarations: [
        {
          name: 'visual_recall',
          description:
            'Phase 3 Recall: Jump the already-loaded visual board to the relevant checkpoint stepId, highlight key elements, and optionally set parameters to demonstrate an example.',
          parameters: {
            type: 'OBJECT',
            properties: {
              stepId: {
                type: 'STRING',
                enum: stepEnum,
                description: 'Target checkpoint stepId on the existing visual board.',
              },
              highlightIds: {
                type: 'ARRAY',
                items: { type: 'STRING', enum: elEnum },
                description: '1 to 3 element IDs to spotlight while explaining.',
              },
              ...paramProps,
            },
            required: ['stepId'],
          },
        },
        {
          name: 'visual_set_params',
          description: 'Adjust numeric simulation parameters live on the existing visual board.',
          parameters: {
            type: 'OBJECT',
            properties: paramProps,
          },
        },
        {
          name: 'visual_set_labels',
          description:
            'Update a persona analogy caption slot on the visual board when introducing a fresh metaphor.',
          parameters: {
            type: 'OBJECT',
            properties: {
              slotKey: {
                type: 'STRING',
                enum: safeSlotEnum,
                description: 'Analogy-safe caption slot key.',
              },
              captionUz: {
                type: 'STRING',
                description: 'Short Uzbek analogy caption (max 36 chars).',
              },
            },
            required: ['slotKey', 'captionUz'],
          },
        },
      ],
    },
  ];

  const stepsCompact = m.steps
    .map((s) => `- ${s.id}: ${s.titleUz} (${s.intent}) | focus=[${s.focus.join(',')}]`)
    .join('\n');

  const priorBeatsCompact = cfg.alreadyPlayedBeats
    .map((b, i) => `${i + 1}) [${b.stepId}]: "${b.sayUz}"`)
    .join('\n');

  const systemText = `${COLLOQUIAL_UZBEK_LIVE_PROMPT}

HOZIRGI DARS KONTEKSTI (2 va 3-FAZA — JONLI SAVOL-JAVOB VA SAHNA QAYTARISH):
- Mavzu: «${m.titleUz}» (tayyor interaktiv doska ochiq turibdi, qayta generatsiya QILINMAYDI!).
- Foydalanuvchi sohasi / personasi: «${cfg.personaLabelUz}» (${cfg.analogySummaryUz}).
- Mavjud doska qadamlari (stepId):
${stepsCompact}
- Element IDlar: ${elEnum.join(', ')}.
- 1-fazada aytib bo‘lingan gaplar (ularni so‘zma-so‘z QAYTARMA, yangi so‘z va yangi hayotiy o‘xshatish ishlat!):
${priorBeatsCompact}

3-FAZA QAT'IY QOIDASI:
1. Foydalanuvchi biror qismni tushunmaganini aytsa yoki "nega/qanday" deb so‘rasa, DARHOL \`visual_recall\` toolini chaqirib doskani o‘sha \`stepId\` va \`highlightIds\` ga o‘tkaz!
2. So‘ngra 1–2 ta qisqa, jaydari o‘zbekcha gapda AYNAN «${cfg.personaLabelUz}» hayotidan YANGI misol bilan tushuntir yoki pastdagi ochiq slayderni o‘zi surib ko‘rishga chorla!`;

  return { tools, systemText };
}

function arrayBufferToBase64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function base64ToInt16Array(b64: string): Int16Array {
  const bin = atob(b64);
  const len = bin.length - (bin.length % 2);
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  return new Int16Array(bytes.buffer);
}

function downsampleTo16kInt16(input: Float32Array, inputRate: number): Int16Array {
  if (inputRate === 16000) {
    const out = new Int16Array(input.length);
    for (let i = 0; i < input.length; i++) {
      const s = Math.max(-1, Math.min(1, input[i]));
      out[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
    }
    return out;
  }

  const ratio = inputRate / 16000;
  const outLength = Math.floor(input.length / ratio);
  const out = new Int16Array(outLength);
  let offsetResult = 0;
  let offsetBuffer = 0;

  while (offsetResult < outLength) {
    const nextOffsetBuffer = Math.round((offsetResult + 1) * ratio);
    let accum = 0;
    let count = 0;
    for (let i = offsetBuffer; i < nextOffsetBuffer && i < input.length; i++) {
      accum += input[i];
      count += 1;
    }
    const sample = count > 0 ? Math.max(-1, Math.min(1, accum / count)) : 0;
    out[offsetResult] = sample < 0 ? sample * 0x8000 : sample * 0x7fff;
    offsetResult += 1;
    offsetBuffer = nextOffsetBuffer;
  }
  return out;
}

/**
 * Real-Time Full-Duplex `Gemini 4 Live` (`models/gemini-4-live`) Session Manager:
 * - Connects via short-lived Ephemeral Token (`/api/live-token`) directly over WebSocket;
 * - Streams 16kHz microphone audio continuously for hands-free human conversation;
 * - Plays 24kHz PCM voice chunks gaplessly with < 1s latency + instant Barge-In interruption!
 */
class GeminiFourLiveController {
  private ws: WebSocket | null = null;
  private callbacks: GeminiLiveCallbacks = {};
  private extraSubscribers = new Set<GeminiLiveCallbacks>();
  private activeVisualSession: VisualLiveSessionConfig | null = null;
  private state: GeminiLiveConnectionState = 'disconnected';

  // Playback WebAudio graph (24 kHz PCM16)
  private playCtx: AudioContext | null = null;
  private playGain: GainNode | null = null;
  private analyser: AnalyserNode | null = null;
  private scheduledSources = new Set<AudioBufferSourceNode>();
  private nextPlayTime = 0;
  private levelRafId: number | null = null;

  // Mic capture graph (downsampled to 16 kHz PCM16)
  private micStream: MediaStream | null = null;
  private micCtx: AudioContext | null = null;
  private micSource: MediaStreamAudioSourceNode | null = null;
  private micProcessor: ScriptProcessorNode | null = null;
  private micMuted = false;
  private speakerMuted = false;

  // Live transcripts accumulator per turn
  private userTurnTranscript = '';
  private modelTurnTranscript = '';
  private lastBoardTriggeredTopic = '';
  private prewarmedAuth: { token: string; model: string; expiresAt: number } | null = null;
  private prewarmPromise: Promise<void> | null = null;

  setCallbacks(cb: GeminiLiveCallbacks) {
    this.callbacks = cb;
  }

  subscribe(cb: GeminiLiveCallbacks): () => void {
    this.extraSubscribers.add(cb);
    return () => {
      this.extraSubscribers.delete(cb);
    };
  }

  private emitSpeaking(speaking: boolean, level: number) {
    this.callbacks.onSpeakingChange?.(speaking, level);
    for (const sub of this.extraSubscribers) {
      sub.onSpeakingChange?.(speaking, level);
    }
  }

  private emitUserTranscript(text: string, isFinal: boolean) {
    this.callbacks.onUserTranscript?.(text, isFinal);
    for (const sub of this.extraSubscribers) {
      sub.onUserTranscript?.(text, isFinal);
    }
  }

  private emitMirvikTranscript(text: string, isFinal: boolean) {
    this.callbacks.onMirvikTranscript?.(text, isFinal);
    for (const sub of this.extraSubscribers) {
      sub.onMirvikTranscript?.(text, isFinal);
    }
  }

  getState(): GeminiLiveConnectionState {
    return this.state;
  }

  isMicMuted(): boolean {
    return this.micMuted;
  }

  private setState(next: GeminiLiveConnectionState, errUz?: string) {
    this.state = next;
    this.callbacks.onStateChange?.(next, errUz);
    for (const sub of this.extraSubscribers) {
      sub.onStateChange?.(next, errUz);
    }
  }

  private ensurePlaybackContext(): AudioContext {
    if (!this.playCtx) {
      const Ctx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.playCtx = new Ctx({ sampleRate: 24000 });
      this.analyser = this.playCtx.createAnalyser();
      this.analyser.fftSize = 256;
      this.analyser.smoothingTimeConstant = 0.55;
      this.playGain = this.playCtx.createGain();
      this.playGain.gain.value = this.speakerMuted ? 0 : 1.0;
      this.playGain.connect(this.analyser);
      this.analyser.connect(this.playCtx.destination);
    }
    if (this.playCtx.state === 'suspended') {
      void this.playCtx.resume().catch(() => {});
    }
    return this.playCtx;
  }

  private startMouthLevelLoop() {
    if (this.levelRafId !== null) return;
    const samples = new Uint8Array(128);

    const tick = () => {
      if (this.scheduledSources.size === 0 || !this.analyser) {
        this.levelRafId = null;
        this.emitSpeaking(false, 0);
        return;
      }

      this.analyser.getByteTimeDomainData(samples);
      let sumSq = 0;
      for (let i = 0; i < samples.length; i++) {
        const norm = (samples[i] - 128) / 128;
        sumSq += norm * norm;
      }
      const rms = Math.sqrt(sumSq / samples.length);
      const level = rms > 0.008 ? Math.min(1, rms * 4.8) : 0.1;
      this.emitSpeaking(true, level);
      this.levelRafId = requestAnimationFrame(tick);
    };

    this.levelRafId = requestAnimationFrame(tick);
  }

  /**
   * Instant 0ms Barge-In: flushes all queued/playing PCM chunks when student interrupts!
   */
  interruptPlayback() {
    for (const src of this.scheduledSources) {
      try {
        src.onended = null;
        src.stop();
      } catch {
        // ignore
      }
    }
    this.scheduledSources.clear();
    if (this.playCtx) {
      this.nextPlayTime = this.playCtx.currentTime;
    }
    if (this.levelRafId !== null) {
      cancelAnimationFrame(this.levelRafId);
      this.levelRafId = null;
    }
    this.emitSpeaking(false, 0);
  }

  private enqueuePcm24kBase64(b64: string) {
    const pcm16 = base64ToInt16Array(b64);
    if (pcm16.length === 0) return;

    const ctx = this.ensurePlaybackContext();
    if (!this.playGain) return;

    const float32 = new Float32Array(pcm16.length);
    for (let i = 0; i < pcm16.length; i++) {
      float32[i] = pcm16[i] / 32768;
    }

    const audioBuf = ctx.createBuffer(1, float32.length, 24000);
    audioBuf.copyToChannel(float32, 0);

    const src = ctx.createBufferSource();
    src.buffer = audioBuf;
    src.connect(this.playGain);

    const now = ctx.currentTime;
    if (this.nextPlayTime < now + 0.015) {
      this.nextPlayTime = now + 0.025;
    }

    this.scheduledSources.add(src);
    src.onended = () => {
      this.scheduledSources.delete(src);
      if (this.scheduledSources.size === 0) {
        this.emitSpeaking(false, 0);
      }
    };

    src.start(this.nextPlayTime);
    this.nextPlayTime += audioBuf.duration;
    this.startMouthLevelLoop();
  }

  private async startMicrophoneCapture(): Promise<void> {
    if (!navigator.mediaDevices?.getUserMedia) return;
    try {
      this.micStream = await navigator.mediaDevices.getUserMedia({
        audio: {
          channelCount: 1,
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });

      const Ctx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.micCtx = new Ctx();
      if (this.micCtx.state === 'suspended') {
        await this.micCtx.resume();
      }

      this.micSource = this.micCtx.createMediaStreamSource(this.micStream);
      this.micProcessor = this.micCtx.createScriptProcessor(2048, 1, 1);
      const inputRate = this.micCtx.sampleRate;

      this.micProcessor.onaudioprocess = (ev) => {
        if (this.micMuted || !this.ws || this.ws.readyState !== WebSocket.OPEN) return;
        const chan = ev.inputBuffer.getChannelData(0);
        const pcm16 = downsampleTo16kInt16(chan, inputRate);
        const b64 = arrayBufferToBase64(pcm16.buffer as ArrayBuffer);
        this.ws.send(
          JSON.stringify({
            realtimeInput: {
              audio: {
                mimeType: 'audio/pcm;rate=16000',
                data: b64,
              },
            },
          })
        );
      };

      this.micSource.connect(this.micProcessor);
      // Connect through a zero-gain sink so ScriptProcessor ticks without mic echo
      const silentGain = this.micCtx.createGain();
      silentGain.gain.value = 0;
      this.micProcessor.connect(silentGain);
      silentGain.connect(this.micCtx.destination);
    } catch {
      // Even if user denies mic permission, Live WebSocket still works with text -> instant 0.9s voice!
    }
  }

  private stopMicrophoneCapture() {
    if (this.micProcessor) {
      this.micProcessor.onaudioprocess = null;
      try {
        this.micProcessor.disconnect();
      } catch {
        // ignore
      }
      this.micProcessor = null;
    }
    if (this.micSource) {
      try {
        this.micSource.disconnect();
      } catch {
        // ignore
      }
      this.micSource = null;
    }
    if (this.micStream) {
      this.micStream.getTracks().forEach((t) => t.stop());
      this.micStream = null;
    }
    if (this.micCtx) {
      void this.micCtx.close().catch(() => {});
      this.micCtx = null;
    }
  }

  toggleMicMute(): boolean {
    this.micMuted = !this.micMuted;
    this.callbacks.onMicStateChange?.(this.micMuted);
    return this.micMuted;
  }

  setSpeakerMuted(muted: boolean) {
    this.speakerMuted = muted;
    if (this.playGain) {
      this.playGain.gain.value = muted ? 0 : 1.0;
    }
    if (muted) {
      this.interruptPlayback();
    }
  }

  /**
   * Called ~10s before Phase 1 micro-lesson finishes so Phase 2 Live Q&A opens with zero token-mint latency!
   */
  prewarmToken(): Promise<void> {
    if (this.prewarmedAuth && Date.now() < this.prewarmedAuth.expiresAt) {
      return Promise.resolve();
    }
    if (this.prewarmPromise) return this.prewarmPromise;

    this.prewarmPromise = (async () => {
      try {
        const resp = await fetch('/api/chat', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ mode: 'live_token' }),
        });
        const data = (await resp.json()) as { ok?: boolean; token?: string; model?: string };
        if (resp.ok && data.ok && data.token) {
          this.prewarmedAuth = {
            token: data.token,
            model: data.model || 'models/gemini-4-live',
            expiresAt: Date.now() + 8 * 60 * 1000,
          };
        }
      } catch {
        // silent prewarm best-effort
      } finally {
        this.prewarmPromise = null;
      }
    })();

    return this.prewarmPromise;
  }

  async connect(
    initialGreetingTopic?: string,
    visualSession?: VisualLiveSessionConfig
  ): Promise<boolean> {
    if (this.state === 'connecting' || this.state === 'connected') {
      if (visualSession) {
        // Reconnect cleanly so new visual tool declarations are bound in setup
        this.disconnect();
      } else {
        return true;
      }
    }

    this.activeVisualSession = visualSession || null;
    this.ensurePlaybackContext();
    this.setState('connecting');
    this.micMuted = false;
    this.callbacks.onMicStateChange?.(false);

    let token = '';
    let model = 'models/gemini-4-live';
    if (this.prewarmedAuth && Date.now() < this.prewarmedAuth.expiresAt) {
      token = this.prewarmedAuth.token;
      model = this.prewarmedAuth.model;
      this.prewarmedAuth = null;
    } else {
      try {
        const resp = await fetch('/api/chat', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ mode: 'live_token' }),
        });
        const data = (await resp.json()) as {
          ok?: boolean;
          token?: string;
          model?: string;
          studentMessage?: string;
        };
        if (!resp.ok || !data.ok || !data.token) {
          this.setState(
            'error',
            data?.studentMessage || 'Gemini 4 Live tokenini olishda xatolik yuz berdi.'
          );
          return false;
        }
        token = data.token;
        if (data.model) model = data.model;
      } catch {
        this.setState('error', 'Internet uzildi — Gemini 4 Live serveriga ulanib bo‘lmadi.');
        return false;
      }
    }

    const wsUrl = `${CONSTRAINED_WS_BASE}?access_token=${encodeURIComponent(token)}`;

    return new Promise<boolean>((resolve) => {
      let settled = false;
      const ws = new WebSocket(wsUrl);
      this.ws = ws;

      ws.onopen = () => {
        const visualSetup = this.activeVisualSession
          ? buildVisualRecallToolsAndPrompt(this.activeVisualSession)
          : null;

        ws.send(
          JSON.stringify({
            setup: {
              model,
              generationConfig: {
                responseModalities: ['AUDIO'],
                speechConfig: {
                  voiceConfig: {
                    prebuiltVoiceConfig: { voiceName: 'Puck' },
                  },
                },
              },
              inputAudioTranscription: {},
              outputAudioTranscription: {},
              ...(visualSetup ? { tools: visualSetup.tools } : {}),
              systemInstruction: {
                parts: [
                  {
                    text: visualSetup ? visualSetup.systemText : COLLOQUIAL_UZBEK_LIVE_PROMPT,
                  },
                ],
              },
            },
          })
        );
      };

      ws.onmessage = async (ev) => {
        try {
          const raw =
            typeof ev.data === 'string'
              ? ev.data
              : new TextDecoder().decode(await (ev.data as Blob).arrayBuffer());
          const msg = JSON.parse(raw) as Record<string, unknown>;

          if (msg.setupComplete !== undefined) {
            this.setState('connected');
            void this.startMicrophoneCapture();
            if (!settled) {
              settled = true;
              resolve(true);
            }

            // Warm human greeting or Phase 2 Q&A opener!
            const firstPrompt = this.activeVisualSession
              ? `1-fazadagi qisqa dars tugadi va mikrofon ochildi! O‘quvchiga (${this.activeVisualSession.personaLabelUz}) 1 ta juda qisqa, samimiy o‘zbekcha gap bilan: "Qaysi joyi mavhum qoldi, bemalol so‘rayver — o‘sha sahnani ochib boshqacha tushuntirib beraman!" deb ayt!`
              : initialGreetingTopic
                ? `O‘quvchi hozir «${initialGreetingTopic}» mavzusini tanladi — doskada simulyatsiya chizilyapti. Darhol 1-2 gapda juda samimiy, jaydari o‘zbek tilida qisqa tushuntirib suhbatga tort!`
                : 'O‘quvchi jonli ovozli darsga ulandi! 1 ta juda qisqa, samimiy o‘zbekcha gap bilan salomlashib bugun nimani birga ko‘rib chiqishni so‘ra!';
            this.sendTextTurn(firstPrompt, true);
            return;
          }

          // Phase 3 Live Tool-Call Handler (`visual_recall`, `visual_set_params`, `visual_set_labels`)
          const tc = msg.toolCall as
            | {
                functionCalls?: Array<{
                  id?: string;
                  name?: string;
                  args?: Record<string, unknown>;
                }>;
              }
            | undefined;
          if (tc?.functionCalls && tc.functionCalls.length > 0 && this.activeVisualSession) {
            const functionResponses = await Promise.all(
              tc.functionCalls.map(async (fc) => {
                const toolName = String(fc.name || '');
                const args = fc.args && typeof fc.args === 'object' ? fc.args : {};
                let resultPayload: Record<string, unknown> = { ok: true };
                try {
                  resultPayload = await this.activeVisualSession!.onToolCommand(toolName, args);
                } catch (e) {
                  resultPayload = {
                    ok: false,
                    error: e instanceof Error ? e.message : String(e),
                  };
                }
                return {
                  id: fc.id,
                  name: toolName,
                  response: resultPayload,
                };
              })
            );

            if (this.ws && this.ws.readyState === WebSocket.OPEN) {
              this.ws.send(JSON.stringify({ toolResponse: { functionResponses } }));
            }
            return;
          }

          const sc = msg.serverContent as
            | {
                interrupted?: boolean;
                turnComplete?: boolean;
                inputTranscription?: { text?: string };
                outputTranscription?: { text?: string };
                modelTurn?: {
                  parts?: Array<{
                    text?: string;
                    thought?: boolean;
                    inlineData?: { mimeType?: string; data?: string };
                  }>;
                };
              }
            | undefined;

          if (!sc) return;

          if (sc.interrupted) {
            this.interruptPlayback();
          }

          if (sc.inputTranscription?.text) {
            this.userTurnTranscript += sc.inputTranscription.text;
            this.emitUserTranscript(this.userTurnTranscript.trim(), false);
          }

          if (sc.outputTranscription?.text) {
            this.modelTurnTranscript += sc.outputTranscription.text;
            this.emitMirvikTranscript(this.modelTurnTranscript.trim(), false);
          }

          if (sc.modelTurn?.parts) {
            for (const part of sc.modelTurn.parts) {
              if (part.inlineData?.data) {
                this.enqueuePcm24kBase64(part.inlineData.data);
              }
            }
          }

          if (sc.turnComplete) {
            const finalUser = this.userTurnTranscript.trim();
            const finalModel = this.modelTurnTranscript.trim();
            if (finalUser) {
              this.emitUserTranscript(finalUser, true);
              if (!this.activeVisualSession) {
                this.maybeAutoOpenBoardFromSpeech(finalUser);
              }
            }
            if (finalModel) {
              this.emitMirvikTranscript(finalModel, true);
            }
            this.userTurnTranscript = '';
            this.modelTurnTranscript = '';
          }
        } catch {
          // ignore non-JSON frame
        }
      };

      ws.onerror = () => {
        if (!settled) {
          settled = true;
          resolve(false);
        }
        this.disconnect('Gemini 4 Live WebSocket ulanishida xato yuz berdi.');
      };

      ws.onclose = (ev) => {
        if (!settled) {
          settled = true;
          resolve(false);
        }
        if (this.state !== 'disconnected') {
          this.disconnect(ev.code === 1000 ? undefined : 'Jonli ovozli aloqa yakunlandi.');
        }
      };
    });
  }

  /**
   * Detects when the learner verbally asks to draw/simulate a new topic on the board during a Live call.
   */
  private maybeAutoOpenBoardFromSpeech(spokenText: string) {
    const clean = spokenText.trim();
    if (clean.length < 8) return;
    const asksForVisual =
      /doska|chiz|ko['‘ʻ]?rsat|simulyat|misol|qonun|teorema|poyezd|quvur|hovuz|zanjir|tenglama|funksiya|grafik/i.test(
        clean
      );
    if (asksForVisual && clean.toLowerCase() !== this.lastBoardTriggeredTopic) {
      this.lastBoardTriggeredTopic = clean.toLowerCase();
      this.callbacks.onRequestTopicBoard?.(clean, 'eureka');
    }
  }

  /**
   * Sends a text message over the active `gemini-4-live` WebSocket so Mirvik responds in < 1s real-time voice!
   */
  sendTextTurn(text: string, isSystemCue = false) {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN || !text.trim()) return;
    this.interruptPlayback();
    if (!isSystemCue) {
      this.lastBoardTriggeredTopic = text.trim().toLowerCase();
    }
    this.ws.send(
      JSON.stringify({
        clientContent: {
          turns: [{ role: 'user', parts: [{ text: text.trim() }] }],
          turnComplete: true,
        },
      })
    );
  }

  /**
   * Silently updates Mirvik with the student's live slider/simulation values (`turnComplete: false`)
   * so Mirvik sees what's on the board without interrupting!
   */
  sendBoardTelemetryContext(topic: string, payload: Record<string, unknown>) {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    this.ws.send(
      JSON.stringify({
        clientContent: {
          turns: [
            {
              role: 'user',
              parts: [
                {
                  text: `[Doska holati yangilandi — «${topic}»: ${JSON.stringify(payload)}]`,
                },
              ],
            },
          ],
          turnComplete: false,
        },
      })
    );
  }

  disconnect(errorUz?: string) {
    this.interruptPlayback();
    this.stopMicrophoneCapture();
    if (this.ws) {
      const ref = this.ws;
      this.ws = null;
      ref.onclose = null;
      ref.onerror = null;
      ref.onmessage = null;
      try {
        ref.close();
      } catch {
        // ignore
      }
    }
    this.activeVisualSession = null;
    this.userTurnTranscript = '';
    this.modelTurnTranscript = '';
    this.setState(errorUz ? 'error' : 'disconnected', errorUz);
  }
}

export const geminiLiveController = new GeminiFourLiveController();
