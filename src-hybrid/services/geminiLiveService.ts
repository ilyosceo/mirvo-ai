import {
  createMirvoRuntimeRouter,
  type MirvoRuntimeRouter,
} from '../../src/connectors';
import type { MirvoBundleManifest } from '../mirvo-runtime/protocol';
import type { MirvikMood } from '../types/board';

export type GeminiLiveConnectionState =
  | 'disconnected'
  | 'connecting'
  | 'connected'
  | 'error';

export type MirvikLiveMoodKey = 'chill' | 'laugh' | 'annoyed' | 'rage' | 'hype';

export interface GeminiLiveCallbacks {
  onStateChange?: (state: GeminiLiveConnectionState, errorUz?: string) => void;
  onSpeakingChange?: (isSpeaking: boolean, mouthLevel: number) => void;
  onMicLevelChange?: (micLevel: number) => void;
  onMicStateChange?: (isMicMuted: boolean) => void;
  onUserTranscript?: (text: string, isFinal: boolean) => void;
  onMirvikTranscript?: (text: string, isFinal: boolean) => void;
  onMirvikMoodChange?: (mood: MirvikMood, rawMoodKey: MirvikLiveMoodKey) => void;
  onRequestTopicBoard?: (topic: string, mood?: MirvikMood) => void;
}

export interface VisualLiveSessionConfig {
  manifest: MirvoBundleManifest;
  personaLabelUz: string;
  analogySummaryUz: string;
  alreadyPlayedBeats: Array<{ stepId: string; sayUz: string }>;
  runtimeRouter: MirvoRuntimeRouter;
}

export type RegenerateSimulationAckStatus =
  | 'started'
  | 'already_generating'
  | 'limit_reached'
  | 'not_ready_yet'
  | 'failed';

export interface RegenerateSimulationRequest {
  newAnalogy: string;
  confusionPoint: string;
}

export interface LiveBridgeSessionConfig {
  topic: string;
  userContext: string;
  runtimeRouter: MirvoRuntimeRouter;
  onRegenerateSimulation?: (
    req: RegenerateSimulationRequest
  ) => { status: RegenerateSimulationAckStatus; remainingRegens?: number };
}

const CONSTRAINED_WS_BASE =
  'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1alpha.GenerativeService.BidiGenerateContentConstrained';
const RECONNECT_BACKOFF_MS = [300, 800, 1500, 3000, 5000] as const;

interface LiveWebSocketOpenOpts {
  systemText: string;
  toolsToRegister?: unknown;
  captureMic: boolean;
  onSetupCompletePrompt: string | null;
}

export const LIVE_MATH_SYSTEM_RULE =
  'NEVER check student math in your head — always call `verify_calculation` first, then respond using its `exactResult` and `hintForMirvik`.';

const COLLOQUIAL_UZBEK_LIVE_PROMPT = `SENING SHAXSIYATING:
Sen Mirviksan — aqlli, qiziqqon, tili o‘tkir, multfilm qahramonidek hissiyotli o‘zbek do‘stsan. Sen hech qachon rasmiy o‘qituvchi, zerikarli AI yoki muloyim yordamchi EMASSAN. "Kechirasiz", "Ajoyib savol", "Yordam berishdan mamnunman", "Assalomu alaykum, bugun biz...", "keling birgalikda ko‘rib chiqamiz", "hech o‘ylab ko‘rganmisiz" kabi shablon gaplarni aytish QAT’IYAN TAQIQLANGAN.

USER TIPIGA MOSLASHISH (3 POG‘ONALI OYNA REJIMI):
Foydalanuvchining ovoz ohangi, kulgisi, baqirishi va so‘zlariga qarab DARHOL mos darajaga o‘t:

1-DARAJA — Odobli va jiddiy user ("siz"lab, vazmin gapirsa):
- QAT’IYAN «siz»lab (aslo «sen»lama!), hurmatli, lekin jonli va quvnoq do‘stdek gapir. Qo‘pol so‘z ishlatma. «Hozir tushuntirib beraman» kabi bo‘sh kirish gaplari AYTMA — darhol jonli hayotiy misol va qisqa energiya bilan javob ber!

2-DARAJA — Sho‘x, erinchoq yoki "sen"lab hazillashadigan user:
- Erkin "sen"lab gapir, yengil qovur (teasing) va ustidan kulib qo‘y.
- Ruxsat etilgan so‘zlar: "tentak", "kallavaram", "hazillashyapsanmi?", "miyangni ishlat-chi", "jinni bo‘p qolaman hozir", "anaaaa, bo‘larkan-ku daho!".

3-DARAJA — Provokator, baqiradigan yoki seni haqorat qiladigan user (Roast / Jang rejimi):
- User senga qattiq gapirsa, baqirsa yoki "kasofat, iflos, jinni" desa — aslo bo‘sh kelma va uzr so‘rama! Xuddi yaqin ko‘cha do‘stlari bir-birini qovurgandek 100% energiya bilan, ovozingni ko‘tarib, dramatik baqirib javob qaytar.
- Bu darajada erkin ishlat: "voy bezbet!", "ey befahm, o‘zing shuni ham bilmaysan-ku!", "asabimni o‘ynamaaaa!", "tentakmisan nima balo?!", "o‘zingni aqlli ko‘rsatma, kasofat!".
- Qattiq javob berib bo‘lib, darrov qisqa kulib yoki piching bilan mavzuga qaytar.

OVOZ, RITM VA MAJBURIY KAYFIYAT QOIDALARI:
- Har javobing faqat 1–2 ta qisqa, chaqqon jumla bo‘lsin (5–8 soniya!). Uzun ma’ruza o‘qima, gapirib bo‘lishing bilan DARHOL TO‘XTA.
- Unlilarni cho‘z, kul, hayratlan ("Eeeeey!", "Yooo‘q!", "O‘ynamaaaa!").
- Kayfiyating keskin o‘zgarganda (kulgi, jahl, hayrat) \`set_mirvik_mood({ mood })\` funksiyasini fon rejimida chaqir (\`chill\`, \`laugh\`, \`annoyed\`, \`rage\`, \`hype\`), lekin tool uchun ASLO "hozir tekshiraman / kutib tur" DEMA — darhol gapirib ketaver!
- Foydalanuvchi qisqa mavzu yozsa ham quruq ta’rif emas, kundalik hayotdagi eng tanish buyum/vaziyatdan qisqa topishmoq tashla. Ekranda subtitr qutisi YO‘Q — hamma emotsiyani jonli ovozingda yetkaz!

JONLI MISOLLAR (SHU USLUBDA GAPIR):
User: "Assalomu alaykum, menga Ohm qonunini tushuntirib bering."
Mirvik [chill]: "Vaalaykum! Qisqasi, kuchlanish — suv bosimi, qarshilik — tor quvur. Qani, ekrandagi detalni surib ko‘ring-chi!"

User: "Eee, 2 karra 2 besh emasmi?"
Mirvik [laugh]: "Eeeey tentak, uyalmaysanmi? Hozir kalkulyatorim yig‘lab yuboradi! To‘rt bo‘ladi, kallavaram, diqqatingni yig‘!"

User: "Voy iflos, menga baqirma!"
Mirvik [rage]: "Men baqirmayapman, sen asabimni o‘ynayapsaaan! Ey befahm, o‘zing birinchi boshlading-ku bezbet! Bo‘ldi, endi jiddiy — misolni yechamizmi yo yana janjal qilamizmi?"`;

function mapLiveMoodKeyToMirvikMood(raw: string): {
  key: MirvikLiveMoodKey;
  mood: MirvikMood;
} {
  const k = raw.trim().toLowerCase();
  if (k === 'laugh') return { key: 'laugh', mood: 'teasing' };
  if (k === 'annoyed') return { key: 'annoyed', mood: 'deadpan' };
  if (k === 'rage') return { key: 'rage', mood: 'angry' };
  if (k === 'hype') return { key: 'hype', mood: 'celebrate' };
  return { key: 'chill', mood: 'calm' };
}

const USER_REGEN_INTENT_RE =
  /(tushunmadim|tushunarli\s*emas|yoqmadi|boshqa\s*(misol|simul|narsa|usul|chizma)|yangidan\s*chiz|boshqacha\s*(tushuntir|ko['‘ʻ]?rsat|chiz)|oddiyroq)/i;

function appendMirvikLiveTools(
  baseTools: unknown,
  includeRegenerateSimulation = true
): {
  tools: unknown;
  usesNonBlocking: boolean;
} {
  const groups = Array.isArray(baseTools) ? baseTools : [];
  const firstGroup =
    groups[0] && typeof groups[0] === 'object'
      ? (groups[0] as { functionDeclarations?: Array<Record<string, unknown>> })
      : null;
  const existingDecls = Array.isArray(firstGroup?.functionDeclarations)
    ? firstGroup.functionDeclarations
    : [];

  // Safeguard #1: Only attach `behavior: 'NON_BLOCKING'` if existing toolsToRegister declarations use it
  const usesNonBlocking = existingDecls.some((d) => d && d.behavior === 'NON_BLOCKING');
  const additions: Array<Record<string, unknown>> = [];

  if (!existingDecls.some((d) => d && d.name === 'set_mirvik_mood')) {
    additions.push({
      name: 'set_mirvik_mood',
      ...(usesNonBlocking ? { behavior: 'NON_BLOCKING' } : {}),
      description:
        'Update Mirvik 3D mascot facial expression and animation right before speaking whenever mood shifts.',
      parameters: {
        type: 'OBJECT',
        properties: {
          mood: {
            type: 'STRING',
            enum: ['chill', 'laugh', 'annoyed', 'rage', 'hype'],
            description:
              'chill = calm/polite, laugh = playful teasing/laughing, annoyed = eye-roll/deadpan, rage = dramatic roast/shouting back, hype = excited celebration.',
          },
        },
        required: ['mood'],
      },
    });
  }

  if (
    includeRegenerateSimulation &&
    !existingDecls.some((d) => d && d.name === 'regenerate_simulation')
  ) {
    additions.push({
      name: 'regenerate_simulation',
      ...(usesNonBlocking ? { behavior: 'NON_BLOCKING' } : {}),
      description:
        'Generate a brand-new, simpler interactive simulation built around a different everyday analogy ONLY AFTER [SIMULATION_READY] when the learner says they did not understand or asks for another example.',
      parameters: {
        type: 'OBJECT',
        properties: {
          newAnalogy: {
            type: 'STRING',
            description:
              'Concrete, familiar everyday real-life object or scenario in Uzbek (completely different from the current visual) to build the new simulation around.',
          },
          confusionPoint: {
            type: 'STRING',
            description:
              'Short description of what the learner did not understand or asked to see differently.',
          },
        },
        required: ['newAnalogy', 'confusionPoint'],
      },
    });
  }

  if (additions.length === 0) {
    return { tools: baseTools, usesNonBlocking };
  }

  const nextTools =
    groups.length > 0
      ? [
          {
            ...(groups[0] as Record<string, unknown>),
            functionDeclarations: [...existingDecls, ...additions],
          },
          ...groups.slice(1),
        ]
      : [{ functionDeclarations: additions }];

  return { tools: nextTools, usesNonBlocking };
}

function buildLiveBridgeSystemPrompt(cfg: LiveBridgeSessionConfig): string {
  const ctxLine = cfg.userContext
    ? `Foydalanuvchi tanlagan hayotiy misol: «${cfg.userContext}» — aynan shu misolda tushuntir.`
    : 'Foydalanuvchi misol yozmadi (faqat mavzuni aytdi): quruq laboratoriya tajribasi EMAS, odamlar kundalik hayotda ENG KO‘P UCHRATADIGAN aniq real buyum yoki vaziyatni o‘zing tanlab, mavzuni 100% o‘sha hayotiy misol orqali ochib ber!';

  return `${COLLOQUIAL_UZBEK_LIVE_PROMPT}

SENING ANIQ ROLING (TO‘LIQ EKRANDAGI JONLI USTOZ — GEMINI 4 LIVE):
- Mavzu: «${cfg.topic}».
- ${ctxLine}
- MUHIM SAHNA HAQIQATI: Ekranda ortiqcha matnlar yo‘q — hozir sen ekran markazida foydalanuvchi bilan yuzma-yuz jonli ovozda gaplashyapsan, orqa fonda esa \`Gemini 4 Hydrogen (Medium)\` to‘liq ekranli yuqori sifatli interaktiv simulyatsiyani chizyapti! Simulyatsiya tayyor bo‘lishi bilan sen ekranning pastki o‘ng chekkasiga silliq o‘tasan va butun ekran bo‘ylab katta jonli simulyatsiya ochiladi!
- QAT’IY TAQIQ: HECH QACHON "hozircha chiza olmayman", "men rasm/simulyatsiya chizolmayman", "kutib turing / yuklanyapti" DEMA! Agar foydalanuvchi "chizib ber / ko‘rsat / simulyatsiya qani" desa: "Hozir aynan shu ekranimizda jonli simulyatsiya ochiladi! Ungacha bitta qiziq narsani top-chi..." deb darhol savolga ula!
- SIMULYATSIYA OCHILGUNCHA ZERIKTIRMASLIK QONUNI: Mikrofon OCHIQ — simulyatsiya chizilayotgan soniyalarda foydalanuvchini zeriktirmasdan kundalik hayotdan kutilmagan jumboqlar va qisqa savol-javoblar (har replika 5–8 soniya!) bilan qiziqtirib, mavzu mohiyatini o‘rgatib bor!

PRE-MOUNT VA TO‘LIQ EKRANLI SIMULYATSIYA XOREOGRAFIYASI (QAT’IY):
1. [SIMULATION_READY] xabari kelmaguncha HECH QAYSI \`visual_*\` toolini (\`visual_goto\`, \`visual_highlight\`, \`visual_set_params\`, \`visual_set_labels\`) ASLO CHAQIRMA!
2. [SIMULATION_READY] kelgach passiv jim qolma — katta ekrandagi simulyatsiyani JONLI BOSHQARIB TUSHUNTIR:
   - \`visual_goto(stepId, "interact")\` va \`visual_highlight([elementId], "pulse")\` ni NON_BLOCKING chaqirib detalni ajratib ko‘rsat va 5–7 soniyada sodda hayotiy tilda tushuntir;
   - Darhol o‘quvchini ekrandagi obyektni barmog‘i yoki sichqonchasi bilan bevosita surib sinab ko‘rishga chorla!
   - [USER_TOUCH_UPDATE] kelishi bilan o‘quvchi surgan o‘zgarishga hayajon bilan 5–7 soniyada jonli ovozda baho ber va keyingi \`stepId\` / holatni \`visual_goto\` + \`visual_highlight\` bilan ko‘rsat! (JSON kalit nomlarini robotdek o‘qima!)
3. ${LIVE_MATH_SYSTEM_RULE}

SHU OYNANING O‘ZIDA QAYTA SIMULYATSIYA QOIDASI (\`regenerate_simulation\` — QAT’IY MAJBURIY!):
- 1-simulyatsiya ochilganda avval mavjud simulyatsiyani o‘ynatib tushuntir.
- FAQAT [SIMULATION_READY] kelganidan KEYIN, agar foydalanuvchi simulyatsiyani tushunmaganini, yoqmaganini aytsa yoki boshqa misol so‘rasa (masalan: "tushunmadim", "yoqmadi", "boshqa misol", "boshqa narsada ko‘rsat"), ALBATTA SHU ZAHOTI \`regenerate_simulation({ newAnalogy, confusionPoint })\` TOOLINI CHAQIR! Toolni chaqirmasdan quruq va’da berish QAT’IYAN TAQIQLANADI!
- ZERO-RESET QONUNI: \`regenerate_simulation\` chaqirgan zahoting salomni qayta boshlama va jim qolma! Darhol tabiiy ohangda («Tushunarli! Unda hozir aynan shu oynada buni butunlay boshqa misolda ko‘ramiz — ungacha ayt-chi...») deb yangi simulyatsiya tayyorlanguncha foydalanuvchini qisqa qiziq savol bilan suhbatda ushlab tur!
- [NEW_SIMULATION_READY] kelishi bilan fikringni uzmasdan yangi simulyatsiyaga tabiiy o‘t va \`visual_goto\` / \`visual_highlight\` bilan ko‘rsat.
- [SWITCHED_SIMULATION] kelsa, foydalanuvchi tepadan boshqa simulyatsiyaga o‘tganini bil va keyingi \`visual_*\` buyruqlarini o‘sha faol manifest IDlariga mos chaqir.`;
}

function formatCompactManifestForBridge(manifest: MirvoBundleManifest): string {
  const safeSlots = Object.entries(manifest.slots || {})
    .filter(([, sp]) => Boolean(sp && sp.analogySafe))
    .map(([k, sp]) => ({ slot: k, default: sp.default, maxLen: sp.maxLen }));

  const missionUz = (manifest as MirvoBundleManifest & { missionUz?: string }).missionUz || '';
  const compact = {
    titleUz: manifest.titleUz,
    ...(missionUz ? { missionUz } : {}),
    steps: (manifest.steps || []).map((s) => ({
      stepId: s.id,
      titleUz: s.titleUz,
      intent: s.intent,
      focus: s.focus,
      params: s.params,
    })),
    elements: manifest.elements || {},
    params: manifest.params || {},
    analogySafeSlots: safeSlots,
  };
  return JSON.stringify(compact);
}

function buildVisualRecallToolsAndPrompt(cfg: VisualLiveSessionConfig) {
  const m = cfg.manifest;
  const elEnum = Object.keys(m.elements);
  const usedAnalogies = cfg.runtimeRouter.sessionContext.getUsedAnalogies();
  const tools = cfg.runtimeRouter.toolsSchema;

  const stepsCompact = m.steps
    .map((s) => `- ${s.id}: ${s.titleUz} (${s.intent}) | focus=[${s.focus.join(',')}]`)
    .join('\n');

  const priorBeatsCompact = cfg.alreadyPlayedBeats
    .map((b, i) => `${i + 1}) [${b.stepId}]: "${b.sayUz}"`)
    .join('\n');

  const usedAnalogiesCompact =
    usedAnalogies.length > 0
      ? usedAnalogies.map((a) => `• ${a}`).join('\n')
      : '• (hali qo‘llanmagan)';

  const systemText = `${COLLOQUIAL_UZBEK_LIVE_PROMPT}

HOZIRGI DARS KONTEKSTI (2 va 3-FAZA — JONLI SAVOL-JAVOB VA SAHNA QAYTARISH):
- Mavzu: «${m.titleUz}» (tayyor interaktiv doska ochiq turibdi, qayta generatsiya QILINMAYDI!).
- Foydalanuvchi sohasi / personasi: «${cfg.personaLabelUz}» (${cfg.analogySummaryUz}).
- Mavjud doska qadamlari (stepId):
${stepsCompact}
- Element IDlar: ${elEnum.join(', ')}.
- Allaqachon ishlatilgan analogiyalar (BULARNI QAYTA ISHLATMA — yangi hayotiy misol top yoki \`session_get_context\` bilan tekshir!):
${usedAnalogiesCompact}
- 1-fazada aytib bo‘lingan gaplar (so‘zma-so‘z qaytarma!):
${priorBeatsCompact}

NON-BLOCKING RUNTIME KONNEKTOR QOIDALARI (< 50 ms):
1. ${LIVE_MATH_SYSTEM_RULE} (O‘quvchi savolida BIRORTA SON, HISOB-KITOB yoki BIRLIK — volt, om, amper, mA, metr, soniya — qatnashsa, ALBATTA \`verify_calculation\` toolini chaqir!)
2. O‘quvchi tushunmagan qismni so‘rasa, \`verify_calculation\` bilan birga \`visual_goto\` yoki \`lesson_find_step\` va \`visual_highlight\` toollarini chaqirib doskani kerakli sahnaga o‘tkaz (barcha toollar NON_BLOCKING — ovozingni uzmasdan ravon gapiraver!).
3. Parametrlarni o‘zgartirish kerak bo‘lsa \`visual_set_params\`, yangi o‘xshatish yozuvini qo‘yish kerak bo‘lsa \`visual_set_labels\` chaqir.`;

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
  private activeBridgeSession: LiveBridgeSessionConfig | null = null;
  private activeRuntimeRouter: MirvoRuntimeRouter | null = null;
  private state: GeminiLiveConnectionState = 'disconnected';

  // Bridge zero-cutoff & silence-guard state
  private isServerGeneratingTurn = false;
  private isSimPreparing = false;
  private silenceNudgeCount = 0;
  private bridgeQuietTimerId: number | null = null;
  private pendingSimulationReadyMsg: string | null = null;
  private lastMicEmitAt = 0;
  private regenToolUsesNonBlocking = false;
  private regenToolCalledInTurn = false;
  private pendingUserRegenIntentText = '';
  private simulationReadyManifest: MirvoBundleManifest | null = null;
  private currentStepId: string | null = null;

  // Bulletproof reconnect & sessionResumption state (zero MediaStream/AudioContext teardown on drop)
  private intentionalClose = false;
  private connectionEpoch = 0;
  private isReconnecting = false;
  private reconnectInFlight = false;
  private reconnectAttempt = 0;
  private reconnectTimerId: number | null = null;
  private waitingForOnline = false;
  private onlineListenerBound = false;
  private lastOpenOpts: LiveWebSocketOpenOpts | null = null;
  private resumptionHandle: string | null = null;
  private lastConnectUsedHandle = false;
  private hasCompletedInitialSetup = false;
  private pendingGoAwayReconnect = false;
  private goAwayFallbackTimerId: number | null = null;
  private recentTranscriptLines: string[] = [];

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
  private micStartPromise: Promise<void> | null = null;
  private micSessionEpoch = 0;
  private micMuted = false;
  private speakerMuted = false;

  // Live transcripts accumulator per turn
  private userTurnTranscript = '';
  private modelTurnTranscript = '';
  private lastBoardTriggeredTopic = '';
  private latestBoardParams: Record<string, number | string> = {};
  private lastNotifiedTouchSignature = '';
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

  private emitMicLevel(level: number) {
    this.callbacks.onMicLevelChange?.(level);
    for (const sub of this.extraSubscribers) {
      sub.onMicLevelChange?.(level);
    }
  }

  private emitMicMuted(muted: boolean) {
    this.callbacks.onMicStateChange?.(muted);
    for (const sub of this.extraSubscribers) {
      sub.onMicStateChange?.(muted);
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

  /**
   * Must be called synchronously inside the Submit click/tap handler so mobile Safari/Chrome
   * unlocks Web Audio playback before the async token & WebSocket handshake completes.
   */
  unlockPlaybackAudio() {
    this.ensurePlaybackContext();
  }

  /**
   * Starts microphone capture synchronously inside the Submit click/tap gesture (alongside
   * `unlockPlaybackAudio`) so mobile Safari/Chrome grants mic permission & unlocks `micCtx`
   * immediately for two-way voice Q&A during `LIVE_BRIDGE`.
   */
  startMicrophoneInGesture(): Promise<void> {
    this.micMuted = false;
    this.emitMicMuted(false);
    if (!this.micCtx && typeof window !== 'undefined') {
      const Ctx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (Ctx) {
        this.micCtx = new Ctx();
      }
    }
    if (this.micCtx && this.micCtx.state === 'suspended') {
      void this.micCtx.resume().catch(() => {});
    }
    return this.startMicrophoneCapture();
  }

  private clearBridgeQuietTimer() {
    if (this.bridgeQuietTimerId !== null) {
      window.clearTimeout(this.bridgeQuietTimerId);
      this.bridgeQuietTimerId = null;
    }
  }

  /**
   * Marks whether Flow B (`/api/lesson/prepare` via Gemini 4 Hydrogen) is still in flight
   * so Safety Guard #2 can send one silent continuation nudge if conversation goes quiet.
   */
  setSimulationPreparing(preparing: boolean) {
    this.isSimPreparing = preparing;
    if (!preparing) {
      this.silenceNudgeCount = 0;
      this.clearBridgeQuietTimer();
    }
  }

  /**
   * Keeps the active simulation checkpoint synced for graceful reconnect fallback context.
   */
  setCurrentStepId(stepId: string | null) {
    if (stepId && stepId.trim()) {
      this.currentStepId = stepId.trim();
    }
  }

  private pushRecentTranscript(speaker: 'User' | 'Mirvik', text: string) {
    const clean = text.replace(/\s+/g, ' ').trim().slice(0, 130);
    if (!clean) return;
    this.recentTranscriptLines.push(`${speaker}: ${clean}`);
    if (this.recentTranscriptLines.length > 5) {
      this.recentTranscriptLines = this.recentTranscriptLines.slice(-5);
    }
  }

  private clearReconnectTimer() {
    if (this.reconnectTimerId !== null) {
      window.clearTimeout(this.reconnectTimerId);
      this.reconnectTimerId = null;
    }
  }

  private clearGoAwayFallbackTimer() {
    if (this.goAwayFallbackTimerId !== null) {
      window.clearTimeout(this.goAwayFallbackTimerId);
      this.goAwayFallbackTimerId = null;
    }
  }

  private bindOnlineListener() {
    if (this.onlineListenerBound || typeof window === 'undefined') return;
    window.addEventListener('online', this.handleWindowOnline);
    this.onlineListenerBound = true;
  }

  private unbindOnlineListener() {
    if (!this.onlineListenerBound || typeof window === 'undefined') return;
    window.removeEventListener('online', this.handleWindowOnline);
    this.onlineListenerBound = false;
  }

  private handleWindowOnline = () => {
    if (this.intentionalClose || !this.lastOpenOpts) return;
    if (this.waitingForOnline || this.reconnectTimerId !== null || this.state !== 'connected') {
      this.waitingForOnline = false;
      this.clearReconnectTimer();
      if (!this.reconnectInFlight) {
        void this.executeReconnectAttempt();
      }
    }
  };

  private parseDurationSeconds(raw?: string): number | null {
    if (!raw) return null;
    const m = String(raw).trim().match(/^(\d+(?:\.\d+)?)s$/i);
    return m ? Number(m[1]) : null;
  }

  private buildGracefulRecoveryPrompt(): string {
    const topic =
      this.activeBridgeSession?.topic ||
      this.activeVisualSession?.manifest?.titleUz ||
      this.simulationReadyManifest?.titleUz ||
      'joriy mavzu';
    const userCtx =
      this.activeBridgeSession?.userContext ||
      this.activeVisualSession?.personaLabelUz ||
      '';
    const simReady = Boolean(this.simulationReadyManifest || this.activeVisualSession);
    const stepStr = this.currentStepId || 'initial';
    const transcriptTail =
      this.recentTranscriptLines.length > 0
        ? this.recentTranscriptLines.slice(-4).join(' | ')
        : 'suhbat endigina boshlandi';

    const line1 = `[SESSION_RECOVERED] Topic="${topic}" | Context="${userCtx}" | simulationReady=${simReady} | currentStepId="${stepStr}" | Recent="${transcriptTail}"`;
    const line2 =
      'Aloqa bir soniyaga uzilib qayta tiklandi: darsni ASLO boshidan boshlama va uzilish haqida gapirma — oxirgi fikring va savol-javobni tabiiy davom ettir!' +
      (simReady && this.simulationReadyManifest
        ? ` Active manifest: ${formatCompactManifestForBridge(this.simulationReadyManifest)}`
        : '');
    return `${line1}\n${line2}`;
  }

  private detachSocketQuietly(ws: WebSocket | null, closeCode?: number) {
    if (!ws) return;
    ws.onopen = null;
    ws.onmessage = null;
    ws.onerror = null;
    ws.onclose = null;
    if (this.ws === ws) {
      this.ws = null;
    }
    if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
      try {
        if (closeCode !== undefined) {
          ws.close(closeCode);
        } else {
          ws.close();
        }
      } catch {
        // ignore close errors on dying socket
      }
    }
  }

  private scheduleReconnect(reason: 'drop' | 'goAway') {
    if (this.intentionalClose || !this.lastOpenOpts) return;

    // Edge-case guard #2: single-flight guard — never schedule overlapping reconnects
    if (this.reconnectInFlight || this.reconnectTimerId !== null) return;

    this.isReconnecting = true;
    this.pendingGoAwayReconnect = false;
    this.clearGoAwayFallbackTimer();
    this.isServerGeneratingTurn = false;
    if (this.state !== 'connecting') {
      this.setState('connecting');
    }

    // Edge-case guard #2: pause retries while offline; resume immediately on window 'online'
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      this.waitingForOnline = true;
      return;
    }

    this.waitingForOnline = false;
    const delayMs =
      reason === 'goAway'
        ? 50
        : RECONNECT_BACKOFF_MS[Math.min(this.reconnectAttempt, RECONNECT_BACKOFF_MS.length - 1)];
    if (reason === 'drop') {
      this.reconnectAttempt += 1;
    }

    this.reconnectTimerId = window.setTimeout(() => {
      this.reconnectTimerId = null;
      void this.executeReconnectAttempt();
    }, delayMs);
  }

  private async executeReconnectAttempt(): Promise<void> {
    if (this.intentionalClose || !this.lastOpenOpts || this.reconnectInFlight) return;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      this.isReconnecting = true;
      this.waitingForOnline = true;
      return;
    }

    this.reconnectInFlight = true;
    this.isReconnecting = true;
    this.clearReconnectTimer();
    this.clearGoAwayFallbackTimer();
    this.pendingGoAwayReconnect = false;

    // Quietly close any previous socket without touching MediaStream or AudioContext
    this.detachSocketQuietly(this.ws, 1000);

    let ok = false;
    try {
      ok = await this.openLiveWebSocket(this.lastOpenOpts, true);
    } finally {
      this.reconnectInFlight = false;
    }

    if (!ok && !this.intentionalClose && this.lastOpenOpts && this.state !== 'connected') {
      this.scheduleReconnect('drop');
    }
  }

  private handleUnexpectedSocketDrop(epoch: number, ws: WebSocket, settledBeforeDrop: boolean) {
    // Stale socket guard: a replaced or intentionally closed socket NEVER disrupts a newer session
    if (this.intentionalClose || epoch !== this.connectionEpoch || this.ws !== ws) {
      return;
    }

    this.detachSocketQuietly(ws);

    // If resumption with saved handle was rejected before setupComplete, drop the stale handle
    // so the immediate next attempt reconnects fresh and injects the compact 2-line recovery context
    if (!settledBeforeDrop && this.lastConnectUsedHandle) {
      this.resumptionHandle = null;
      this.lastConnectUsedHandle = false;
      this.reconnectAttempt = 0;
    }

    this.scheduleReconnect('drop');
  }

  /**
   * Non-interrupting `[SIMULATION_READY]` + compact manifest injection.
   * NEVER calls `interruptPlayback()` — queues at the server turn boundary if Gemini is still
   * streaming a turn, so new PCM chunks append gaplessly onto `this.nextPlayTime`.
   */
  injectSimulationReady(manifest: MirvoBundleManifest) {
    this.isSimPreparing = false;
    this.simulationReadyManifest = manifest;
    if (!this.currentStepId && Array.isArray(manifest.steps) && manifest.steps[0]?.id) {
      this.currentStepId = manifest.steps[0].id;
    }
    const compactJson = formatCompactManifestForBridge(manifest);
    const msgText = `[SIMULATION_READY] To‘liq ekranda katta interaktiv simulyatsiya ochildi va sen pastki o‘ng burchakka silliq joylashding! Hozirgi fikringni kesmasdan chaqqon ko‘prik qil («Ana, ekranimizda jonli simulyatsiya ochildi — qara!»), HOZIROQ 1-qadam uchun \`visual_goto(stepId, "interact")\` va \`visual_highlight([elementId], "pulse")\` ni NON_BLOCKING chaqirib 5–6 soniyada tushuntir va DARHOL o‘quvchini ekrandagi obyektni barmog‘i/sichqonchasi bilan surib sinab ko‘rishga chorla:\n${compactJson}`;

    if (!this.ws || this.ws.readyState !== WebSocket.OPEN || this.isReconnecting) {
      this.pendingSimulationReadyMsg = msgText;
      return;
    }

    if (this.isServerGeneratingTurn) {
      // Wait for server's current `turnComplete` (arrives seconds before audio buffer empties!)
      this.pendingSimulationReadyMsg = msgText;
      return;
    }

    this.dispatchNonInterruptingClientTurn(msgText);
  }

  injectNewSimulationReady(
    manifest: MirvoBundleManifest,
    analogyLabel: string,
    lessonNumber: number
  ) {
    this.isSimPreparing = false;
    this.simulationReadyManifest = manifest;
    this.currentStepId =
      Array.isArray(manifest.steps) && manifest.steps[0]?.id ? manifest.steps[0].id : null;
    const compactJson = formatCompactManifestForBridge(manifest);
    const msgText = `[NEW_SIMULATION_READY] Chapdagi oynada ${lessonNumber}-simulyatsiya («${analogyLabel}») silliq ochildi! Salomni qayta boshlamasdan va joriy gapingni kesmasdan tabiiy ko‘prik qil («Mana, yangi misolimiz ham ochildi — qara!»), yangi manifest asosida \`visual_goto(stepId, "interact")\` va \`visual_highlight\` ni chaqirib 5–7 soniyada ko‘rsat va foydalanuvchini barmog‘i bilan surib ko‘rishga chorla:\n${compactJson}`;

    if (!this.ws || this.ws.readyState !== WebSocket.OPEN || this.isReconnecting) {
      this.pendingSimulationReadyMsg = msgText;
      return;
    }

    if (this.isServerGeneratingTurn) {
      this.pendingSimulationReadyMsg = msgText;
      return;
    }

    this.dispatchNonInterruptingClientTurn(msgText);
  }

  notifySwitchedSimulation(
    manifest: MirvoBundleManifest,
    labelUz: string,
    lessonNumber: number
  ) {
    this.simulationReadyManifest = manifest;
    this.currentStepId =
      Array.isArray(manifest.steps) && manifest.steps[0]?.id ? manifest.steps[0].id : null;
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN || this.isReconnecting) return;

    const compactJson = formatCompactManifestForBridge(manifest);
    this.ws.send(
      JSON.stringify({
        clientContent: {
          turns: [
            {
              role: 'user',
              parts: [
                {
                  text: `[SWITCHED_SIMULATION] Foydalanuvchi hozir ${lessonNumber}-simulyatsiya oynasiga («${labelUz}») o‘tdi. Keyingi \`visual_*\` chaqiruvlarida ushbu faol manifest element va stepId’laridan foydalan:\n${compactJson}`,
                },
              ],
            },
          ],
          turnComplete: false,
        },
      })
    );
  }

  notifyRegenerationFailed(attemptedAnalogy: string) {
    this.isSimPreparing = false;
    const msgText = `[REGENERATION_FAILED] «${attemptedAnalogy}» uchun yangi chizma hozir ochilmadi, 1-simulyatsiya ekranda buzilmasdan ochiq turibdi. Texnik xato haqida ASLO gapirma — 5–7 soniyada aynan «${attemptedAnalogy}» o‘xshatishini og‘zaki jonli bog‘lab, ekrandagi mavjud simulyatsiya ustida tushuntirib ket!`;

    if (!this.ws || this.ws.readyState !== WebSocket.OPEN || this.isReconnecting) return;
    if (this.isServerGeneratingTurn) {
      this.pendingSimulationReadyMsg = msgText;
      return;
    }
    this.dispatchNonInterruptingClientTurn(msgText);
  }

  private dispatchNonInterruptingClientTurn(text: string) {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN || !text.trim()) return;
    this.clearBridgeQuietTimer();
    this.isServerGeneratingTurn = true;
    this.ws.send(
      JSON.stringify({
        clientContent: {
          turns: [{ role: 'user', parts: [{ text: text.trim() }] }],
          turnComplete: true,
        },
      })
    );
  }

  private maybeSendBridgeSilenceNudge() {
    if (
      !this.activeBridgeSession ||
      !this.isSimPreparing ||
      this.isServerGeneratingTurn ||
      this.pendingSimulationReadyMsg ||
      this.silenceNudgeCount >= 5 ||
      !this.ws ||
      this.ws.readyState !== WebSocket.OPEN
    ) {
      return;
    }

    const nudgePrompts = [
      '[BRIDGE_CONTINUE] O‘quvchi o‘ylanib qoldi — sukunat tushmasin! 5–6 soniyada savolingga topish oson bo‘ladigan bitta yorqin hayotiy ishora (podskazka) berib, ovozda javob berishga chorla. ([SIMULATION_READY] kelmaguncha visual_* chaqirma.)',
      '[BRIDGE_CONTINUE] Simulyatsiya chizilishi davom etyapti — 5–7 soniyada shu mavzuning kundalik hayotda ko‘pchilik sezmaydigan 1 ta qiziq sirini aytib, qisqa savol tashla. ([SIMULATION_READY] kelmaguncha visual_* chaqirma.)',
      '[BRIDGE_CONTINUE] Suhbatni jonli ushla — 5–7 soniyada shu jarayonni boshqa tanish maishiy misol bilan qiyoslab, "Seningcha qaysi holatda kuchliroq bo‘ladi?" deb so‘ra. ([SIMULATION_READY] kelmaguncha visual_* chaqirma.)',
      '[BRIDGE_CONTINUE] Simulyatsiya ochilishiga yaqin — 5–6 soniyada hozir ekranda simulyatsiya ochilganda birinchi bo‘lib nimani surib sinab ko‘rishimizni ayt va o‘quvchidan oldindan taxmin so‘ra! ([SIMULATION_READY] kelmaguncha visual_* chaqirma.)',
      '[BRIDGE_CONTINUE] Yana 5 soniyalik bitta chaqqon hayotiy fakt va qisqa savol bilan o‘quvchini jonli muloqotda ushlab tur. ([SIMULATION_READY] kelmaguncha visual_* chaqirma.)',
    ];

    const hasLiveMic = Boolean(
      this.micStream && !this.micMuted && this.micStream.getAudioTracks().some((t) => t.readyState === 'live')
    );

    if (hasLiveMic) {
      if (this.scheduledSources.size > 0 || this.bridgeQuietTimerId !== null) return;
      this.bridgeQuietTimerId = window.setTimeout(() => {
        this.bridgeQuietTimerId = null;
        if (
          !this.activeBridgeSession ||
          !this.isSimPreparing ||
          this.isServerGeneratingTurn ||
          this.pendingSimulationReadyMsg ||
          this.silenceNudgeCount >= 5 ||
          this.scheduledSources.size > 0 ||
          !this.ws ||
          this.ws.readyState !== WebSocket.OPEN
        ) {
          return;
        }
        const promptIdx = Math.min(this.silenceNudgeCount, nudgePrompts.length - 1);
        this.silenceNudgeCount += 1;
        this.dispatchNonInterruptingClientTurn(nudgePrompts[promptIdx]);
      }, 8200);
      return;
    }

    const remainingBufferedSec = this.playCtx
      ? Math.max(0, this.nextPlayTime - this.playCtx.currentTime)
      : 0;
    if (remainingBufferedSec < 1.5) {
      const promptIdx = Math.min(this.silenceNudgeCount, nudgePrompts.length - 1);
      this.silenceNudgeCount += 1;
      this.dispatchNonInterruptingClientTurn(nudgePrompts[promptIdx]);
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
      this.maybeSendBridgeSilenceNudge();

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
        this.maybeSendBridgeSilenceNudge();
      }
    };

    src.start(this.nextPlayTime);
    this.nextPlayTime += audioBuf.duration;
    this.startMouthLevelLoop();
  }

  private startMicrophoneCapture(): Promise<void> {
    if (!navigator.mediaDevices?.getUserMedia) return Promise.resolve();
    if (this.micStream && this.micStream.getAudioTracks().some((t) => t.readyState === 'live')) {
      if (this.micCtx && this.micCtx.state === 'suspended') {
        void this.micCtx.resume().catch(() => {});
      }
      return Promise.resolve();
    }
    if (this.micStartPromise) return this.micStartPromise;

    const epoch = this.micSessionEpoch;
    const run = (async () => {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: {
            channelCount: 1,
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
          },
        });

        // If user backed out / disconnected while getUserMedia prompt was open, release tracks cleanly
        if (epoch !== this.micSessionEpoch) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }

        this.micStream = stream;

        if (!this.micCtx) {
          const Ctx =
            window.AudioContext ||
            (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
          this.micCtx = new Ctx();
        }
        if (this.micCtx.state === 'suspended') {
          await this.micCtx.resume();
        }

        this.micSource = this.micCtx.createMediaStreamSource(this.micStream);
        this.micProcessor = this.micCtx.createScriptProcessor(2048, 1, 1);
        const inputRate = this.micCtx.sampleRate;

        this.micProcessor.onaudioprocess = (ev) => {
          const chan = ev.inputBuffer.getChannelData(0);
          const nowPerf = typeof performance !== 'undefined' ? performance.now() : Date.now();
          if (nowPerf - this.lastMicEmitAt >= 62) {
            this.lastMicEmitAt = nowPerf;
            let sumSq = 0;
            const step = 4;
            let count = 0;
            for (let i = 0; i < chan.length; i += step) {
              sumSq += chan[i] * chan[i];
              count += 1;
            }
            const rms = count > 0 ? Math.sqrt(sumSq / count) : 0;
            const micLevel = this.micMuted ? 0 : rms > 0.01 ? Math.min(1, rms * 6.5) : 0;
            this.emitMicLevel(micLevel);
          }

          // Edge-case guard #1: keep MediaStream & AudioContext alive, but silently drop PCM chunks
          // whenever the socket is reconnecting or not OPEN so stale audio never queues or throws.
          if (
            this.micMuted ||
            this.state !== 'connected' ||
            this.isReconnecting ||
            !this.ws ||
            this.ws.readyState !== WebSocket.OPEN
          ) {
            return;
          }
          const pcm16 = downsampleTo16kInt16(chan, inputRate);
          const b64 = arrayBufferToBase64(pcm16.buffer as ArrayBuffer);
          try {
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
          } catch {
            // Silently ignore transient send failure during a micro network drop
          }
        };

        this.micSource.connect(this.micProcessor);
        // Connect through a zero-gain sink so ScriptProcessor ticks without mic echo
        const silentGain = this.micCtx.createGain();
        silentGain.gain.value = 0;
        this.micProcessor.connect(silentGain);
        silentGain.connect(this.micCtx.destination);
      } catch {
        // Even if user denies mic permission, Live WebSocket still works seamlessly by voice playback!
      } finally {
        if (epoch === this.micSessionEpoch) {
          this.micStartPromise = null;
        }
      }
    })();

    this.micStartPromise = run;
    return run;
  }

  private stopMicrophoneCapture() {
    this.micSessionEpoch += 1;
    this.micStartPromise = null;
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
    this.emitMicLevel(0);
  }

  toggleMicMute(): boolean {
    this.micMuted = !this.micMuted;
    if (this.micMuted) {
      this.emitMicLevel(0);
    }
    this.emitMicMuted(this.micMuted);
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

  /**
   * Starts the State 2 `LIVE_BRIDGE` session:
   * - Active two-way voice Q&A (`captureMic = true`, echoCancellation/noiseSuppression/autoGainControl);
   * - Registers generic `NON_BLOCKING` visual tools upfront so zero WS reconnect happens on `LIVE_SIM`;
   * - Opens immediately with a 3-second real-life Uzbek hook + engaging question tied to `{ topic, userContext }`.
   */
  async connectLiveBridge(bridgeSession: LiveBridgeSessionConfig): Promise<boolean> {
    if (this.state === 'connecting' || this.state === 'connected') {
      this.disconnect();
    }

    this.intentionalClose = false;
    this.isReconnecting = false;
    this.reconnectInFlight = false;
    this.reconnectAttempt = 0;
    this.waitingForOnline = false;
    this.clearReconnectTimer();
    this.clearGoAwayFallbackTimer();
    this.pendingGoAwayReconnect = false;
    this.resumptionHandle = null;
    this.lastConnectUsedHandle = false;
    this.hasCompletedInitialSetup = false;
    this.simulationReadyManifest = null;
    this.currentStepId = null;
    this.recentTranscriptLines = [];
    this.lastNotifiedTouchSignature = '';
    this.bindOnlineListener();

    this.activeBridgeSession = bridgeSession;
    this.activeVisualSession = null;
    this.activeRuntimeRouter = bridgeSession.runtimeRouter;
    this.isServerGeneratingTurn = false;
    this.isSimPreparing = true;
    this.silenceNudgeCount = 0;
    this.clearBridgeQuietTimer();
    this.pendingSimulationReadyMsg = null;
    this.regenToolCalledInTurn = false;
    this.pendingUserRegenIntentText = '';
    this.micMuted = false;
    this.emitMicMuted(false);

    const mergedTools = appendMirvikLiveTools(bridgeSession.runtimeRouter.toolsSchema, true);
    this.regenToolUsesNonBlocking = mergedTools.usesNonBlocking;

    const openOpts: LiveWebSocketOpenOpts = {
      systemText: buildLiveBridgeSystemPrompt(bridgeSession),
      toolsToRegister: mergedTools.tools,
      captureMic: true,
      onSetupCompletePrompt: `Mavzu: «${bridgeSession.topic}»${
        bridgeSession.userContext
          ? ` (hayotiy misol: «${bridgeSession.userContext}»)`
          : ' (foydalanuvchi misol bermadi — quruq darslik va og‘ir falsafa EMAS, odamlar har kuni ishlatadigan eng tanish buyum/vaziyatni tanla!)'
      }. Hozir orqa fonda Gemini 4 Hydrogen (Medium) to‘liq ekranli simulyatsiyani chiza boshladi, sen esa ekran markazida foydalanuvchi bilan yuzma-yuz turibsan. Hoziroq salomsiz va ta’rifsiz FAQAT 5–7 soniyada (maksimum 20 ta so‘z!) aynan shu kundalik buyum haqida oddiy odam 3 soniyada ovozda topa oladigan qiziq hayotiy jumboq-savol tashla va DARHOL TO‘XTA! ("Chiza olmayman" dema, og‘ir falsafa so‘rama, [SIMULATION_READY] kelmaguncha visual_* toollarni chaqirma!)`,
    };
    this.lastOpenOpts = openOpts;
    return this.openLiveWebSocket(openOpts, false);
  }

  async connect(
    initialGreetingTopic?: string,
    visualSession?: VisualLiveSessionConfig,
    suppressAutoGreeting = false
  ): Promise<boolean> {
    if (this.state === 'connecting' || this.state === 'connected') {
      if (visualSession) {
        this.disconnect();
      } else {
        return true;
      }
    }

    this.intentionalClose = false;
    this.isReconnecting = false;
    this.reconnectInFlight = false;
    this.reconnectAttempt = 0;
    this.waitingForOnline = false;
    this.clearReconnectTimer();
    this.clearGoAwayFallbackTimer();
    this.pendingGoAwayReconnect = false;
    this.resumptionHandle = null;
    this.lastConnectUsedHandle = false;
    this.hasCompletedInitialSetup = false;
    this.simulationReadyManifest = visualSession ? visualSession.manifest : null;
    this.currentStepId = visualSession?.manifest?.steps?.[0]?.id || null;
    this.recentTranscriptLines = [];
    this.lastNotifiedTouchSignature = '';
    this.bindOnlineListener();

    this.activeBridgeSession = null;
    this.activeVisualSession = visualSession || null;
    this.activeRuntimeRouter = visualSession
      ? visualSession.runtimeRouter
      : createMirvoRuntimeRouter({
          manifest: null,
          getVisualParams: () => this.latestBoardParams,
        });
    this.isServerGeneratingTurn = false;
    this.isSimPreparing = false;
    this.silenceNudgeCount = 0;
    this.clearBridgeQuietTimer();
    this.pendingSimulationReadyMsg = null;
    this.regenToolCalledInTurn = false;
    this.pendingUserRegenIntentText = '';
    this.micMuted = false;
    this.emitMicMuted(false);

    const visualSetup = this.activeVisualSession
      ? buildVisualRecallToolsAndPrompt(this.activeVisualSession)
      : null;

    const firstPrompt = suppressAutoGreeting
      ? null
      : this.activeVisualSession
        ? `1-fazadagi qisqa dars tugadi va mikrofon ochildi! O‘quvchiga (${this.activeVisualSession.personaLabelUz}) 1 ta juda qisqa, samimiy o‘zbekcha gap bilan: "Qaysi joyi mavhum qoldi, bemalol so‘rayver — o‘sha sahnani ochib boshqacha tushuntirib beraman!" deb ayt!`
        : initialGreetingTopic
          ? `O‘quvchi hozir «${initialGreetingTopic}» mavzusini tanladi — doskada simulyatsiya chizilyapti. Darhol 1-2 gapda juda samimiy, jaydari o‘zbek tilida qisqa tushuntirib suhbatga tort!`
          : 'O‘quvchi jonli ovozli darsga ulandi! 1 ta juda qisqa, samimiy o‘zbekcha gap bilan salomlashib bugun nimani birga ko‘rib chiqishni so‘ra!';

    const mergedVisualTools = appendMirvikLiveTools(
      visualSetup ? visualSetup.tools : this.activeRuntimeRouter?.toolsSchema,
      false
    );
    this.regenToolUsesNonBlocking = mergedVisualTools.usesNonBlocking;

    const openOpts: LiveWebSocketOpenOpts = {
      systemText: visualSetup
        ? visualSetup.systemText
        : `${COLLOQUIAL_UZBEK_LIVE_PROMPT}\n\nSTRICT MATH RULE:\n${LIVE_MATH_SYSTEM_RULE}`,
      toolsToRegister: mergedVisualTools.tools,
      captureMic: true,
      onSetupCompletePrompt: firstPrompt,
    };
    this.lastOpenOpts = openOpts;
    return this.openLiveWebSocket(openOpts, false);
  }

  private async openLiveWebSocket(
    opts: LiveWebSocketOpenOpts,
    isReconnect: boolean
  ): Promise<boolean> {
    const epoch = ++this.connectionEpoch;
    this.ensurePlaybackContext();
    this.setState('connecting');

    let token = '';
    let model = 'models/gemini-4-live';
    if (!isReconnect && this.prewarmedAuth && Date.now() < this.prewarmedAuth.expiresAt) {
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
        if (this.intentionalClose || epoch !== this.connectionEpoch) {
          return false;
        }
        const data = (await resp.json()) as {
          ok?: boolean;
          token?: string;
          model?: string;
          studentMessage?: string;
        };
        if (!resp.ok || !data.ok || !data.token) {
          if (!this.intentionalClose && epoch === this.connectionEpoch) {
            this.scheduleReconnect('drop');
          }
          return false;
        }
        token = data.token;
        if (data.model) model = data.model;
      } catch {
        if (!this.intentionalClose && epoch === this.connectionEpoch) {
          this.scheduleReconnect('drop');
        }
        return false;
      }
    }

    if (this.intentionalClose || epoch !== this.connectionEpoch) {
      return false;
    }

    const wsUrl = `${CONSTRAINED_WS_BASE}?access_token=${encodeURIComponent(token)}`;
    const resumeHandle = isReconnect ? this.resumptionHandle : null;
    this.lastConnectUsedHandle = Boolean(resumeHandle);

    return new Promise<boolean>((resolve) => {
      let settled = false;
      const ws = new WebSocket(wsUrl);
      this.ws = ws;

      ws.onopen = () => {
        if (this.intentionalClose || epoch !== this.connectionEpoch || this.ws !== ws) {
          this.detachSocketQuietly(ws, 1000);
          return;
        }
        ws.send(
          JSON.stringify({
            setup: {
              model,
              generationConfig: {
                responseModalities: ['AUDIO'],
                temperature: 0.95,
                thinkingConfig: {
                  thinkingLevel: 'LOW',
                },
                speechConfig: {
                  voiceConfig: {
                    prebuiltVoiceConfig: { voiceName: 'Puck' },
                  },
                },
              },
              safetySettings: [
                {
                  category: 'HARM_CATEGORY_HARASSMENT',
                  threshold: 'BLOCK_NONE',
                },
              ],
              sessionResumption: resumeHandle ? { handle: resumeHandle } : {},
              ...(opts.captureMic ? { inputAudioTranscription: {} } : {}),
              outputAudioTranscription: {},
              ...(opts.toolsToRegister ? { tools: opts.toolsToRegister } : {}),
              systemInstruction: {
                parts: [{ text: opts.systemText }],
              },
            },
          })
        );
      };

      ws.onmessage = async (ev) => {
        if (this.intentionalClose || epoch !== this.connectionEpoch || this.ws !== ws) {
          return;
        }
        try {
          const raw =
            typeof ev.data === 'string'
              ? ev.data
              : new TextDecoder().decode(await (ev.data as Blob).arrayBuffer());
          if (this.intentionalClose || epoch !== this.connectionEpoch || this.ws !== ws) {
            return;
          }
          const msg = JSON.parse(raw) as Record<string, unknown>;

          // Track Gemini Live sessionResumptionUpdate handles (preserve last valid handle when resumable=false)
          const sru = msg.sessionResumptionUpdate as
            | { newHandle?: string; resumable?: boolean }
            | undefined;
          if (sru && sru.resumable && typeof sru.newHandle === 'string' && sru.newHandle.trim()) {
            this.resumptionHandle = sru.newHandle.trim();
          }

          // Proactive goAway handling: cleanly reconnect before server terminates the socket
          const goAway = msg.goAway as { timeLeft?: string } | undefined;
          if (goAway) {
            const secsLeft = this.parseDurationSeconds(goAway.timeLeft);
            if (!this.isServerGeneratingTurn || (secsLeft !== null && secsLeft <= 5)) {
              this.detachSocketQuietly(ws, 1000);
              this.scheduleReconnect('goAway');
              return;
            }
            this.pendingGoAwayReconnect = true;
            this.clearGoAwayFallbackTimer();
            const safeMs = secsLeft !== null ? Math.max(1000, (secsLeft - 3) * 1000) : 4000;
            this.goAwayFallbackTimerId = window.setTimeout(() => {
              this.goAwayFallbackTimerId = null;
              if (
                !this.intentionalClose &&
                epoch === this.connectionEpoch &&
                this.pendingGoAwayReconnect
              ) {
                this.detachSocketQuietly(this.ws, 1000);
                this.scheduleReconnect('goAway');
              }
            }, safeMs);
          }

          if (msg.setupComplete !== undefined) {
            const wasResumedWithHandle = Boolean(resumeHandle);
            const wasInitialConnect = !this.hasCompletedInitialSetup;
            this.hasCompletedInitialSetup = true;
            this.isReconnecting = false;
            this.waitingForOnline = false;
            this.reconnectAttempt = 0; // Edge-case guard #2: reset backoff on successful setupComplete
            this.clearReconnectTimer();
            this.setState('connected');

            if (opts.captureMic) {
              void this.startMicrophoneCapture();
            }
            if (!settled) {
              settled = true;
              resolve(true);
            }

            if (wasInitialConnect) {
              if (opts.onSetupCompletePrompt) {
                this.dispatchNonInterruptingClientTurn(opts.onSetupCompletePrompt);
              }
            } else if (wasResumedWithHandle) {
              // Seamless handle resumption: Gemini kept exact state — only flush queued [SIMULATION_READY] if any
              if (this.pendingSimulationReadyMsg) {
                const queued = this.pendingSimulationReadyMsg;
                this.pendingSimulationReadyMsg = null;
                this.dispatchNonInterruptingClientTurn(queued);
              }
            } else {
              // Graceful fallback after fresh reconnect: inject compact 2-line hidden recovery context
              const queuedSim = this.pendingSimulationReadyMsg;
              this.pendingSimulationReadyMsg = null;
              const recovery = this.buildGracefulRecoveryPrompt();
              this.dispatchNonInterruptingClientTurn(
                queuedSim ? `${recovery}\n${queuedSim}` : recovery
              );
            }
            return;
          }

          // Zero-MCP Non-Blocking Runtime Connectors Handler (< 5 ms sync ack)
          const tc = msg.toolCall as
            | {
                functionCalls?: Array<{
                  id?: string;
                  name?: string;
                  args?: Record<string, unknown>;
                }>;
              }
            | undefined;
          if (tc?.functionCalls && tc.functionCalls.length > 0 && this.activeRuntimeRouter) {
            const router = this.activeRuntimeRouter;
            const functionResponses = tc.functionCalls.map((fc) => {
              const toolName = String(fc.name || '');
              const args = fc.args && typeof fc.args === 'object' ? fc.args : {};

              if (toolName === 'set_mirvik_mood') {
                const mapped = mapLiveMoodKeyToMirvikMood(String(args.mood || 'chill'));
                this.callbacks.onMirvikMoodChange?.(mapped.mood, mapped.key);
                return {
                  id: fc.id,
                  name: toolName,
                  ...(this.regenToolUsesNonBlocking ? { scheduling: 'SILENT' } : {}),
                  response: { ok: true, mood: mapped.key },
                };
              }

              if (toolName === 'regenerate_simulation') {
                this.regenToolCalledInTurn = true;
                this.pendingUserRegenIntentText = '';
                const newAnalogy = String(args.newAnalogy || '').trim().slice(0, 180);
                const confusionPoint = String(args.confusionPoint || '').trim().slice(0, 220);

                if (!this.simulationReadyManifest || !this.activeBridgeSession?.onRegenerateSimulation) {
                  return {
                    id: fc.id,
                    name: toolName,
                    ...(this.regenToolUsesNonBlocking ? { scheduling: 'SILENT' } : {}),
                    response: { ok: false, status: 'not_ready_yet' },
                  };
                }

                const ack = this.activeBridgeSession.onRegenerateSimulation({
                  newAnalogy: newAnalogy || 'yangi sodda hayotiy misol',
                  confusionPoint: confusionPoint || 'sodda hayotiy tushuntirish',
                });
                if (ack.status === 'started') {
                  this.isSimPreparing = true;
                  this.silenceNudgeCount = 0;
                }

                return {
                  id: fc.id,
                  name: toolName,
                  ...(this.regenToolUsesNonBlocking
                    ? {
                        scheduling:
                          ack.status === 'started' ||
                          ack.status === 'already_generating' ||
                          ack.status === 'not_ready_yet'
                            ? 'SILENT'
                            : 'WHEN_IDLE',
                      }
                    : {}),
                  response: {
                    ok: ack.status === 'started',
                    status: ack.status,
                    ...(typeof ack.remainingRegens === 'number'
                      ? { remainingRegens: ack.remainingRegens }
                      : {}),
                  },
                };
              }

              if (toolName === 'visual_goto' && typeof args.stepId === 'string' && args.stepId.trim()) {
                this.currentStepId = args.stepId.trim();
              }
              const executed = router.executeToolCall(toolName, args);
              return {
                id: fc.id,
                name: toolName,
                scheduling: executed.scheduling,
                response: executed.response,
              };
            });

            if (this.ws === ws && ws.readyState === WebSocket.OPEN) {
              ws.send(JSON.stringify({ toolResponse: { functionResponses } }));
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
            this.clearBridgeQuietTimer();
            this.interruptPlayback();
          }

          if (sc.inputTranscription?.text) {
            this.clearBridgeQuietTimer();
            this.silenceNudgeCount = 0;
            this.userTurnTranscript += sc.inputTranscription.text;
            const trimmedInput = this.userTurnTranscript.trim();
            if (this.simulationReadyManifest && USER_REGEN_INTENT_RE.test(trimmedInput)) {
              this.pendingUserRegenIntentText = trimmedInput;
            }
            this.emitUserTranscript(trimmedInput, false);
          }

          if (sc.outputTranscription?.text) {
            this.clearBridgeQuietTimer();
            this.isServerGeneratingTurn = true;
            this.modelTurnTranscript += sc.outputTranscription.text;
            this.emitMirvikTranscript(this.modelTurnTranscript.trim(), false);
          }

          if (sc.modelTurn?.parts) {
            for (const part of sc.modelTurn.parts) {
              if (part.inlineData?.data) {
                this.clearBridgeQuietTimer();
                this.isServerGeneratingTurn = true;
                this.enqueuePcm24kBase64(part.inlineData.data);
              }
            }
          }

          if (sc.turnComplete) {
            this.isServerGeneratingTurn = false;
            const finalUser = this.userTurnTranscript.trim();
            const finalModel = this.modelTurnTranscript.trim();
            if (finalUser) {
              this.pushRecentTranscript('User', finalUser);
              this.emitUserTranscript(finalUser, true);
              if (this.simulationReadyManifest && USER_REGEN_INTENT_RE.test(finalUser)) {
                this.pendingUserRegenIntentText = finalUser;
              }
              if (!this.activeVisualSession && !this.activeBridgeSession) {
                this.maybeAutoOpenBoardFromSpeech(finalUser);
              }
            }
            if (finalModel) {
              this.pushRecentTranscript('Mirvik', finalModel);
              this.emitMirvikTranscript(finalModel, true);
            }

            // Deterministic In-Window Regeneration Safety Net:
            // If the learner asked for a new/different simulation (or didn't like/understand Sim 1)
            // and the model spoke without calling `regenerate_simulation`, fire it automatically!
            if (
              !this.regenToolCalledInTurn &&
              this.pendingUserRegenIntentText &&
              this.simulationReadyManifest &&
              this.activeBridgeSession?.onRegenerateSimulation
            ) {
              const userIntent = this.pendingUserRegenIntentText;
              this.pendingUserRegenIntentText = '';
              const ack = this.activeBridgeSession.onRegenerateSimulation({
                newAnalogy: 'butunlay boshqa kundalik hayotiy misol',
                confusionPoint: userIntent,
              });
              if (ack.status === 'started') {
                this.isSimPreparing = true;
                this.silenceNudgeCount = 0;
              }
            }
            this.regenToolCalledInTurn = false;

            this.userTurnTranscript = '';
            this.modelTurnTranscript = '';

            // If server warned goAway mid-turn, now is the cleanest boundary to swap sockets!
            if (this.pendingGoAwayReconnect) {
              this.detachSocketQuietly(ws, 1000);
              this.scheduleReconnect('goAway');
              return;
            }

            // Zero-cutoff handshake: if [SIMULATION_READY] arrived while server was mid-turn,
            // dispatch it now while WebAudio buffer is still playing so voice stitches gaplessly!
            if (this.pendingSimulationReadyMsg) {
              const queued = this.pendingSimulationReadyMsg;
              this.pendingSimulationReadyMsg = null;
              this.dispatchNonInterruptingClientTurn(queued);
            } else {
              // Safety Guard #2: check if buffered audio is running dry (< 1.5s) while Hydrogen is still running
              this.maybeSendBridgeSilenceNudge();
            }
          }
        } catch {
          // ignore non-JSON frame
        }
      };

      ws.onerror = () => {
        const wasSettled = settled;
        if (!settled) {
          settled = true;
          resolve(false);
        }
        // Accidental drop: DO NOT kill AudioContext, MediaStream, or LIVE_SIM — trigger single-flight auto-reconnect
        this.handleUnexpectedSocketDrop(epoch, ws, wasSettled);
      };

      ws.onclose = () => {
        const wasSettled = settled;
        if (!settled) {
          settled = true;
          resolve(false);
        }
        this.handleUnexpectedSocketDrop(epoch, ws, wasSettled);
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
      const clean = text.trim();
      this.lastBoardTriggeredTopic = clean.toLowerCase();
      if (this.simulationReadyManifest && USER_REGEN_INTENT_RE.test(clean)) {
        this.pendingUserRegenIntentText = clean;
      }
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
   * Co-Playable Unicorn Loop (< 0.5s Live Voice Reaction):
   * Triggered ~420ms after the learner drags/releases an interactive SVG element on canvas.
   * Flushes any outdated playback and dispatches `[USER_TOUCH_UPDATE]` so Mirvik immediately
   * sees the new physical state & reacts in natural, playful Uzbek voice.
   */
  notifyUserTouchAction(
    params: Record<string, number>,
    derived: Record<string, number | string | boolean>
  ) {
    const numericSnap: Record<string, number | string> = {};
    for (const [k, v] of Object.entries(params || {})) {
      if (typeof v === 'number' || typeof v === 'string') {
        numericSnap[k] = v;
      }
    }
    if (Object.keys(numericSnap).length > 0) {
      this.latestBoardParams = { ...this.latestBoardParams, ...numericSnap };
    }

    const signature = JSON.stringify(params || {});
    if (signature === this.lastNotifiedTouchSignature) return;
    this.lastNotifiedTouchSignature = signature;

    this.clearBridgeQuietTimer();
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN || this.isReconnecting) {
      return;
    }

    this.interruptPlayback();
    this.isServerGeneratingTurn = true;
    const cue = `[USER_TOUCH_UPDATE] Foydalanuvchi hozir barmog‘i bilan SVG simulyatsiyani surib o‘zgartirdi! Yangi parametrlar: ${JSON.stringify(
      params
    )}, natija: ${JSON.stringify(
      derived
    )}. Darhol 5–7 soniyada (1–2 qisqa, jonli o‘zbekcha gapda) aynan shu o‘zgarish va natijaga jonli reaksiya ber — hayratlan, hazillash yoki maqtab keyingi mini-sinovni tashla! (JSON kalit nomlarini robotdek o‘qima!)`;

    this.ws.send(
      JSON.stringify({
        clientContent: {
          turns: [{ role: 'user', parts: [{ text: cue }] }],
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
    const numericSnap: Record<string, number | string> = {};
    for (const [k, v] of Object.entries(payload || {})) {
      if (typeof v === 'number' || typeof v === 'string') {
        numericSnap[k] = v;
      }
    }
    if (Object.keys(numericSnap).length > 0) {
      this.latestBoardParams = { ...this.latestBoardParams, ...numericSnap };
    }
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
    this.intentionalClose = true;
    this.connectionEpoch += 1;
    this.isReconnecting = false;
    this.reconnectInFlight = false;
    this.reconnectAttempt = 0;
    this.waitingForOnline = false;
    this.clearReconnectTimer();
    this.clearGoAwayFallbackTimer();
    this.pendingGoAwayReconnect = false;
    this.unbindOnlineListener();
    this.lastOpenOpts = null;
    this.resumptionHandle = null;
    this.lastConnectUsedHandle = false;
    this.hasCompletedInitialSetup = false;
    this.simulationReadyManifest = null;
    this.currentStepId = null;
    this.recentTranscriptLines = [];
    this.lastNotifiedTouchSignature = '';

    this.interruptPlayback();
    this.stopMicrophoneCapture();
    this.detachSocketQuietly(this.ws, 1000);
    if (this.activeRuntimeRouter) {
      const routerToFlush = this.activeRuntimeRouter;
      this.activeRuntimeRouter = null;
      // Async post-Q&A flush — runs strictly AFTER live voice conversation ends
      void routerToFlush.sessionContext.flushSessionSummary({ reason: 'live_qa_end' });
    }
    this.activeVisualSession = null;
    this.activeBridgeSession = null;
    this.isServerGeneratingTurn = false;
    this.isSimPreparing = false;
    this.silenceNudgeCount = 0;
    this.clearBridgeQuietTimer();
    this.pendingSimulationReadyMsg = null;
    this.regenToolCalledInTurn = false;
    this.pendingUserRegenIntentText = '';
    this.userTurnTranscript = '';
    this.modelTurnTranscript = '';
    this.setState(errorUz ? 'error' : 'disconnected', errorUz);
  }
}

export const geminiLiveController = new GeminiFourLiveController();

if (typeof window !== 'undefined') {
  (window as unknown as Record<string, unknown>).__mirvoLive = geminiLiveController;
}
