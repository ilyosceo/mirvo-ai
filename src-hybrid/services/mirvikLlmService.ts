import {
  DEFAULT_BOARD_CONFIG,
  type ChatMessage,
  type MirvikBoardUpdatePayload,
  type MirvikLlmTurnResult,
  type MirvikMood,
  type StudentBoardSnapshot,
} from '../types/board';
import { compileMathExpression } from '../utils/mathEngine';

const DIGIT_WORDS_UZ = [
  'nol',
  'bir',
  'ikki',
  'uch',
  'to‘rt',
  'besh',
  'olti',
  'yetti',
  'sakkiz',
  'to‘qqiz',
];

const TENS_WORDS_UZ = [
  '',
  'o‘n',
  'yigirma',
  'o‘ttiz',
  'qirq',
  'ellik',
  'oltmish',
  'yetmish',
  'sakson',
  'to‘qson',
];

function integerToUzbekWords(num: number): string {
  const n = Math.abs(Math.trunc(num));
  if (n === 0) return 'nol';
  if (n < 10) return DIGIT_WORDS_UZ[n];
  if (n < 100) {
    const t = Math.floor(n / 10);
    const u = n % 10;
    return u === 0 ? TENS_WORDS_UZ[t] : `${TENS_WORDS_UZ[t]} ${DIGIT_WORDS_UZ[u]}`;
  }
  if (n < 1000) {
    const h = Math.floor(n / 100);
    const rem = n % 100;
    const head = h === 1 ? 'bir yuz' : `${DIGIT_WORDS_UZ[h]} yuz`;
    return rem === 0 ? head : `${head} ${integerToUzbekWords(rem)}`;
  }
  return String(n)
    .split('')
    .map((d) => DIGIT_WORDS_UZ[Number(d)] || '')
    .join(' ');
}

/**
 * Ensures `speech` sent to Modal OmniVoice has zero digits or raw math symbols.
 */
export function cleanSpeechForModalTts(rawSpeech: string): string {
  return (rawSpeech || '')
    .replace(/\$[^$]+\$/g, ' ')
    .replace(/f'\(x\)/gi, 'ef shtrix iks')
    .replace(/f\(x\)/gi, 'ef iks')
    .replace(/-?\d+(?:[.,]\d+)?/g, (match) => {
      const normalized = match.replace(',', '.');
      const isNeg = normalized.startsWith('-');
      const unsigned = isNeg ? normalized.slice(1) : normalized;
      const [intPart, fracPart] = unsigned.split('.');
      let out = integerToUzbekWords(Number(intPart || '0'));
      if (fracPart) {
        const trimmedFrac = fracPart.slice(0, 2);
        const scale = trimmedFrac.length === 1 ? 'o‘ndan' : 'yuzdan';
        out += ` butun ${scale} ${integerToUzbekWords(Number(trimmedFrac))}`;
      }
      return isNeg ? `minus ${out}` : out;
    })
    .replace(/[=^*/+<>[\]{}\\_|~`]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function sanitizeJargon(text: string): string {
  return (text || '')
    .replace(/urinma\s+qiyalig([a-z‘'ʻ]*)/gi, 'o‘sish tezlig$1')
    .replace(/oniy\s+tiklig([a-z‘'ʻ]*)/gi, 'shu lahzadagi tezlig$1')
    .replace(/mazkur\s+funksiya/gi, 'bu grafik');
}

function extractJsonPayload(raw: string): Record<string, unknown> {
  const trimmed = (raw || '').trim();
  try {
    return JSON.parse(trimmed) as Record<string, unknown>;
  } catch {
    // try code fence or braces
  }
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced?.[1]) {
    try {
      return JSON.parse(fenced[1].trim()) as Record<string, unknown>;
    } catch {
      // continue
    }
  }
  const start = trimmed.indexOf('{');
  const end = trimmed.lastIndexOf('}');
  if (start >= 0 && end > start) {
    return JSON.parse(trimmed.slice(start, end + 1)) as Record<string, unknown>;
  }
  throw new Error('LLM haqiqiy JSON obyekt qaytarmadi.');
}

function buildMirvikSystemPrompt(
  boardState: StudentBoardSnapshot,
  currentChallenge: string,
  forceCalmAutoBrake: boolean
): string {
  return `Sen MIRVIKsan — o‘quvchiga matematikani jonli, samimiy do‘st sifatida o‘rgatadigan AI ustozsan!

XARAKTER VA TIL QOIDALARI:
- Jonli og‘zaki o‘zbek tilida gapir, o‘rinli joyda do‘stona hazil-chaqish ("dangasaxon", "bezzukcha", "polvon") ishlat.
- Quruq maktab va darslik atamalari ("urinma qiyaligi", "oniy tiklik", "mazkur funksiya", "differensiallanuvchi") QAT'IYAN TAQIQLANGAN!
- O‘quvchining AYNAN bergan savoliga yoki doskadagi amaliy harakatiga javob ber — mavzudan qochma.

SABR SHKALASI (PATIENCE) QOIDASI:
- Joriy sabr: ${boardState.patience}%, ketma-ket urinishlar (attempts): ${boardState.attempts}.
- 1-xatoda: yengil hazil va ko‘mak ("mood": "friendly", "patience_delta": -10).
- Takroriy shoshqaloq xatoda (2-urinish): sho‘x tutaqish ("mood": "angry", "patience_delta": -15).
- Ketma-ket 3 marta qiynalsa (attempts >= 3) YOKI o‘quvchi "tushunmadim" / "qiyin" desa: AVTOMATIK TORMOZ — darhol hazil-chaqishni to‘xtatib, yumshoq "calm" kayfiyatga o‘t ("mood": "calm", "patience_delta": 10) va eng oddiy hayotiy misolda (mashina spidometri, telefon zaryadi, tepalikka chiqish) boshidan sodda tushuntir!${
    forceCalmAutoBrake
      ? '\n- DIQQAT: Hozir avtomatik tormoz ishga tushdi — SHART RAVISHDA "mood": "calm" qilib, juda mehribon va sodda tushuntir!'
      : ''
  }
- To‘g‘ri topsa (masalan ekstremum topshirig‘ida |derivative| < 0.08 bo‘lsa): chin dildan olqishla ("mood": "celebrate", "patience_delta": 15) va yangi qiziq topshiriq ber!

DOSKANI AVTOMATIK BOSHQARISH ("board_update"):
- Joriy topshiriq: "${currentChallenge}"
- Agar o‘quvchi yangi tushuncha yoki funksiya so‘rasa, "should_update": true qilib doskani o‘zgartir:
  * "Integral nima?" desa -> "should_update": true, "mode": "integral", "bounds": [0, 3.14], "layers": { "derivative": false, "tangent": false, "integral": true, "riemann": true, "riemannN": 18 }, va yuzani surib ko‘rish haqida "challenge" yoz.
  * "x kub chiz" (yoki istalgan funksiya) desa -> "should_update": true, "fn": "x^3" (mathjs o‘qiy oladigan toza formula: sin(x), x^3 - 3*x, 0.25*x^2, abs(x), exp(-0.3*x^2), log(abs(x)+1)), mos "mode", "x", "bounds", "layers" va yangi "challenge" ber!
  * Agar joriy grafik ustida suhbat ketayotgan bo‘lsa -> "should_update": false qoldir.

"speech" QOIDASI (JUDA MUHIM):
- "speech" Modal OmniVoice TTS tomonidan o‘qiladi: ichida BITTA HAM raqam (0, 1, 3.14 emas — "nol", "bir", "uch butun o‘n to‘rt"), formula belgisi (=, ^, *, $) yoki inglizcha so‘z BO‘LMASIN!
- "display_text": Chat oynasida ko‘rinadigan qisqa, tushunarli matn (bunda $f'(x) = 0$ kabi qisqa KaTeX yozish mumkin).

FAQAT QUYIDAGI QAT'IY JSON FORMATNI QAYTAR:
{
  "speech": "Modal TTS o‘qiydigan jonli o‘zbekcha gap (raqamlar SO‘Z bilan, formula va inglizcha belgilarsiz)",
  "display_text": "Chatda ko‘rinadigan qisqa matn",
  "mood": "friendly",
  "patience_delta": 0,
  "board_update": {
    "should_update": false,
    "fn": "${boardState.fn}",
    "mode": "derivative",
    "x": ${boardState.x},
    "bounds": [0, 3.14],
    "layers": { "derivative": false, "tangent": true, "integral": false, "riemann": false, "riemannN": 20 },
    "challenge": "${currentChallenge}"
  }
}`;
}

export interface RequestMirvikTurnParams {
  userText: string;
  isCheckAction?: boolean;
  messages: ChatMessage[];
  boardState: StudentBoardSnapshot;
  currentChallenge: string;
}

/**
 * Calls real OpenAI-compatible `/chat/completions` configured via `.env`:
 * VITE_LLM_BASE_URL, VITE_LLM_API_KEY, VITE_LLM_MODEL.
 * Zero mock/fallback responses — throws explicit Uzbek error if missing or failed.
 */
export async function requestMirvikLlmTurn(
  params: RequestMirvikTurnParams
): Promise<MirvikLlmTurnResult> {
  const env = (import.meta as unknown as { env?: Record<string, string | undefined> }).env;
  const rawBaseUrl = (env?.VITE_LLM_BASE_URL || '').trim().replace(/\/+$/, '');
  const rawApiKey = (env?.VITE_LLM_API_KEY || '').trim();
  const rawModel = (env?.VITE_LLM_MODEL || '').trim();

  if (
    !rawApiKey ||
    /^(SIZNING_API_KALITINGIZ|YOUR_API_KEY|PASTE_|PLACEHOLDER)/i.test(rawApiKey)
  ) {
    throw new Error(
      'LLM API kaliti kiritilmagan! Loyiha papkasidagi .env faylga VITE_LLM_BASE_URL, VITE_LLM_API_KEY va VITE_LLM_MODEL qiymatlarini kiriting.'
    );
  }

  if (!rawBaseUrl) {
    throw new Error('.env faylda VITE_LLM_BASE_URL ko‘rsatilmagan (masalan: https://dashscope-intl.aliyuncs.com/compatible-mode/v1).');
  }

  if (!rawModel) {
    throw new Error('.env faylda VITE_LLM_MODEL ko‘rsatilmagan (masalan: qwen-plus yoki gemini-2.5-flash).');
  }

  const lowerUser = params.userText.toLowerCase();
  const askedConfused =
    lowerUser.includes('tushunmadim') ||
    lowerUser.includes('qiyin') ||
    lowerUser.includes('bilmadim');
  const forceCalmAutoBrake = askedConfused || params.boardState.attempts >= 3;

  const systemPrompt = buildMirvikSystemPrompt(
    params.boardState,
    params.currentChallenge,
    forceCalmAutoBrake
  );

  const historyMessages = params.messages.slice(-10).map((m) => ({
    role: m.role,
    content: m.content,
  }));

  const statePayload = {
    fn: params.boardState.fn,
    x: Number(params.boardState.x.toFixed(3)),
    y: Number(params.boardState.y.toFixed(3)),
    derivative: Number.isFinite(params.boardState.derivative)
      ? Number(params.boardState.derivative.toFixed(3))
      : null,
    integral: Number(params.boardState.integral.toFixed(3)),
    attempts: params.boardState.attempts,
    patience: params.boardState.patience,
  };

  const userPromptContent = params.isCheckAction
    ? `[O‘quvchi «Tekshirish» tugmasini bosdi]\nJoriy topshiriq: "${params.currentChallenge}"\nJoriy doska holati: ${JSON.stringify(statePayload)}\nIltimos, doska qiymatlariga qarab o‘quvchining javobini tekshir va Mirvik uslubida javob qaytar.`
    : `O‘quvchi xabari: "${params.userText}"\nJoriy doska holati: ${JSON.stringify(statePayload)}`;

  const endpoint = rawBaseUrl.endsWith('/chat/completions')
    ? rawBaseUrl
    : `${rawBaseUrl}/chat/completions`;

  const requestBody: Record<string, unknown> = {
    model: rawModel,
    messages: [
      { role: 'system', content: systemPrompt },
      ...historyMessages,
      { role: 'user', content: userPromptContent },
    ],
    temperature: 0.35,
    response_format: { type: 'json_object' },
  };

  if (rawBaseUrl.includes('aliyuncs.com')) {
    requestBody.enable_thinking = false;
  }

  const response = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${rawApiKey}`,
    },
    body: JSON.stringify(requestBody),
  });

  if (!response.ok) {
    const errBody = await response.text().catch(() => '');
    throw new Error(
      `LLM API xatosi (HTTP ${response.status}): ${errBody.slice(0, 220) || response.statusText}`
    );
  }

  const data = (await response.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
  };

  const rawContent = data.choices?.[0]?.message?.content || '';
  if (!rawContent.trim()) {
    throw new Error('LLM API bo‘sh javob qaytardi.');
  }

  const parsed = extractJsonPayload(rawContent);

  const display_text = sanitizeJargon(
    String(parsed.display_text || parsed.speech || '').trim()
  );
  const rawSpeech = sanitizeJargon(
    String(parsed.speech || display_text).trim()
  );

  if (!display_text) {
    throw new Error('LLM javobida "display_text" maydoni topilmadi.');
  }

  const validMoods: MirvikMood[] = ['friendly', 'angry', 'celebrate', 'calm'];
  const parsedMood = String(parsed.mood || 'friendly').toLowerCase() as MirvikMood;
  const mood: MirvikMood = forceCalmAutoBrake
    ? 'calm'
    : validMoods.includes(parsedMood)
      ? parsedMood
      : 'friendly';

  const rawDelta = Number(parsed.patience_delta);
  const patience_delta = Number.isFinite(rawDelta)
    ? Math.max(-35, Math.min(35, Math.round(rawDelta)))
    : mood === 'celebrate'
      ? 15
      : mood === 'angry'
        ? -15
        : mood === 'calm'
          ? 10
          : 0;

  const rawBu =
    parsed.board_update && typeof parsed.board_update === 'object'
      ? (parsed.board_update as Record<string, unknown>)
      : {};

  const should_update = Boolean(rawBu.should_update === true);
  const candidateFn =
    typeof rawBu.fn === 'string' && rawBu.fn.trim()
      ? rawBu.fn.trim()
      : params.boardState.fn;
  const fnProbe = compileMathExpression(candidateFn);
  const safeFn = fnProbe.ok ? fnProbe.normalizedExpr : params.boardState.fn;

  const rawMode = String(rawBu.mode || 'derivative');
  const safeMode: MirvikBoardUpdatePayload['mode'] =
    rawMode === 'integral' || rawMode === 'hybrid' || rawMode === 'derivative'
      ? rawMode
      : 'derivative';

  const safeX = Number.isFinite(Number(rawBu.x))
    ? Math.max(-4.8, Math.min(4.8, Number(rawBu.x)))
    : params.boardState.x;

  let safeBounds: [number, number] = [...DEFAULT_BOARD_CONFIG.bounds];
  if (Array.isArray(rawBu.bounds) && rawBu.bounds.length === 2) {
    const b0 = Number(rawBu.bounds[0]);
    const b1 = Number(rawBu.bounds[1]);
    if (Number.isFinite(b0) && Number.isFinite(b1)) {
      safeBounds = [Math.max(-4.8, Math.min(4.8, b0)), Math.max(-4.8, Math.min(4.8, b1))];
    }
  }

  const rawLayers =
    rawBu.layers && typeof rawBu.layers === 'object'
      ? (rawBu.layers as Record<string, unknown>)
      : {};

  const safeLayers = {
    derivative:
      typeof rawLayers.derivative === 'boolean'
        ? rawLayers.derivative
        : safeMode === 'hybrid',
    tangent:
      typeof rawLayers.tangent === 'boolean'
        ? rawLayers.tangent
        : safeMode !== 'integral',
    integral:
      typeof rawLayers.integral === 'boolean'
        ? rawLayers.integral
        : safeMode === 'integral' || safeMode === 'hybrid',
    riemann:
      typeof rawLayers.riemann === 'boolean' ? rawLayers.riemann : false,
    riemannN: Number.isFinite(Number(rawLayers.riemannN))
      ? Math.max(4, Math.min(60, Math.round(Number(rawLayers.riemannN))))
      : 20,
  };

  const challenge =
    typeof rawBu.challenge === 'string' && rawBu.challenge.trim()
      ? rawBu.challenge.trim()
      : params.currentChallenge;

  return {
    speech: cleanSpeechForModalTts(rawSpeech),
    display_text,
    mood,
    patience_delta,
    board_update: {
      should_update,
      fn: safeFn,
      mode: safeMode,
      x: safeX,
      bounds: safeBounds,
      layers: safeLayers,
      challenge,
    },
  };
}
