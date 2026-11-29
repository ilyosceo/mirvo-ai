import { compile } from 'mathjs';
import type {
  LlmBoardUpdatePayload,
  MathBoardMode,
  MathBoardSpec,
} from '../types/mathBoard.js';
import type { TokenUsageInfo } from '../types/tutor.js';
import type { MirvikMood, MirvikReaction } from './mirvikTutorEngine.js';
import {
  applyPatienceOutcome,
  createInitialSessionState,
  type InstantReactionKind,
  type MirvikSessionState,
  type TtsEmotionMood,
} from './patienceEngine.js';
import { sanitizeQwenApiKey } from './qwenHtmlGenerator.js';
import { usageFromDashScope, type DashScopeUsageLike } from './tokenUsage.js';
import { normalizeUzbekForOmniVoice } from './uzTtsNormalizer.js';

export interface LiveBoardTelemetry {
  title: string;
  fn: string;
  mode: MathBoardMode;
  x: number;
  a: number;
  b: number;
  show_tangent: boolean;
  show_area: boolean;
  slope?: number;
  area?: number;
}

export interface ChatTurnMessage {
  role: 'user' | 'assistant';
  content: string;
}

export interface MirvikMafsTurnRequest {
  apiKey?: string;
  baseUrl?: string;
  model?: string;
  studentText?: string;
  audioBase64?: string;
  boardEvent?: {
    action: string;
    isCorrect: boolean;
    currentX: number;
    currentSlope: number;
    currentArea?: number;
    boundA?: number;
    boundB?: number;
    deltaX?: number;
  } | null;
  confused?: boolean;
  sessionState?: MirvikSessionState;
  currentBoard?: MathBoardSpec;
  liveTelemetry?: LiveBoardTelemetry;
  messagesHistory?: ChatTurnMessage[];
}

export interface MirvikMafsTurnResponse {
  studentTranscriptUz?: string;
  speech: string;
  speechTts: string;
  display_text: string;
  mood: 'friendly' | 'angry' | 'celebrate' | 'calm' | 'curious';
  ttsMood: TtsEmotionMood;
  instantReaction: InstantReactionKind;
  state: MirvikSessionState;
  mirvik: {
    mood: MirvikMood;
    pointTo: 'right' | 'up' | 'none';
    lookAt: [number, number];
    reaction: MirvikReaction;
  };
  board_update: LlmBoardUpdatePayload;
  board: MathBoardSpec | null;
  quickReplies: string[];
  modelUsed: string;
  tokenUsage: TokenUsageInfo;
}

const DASHSCOPE_ENDPOINTS = [
  'https://dashscope-intl.aliyuncs.com/compatible-mode/v1',
  'https://dashscope-us.aliyuncs.com/compatible-mode/v1',
  'https://cn-hongkong.dashscope.aliyuncs.com/compatible-mode/v1',
  'https://dashscope.aliyuncs.com/compatible-mode/v1',
];

function extractJsonObject(raw: string): Record<string, unknown> {
  const trimmed = (raw || '').trim();
  try {
    return JSON.parse(trimmed) as Record<string, unknown>;
  } catch {
    // continue
  }
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced?.[1]) {
    try {
      return JSON.parse(fenced[1].trim()) as Record<string, unknown>;
    } catch {
      // continue
    }
  }
  const s = trimmed.indexOf('{');
  const e = trimmed.lastIndexOf('}');
  if (s >= 0 && e > s) {
    return JSON.parse(trimmed.slice(s, e + 1)) as Record<string, unknown>;
  }
  throw new Error('LLM yaroqli JSON qaytarmadi.');
}

function exprToCleanLatex(fn: string, mode: MathBoardMode, a?: number, b?: number): string {
  const pretty = fn
    .replace(/\^\(([^)]+)\)/g, '^{$1}')
    .replace(/\*/g, ' \\cdot ')
    .replace(/\bsin\s*\(([^)]+)\)/g, '\\sin($1)')
    .replace(/\bcos\s*\(([^)]+)\)/g, '\\cos($1)')
    .replace(/\btan\s*\(([^)]+)\)/g, '\\tan($1)')
    .replace(/\babs\s*\(([^)]+)\)/g, '|$1|')
    .replace(/\bsqrt\s*\(([^)]+)\)/g, '\\sqrt{$1}')
    .replace(/\blog\s*\(([^)]+)\)/g, '\\ln($1)')
    .replace(/(\d)\s*\\cdot\s*([a-zA-Z\\|])/g, '$1$2');

  if (mode === 'integral') {
    const aStr = Number.isFinite(a) ? Number(a).toFixed(Number.isInteger(a) ? 0 : 1) : '0';
    const bStr = Number.isFinite(b) ? Number(b).toFixed(Number.isInteger(b) ? 0 : 1) : '3';
    return `S = \\int_{${aStr}}^{${bStr}} (${pretty})\\,dx`;
  }
  return `f(x) = ${pretty}`;
}

export function buildBoardSpecFromUpdate(
  upd: LlmBoardUpdatePayload,
  fallbackPrev?: MathBoardSpec
): MathBoardSpec {
  const rawFn = (upd.fn || fallbackPrev?.fn || '0.25 * x^2')
    .trim()
    .replace(/^y\s*=\s*/i, '')
    .replace(/^f\s*\(\s*x\s*\)\s*=\s*/i, '')
    .replace(/\bln\s*\(/gi, 'log(')
    .replace(/−/g, '-');

  const mode: MathBoardMode =
    upd.mode === 'integral' || upd.show_area
      ? 'integral'
      : upd.mode === 'function' && upd.show_tangent === false
        ? 'function'
        : 'derivative';

  const showArea = Boolean(mode === 'integral' || upd.show_area);
  const showTangent = Boolean(
    !showArea && (upd.show_tangent ?? (mode === 'derivative'))
  );

  const a = Number.isFinite(Number(upd.a)) ? Number(upd.a) : 0;
  const b = Number.isFinite(Number(upd.b)) ? Number(upd.b) : 3;
  const anchorX = Number.isFinite(Number(upd.x)) ? Number(upd.x) : 1.2;

  // Compute smart viewport automatically by sampling mathjs expression!
  let xMin = -3.6;
  let xMax = 3.6;
  if (showArea) {
    const lo = Math.min(a, b, 0);
    const hi = Math.max(a, b, 2);
    const span = Math.max(3.0, hi - lo);
    xMin = lo - span * 0.28;
    xMax = hi + span * 0.35;
  } else if (/\blog\s*\(|\bsqrt\s*\(/i.test(rawFn)) {
    xMin = -0.6;
    xMax = Math.max(5.5, anchorX + 2.5);
  } else if (/\bsin\b|\bcos\b/i.test(rawFn)) {
    xMin = -2.0;
    xMax = 6.5;
  } else {
    const reach = Math.max(3.4, Math.abs(anchorX) + 1.8);
    xMin = -reach;
    xMax = reach;
  }

  let yMin = -2.5;
  let yMax = 3.5;
  try {
    const compiled = compile(rawFn);
    const ys: number[] = [0];
    const N = 60;
    for (let i = 0; i <= N; i++) {
      const sx = xMin + ((xMax - xMin) * i) / N;
      const rawSy = compiled.evaluate({ x: sx, e: Math.E, pi: Math.PI });
      if (typeof rawSy === 'number' && Number.isFinite(rawSy) && Math.abs(rawSy) < 40) {
        ys.push(rawSy);
      }
    }
    if (ys.length >= 2) {
      ys.sort((p, q) => p - q);
      const loY = ys[Math.floor(ys.length * 0.05)];
      const hiY = ys[Math.ceil(ys.length * 0.95) - 1];
      const spanY = Math.max(2.4, hiY - loY);
      yMin = Math.min(-0.8, loY - spanY * 0.22);
      yMax = Math.max(1.6, hiY + spanY * 0.26);
    }
  } catch {
    // keep safe defaults
  }

  const challengeText =
    typeof upd.challenge === 'string' && upd.challenge.trim().length > 0
      ? upd.challenge.trim()
      : null;

  return {
    id: `dyn-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    engine: 'calculus_board',
    mode,
    titleUz: upd.title?.trim() || fallbackPrev?.titleUz || `Grafik: ${rawFn}`,
    badgeUz:
      mode === 'integral'
        ? 'Integral · Yuza'
        : mode === 'derivative'
          ? 'Hosila · Tezlik'
          : 'Funksiya grafigi',
    formulaLatex: exprToCleanLatex(rawFn, mode, a, b),
    xAxisLabel: 'x',
    yAxisLabel: 'f(x)',
    viewBox: {
      x: [Number(xMin.toFixed(2)), Number(xMax.toFixed(2))],
      y: [Number(yMin.toFixed(2)), Number(yMax.toFixed(2))],
    },
    fn: rawFn,
    fn2: /^\s*sin\s*\(\s*x\s*\)\s*$/i.test(rawFn) ? 'cos(x)' : undefined,
    anchorX,
    anchorDraggable: true,
    showSecant: false,
    showTangent,
    showArea,
    integralRange: showArea ? [a, b] : null,
    showSlopeBadge: true,
    challengePromptUz: challengeText,
    challenge: challengeText
      ? {
          type: showArea ? 'match_area' : 'find_zero_slope',
          targetX: 0,
          tolerance: 0.35,
          promptUz: challengeText,
        }
      : null,
  };
}

function sanitizeTextbookJargon(text: string): string {
  return text
    .replace(/urinma\s+qiyalig([a-z‘'ʻ]*)/gi, 'o‘sish tezlig$1')
    .replace(/oniy\s+tiklig([a-z‘'ʻ]*)/gi, 'shu lahzadagi tezlig$1')
    .replace(/mazkur\s+funksiya/gi, 'bu grafik')
    .replace(/matematik\s+analizda/gi, 'hayotda');
}

export function buildMirvikLiveSystemPrompt(params: {
  telemetry: LiveBoardTelemetry;
  patienceState: MirvikSessionState;
  moodInstruction: string;
}): string {
  const { telemetry, patienceState, moodInstruction } = params;
  return `Sen MIRVIKsan — Mirvo AI platformasining jonli, hazilkash, samimiy do‘st-ustozisan! Sen matematikani quruq maktab kitobidek emas, ko‘chadagi hayotiy voqealar (mashina gazi, spidometr va bosib o‘tilgan yo‘l, telefon zaryadi, baklajkaga suv quyish, roller-koster tepaligi) orqali tushuntirasan.

JORIY DOSKA HOLATI:
- title: "${telemetry.title}"
- fn: "${telemetry.fn}"
- mode: "${telemetry.mode}"
- x: ${telemetry.x.toFixed(2)}, a: ${telemetry.a.toFixed(2)}, b: ${telemetry.b.toFixed(2)}
- show_tangent: ${telemetry.show_tangent}, show_area: ${telemetry.show_area}
${typeof telemetry.slope === 'number' ? `- joriy f'(x): ${telemetry.slope.toFixed(2)}` : ''}
${typeof telemetry.area === 'number' ? `- joriy integral yuzasi S: ${telemetry.area.toFixed(2)}` : ''}
- Sabr shkalasi: ${patienceState.patience}%, ketma-ket xato: ${patienceState.consecutiveFails}

QAT'IY USLUB VA QOIDALAR:
1. O‘quvchining AYNAN hozirgi savoliga javob ber! Eski gapni takrorlama.
2. Hech qachon rasmiy darslik iboralarini ishlatma! Tirik og‘zaki o‘zbek tilida, samimiy hazil-chaqish ("polvon", "bezzukcha", "dangasaxon", "kalla ishlab ketdi-ku!") bilan 2–4 ta jonli gapda tushuntir:
   - Misol (Integral): "Oho, polvon! Mashinada ketyapsan deylik: spidometr senga tezlikni ko‘rsatadi, odometr esa jami necha kilometr bosganingni sanaydi. Integral aynan shu — grafik tagidagi bo‘yalgan yuzani yig‘ib, mashina bosib o‘tgan jami yo‘lni topib beradi!"
   - Misol (Kub funksiya): "Ana bo‘lmasa, bezzukcha, doskaga qara! $x^3 - 3x$ xuddi attraksion yo‘liga o‘xshaydi: avval tepaga chiqadi, keyin chuqurga tushib yana osmonga uchadi!"
3. KAYFIYAT KO‘RSATMASI:
   ${moodInstruction}
4. DOSKANI DINAMIK BOSHQARISH ("board_update"):
   - O‘quvchi "Integral nima?" (yoki yuza, mashina bosgan yo‘l, integral) desa -> SHART RAVISHDA "should_update": true, "mode": "integral", "show_area": true, "show_tangent": false, "a": 0, "b": 3, mos musbat funksiya (masalan "fn": "0.35 * x^2 + 0.5") ber!
   - O‘quvchi aniq funksiya so‘rasa (masalan "x kub minus 3x" -> "fn": "x^3 - 3*x"; "sinus" -> "fn": "sin(x)" amplitudasi AYNAN 1 bo‘lsin!; "logarifm" -> "fn": "log(x)"; "modul" -> "fn": "abs(x)") -> SHART RAVISHDA "should_update": true va mathjs o‘qiy oladigan to‘g‘ri "fn" yoz!
   - "challenge" ichida o‘quvchi barmog‘i bilan doskada bajarib ko‘radigan jonli topshiriq yoz!
5. "speech" vs "display_text":
   - "speech": Modal OmniVoice o‘qiydigan sof og‘zaki o‘zbek matni — ichida BITTA HAM raqam (3 -> uch, 0 -> nol) yoki matematik belgi (=, ^, *, f'(x)) bo‘lmasin ("iks kub minus uch iks").
   - "display_text": Chat oynasida o‘quvchi o‘qiydigan jonli matn ($x^3 - 3x$, $f'(x)$ kabi formulalarni $...$ ichida yozish mumkin).

FAQAT QUYIDAGI QAT'IY JSON FORMATDA JAVOB QAYTAR (markdownsiz):
{
  "speech": "Modal TTS o‘qiydigan jonli o‘zbekcha gap (raqamlar so‘z bilan, simvolsiz)",
  "display_text": "Chat oynasida ko‘rinadigan jonli matn",
  "mood": "friendly",
  "board_update": {
    "should_update": true,
    "title": "Mavzuga mos qisqa sarlavha",
    "fn": "0.25 * x^2",
    "mode": "derivative",
    "x": 1.5,
    "a": 0,
    "b": 3,
    "show_tangent": true,
    "show_area": false,
    "challenge": "Barmog‘ing bilan nuqtani surib ko‘r!"
  }
}`;
}

export async function runMirvikMafsTurn(
  req: MirvikMafsTurnRequest
): Promise<MirvikMafsTurnResponse> {
  const nodeEnv = (
    globalThis as { process?: { env?: Record<string, string | undefined> } }
  ).process?.env;

  const rawKey =
    req.apiKey ||
    nodeEnv?.VITE_LLM_API_KEY ||
    nodeEnv?.QWEN_API_KEY ||
    nodeEnv?.DASHSCOPE_API_KEY ||
    nodeEnv?.OPENAI_API_KEY ||
    nodeEnv?.GEMINI_API_KEY ||
    '';

  const cleanKey = sanitizeQwenApiKey(rawKey);
  const hasExplicitTemplatePlaceholder =
    Boolean(cleanKey) &&
    /SIZNING_API_KALITINGIZ|YOUR_API_KEY|PASTE_|PLACEHOLDER/i.test(cleanKey);

  if (hasExplicitTemplatePlaceholder) {
    throw new Error(
      "LLM API kaliti kiritilmagan: .env faylidagi VITE_LLM_API_KEY ichida 'SIZNING_API_KALITINGIZ' shabloni qolib ketgan. Haqiqiy API kalitingizni qo‘ying!"
    );
  }

  const isMissingKey = !cleanKey || cleanKey.length < 12;

  // If no local/server .env API key is configured, try deployed Modal /mirvik/mafs-turn
  // (which holds real mirvo-secrets on Modal.com). NEVER return a fake mock response!
  if (isMissingKey) {
    const modalBase = (
      nodeEnv?.MODAL_BACKEND_URL?.trim() ||
      'https://ilyosbekorolov135--mirvo-ai-backend-fastapi-app.us-east.modal.run'
    ).replace(/\/+$/, '');

    try {
      const mResp = await fetch(`${modalBase}/mirvik/mafs-turn`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(req),
      });
      if (mResp.ok) {
        const mJson = (await mResp.json()) as Record<string, unknown>;
        if (mJson && typeof mJson.display_text === 'string') {
          return finalizeRawLlmObject(mJson, req, String(mJson.modelUsed || 'modal-qwen'));
        }
      }
    } catch {
      // fall through to explicit real error
    }

    throw new Error(
      'LLM API kaliti topilmadi! Loyiha papkasidagi .env faylga VITE_LLM_API_KEY (va VITE_LLM_BASE_URL, VITE_LLM_MODEL) yoki QWEN_API_KEY kiriting.'
    );
  }

  const prevState = req.sessionState || createInitialSessionState('friend');
  const transition = req.confused
    ? applyPatienceOutcome(prevState, 'confused')
    : req.boardEvent
      ? applyPatienceOutcome(prevState, req.boardEvent.isCorrect ? 'correct' : 'wrong')
      : {
          state: prevState,
          ttsMood: 'friendly' as TtsEmotionMood,
          mirvikMood: 'explaining' as MirvikMood,
          reaction: null as MirvikReaction,
          instantReaction: null as InstantReactionKind,
          scenarioChanged: false,
          autoBraked: false,
        };

  const telemetry: LiveBoardTelemetry = req.liveTelemetry || {
    title: req.currentBoard?.titleUz || 'Hosila va funksiya',
    fn: req.currentBoard?.fn || '0.25 * x^2',
    mode: req.currentBoard?.mode || 'derivative',
    x: req.currentBoard?.anchorX ?? 1.5,
    a: req.currentBoard?.integralRange?.[0] ?? 0,
    b: req.currentBoard?.integralRange?.[1] ?? 3,
    show_tangent: req.currentBoard?.showTangent ?? true,
    show_area: req.currentBoard?.showArea ?? false,
  };

  const moodInstruction = transition.autoBraked
    ? 'O‘quvchi qiynaldi yoki "Tushunmadim" dedi — hazilni to‘xtatib, calm ohangda yangi kundalik hayotiy misol bilan tushuntir va board_update.should_update=true qil!'
    : transition.ttsMood === 'angry'
      ? 'O‘quvchi doskada 2-marta ketma-ket xato qildi — sho‘x "angry" chaqish ("Kalla qani, dangasaxon?!") bilan qayerga surish kerakligini ayt!'
      : transition.ttsMood === 'celebrate'
        ? 'O‘quvchi doskadagi topshiriqni TO‘G‘RI bajardi! Chin dildan maqta ("Yashavor! Kalla ishlab ketdi-ku!") va keyingi qiziq bosqichni taklif qil.'
        : req.boardEvent && !req.boardEvent.isCorrect
          ? 'O‘quvchi doskada sal adashdi — yengil hazil bilan to‘g‘ri yo‘nalishni ko‘rsat.'
          : 'O‘quvchining savoliga Mirvikning samimiy, hazilkash do‘stona ohangida aniq javob ber.';

  const systemPrompt = buildMirvikLiveSystemPrompt({
    telemetry,
    patienceState: transition.state,
    moodInstruction,
  });

  const historyMsgs: ChatTurnMessage[] = (req.messagesHistory || [])
    .slice(-8)
    .map((m) => ({
      role: m.role === 'assistant' ? 'assistant' : 'user',
      content: String(m.content || '').slice(0, 1200),
    }));

  const currentTurnText = req.boardEvent
    ? `[Doska harakati] O‘quvchi doskada "Tekshirish" ni bosdi: natija=${
        req.boardEvent.isCorrect ? 'TO‘G‘RI' : 'XATO'
      }, x=${req.boardEvent.currentX.toFixed(2)}, f'(x)=${req.boardEvent.currentSlope.toFixed(2)}${
        typeof req.boardEvent.currentArea === 'number'
          ? `, integral yuzasi S=${req.boardEvent.currentArea.toFixed(2)} (A=${req.boardEvent.boundA?.toFixed(1)}, B=${req.boardEvent.boundB?.toFixed(1)})`
          : ''
      }.`
    : req.confused
      ? 'O‘quvchi: "Tushunmadim! Boshqa hayotiy misolda sodda qilib tushuntirib ber."'
      : req.audioBase64
        ? 'O‘quvchi mikrofonda ovozli savol berdi — uning savoliga javob qaytar (va agar yangi funksiya/integral so‘ragan bo‘lsa board_update ni yangila).'
        : String(req.studentText || '').trim();

  const hasAudio = Boolean(req.audioBase64 && req.audioBase64.length > 40);
  const cleanB64 = hasAudio ? req.audioBase64!.replace(/^data:[^,]+,/, '') : '';

  const configuredBase = (
    req.baseUrl ||
    nodeEnv?.VITE_LLM_BASE_URL ||
    nodeEnv?.DASHSCOPE_BASE_URL ||
    ''
  )
    .trim()
    .replace(/\/+$/, '');

  const isGeminiOpenAi = configuredBase.includes('generativelanguage.googleapis.com') ||
    (!configuredBase && !nodeEnv?.VITE_LLM_API_KEY && !nodeEnv?.QWEN_API_KEY && !nodeEnv?.DASHSCOPE_API_KEY && Boolean(nodeEnv?.GEMINI_API_KEY));

  const baseUrls = isGeminiOpenAi
    ? ['https://generativelanguage.googleapis.com/v1beta/openai']
    : configuredBase
      ? [configuredBase, ...DASHSCOPE_ENDPOINTS.filter((u) => u !== configuredBase)]
      : DASHSCOPE_ENDPOINTS;

  const configuredModel = (req.model || nodeEnv?.VITE_LLM_MODEL || '').trim();
  const modelsToTry = hasAudio
    ? ['qwen3.8-omni-flash']
    : isGeminiOpenAi
      ? [configuredModel || 'gemini-2.5-flash']
      : configuredModel
        ? [configuredModel, 'qwen4-max', 'qwen3.5-plus', 'qwen-plus'].filter(
            (v, idx, arr) => Boolean(v) && arr.indexOf(v) === idx
          )
        : ['qwen4-max', 'qwen3.5-plus', 'qwen-plus', 'qwen3.8-omni-flash'];

  let authenticatedRegion = false;
  let lastError = 'LLM API javob qaytarmadi.';

  for (const baseUrl of baseUrls) {
    if (authenticatedRegion) break;
    for (const modelName of modelsToTry) {
      const isOmni = modelName.toLowerCase().includes('omni');
      const finalUserContent: unknown = hasAudio
        ? [
            {
              type: 'input_audio',
              input_audio: { data: `data:audio/wav;base64,${cleanB64}`, format: 'wav' },
            },
            { type: 'text', text: currentTurnText },
          ]
        : currentTurnText;

      const messagesPayload = [
        { role: 'system', content: systemPrompt },
        ...historyMsgs,
        { role: 'user', content: finalUserContent },
      ];

      const body: Record<string, unknown> = {
        model: modelName,
        messages: messagesPayload,
        temperature: 0.35,
        max_tokens: 1100,
      };
      if (isOmni) {
        body.modalities = ['text'];
        body.enable_thinking = false;
      } else {
        body.response_format = { type: 'json_object' };
        if (baseUrl.includes('aliyuncs.com')) {
          body.enable_thinking = false;
        }
      }

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 28_000);
      try {
        const resp = await fetch(`${baseUrl}/chat/completions`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${cleanKey}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(body),
          signal: controller.signal,
        });
        clearTimeout(timer);

        if (!resp.ok) {
          const errText = await resp.text().catch(() => '');
          lastError = `${modelName} (${new URL(baseUrl).host}) HTTP ${resp.status}: ${errText.slice(0, 180)}`;
          if (resp.status === 401) {
            break; // try next regional endpoint if DashScope
          }
          authenticatedRegion = true;
          continue;
        }

        authenticatedRegion = true;
        const json = (await resp.json()) as {
          model?: string;
          choices?: Array<{ message?: { content?: string } }>;
          usage?: DashScopeUsageLike;
        };
        const content = json.choices?.[0]?.message?.content || '';
        const parsed = extractJsonObject(content);
        const actualModel = json.model || modelName;
        const tokenUsage = usageFromDashScope(json.usage || null, actualModel);

        return finalizeRawLlmObject(
          { ...parsed, _tokenUsage: tokenUsage },
          req,
          actualModel,
          transition
        );
      } catch (err: unknown) {
        clearTimeout(timer);
        lastError = err instanceof Error ? err.message : String(err);
      }
    }
  }

  throw new Error(`LLM API xatosi: ${lastError}`);
}

function finalizeRawLlmObject(
  parsed: Record<string, unknown>,
  req: MirvikMafsTurnRequest,
  actualModel: string,
  preTransition?: ReturnType<typeof applyPatienceOutcome>
): MirvikMafsTurnResponse {
  const prevState = req.sessionState || createInitialSessionState('friend');
  const transition =
    preTransition ||
    (req.confused
      ? applyPatienceOutcome(prevState, 'confused')
      : req.boardEvent
        ? applyPatienceOutcome(prevState, req.boardEvent.isCorrect ? 'correct' : 'wrong')
        : {
            state: prevState,
            ttsMood: 'friendly' as TtsEmotionMood,
            mirvikMood: 'explaining' as MirvikMood,
            reaction: null as MirvikReaction,
            instantReaction: null as InstantReactionKind,
            scenarioChanged: false,
            autoBraked: false,
          });

  const rawDisplay = sanitizeTextbookJargon(
    String(parsed.display_text || parsed.speechDisplay || parsed.speech || '').trim()
  );
  const rawSpeech = sanitizeTextbookJargon(
    String(parsed.speech || parsed.speechTts || rawDisplay).trim()
  );
  const display_text =
    rawDisplay &&
    rawDisplay.length < 70 &&
    rawSpeech.length > rawDisplay.length + 18 &&
    !rawSpeech.toLowerCase().startsWith(rawDisplay.slice(0, 18).toLowerCase())
      ? `${rawDisplay} — ${rawSpeech}`
      : rawDisplay || rawSpeech;
  if (!display_text && !rawSpeech) {
    throw new Error('LLM bo‘sh javob qaytardi.');
  }

  const speechTts = normalizeUzbekForOmniVoice(rawSpeech);

  const rawMood = String(parsed.mood || transition.ttsMood || 'friendly').toLowerCase();
  const mood: MirvikMafsTurnResponse['mood'] =
    rawMood === 'angry' ||
    rawMood === 'celebrate' ||
    rawMood === 'calm' ||
    rawMood === 'curious'
      ? rawMood
      : 'friendly';

  const ttsMood: TtsEmotionMood =
    req.boardEvent || req.confused
      ? transition.ttsMood
      : mood === 'angry' || mood === 'celebrate' || mood === 'calm'
        ? mood
        : 'friendly';

  const mirvikMood: MirvikMood =
    req.boardEvent || req.confused
      ? transition.mirvikMood
      : mood === 'celebrate'
        ? 'celebrate'
        : mood === 'angry'
          ? 'oops'
          : mood === 'calm'
            ? 'thinking'
            : mood === 'curious'
              ? 'curious'
              : 'explaining';

  const rawUpd = (parsed.board_update || parsed.board || {}) as Record<string, unknown>;
  const shouldUpdate =
    rawUpd.should_update === true ||
    (typeof rawUpd.fn === 'string' &&
      rawUpd.fn.trim().length > 0 &&
      rawUpd.should_update !== false);

  const board_update: LlmBoardUpdatePayload = {
    should_update: shouldUpdate,
    title: typeof rawUpd.title === 'string' ? rawUpd.title : typeof rawUpd.titleUz === 'string' ? rawUpd.titleUz : undefined,
    fn: typeof rawUpd.fn === 'string' ? rawUpd.fn : undefined,
    mode:
      rawUpd.mode === 'integral' || rawUpd.mode === 'function' || rawUpd.mode === 'derivative'
        ? rawUpd.mode
        : rawUpd.show_area === true
          ? 'integral'
          : undefined,
    x: Number.isFinite(Number(rawUpd.x)) ? Number(rawUpd.x) : undefined,
    a: Number.isFinite(Number(rawUpd.a)) ? Number(rawUpd.a) : undefined,
    b: Number.isFinite(Number(rawUpd.b)) ? Number(rawUpd.b) : undefined,
    show_tangent:
      typeof rawUpd.show_tangent === 'boolean' ? rawUpd.show_tangent : undefined,
    show_area: typeof rawUpd.show_area === 'boolean' ? rawUpd.show_area : undefined,
    challenge:
      typeof rawUpd.challenge === 'string'
        ? rawUpd.challenge
        : rawUpd.challenge && typeof (rawUpd.challenge as any).promptUz === 'string'
          ? String((rawUpd.challenge as any).promptUz)
          : null,
  };

  const nextBoard = shouldUpdate
    ? buildBoardSpecFromUpdate(board_update, req.currentBoard)
    : null;

  const quickReplies = Array.isArray(parsed.quickReplies)
    ? parsed.quickReplies.map((q) => String(q)).slice(0, 3)
    : board_update.mode === 'integral'
      ? ['Tushunmadim, boshqa misolda ayt', 'x^3 - 3x grafigini chiz', 'Hosilaga qaytish']
      : ['Integral nima, mashina misolida tushuntir', 'x^3 - 3x grafigini chiz', 'Tushunmadim'];

  const tokenUsage =
    (parsed._tokenUsage as TokenUsageInfo | undefined) ||
    (parsed.tokenUsage as TokenUsageInfo | undefined) ||
    usageFromDashScope(null, actualModel);

  return {
    studentTranscriptUz: parsed.studentTranscriptUz
      ? String(parsed.studentTranscriptUz).trim()
      : undefined,
    speech: rawSpeech,
    speechTts,
    display_text: display_text || rawSpeech,
    mood,
    ttsMood,
    instantReaction: transition.instantReaction,
    state: transition.state,
    mirvik: {
      mood: mirvikMood,
      pointTo: 'right',
      lookAt: [0.75, 0.08],
      reaction:
        mood === 'celebrate' ? 'aha' : mood === 'angry' ? 'nudge' : transition.reaction,
    },
    board_update,
    board: nextBoard,
    quickReplies,
    modelUsed: actualModel,
    tokenUsage,
  };
}
