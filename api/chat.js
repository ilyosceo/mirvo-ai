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
    .replace(/f'\(x\)/gi, 'ef shtrix iks')
    .replace(/f\(x\)/gi, 'ef iks')
    .replace(/\bsin\s*\(\s*x\s*\)/gi, 'sinus iks')
    .replace(/\bcos\s*\(\s*x\s*\)/gi, 'kosinus iks')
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

function sanitizeJargon(text) {
  return String(text || '')
    .replace(/urinma\s+qiyalig([a-z‘'ʻ]*)/gi, 'o‘sish tezlig$1')
    .replace(/oniy\s+tiklig([a-z‘'ʻ]*)/gi, 'shu lahzadagi tezlig$1')
    .replace(/mazkur\s+funksiya/gi, 'bu grafik');
}

function extractJsonObject(raw) {
  const trimmed = String(raw || '').trim();
  try {
    return JSON.parse(trimmed);
  } catch {
    // continue
  }
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced?.[1]) {
    try {
      return JSON.parse(fenced[1].trim());
    } catch {
      // continue
    }
  }
  const start = trimmed.indexOf('{');
  const end = trimmed.lastIndexOf('}');
  if (start >= 0 && end > start) {
    return JSON.parse(trimmed.slice(start, end + 1));
  }
  throw new Error('LLM yaroqli JSON qaytarmadi.');
}

function buildCompactSystemPrompt(boardState, currentChallenge, forceCalmAutoBrake) {
  return `Sen MIRVIK — jonli og‘zaki o‘zbek tilida, do‘stona hazil-chaqish ("polvon", "dangasaxon", "bezzukcha") bilan matematikani hayotiy misolda tushuntiradigan AI ustozsan. Quruq darslik so‘zlari ("urinma qiyaligi", "oniy tiklik", "mazkur funksiya") TAQIQLANGAN.
Sabr=${boardState.patience}%, urinish=${boardState.attempts}. Qoida: 1-xato->friendly(-10), 2-xato->angry(-15), 3+ xato yoki "tushunmadim"->calm(+10, yumshoq sodda tushuntir), to‘g‘ri(|derivative|<0.08)->celebrate(+15).${
    forceCalmAutoBrake ? ' HOZIR SHART RAVISHDA mood="calm"!' : ''
  }
QAT'IY QISQALIK QOIDASI:
- "speech": MAKSIMAL 1–2 ta qisqa, jonli gap (15–20 so‘zdan oshmasin!). Uzun ma’ruza qilma! Raqamlar faqat so‘z bilan, formula va inglizcha belgilarsiz.
- "display_text": 1–2 ta qisqa tushunarli gap ($x^3-3x$ kabi qisqa KaTeX mumkin).
- Yangi mavzu/funksiya so‘ralsa ("Integral nima?"->mode:"integral",layers.integral:true,layers.riemann:true,layers.tangent:false; "x^3 - 3x"->fn:"x^3 - 3*x"): "should_update":true va yangi qisqa "challenge" ber; aks holda "should_update":false.
Joriy topshiriq: "${currentChallenge}".
Faqat JSON qaytar:
{"speech":"...","display_text":"...","mood":"friendly","patience_delta":0,"board_update":{"should_update":false,"fn":"${boardState.fn}","mode":"derivative","x":${boardState.x},"bounds":[0,3.14],"layers":{"derivative":false,"tangent":true,"integral":false,"riemann":false,"riemannN":20},"challenge":"${currentChallenge}"}}`;
}

function resolveFastModelChain(configuredModel, baseUrl) {
  const list = [];
  if (configuredModel) list.push(configuredModel);
  if (baseUrl.includes('aliyuncs.com')) {
    for (const m of ['qwen-flash', 'qwen-plus', 'qwen3.5-plus']) {
      if (!list.includes(m)) list.push(m);
    }
  } else if (baseUrl.includes('generativelanguage.googleapis.com')) {
    if (!list.includes('gemini-2.5-flash')) list.push('gemini-2.5-flash');
  } else if (baseUrl.includes('openai.com')) {
    if (!list.includes('gpt-4o-mini')) list.push('gpt-4o-mini');
  } else if (list.length === 0) {
    list.push('qwen-plus');
  }
  return list;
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
  const configuredModel = (process.env.LLM_MODEL || '').trim();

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
  const isCheckAction = Boolean(body.isCheckAction);
  const rawMessages = Array.isArray(body.messages) ? body.messages : [];
  const rawBoard = body.boardState && typeof body.boardState === 'object' ? body.boardState : {};
  const currentChallenge = String(
    body.currentChallenge ||
      "Pushti P nuqtani to‘lqinning eng baland cho‘qqisiga ($f'(x) = 0$) olib bor!"
  );

  const boardState = {
    fn: String(rawBoard.fn || 'sin(x)'),
    x: Number.isFinite(Number(rawBoard.x)) ? Number(Number(rawBoard.x).toFixed(2)) : 0.8,
    y: Number.isFinite(Number(rawBoard.y)) ? Number(Number(rawBoard.y).toFixed(2)) : 0.72,
    derivative: Number.isFinite(Number(rawBoard.derivative))
      ? Number(Number(rawBoard.derivative).toFixed(2))
      : 0,
    integral: Number.isFinite(Number(rawBoard.integral))
      ? Number(Number(rawBoard.integral).toFixed(2))
      : 0,
    attempts: Number.isFinite(Number(rawBoard.attempts)) ? Number(rawBoard.attempts) : 0,
    patience: Number.isFinite(Number(rawBoard.patience)) ? Number(rawBoard.patience) : 85,
  };

  const lowerUser = userText.toLowerCase();
  const forceCalmAutoBrake =
    lowerUser.includes('tushunmadim') ||
    lowerUser.includes('qiyin') ||
    lowerUser.includes('sodda tushuntir') ||
    boardState.attempts >= 3;

  const systemPrompt = buildCompactSystemPrompt(boardState, currentChallenge, forceCalmAutoBrake);

  const historyMessages = rawMessages
    .slice(-6)
    .filter((m) => m && typeof m.content === 'string')
    .map((m) => ({
      role: m.role === 'assistant' ? 'assistant' : 'user',
      content: m.content.slice(0, 600),
    }));

  const userPromptContent = isCheckAction
    ? `[Tekshirish] holat=${JSON.stringify(boardState)}. Topshiriq: "${currentChallenge}". Bahola!`
    : `Savol: "${userText}" | holat=${JSON.stringify(boardState)}`;

  const candidateBaseUrls = explicitBaseUrl
    ? [explicitBaseUrl]
    : DASHSCOPE_REGIONAL_URLS;

  let lastDetail = 'Upstream javob qaytarmadi.';
  const tStart = Date.now();
  let authenticatedRegion = false;

  for (const baseUrl of candidateBaseUrls) {
    if (authenticatedRegion) break;
    const endpoint = baseUrl.endsWith('/chat/completions')
      ? baseUrl
      : `${baseUrl}/chat/completions`;

    const modelsToTry = resolveFastModelChain(configuredModel, baseUrl);

    for (const modelName of modelsToTry) {
      const llmPayload = {
        model: modelName,
        messages: [
          { role: 'system', content: systemPrompt },
          ...historyMessages,
          { role: 'user', content: userPromptContent },
        ],
        temperature: 0.35,
        max_tokens: 220,
        response_format: { type: 'json_object' },
      };

      if (baseUrl.includes('aliyuncs.com')) {
        llmPayload.enable_thinking = false;
      } else if (baseUrl.includes('generativelanguage.googleapis.com') && modelName.includes('2.5')) {
        llmPayload.reasoning_effort = 'none';
      }

      try {
        const upstream = await fetch(endpoint, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${rawApiKey}`,
          },
          body: JSON.stringify(llmPayload),
        });

        if (!upstream.ok) {
          const errText = await upstream.text().catch(() => '');
          lastDetail = `HTTP ${upstream.status} (${modelName} @ ${baseUrl}): ${errText.slice(0, 200)}`;
          if (upstream.status === 401 && !explicitBaseUrl) {
            break; // wrong regional DashScope endpoint -> try next region
          }
          authenticatedRegion = true;
          continue; // model_not_found or 400 -> immediately try next fast model!
        }

        authenticatedRegion = true;
        const data = await upstream.json();
        const rawContent = data?.choices?.[0]?.message?.content || '';
        const parsed = extractJsonObject(rawContent);

        const display_text = sanitizeJargon(parsed.display_text || parsed.speech || '').trim();
        const rawSpeech = sanitizeJargon(parsed.speech || display_text).trim();

        if (!display_text) {
          lastDetail = 'LLM javobida display_text bo‘sh keldi.';
          continue;
        }

        const validMoods = ['friendly', 'angry', 'celebrate', 'calm'];
        const parsedMood = String(parsed.mood || 'friendly').toLowerCase();
        const mood = forceCalmAutoBrake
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
            ? parsed.board_update
            : {};

        const elapsedMs = Date.now() - tStart;
        res.setHeader('X-LLM-Model', data?.model || modelName);
        res.setHeader('X-LLM-Ms', String(elapsedMs));

        res.status(200).json({
          speech: cleanSpeechForModalTts(rawSpeech),
          display_text,
          mood,
          patience_delta,
          board_update: {
            should_update: Boolean(rawBu.should_update === true),
            fn: typeof rawBu.fn === 'string' && rawBu.fn.trim() ? rawBu.fn.trim() : boardState.fn,
            mode:
              rawBu.mode === 'integral' || rawBu.mode === 'hybrid' || rawBu.mode === 'derivative'
                ? rawBu.mode
                : 'derivative',
            x: Number.isFinite(Number(rawBu.x)) ? Number(rawBu.x) : boardState.x,
            bounds:
              Array.isArray(rawBu.bounds) && rawBu.bounds.length === 2
                ? [Number(rawBu.bounds[0]) || 0, Number(rawBu.bounds[1]) || 3.14]
                : [0, 3.14],
            layers:
              rawBu.layers && typeof rawBu.layers === 'object'
                ? rawBu.layers
                : {
                    derivative: false,
                    tangent: true,
                    integral: false,
                    riemann: false,
                    riemannN: 20,
                  },
            challenge:
              typeof rawBu.challenge === 'string' && rawBu.challenge.trim()
                ? rawBu.challenge.trim()
                : currentChallenge,
          },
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
