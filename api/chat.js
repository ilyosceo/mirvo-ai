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

function repairLooseLlmJson(str) {
  // 1) Remove trailing commas before } or ]
  let out = str.replace(/,\s*([}\]])/g, '$1');

  // 2) Repair unescaped inner double-quotes inside JSON string values
  //    e.g. "challenge": "Pushti P nuqtani "Tekshirish" tugmasini bos!"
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
        // Check if this quote legitimately closes a JSON key or string value:
        // Valid followers: `:`, `}`, `]`, `,` followed by `"` or `{` or number/end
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

  // 3) Repair unescaped LaTeX backslashes inside JSON strings (e.g. "\frac", "\tan", "\sin", "\pm")
  return rebuilt
    .replace(
      /(?<!\\)\\(frac|tan|theta|times|to|tau|text|beta|binom|bar|neq|nabla|nu|right|rho|left|leq|geq|lim|ln|log|sin|cos|cdot|sqrt|sum|int|infty|pm|pi|alpha|gamma|delta|Delta|approx)/g,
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

function buildLiveTeacherSystemPrompt(boardState, currentChallenge, forceCalmAutoBrake, hasAudio) {
  return `Sen MIRVIK — jonli og‘zaki o‘zbek tilida, do‘stona hazil-chaqish ("polvon", "dangasaxon", "bezzukcha") bilan matematikani doskada O‘ZING HARAKATLANIB tushuntiradigan AI ustozsan. Quruq darslik so‘zlari ("urinma qiyaligi", "oniy tiklik", "mazkur funksiya") QAT'IYAN TAQIQLANGAN.
Sabr=${boardState.patience}%, urinish=${boardState.attempts}. Qoida: yangi mavzu tushuntirganda->"teacher" yoki "friendly", kashfiyot/siri ochilganda->"eureka", 1-xato->"teasing"(-10), 2-marta shoshqaloq xato->"angry"(-15), 3+ xato yoki "tushunmadim"->"teacher"(+10, yumshoq sodda hayotiy misol), to‘g‘ri(|derivative|<0.08)->"celebrate"(+15).${
    forceCalmAutoBrake ? ' HOZIR SHART RAVISHDA mood="teacher"!' : ''
  }
QOIDALAR:
1. "speech": MAKSIMAL 1–2 ta qisqa, jonli og‘zaki o‘zbekcha gap (15–22 so‘z!). Raqamlar SO‘Z bilan ("bir yarim", "nol"), formula belgilari va inglizcha so‘zlarsiz!
2. "display_text": Chatda ko‘rinadigan 1–2 ta qisqa, aniq gap (qo‘shtirnoq uchun FAQAT «...» ishlat, ichki " belgisini ishlatma; KaTeX uchun "\\\\sin(x)").${
    hasAudio
      ? '\n3. "transcript": O‘quvchining ovozli xabarini aniq o‘zbekcha matnga yoz.'
      : ''
  }
4. "board_update": Mavzuga mos funksiya tanla ("Hosila nima?" -> fn:"0.25 * x^2", mode:"derivative", layers.tangent:true; "Integral siri" -> fn:"sin(x)", mode:"integral", bounds:[0, 3.14], layers.integral:true, layers.riemann:true, layers.tangent:false; "Parabola uchi" -> fn:"0.5 * x^2 - 1.5", mode:"derivative", layers.tangent:true; "x^3 - 3x grafigi" -> fn:"x^3 - 3*x", mode:"derivative", layers.tangent:true). Yangi mavzu/funksiya bo‘lsa "should_update": true, aks holda false.
5. "actions" (AVTONOM DARS XOREOGRAFIYASI): Gapirib tushuntirayotgan paytingda doskadagi P nuqtani ("move_x") yoki integral chegarasini ("move_b") 2–3 qadamda silliq yurgizib ko‘rsat!

FAQAT QAT'IY JSON QAYTAR (boshqa hech qanday izoh yozma):
{${hasAudio ? '\n  "transcript": "O‘quvchining aytgan gapi",' : ''}
  "speech": "Qisqa jonli o‘zbekcha gap, raqamlar so‘z bilan",
  "display_text": "Chatdagi qisqa tushunarli matn",
  "mood": "teacher",
  "patience_delta": 0,
  "board_update": {
    "should_update": true,
    "fn": "0.25 * x^2",
    "mode": "derivative",
    "x": 1.6,
    "bounds": [0, 3.14],
    "layers": { "derivative": false, "tangent": true, "integral": false, "riemann": false, "riemannN": 20 },
    "challenge": "Pushti P nuqtani f'(x) = 0 bo‘ladigan joyga olib bor!"
  },
  "actions": [
    { "delay": 0.2, "move_x": 1.6, "mood": "teacher" },
    { "delay": 1.4, "move_x": 0.0, "mood": "eureka" }
  ]
}`;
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

  // Attempt 1: Optimal fast non-thinking config tailored to Omni vs Text models
  const firstPayload = { ...basePayload };
  if (isDashScope) {
    firstPayload.enable_thinking = false;
    if (isOmni) {
      // DashScope Qwen Omni models require modalities=['text'] and reject response_format
      firstPayload.modalities = ['text'];
      delete firstPayload.response_format;
    }
  } else {
    firstPayload.reasoning_effort = 'none';
  }
  attempts.push(firstPayload);

  // Attempt 2: Strip optional flags only if upstream rejects unknown params with 400/422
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
    // Only retry next payload variant on 400/422 parameter rejection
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

  const systemPrompt = buildLiveTeacherSystemPrompt(
    boardState,
    currentChallenge,
    forceCalmAutoBrake,
    hasAudio
  );

  const historyMessages = rawMessages
    .slice(-6)
    .filter((m) => m && typeof m.content === 'string')
    .map((m) => ({
      role: m.role === 'assistant' ? 'assistant' : 'user',
      content: m.content.slice(0, 600),
    }));

  const textInstruction = isCheckAction
    ? `[Tekshirish] holat=${JSON.stringify(boardState)}. Topshiriq: "${currentChallenge}". Bahola!`
    : hasAudio
      ? `O‘quvchi ovozli xabar yubordi (holat=${JSON.stringify(boardState)}). Nutqni tushunib "transcript" ga yoz va Mirvik sifatida javob + doska "actions" xoreografiyasini qaytar.`
      : `Mavzu yoki savol: "${userText}" | holat=${JSON.stringify(boardState)}`;

  const candidateBaseUrls = explicitBaseUrl
    ? [explicitBaseUrl]
    : DASHSCOPE_REGIONAL_URLS;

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
        temperature: 0.3,
        max_tokens: 550,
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

        const display_text = sanitizeJargon(parsed.display_text || parsed.speech || '').trim();
        const rawSpeech = sanitizeJargon(parsed.speech || display_text).trim();

        if (!display_text) {
          lastDetail = 'LLM javobida display_text bo‘sh keldi.';
          continue;
        }

        const validMoods = [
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
        const parsedMood = String(parsed.mood || 'friendly').toLowerCase();
        const mood = forceCalmAutoBrake
          ? 'teacher'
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

        const rawActions = Array.isArray(parsed.actions) ? parsed.actions : [];
        const safeActions = rawActions
          .slice(0, 5)
          .filter((a) => a && typeof a === 'object')
          .map((a) => ({
            delay: Math.max(0, Math.min(12, Number(a.delay) || 0)),
            move_x: Number.isFinite(Number(a.move_x))
              ? Math.max(-4.8, Math.min(4.8, Number(a.move_x)))
              : undefined,
            move_b: Number.isFinite(Number(a.move_b))
              ? Math.max(-4.8, Math.min(4.8, Number(a.move_b)))
              : undefined,
            move_a: Number.isFinite(Number(a.move_a))
              ? Math.max(-4.8, Math.min(4.8, Number(a.move_a)))
              : undefined,
            mood: validMoods.includes(String(a.mood || '').toLowerCase())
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
            should_update: Boolean(rawBu.should_update !== false),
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
