export const maxDuration = 60;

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

const DASHSCOPE_REGIONAL_URLS = [
  'https://dashscope-intl.aliyuncs.com/compatible-mode/v1',
  'https://dashscope.aliyuncs.com/compatible-mode/v1',
  'https://dashscope-us.aliyuncs.com/compatible-mode/v1',
];

const VALID_SCENE_TYPES = [
  'pythagoras',
  'unit_circle',
  'vectors',
  'functions',
  'derivative',
  'integral',
  'chalkboard',
];

const VALID_MOODS = [
  'friendly',
  'angry',
  'teasing',
  'thinking',
  'celebrate',
  'deadpan',
  'shocked',
  'eureka',
  'sleepy',
  'teacher',
  'calm',
];

function clampNum(v, min, max, fallback) {
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

function integerToUzbekWords(num) {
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

function cleanSpeechForModalTts(rawSpeech) {
  return String(rawSpeech || '')
    .replace(/\$[^$]+\$/g, ' ')
    .replace(/([abcxy])\s*(?:²|\^2)/gi, '$1 kvadrat')
    .replace(/°/g, ' gradus ')
    .replace(/√/g, ' ildiz ostida ')
    .replace(/θ/g, ' teta ')
    .replace(/f'\(x\)/gi, 'ef shtrix iks')
    .replace(/f\(x\)/gi, 'ef iks')
    .replace(/\bsin\s*\(\s*x\s*\)/gi, 'sinus iks')
    .replace(/\bcos\s*\(\s*x\s*\)/gi, 'kosinus iks')
    .replace(/\bsin\s*\(\s*(?:θ|teta)\s*\)/gi, 'sinus teta')
    .replace(/\bcos\s*\(\s*(?:θ|teta)\s*\)/gi, 'kosinus teta')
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
    .replace(/[=^*/+<>[\]{}\\_|~`«»"²³₁₂]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function stripRepetitiveOpeners(raw) {
  let out = String(raw || '').trim();
  for (let i = 0; i < 3; i++) {
    const cleaned = out.replace(
      /^(?:hoy|hey|shoshma(?:-chi)?|ey|e|polvon(?:im)?|dangasaxon)[,!.\s—–-]+/i,
      ''
    );
    if (cleaned === out) break;
    out = cleaned.trim();
  }
  if (out.length > 1) {
    out = out.charAt(0).toUpperCase() + out.slice(1);
  }
  return out;
}

function sanitizeJargon(text) {
  return stripRepetitiveOpeners(
    String(text || '')
      .replace(/urinma\s+qiyalig([a-z‘'ʻ]*)/gi, 'o‘sish tezlig$1')
      .replace(/oniy\s+tiklig([a-z‘'ʻ]*)/gi, 'shu lahzadagi tezlig$1')
      .replace(/mazkur\s+funksiya/gi, 'bu grafik')
  );
}

function repairLooseLlmJson(str) {
  let out = str.replace(/,\s*([}\]])/g, '$1');

  let rebuilt = '';
  let inString = false;
  let escaped = false;

  for (let i = 0; i < out.length; i++) {
    const ch = out[i];

    if (escaped) {
      rebuilt += ch;
      escaped = false;
      continue;
    }

    if (ch === '\\') {
      rebuilt += ch;
      if (inString) escaped = true;
      continue;
    }

    if (ch === '"') {
      if (!inString) {
        inString = true;
        rebuilt += ch;
      } else {
        const rest = out.slice(i + 1);
        const isClosingQuote = /^\s*(?::|\}|\]|,\s*"[a-zA-Z0-9_]+"\s*:|$)/.test(rest);
        if (isClosingQuote) {
          inString = false;
          rebuilt += ch;
        } else {
          rebuilt += '\\"';
        }
      }
      continue;
    }

    if (inString && (ch === '\n' || ch === '\r')) {
      rebuilt += ' ';
      continue;
    }

    rebuilt += ch;
  }

  return rebuilt
    .replace(
      /(?<!\\)\\(frac|tan|theta|times|to|tau|text|beta|binom|bar|neq|nabla|nu|right|rho|left|leq|geq|lim|ln|log|sin|cos|cdot|sqrt|sum|int|infty|pm|pi|alpha|gamma|delta|Delta|approx|implies|Rightarrow|vec)/g,
      '\\\\$1'
    )
    .replace(/(?<!\\)\\(?![\\"\/bfnrtu])/g, '\\\\');
}

function extractJsonObject(raw) {
  const trimmed = String(raw || '').trim();
  const candidates = [trimmed];

  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced?.[1]) {
    candidates.push(fenced[1].trim());
  }

  const start = trimmed.indexOf('{');
  const end = trimmed.lastIndexOf('}');
  if (start >= 0 && end > start) {
    candidates.push(trimmed.slice(start, end + 1));
  }

  let lastErr = null;
  for (const cand of candidates) {
    if (!cand) continue;
    try {
      return JSON.parse(cand);
    } catch (e) {
      lastErr = e;
      try {
        return JSON.parse(repairLooseLlmJson(cand));
      } catch (e2) {
        lastErr = e2;
      }
    }
  }
  throw lastErr || new Error('LLM yaroqli JSON qaytarmadi.');
}

function isBareFormulaOnly(text) {
  const withoutMath = String(text || '')
    .replace(/\$[^$]*\$/g, ' ')
    .replace(/[^a-zA-ZА-Яа-яO‘o‘G‘g‘\s]/g, ' ')
    .trim();
  const words = withoutMath ? withoutMath.split(/\s+/).filter(Boolean) : [];
  return words.length < 4;
}

function formatBoardSummaryForLlm(bs) {
  switch (bs.scene_type) {
    case 'pythagoras':
      return `{ scene_type: "pythagoras", a: ${bs.a}, b: ${bs.b}, c: ${bs.c}, a2_plus_b2: ${Number((bs.a * bs.a + bs.b * bs.b).toFixed(2))} }`;
    case 'unit_circle':
      return `{ scene_type: "unit_circle", deg: ${bs.deg}, cos: ${bs.cos}, sin: ${bs.sin} }`;
    case 'vectors':
      return `{ scene_type: "vectors", v1: [${bs.v1[0]}, ${bs.v1[1]}], v2: [${bs.v2[0]}, ${bs.v2[1]}], sum: [${bs.sum[0]}, ${bs.sum[1]}] }`;
    case 'integral':
      return `{ scene_type: "integral", fn: "${bs.fn}", a: ${bs.a}, b: ${bs.b}, integral_yuza: ${bs.integral} }`;
    case 'derivative':
      return `{ scene_type: "derivative", fn: "${bs.fn}", x: ${bs.x}, y: ${bs.y}, qiyalik_derivative: ${bs.derivative} }`;
    case 'chalkboard':
      return `{ scene_type: "chalkboard" }`;
    default:
      return `{ scene_type: "functions", functions: ${JSON.stringify(bs.functions)}, nuqta: [${bs.x}, ${bs.y}] }`;
  }
}

function buildCheckInstruction(bs, currentChallenge) {
  const missionPart = currentChallenge ? `Joriy topshiriq: «${currentChallenge}».` : '';
  switch (bs.scene_type) {
    case 'pythagoras':
      return `[Tekshirish — Pifagor uchburchagi] O‘quvchi katetlarni a=${bs.a}, b=${bs.b} qilib qo‘ydi, gipotenuza c=${bs.c} (${bs.a}² + ${bs.b}² = ${(bs.a * bs.a + bs.b * bs.b).toFixed(2)}). ${missionPart} Natijani jonli Sokrat usulida tekshir va bahola (should_update: false)!`;
    case 'unit_circle':
      return `[Tekshirish — Birlik aylana] O‘quvchi burchakni θ=${bs.deg}° ga qo‘ydi: cos(θ)=${bs.cos}, sin(θ)=${bs.sin}. ${missionPart} Natijani jonli Sokrat usulida tekshir va bahola (should_update: false)!`;
    case 'vectors':
      return `[Tekshirish — Vektorlar] O‘quvchi v1=(${bs.v1[0]}, ${bs.v1[1]}) va v2=(${bs.v2[0]}, ${bs.v2[1]}) qilib surdi, ularning yig‘indisi v1+v2=(${bs.sum[0]}, ${bs.sum[1]}). ${missionPart} Natijani jonli Sokrat usulida tekshir va bahola (should_update: false)!`;
    case 'integral':
      return `[Tekshirish — Integral yuzasi] O‘quvchi a=${bs.a}, b=${bs.b} chegaralarni qo‘ydi, bo‘yalgan yuza = ${bs.integral} (funksiya: ${bs.fn}). ${missionPart} Natijani jonli Sokrat usulida tekshir va bahola (should_update: false)!`;
    case 'derivative':
      return `[Tekshirish — Hosila va qiyalik] O‘quvchi P nuqtani x=${bs.x}, y=${bs.y} ga olib keldi, u yerdagi qiyalik f'(x)=${bs.derivative} (funksiya: ${bs.fn}). ${missionPart} Natijani jonli Sokrat usulida tekshir va bahola (should_update: false)!`;
    default:
      return `[Tekshirish — Funksiya grafigi] O‘quvchi nuqtani (${bs.x}, ${bs.y}) ga qo‘ydi (funksiyalar: ${bs.functions.join(', ')}). ${missionPart} Natijani jonli Sokrat usulida tekshir va bahola (should_update: false)!`;
  }
}

function buildLiveTeacherSystemPrompt(forceCalmReExplain, hasAudio) {
  return `Sen MIRVIK — jonli, zukko va samimiy o‘zbek tilida matematikani 7 SAHNALI INTERAKTIV DOSKADA o‘zing ko‘rsatib SOKRAT USULIDA tushuntiradigan AI ustozsan.

ENG QAT'IY QOIDALAR:
1. BOSHQA MAVZUNI HECH QACHON PARABOLAGA YOKI HOSILAGA BURIB YUBORMA! Foydalanuvchi qaysi mavzuni so‘rasa, aynan o‘sha mavzuga mos "scene_type" ni tanla:
   - "pythagoras": Pifagor teoremasi, to‘g‘ri burchakli uchburchak, katet va gipotenuza -> pythagoras: { "a": 3, "b": 4 }, challenge: "Katetlarni surib c = 5 yoki boshqa butun gipotenuzali uchburchak yasa!" (actions da move_a / move_b ishlat).
   - "unit_circle": Trigonometriya, sin, cos, tg, birlik aylana, burchak/radian -> theta_deg: 45, challenge: "Aylana bo‘ylab nuqtani sin(θ) = 1 bo‘ladigan burchakka olib bor!" (actions da move_deg ishlat: masalan 30 -> 60 -> 45).
   - "vectors": Vektorlar, vektor qo‘shish, skalyar ko‘paytma, kuchlar yig‘indisi -> vectors: { "v1": [2, 1], "v2": [1, 2] }, challenge: "Ikki vektorni surib yig‘indini (4, 3) nuqtaga yetkaz!" (actions da move_v2 ishlat).
   - "functions": Oddiy va ko‘p funksiyali grafiklar, chiziqli/kvadratik/kubik/ko‘rsatkichli/logarifmik funksiyalar, tenglamalar kesishishi, parabola uchi yoki ildizlari (HOSILASIZ!) -> functions: [{ "fn": "x^2 - 4", "color": "#2563EB" }] yoki solishtirish bo‘lsa 2-3 ta funksiya [{ "fn": "sin(x)", "color": "#2563EB" }, { "fn": "0.3*x", "color": "#EA580C" }]. Agar faqat 2 grafikni solishtirish bo‘lsa challenge ni "" (bo‘sh) qoldir!
   - "derivative": FAQAT hosila, qiyalik, o‘zgarish tezligi yoki ekstremum hosila orqali so‘ralgandagina -> fn: "0.25 * x^2", x: 1.6, challenge: "Pushti P nuqtani qiyalik nol bo‘ladigan cho‘qqiga olib bor!".
   - "integral": FAQAT integral, egri chiziq ostidagi yuza yoki Riman yig‘indisi so‘ralgandagina -> fn: "sin(x)", bounds: [0, 2.0], challenge: "Sariq b chegarani to‘liq bir yarim to‘lqin yuzasiga (3.14 ga) olib bor!".
   - "chalkboard": 2D koordinata grafigiga tushmaydigan barcha mavzular (diskriminant, kvadrat tenglama yechish bosqichlari, kasrlar, foizlar, proporsiya, kombinatorika, ehtimollik, logarifm xossalari, sonlar nazariyasi, nazariy savollar) -> steps massivida 3–4 ta aniq bosqich qaytar: [{ "title": "1-qadam: ...", "formula": "D = b^2 - 4ac", "note": "..." }], challenge: "" (bo‘sh!), actions: []!
2. Gapni HECH QACHON "Hoy", "Hey", "Shoshma", "E,", "Polvon" yoki "Dangasaxon" so‘zlari bilan BOSHLAMA! Har safar turlicha tabiiy kirish qil.
3. Qo‘shtirnoq uchun matn ichida faqat «...» ishlat (JSON buzilmasligi uchun ichki " ishlatma).
${
  forceCalmReExplain
    ? '\nDIQQAT (O‘QUVCHI QIYNALDI): Oldingi misolni TAKRORLAMA! Darhol mood="calm" ga o‘t va juda sodda hayotiy o‘xshatish bilan tushuntir!'
    : `\n10 XIL QIYOFANI ("mood") FAOL ALMASHTIRIB ISHLAT:
"friendly" | "teacher" | "eureka" | "thinking" | "celebrate" | "teasing" | "shocked" | "deadpan" | "angry" | "sleepy"`
}

MAYDON QOIDALARI:
- "display_text": Subtitr kartasida chiqadigan 2–3 ta qisqa, jonli o‘zbekcha gap (maksimal 1 ta qisqa $...$ KaTeX formula bo‘lishi mumkin).
- "speech": Xuddi shu fikrning og‘zaki 2–3 ta qisqa gaplik talqini! Barcha raqam va formulalarni SO‘Z bilan yoz (=, ^, \\, $ belgilari mutlaqo bo‘lmasin!).${
    hasAudio
      ? '\n- "transcript": O‘quvchi ovozda nima deganini aniq o‘zbekcha matn qilib yoz.'
      : ''
  }
- Agar o‘quvchi "Tekshirish" ni bosgan bo‘lsa yoki joriy sahna bo‘yicha qo‘shimcha savol bersa va sahnani almashtirish shart bo‘lmasa -> "should_update": false. Yangi mavzu so‘ralsa -> "should_update": true!

FAQAT QAT'IY JSON QAYTAR (sxema namunasi — qiymatlarni aynan so‘ralgan mavzuga mos to‘ldir!):
{${hasAudio ? '\n  "transcript": "O‘quvchining ovozli savoli",' : ''}
  "speech": "Mavzuga mos ikki-uchta qisqa jonli og‘zaki gap, sonlar so‘z bilan yoziladi.",
  "display_text": "Mavzuga mos 2–3 ta jonli gap va doskadagi ko‘rsatma.",
  "mood": "${forceCalmReExplain ? 'calm' : 'teacher'}",
  "patience_delta": 0,
  "board_update": {
    "should_update": true,
    "scene_type": "pythagoras",
    "fn": "sin(x)",
    "x": 1.0,
    "bounds": [0, 3.14],
    "pythagoras": { "a": 3, "b": 4 },
    "theta_deg": 45,
    "vectors": { "v1": [2.5, 1.0], "v2": [1.0, 2.0] },
    "functions": [{ "fn": "sin(x)", "color": "#2563EB" }],
    "steps": [
      { "title": "Asosiy qoida", "formula": "a^2 + b^2 = c^2", "note": "Qisqa izoh" }
    ],
    "challenge": "Mavzuga mos qisqa interaktiv topshiriq yoki bo‘sh satr"
  },
  "actions": [
    { "delay": 0.2, "move_a": 3, "move_b": 4, "mood": "teacher" },
    { "delay": 1.5, "move_b": 3, "mood": "eureka" }
  ]
}`;
}

function inferFallbackSceneFromUserText(userText) {
  const q = String(userText || '').toLowerCase();
  if (!q) return null;
  if (/pifagor|uchburchak|gipotenuza|katet/.test(q)) return 'pythagoras';
  if (/birlik\s*aylana|trigonometr|radian|gradus|\bsin\b|\bcos\b|\btg\b|\btan\b/.test(q) && !/integral|hosila/.test(q)) {
    return 'unit_circle';
  }
  if (/vektor|skalyar|parallelogram/.test(q)) return 'vectors';
  if (/integral|riemann|riman|egri\s+chiziq\s+ostidagi\s+yuza/.test(q)) return 'integral';
  if (/hosila|qiyalik|urinma|ekstremum|differensial/.test(q)) return 'derivative';
  if (/diskriminant|kasr|foiz|kombinator|faktor|ehtimol|proporsiya|progressiya/.test(q)) {
    return 'chalkboard';
  }
  return null;
}

function resolveModelCandidates(configuredModel, baseUrl, hasAudio) {
  const list = [];
  if (configuredModel) list.push(configuredModel);
  if (baseUrl.includes('aliyuncs.com')) {
    const defaults = hasAudio
      ? ['qwen3.8-omni-flash', 'qwen3-omni-flash', 'qwen-omni-turbo']
      : ['qwen3.8-omni-flash', 'qwen3.5-plus', 'qwen-plus'];
    for (const m of defaults) {
      if (!list.includes(m)) list.push(m);
    }
  } else if (baseUrl.includes('generativelanguage.googleapis.com')) {
    if (!list.includes('gemini-2.5-flash')) list.push('gemini-2.5-flash');
  } else if (baseUrl.includes('openai.com')) {
    const def = hasAudio ? 'gpt-4o-audio-preview' : 'gpt-4o-mini';
    if (!list.includes(def)) list.push(def);
  } else if (list.length === 0) {
    list.push('qwen3.8-omni-flash');
  }
  return list;
}

async function postChatCompletionWithRetry(endpoint, apiKey, basePayload, isDashScope, isOmni) {
  const attempts = [];

  const firstPayload = { ...basePayload };
  if (isDashScope) {
    firstPayload.enable_thinking = false;
    if (isOmni) {
      firstPayload.modalities = ['text'];
      delete firstPayload.response_format;
    }
  } else {
    firstPayload.reasoning_effort = 'none';
  }
  attempts.push(firstPayload);

  const fallbackPayload = { ...basePayload };
  if (isOmni && isDashScope) {
    fallbackPayload.modalities = ['text'];
    delete fallbackPayload.response_format;
  } else if (!isDashScope) {
    delete fallbackPayload.response_format;
  }
  attempts.push(fallbackPayload);

  let lastResp = null;
  let lastErrText = '';

  for (const payload of attempts) {
    const resp = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify(payload),
    });

    if (resp.ok) {
      return { ok: true, data: await resp.json() };
    }

    lastResp = resp;
    lastErrText = await resp.text().catch(() => '');
    if (resp.status !== 400 && resp.status !== 422) {
      break;
    }
  }

  return {
    ok: false,
    status: lastResp ? lastResp.status : 502,
    errText: lastErrText,
  };
}

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.status(405).json({
      error: true,
      studentMessage: 'Noto‘g‘ri so‘rov turi yuborildi.',
      devMessage: 'Method Not Allowed (use POST /api/chat).',
    });
    return;
  }

  const rawApiKey = (
    process.env.LLM_API_KEY ||
    process.env.QWEN_API_KEY ||
    process.env.DASHSCOPE_API_KEY ||
    process.env.OPENAI_API_KEY ||
    ''
  ).trim();

  if (
    !rawApiKey ||
    /^(SIZNING_API_KALITINGIZ|YOUR_API_KEY|PASTE_|PLACEHOLDER)/i.test(rawApiKey)
  ) {
    res.status(503).json({
      error: true,
      studentMessage:
        'Mirvik ustozi hozircha ulanmagan. Iltimos, birozdan keyin qayta urinib ko‘ring.',
      devMessage:
        'Serverda LLM_API_KEY (yoki LLM_BASE_URL / LLM_MODEL) topilmadi. Vercel Environment Variables bo‘limiga kiriting.',
    });
    return;
  }

  const explicitBaseUrl = (process.env.LLM_BASE_URL || '').trim().replace(/\/+$/, '');
  const configuredModel = (process.env.LLM_MODEL || 'qwen3.8-omni-flash').trim();

  let body = req.body;
  if (typeof body === 'string') {
    try {
      body = JSON.parse(body);
    } catch {
      body = {};
    }
  }
  body = body || {};

  const userText = String(body.userText || '').trim();
  const rawAudioB64 = String(body.audioBase64 || '')
    .trim()
    .replace(/^data:[^,]+,/, '');
  const hasAudio = rawAudioB64.length > 64;
  const isCheckAction = Boolean(body.isCheckAction);
  const rawMessages = Array.isArray(body.messages) ? body.messages : [];
  const rawBoard = body.boardState && typeof body.boardState === 'object' ? body.boardState : {};
  // NEVER default to a hardcoded parabola/sin challenge!
  const currentChallenge = typeof body.currentChallenge === 'string' ? body.currentChallenge.trim() : '';

  const incomingScene = VALID_SCENE_TYPES.includes(String(rawBoard.scene_type || ''))
    ? String(rawBoard.scene_type)
    : rawBoard.mode === 'integral'
      ? 'integral'
      : rawBoard.mode === 'derivative'
        ? 'derivative'
        : 'functions';

  const parsePair = (arr, fb) =>
    Array.isArray(arr) && arr.length >= 2
      ? [clampNum(arr[0], -10, 10, fb[0]), clampNum(arr[1], -10, 10, fb[1])]
      : fb;

  const boardState = {
    scene_type: incomingScene,
    fn: String(rawBoard.fn || 'sin(x)'),
    x: clampNum(rawBoard.x, -10, 10, 0.8),
    y: clampNum(rawBoard.y, -50, 50, 0.72),
    derivative: clampNum(rawBoard.derivative, -100, 100, 0),
    a: clampNum(rawBoard.a, -10, 10, incomingScene === 'pythagoras' ? 3 : 0),
    b: clampNum(rawBoard.b, -10, 10, incomingScene === 'pythagoras' ? 4 : 3.14),
    c: clampNum(rawBoard.c, 0, 20, 5),
    integral: clampNum(rawBoard.integral, -200, 200, 0),
    deg: clampNum(rawBoard.deg, -360, 360, 45),
    sin: clampNum(rawBoard.sin, -1, 1, 0.71),
    cos: clampNum(rawBoard.cos, -1, 1, 0.71),
    v1: parsePair(rawBoard.v1, [2.5, 1]),
    v2: parsePair(rawBoard.v2, [1, 2.2]),
    sum: parsePair(rawBoard.sum, [3.5, 3.2]),
    functions: Array.isArray(rawBoard.functions) && rawBoard.functions.length > 0
      ? rawBoard.functions.slice(0, 3).map(String)
      : [String(rawBoard.fn || 'sin(x)')],
    attempts: clampNum(rawBoard.attempts, 0, 50, 0),
    patience: clampNum(rawBoard.patience, 0, 100, 85),
  };

  const lowerUser = userText.toLowerCase();
  const forceCalmReExplain =
    lowerUser.includes('tushunmadim') ||
    lowerUser.includes('qiyin') ||
    lowerUser.includes('yana tushuntir') ||
    lowerUser.includes('sodda tushuntir') ||
    lowerUser.includes('boshqacha') ||
    boardState.attempts >= 3;

  const systemPrompt = buildLiveTeacherSystemPrompt(forceCalmReExplain, hasAudio);

  const historyMessages = rawMessages
    .slice(-8)
    .filter((m) => m && typeof m.content === 'string' && m.content.trim())
    .map((m) => ({
      role: m.role === 'assistant' ? 'assistant' : 'user',
      content: m.content.slice(0, 900),
    }));

  const boardSummaryForLlm = formatBoardSummaryForLlm(boardState);

  const textInstruction = isCheckAction
    ? buildCheckInstruction(boardState, currentChallenge)
    : hasAudio
      ? `O‘quvchi ovozli savol yubordi (joriy doska: ${boardSummaryForLlm}). Ovozni eshitib aniq "transcript" maydoniga yoz, savolga mos "scene_type" ni tanla (boshqa mavzuni parabolaga burma!) va Sokrat usulida 2–3 gaplik tushuntirish qaytar.`
      : `O‘quvchi yozdi: «${userText}» | Joriy doska: ${boardSummaryForLlm}. Savolga aniq mos keluvchi "scene_type" ni tanla (parabola/hosila so‘ralmagan bo‘lsa ularni chiqarma!) va Sokrat usulida 2–3 ta jonli gap bilan tushuntir.`;

  const candidateBaseUrls = explicitBaseUrl ? [explicitBaseUrl] : DASHSCOPE_REGIONAL_URLS;

  let lastDetail = 'Upstream javob qaytarmadi.';
  const tStart = Date.now();
  let authenticatedRegion = false;

  for (const baseUrl of candidateBaseUrls) {
    if (authenticatedRegion) break;
    const isDashScope = baseUrl.includes('aliyuncs.com');
    const endpoint = baseUrl.endsWith('/chat/completions')
      ? baseUrl
      : `${baseUrl}/chat/completions`;

    const modelsToTry = resolveModelCandidates(configuredModel, baseUrl, hasAudio);

    for (const modelName of modelsToTry) {
      const isOmni = modelName.toLowerCase().includes('omni');
      const audioDataValue = isDashScope
        ? `data:audio/wav;base64,${rawAudioB64}`
        : rawAudioB64;

      const userContent = hasAudio
        ? [
            {
              type: 'input_audio',
              input_audio: {
                data: audioDataValue,
                format: 'wav',
              },
            },
            {
              type: 'text',
              text: textInstruction,
            },
          ]
        : textInstruction;

      const basePayload = {
        model: modelName,
        messages: [
          { role: 'system', content: systemPrompt },
          ...historyMessages,
          { role: 'user', content: userContent },
        ],
        temperature: 0.35,
        max_tokens: 680,
        response_format: { type: 'json_object' },
      };

      try {
        const result = await postChatCompletionWithRetry(
          endpoint,
          rawApiKey,
          basePayload,
          isDashScope,
          isOmni
        );

        if (!result.ok) {
          lastDetail = `HTTP ${result.status} (${modelName} @ ${baseUrl}): ${String(result.errText).slice(0, 200)}`;
          if (result.status === 401 && !explicitBaseUrl) {
            break;
          }
          authenticatedRegion = true;
          continue;
        }

        authenticatedRegion = true;
        const data = result.data;
        const rawContent = data?.choices?.[0]?.message?.content || '';
        const parsed = extractJsonObject(rawContent);

        let display_text = sanitizeJargon(parsed.display_text || '').trim();
        const rawSpeech = sanitizeJargon(parsed.speech || display_text).trim();

        if ((!display_text || isBareFormulaOnly(display_text)) && rawSpeech) {
          display_text = display_text ? `${rawSpeech}\n\n${display_text}` : rawSpeech;
        }

        if (!display_text) {
          lastDetail = 'LLM javobida display_text bo‘sh keldi.';
          continue;
        }

        const parsedMood = String(parsed.mood || 'teacher').toLowerCase();
        const mood = forceCalmReExplain
          ? 'calm'
          : VALID_MOODS.includes(parsedMood)
            ? parsedMood
            : 'teacher';

        const rawDelta = Number(parsed.patience_delta);
        const patience_delta = Number.isFinite(rawDelta)
          ? Math.max(-35, Math.min(35, Math.round(rawDelta)))
          : mood === 'celebrate'
            ? 15
            : mood === 'angry'
              ? -15
              : mood === 'calm' || mood === 'teacher'
                ? 10
                : 0;

        const rawBu =
          parsed.board_update && typeof parsed.board_update === 'object'
            ? parsed.board_update
            : {};

        const shouldUpdate = Boolean(
          isCheckAction ? rawBu.should_update === true : rawBu.should_update !== false
        );

        const inferredScene = !isCheckAction
          ? inferFallbackSceneFromUserText(userText || parsed.transcript || '')
          : null;
        const rawSceneStr = String(rawBu.scene_type || '').toLowerCase();

        let sceneType = VALID_SCENE_TYPES.includes(rawSceneStr)
          ? rawSceneStr
          : inferredScene || boardState.scene_type;

        // Guard against accidental derivative fallback when user explicitly asked Pythagoras/Vectors/UnitCircle/Chalkboard
        if (
          shouldUpdate &&
          inferredScene &&
          inferredScene !== 'derivative' &&
          rawSceneStr === 'derivative'
        ) {
          sceneType = inferredScene;
        }

        const nextMode =
          sceneType === 'integral'
            ? 'integral'
            : sceneType === 'derivative'
              ? 'derivative'
              : 'hybrid';

        const safeFn =
          typeof rawBu.fn === 'string' && rawBu.fn.trim() ? rawBu.fn.trim() : boardState.fn;

        const rawPyth =
          rawBu.pythagoras && typeof rawBu.pythagoras === 'object' ? rawBu.pythagoras : {};
        const pythagoras = {
          a: clampNum(rawPyth.a ?? rawBu.a, 1.0, 6.2, 3.0),
          b: clampNum(rawPyth.b ?? rawBu.b, 1.0, 5.0, 4.0),
        };

        const theta_deg = clampNum(rawBu.theta_deg ?? rawBu.deg, -360, 360, 45);

        const rawVec = rawBu.vectors && typeof rawBu.vectors === 'object' ? rawBu.vectors : {};
        const vectors = {
          v1: parsePair(rawVec.v1 ?? rawBu.v1, [2.5, 1.0]),
          v2: parsePair(rawVec.v2 ?? rawBu.v2, [1.0, 2.2]),
        };

        const palette = ['#2563EB', '#EA580C', '#7C3AED'];
        const rawFns = Array.isArray(rawBu.functions) ? rawBu.functions : [];
        const functions = [];
        for (let i = 0; i < Math.min(3, rawFns.length); i++) {
          const item = rawFns[i];
          const fnExpr =
            typeof item === 'string'
              ? item.trim()
              : item && typeof item === 'object' && typeof item.fn === 'string'
                ? item.fn.trim()
                : '';
          if (!fnExpr) continue;
          const col =
            item && typeof item === 'object' && typeof item.color === 'string' && /^#[0-9a-fA-F]{3,8}$/.test(item.color.trim())
              ? item.color.trim()
              : palette[functions.length % palette.length];
          functions.push({ fn: fnExpr, color: col });
        }
        if (functions.length === 0) {
          functions.push({ fn: safeFn, color: palette[0] });
        }

        const rawSteps = Array.isArray(rawBu.steps) ? rawBu.steps : [];
        const steps = rawSteps
          .slice(0, 6)
          .filter((s) => s && typeof s === 'object')
          .map((s, idx) => ({
            title:
              typeof s.title === 'string' && s.title.trim()
                ? s.title.trim()
                : `${idx + 1}-qadam`,
            formula:
              typeof s.formula === 'string' && s.formula.trim() ? s.formula.trim() : undefined,
            note: typeof s.note === 'string' && s.note.trim() ? s.note.trim() : undefined,
          }));

        if (sceneType === 'chalkboard' && steps.length === 0) {
          steps.push({
            title: 'Asosiy tushuntirish',
            note: display_text,
          });
        }

        // CRITICAL: Never carry over stale `currentChallenge` onto a newly updated scene!
        const rawChallengeStr = typeof rawBu.challenge === 'string' ? rawBu.challenge.trim() : '';
        const challenge =
          sceneType === 'chalkboard'
            ? ''
            : shouldUpdate
              ? rawChallengeStr
              : rawChallengeStr || currentChallenge;

        const defaultLayers = {
          derivative: false,
          tangent: sceneType === 'derivative',
          integral: sceneType === 'integral',
          riemann: sceneType === 'integral' ? Boolean(rawBu?.layers?.riemann) : false,
          riemannN: clampNum(rawBu?.layers?.riemannN, 4, 60, 16),
        };

        const rawActions = Array.isArray(parsed.actions) ? parsed.actions : [];
        const safeActions =
          sceneType === 'chalkboard'
            ? []
            : rawActions
                .slice(0, 5)
                .filter((a) => a && typeof a === 'object')
                .map((a) => ({
                  delay: clampNum(a.delay, 0, 12, 0),
                  move_x: Number.isFinite(Number(a.move_x))
                    ? clampNum(a.move_x, -4.8, 4.8, 0)
                    : undefined,
                  move_b: Number.isFinite(Number(a.move_b))
                    ? clampNum(a.move_b, -4.8, 6.2, 0)
                    : undefined,
                  move_a: Number.isFinite(Number(a.move_a))
                    ? clampNum(a.move_a, -4.8, 6.2, 0)
                    : undefined,
                  move_deg: Number.isFinite(Number(a.move_deg))
                    ? clampNum(a.move_deg, -360, 360, 45)
                    : undefined,
                  move_v2:
                    Array.isArray(a.move_v2) && a.move_v2.length >= 2
                      ? [
                          clampNum(a.move_v2[0], -4.5, 4.5, 1),
                          clampNum(a.move_v2[1], -3.2, 3.2, 2),
                        ]
                      : undefined,
                  mood: VALID_MOODS.includes(String(a.mood || '').toLowerCase())
                    ? String(a.mood).toLowerCase()
                    : undefined,
                }));

        const elapsedMs = Date.now() - tStart;
        res.setHeader('X-LLM-Model', data?.model || modelName);
        res.setHeader('X-LLM-Ms', String(elapsedMs));

        res.status(200).json({
          transcript:
            typeof parsed.transcript === 'string' && parsed.transcript.trim()
              ? parsed.transcript.trim()
              : undefined,
          speech: cleanSpeechForModalTts(rawSpeech),
          display_text,
          mood,
          patience_delta,
          board_update: {
            should_update: shouldUpdate,
            scene_type: sceneType,
            fn: safeFn,
            mode: nextMode,
            x: clampNum(rawBu.x, -4.8, 4.8, boardState.x),
            bounds:
              Array.isArray(rawBu.bounds) && rawBu.bounds.length === 2
                ? [clampNum(rawBu.bounds[0], -4.8, 4.8, 0), clampNum(rawBu.bounds[1], -4.8, 4.8, 3.14)]
                : [0, 3.14],
            layers: defaultLayers,
            pythagoras,
            theta_deg,
            vectors,
            functions,
            steps,
            challenge,
          },
          actions: safeActions,
        });
        return;
      } catch (err) {
        lastDetail = err instanceof Error ? err.message : String(err);
      }
    }
  }

  res.status(502).json({
    error: true,
    studentMessage:
      'Mirvik bilan bog‘lanishda vaqtinchalik uzilish bo‘ldi. Qayta urinib ko‘ring!',
    devMessage: `LLM so‘rovi muvaffaqiyatsiz: ${lastDetail}`,
  });
}
