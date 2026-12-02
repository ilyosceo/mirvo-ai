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

function buildSystemPrompt(boardState, currentChallenge, forceCalmAutoBrake) {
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
  * "x^3 - 3x ni chiz" yoki "x kub chiz" (yoki istalgan funksiya) desa -> "should_update": true, "fn": "x^3 - 3*x" (mathjs o‘qiy oladigan toza formula: sin(x), x^3 - 3*x, 0.25*x^2, abs(x), exp(-0.3*x^2), log(abs(x)+1)), mos "mode", "x", "bounds", "layers" va yangi "challenge" ber!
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
  const model = (process.env.LLM_MODEL || 'qwen-plus').trim();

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
    x: Number.isFinite(Number(rawBoard.x)) ? Number(Number(rawBoard.x).toFixed(3)) : 0.8,
    y: Number.isFinite(Number(rawBoard.y)) ? Number(Number(rawBoard.y).toFixed(3)) : 0.717,
    derivative: Number.isFinite(Number(rawBoard.derivative))
      ? Number(Number(rawBoard.derivative).toFixed(3))
      : 0,
    integral: Number.isFinite(Number(rawBoard.integral))
      ? Number(Number(rawBoard.integral).toFixed(3))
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

  const systemPrompt = buildSystemPrompt(boardState, currentChallenge, forceCalmAutoBrake);

  const historyMessages = rawMessages
    .slice(-10)
    .filter((m) => m && typeof m.content === 'string')
    .map((m) => ({
      role: m.role === 'assistant' ? 'assistant' : 'user',
      content: m.content.slice(0, 1500),
    }));

  const userPromptContent = isCheckAction
    ? `[O‘quvchi «Tekshirish» tugmasini bosdi]\nJoriy topshiriq: "${currentChallenge}"\nJoriy doska holati: ${JSON.stringify(boardState)}\nDoska qiymatlariga qarab o‘quvchining javobini tekshir va Mirvik uslubida javob qaytar.`
    : `O‘quvchi xabari: "${userText}"\nJoriy doska holati: ${JSON.stringify(boardState)}`;

  const candidateBaseUrls = explicitBaseUrl
    ? [explicitBaseUrl]
    : DASHSCOPE_REGIONAL_URLS;

  let lastDetail = 'Upstream javob qaytarmadi.';

  for (const baseUrl of candidateBaseUrls) {
    const endpoint = baseUrl.endsWith('/chat/completions')
      ? baseUrl
      : `${baseUrl}/chat/completions`;

    const llmPayload = {
      model,
      messages: [
        { role: 'system', content: systemPrompt },
        ...historyMessages,
        { role: 'user', content: userPromptContent },
      ],
      temperature: 0.35,
      response_format: { type: 'json_object' },
    };

    if (baseUrl.includes('aliyuncs.com')) {
      llmPayload.enable_thinking = false;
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
        lastDetail = `HTTP ${upstream.status} (${baseUrl}): ${errText.slice(0, 200)}`;
        if (upstream.status === 401 && !explicitBaseUrl) {
          continue;
        }
        break;
      }

      const data = await upstream.json();
      const rawContent = data?.choices?.[0]?.message?.content || '';
      const parsed = extractJsonObject(rawContent);

      const display_text = sanitizeJargon(parsed.display_text || parsed.speech || '').trim();
      const rawSpeech = sanitizeJargon(parsed.speech || display_text).trim();

      if (!display_text) {
        lastDetail = 'LLM javobida display_text bo‘sh keldi.';
        break;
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

  res.status(502).json({
    error: true,
    studentMessage:
      'Mirvik bilan bog‘lanishda vaqtinchalik uzilish bo‘ldi. Qayta urinib ko‘ring!',
    devMessage: `LLM so‘rovi muvaffaqiyatsiz: ${lastDetail}`,
  });
}
