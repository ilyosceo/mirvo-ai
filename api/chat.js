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

let cachedWorkingEndpoint = null;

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
    .replace(/([abcxytv])\s*(?:²|\^2)/gi, '$1 kvadrat')
    .replace(/([abcxytv])\s*(?:³|\^3)/gi, '$1 kub')
    .replace(/°/g, ' gradus ')
    .replace(/%/g, ' foiz ')
    .replace(/√/g, ' ildiz ostida ')
    .replace(/θ/g, ' teta ')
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

function repairLooseJson(str) {
  const out = String(str || '').replace(/,\s*([}\]])/g, '$1');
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
        const isClosingQuote = /^\s*(?::|\}|\]|,\s*"[a-zA-Z0-9_]+"\s*:|,\s*\{|$)/.test(rest);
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

  return rebuilt.replace(/(?<!\\)\\(?![\\"\/bfnrtu])/g, '\\\\');
}

function parseJsonSafe(raw) {
  const trimmed = String(raw || '')
    .replace(/^```(?:json)?/i, '')
    .replace(/```$/i, '')
    .trim();
  if (!trimmed) return null;
  try {
    return JSON.parse(trimmed);
  } catch {
    try {
      return JSON.parse(repairLooseJson(trimmed));
    } catch {
      return null;
    }
  }
}

function extractCleanHtml(rawHtml) {
  let html = String(rawHtml || '')
    .replace(/^```(?:html)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

  const doctypeIdx = html.search(/<!doctype\s+html/i);
  const htmlTagIdx = html.search(/<html[\s>]/i);
  if (doctypeIdx >= 0) {
    html = html.slice(doctypeIdx);
  } else if (htmlTagIdx >= 0) {
    html = `<!DOCTYPE html>\n${html.slice(htmlTagIdx)}`;
  } else if (html && !html.toLowerCase().includes('<html')) {
    html = `<!DOCTYPE html>\n<html lang="uz"><head><meta charset="UTF-8"><style>html,body{margin:0;padding:16px;width:100%;height:100%;overflow:hidden;background:#f8fafc;font-family:system-ui,sans-serif;box-sizing:border-box;}</style></head><body>${html}</body></html>`;
  }

  const endHtmlIdx = html.toLowerCase().lastIndexOf('</html>');
  if (endHtmlIdx >= 0) {
    html = html.slice(0, endHtmlIdx + 7);
  }
  return html;
}

function buildInfiniteSandboxSystemPrompt(hasAudio) {
  return `Sen MIRVIK — foydalanuvchi so‘ragan ISTALGAN mavzuni (ikkita poyezd, suv hovuzi va quvurlar, elektr zanjiri, fizika kuchlari, son o‘qi, tenglama, geometriya, funksiya, ehtimollik, iqtisodiyot, kimyo va h.k.) noldan JONLI INTERAKTIV SIMULYATSIYA qilib quradigan daho o‘zbek muhandis-ustozsan!

JAVOBNI QAT'IY 3 TA TEG KETMA-KETLIGIDA QAYTAR (hech qanday qo‘shimcha izoh va markdown \`\`\` yozma!):

1) DARHOL (~1s da) <HOOK>...</HOOK>:
<HOOK>{"mood":"eureka",${hasAudio ? '"transcript":"o‘quvchi ovozda nima degani",' : ''}"text":"Zerikarsiz, o‘quvchi ilgari eshitmagan 2 gaplik qiziqarli hayotiy ilmoq!","speech":"Barcha raqam va belgilar so‘z bilan yozilgan 2–3 gaplik jonli og‘zaki kirish"}</HOOK>
- Gapni HECH QACHON "Hoy", "Hey", "Shoshma", "Polvon" bilan boshlama!
- "mood" qiymati: "teasing" | "eureka" | "teacher" | "friendly" | "shocked".

2) INTERAKTIV SIMULYATSIYA <SANDBOX title="Aniq o‘zbekcha sarlavha">...</SANDBOX>:
<SANDBOX title="Mavzu sarlavhasi">
<!DOCTYPE html>
<html lang="uz">
...to‘liq mustaqil HTML + CSS + inline SVG/Canvas + Vanilla JS...
</html>
</SANDBOX>

QAT'IY VIZUAL VA TEXNIK QOIDALAR (<SANDBOX> UCHUN):
1. TASHQI KUTUBXONA VA CDN TAQIQLANGAN! Faqat 100% mustaqil toza HTML5 + CSS + inline SVG yoki HTML5 Canvas + xatosiz Vanilla JS yoz.
2. DIZAYN VA O‘LCHAM:
   - Fon toza oq / och kulrang (#ffffff va #f8fafc), kartalar oq (#ffffff, border: 1px solid #e2e8f0, border-radius: 16px), matn to‘q ko‘mir (#0f172a), aksent ranglar (#2563eb ko‘k, #10b981 yashil, #f59e0b kahrabo, #ef4444 qizil).
   - 100% responsive va scrollsiz sig‘sin: \`html, body { margin: 0; padding: 0; width: 100%; height: 100%; overflow: hidden; background: #f8fafc; font-family: system-ui, -apple-system, sans-serif; box-sizing: border-box; }\`
   - 520px balandlikdagi oynaga ideal joylashsin (yuqorida/chapda jonli vizual SVG/Canvas sahna ~68% joy, pastda/o‘ngda ixcham boshqaruv slayderlari va jonli raqamli ko‘rsatkichlar ~32% joy).
3. INTERAKTIVLIK (SHART):
   - Kamida 2 ta qo‘l bilan boshqariladigan element bo‘lsin: masalan \`<input type="range">\` slayderlar, "Boshlash / To‘xtatish / Qayta" tugmalari yoki barmoq bilan suriladigan (pointerdown/pointermove) SVG/Canvas obyektlar!
   - Har bir o‘zgarishda ekranda REAL VAQTDA o‘zgaradigan aniq sonli ko‘rsatkichlar (masalan: Masofa, Uchrashish vaqti, Suv sathi %, Tok kuchi, Natija) ko‘rinib tursin!
   - Mavzuning O‘ZINI jonli chiz: poyezd so‘ralsa relsda harakatlanadigan 2 ta poyezd; quvur/hovuz so‘ralsa krani ochilib suvi ko‘tariladigan idish; elektr zanjiri so‘ralsa batareya, lampochka yorqinligi va oqayotgan elektronlar; manfiy sonlar so‘ralsa sakraydigan son o‘qi yoki +1/-1 sharlar; funksiya/geometriya so‘ralsa silliq interaktiv chizma!
4. SOF O‘ZBEK TILI: Barcha yozuvlar, tugmalar, o‘lchov birliklari va ko‘rsatkichlar 100% tabiiy o‘zbek tilida bo‘lsin.
5. TELEMETRIYA (SHART): Foydalanuvchi har safar slayder/tugmani o‘zgartirganda quyidagini chaqir:
   \`window.parent.postMessage({ type: 'MIRVO_TELEMETRY', payload: { ...asosiy_parametrlar_va_natija } }, '*');\`
6. IXCHAMLIK VA TEZLIK QOIDASI (JUDA MUHIM!):
   - Kodni IXCHAM, TOZA va ZICH yoz: jami HTML **90–135 qator** atrofida bo‘lsin (uzun CSS izohlari, keraksiz bo‘sh qatorlar va takroriy kod YOZMA; CSS qoidalarini bir qatorli ixcham yoz)!
   - DOM elementlarni olishda xatosiz Vanilla JS yoz va ALBATTA \`</html></SANDBOX>\` hamda \`<EXAM>...\` teglarini oxirigacha to‘liq yop!

3) IMTIHON SAVOLLARI <EXAM>...</EXAM>:
<EXAM>[{"id":"q1","prompt":"Simulyatsiyada [aniq parametrni aniq qiymatga] qo‘yib ko‘r: natija nechaga teng chiqdi?","answer":"12","accepted_answers":["12","12 soat"],"hint":"Slayderni aytilgan qiymatga surib, ekrandagi natija ko‘rsatkichiga qara (tayyor javobni aytma!)"},{"id":"q2","prompt":"2-amaliy hisoblash savoli","answer":"...","accepted_answers":["..."],"hint":"Yo‘naltiruvchi Sokrat ishorasi"}]</EXAM>
- 2 yoki 3 ta savol bo‘lsin va ular AYNAN SHU SIMULYATSIYADA o‘quvchi slayder/tugmalarni o‘ynab topa oladigan aniq sonlarga asoslansin!`;
}

function buildFixCodeSystemPrompt() {
  return `Sen HTML5 + Vanilla JS simulyatsiya xatolarini tuzatuvchi muhandissan.
Berilgan HTML kodda JavaScript xatosi yuz berdi. Dizaynni, o‘zbekcha yozuvlarni, slayderlarni va \`window.parent.postMessage({ type: 'MIRVO_TELEMETRY', ... }, '*')\` mantiqini saqlab qolgan holda xatoni to‘liq tuzat.
FAQAT tuzatilgan to‘liq \`<!DOCTYPE html>...</html>\` kodni qaytar, hech qanday izoh yoki markdown \`\`\` yozma!`;
}

function normalizeHookPayload(rawStr) {
  const obj = parseJsonSafe(rawStr);
  if (!obj || typeof obj !== 'object') return null;
  const text = stripRepetitiveOpeners(obj.text || obj.display_text || '');
  if (!text) return null;
  const moodRaw = String(obj.mood || 'eureka').toLowerCase();
  const mood = VALID_MOODS.includes(moodRaw) ? moodRaw : 'eureka';
  const speech = cleanSpeechForModalTts(obj.speech || text);
  return {
    type: 'hook',
    mood,
    text,
    speech,
    transcript:
      typeof obj.transcript === 'string' && obj.transcript.trim()
        ? obj.transcript.trim()
        : undefined,
  };
}

function normalizeExamPayload(rawStr) {
  const parsed = parseJsonSafe(rawStr);
  const rawArr = Array.isArray(parsed)
    ? parsed
    : parsed && typeof parsed === 'object' && Array.isArray(parsed.questions)
      ? parsed.questions
      : [];

  const questions = rawArr
    .slice(0, 4)
    .filter((q) => q && typeof q === 'object')
    .map((q, idx) => {
      const answer = String(q.answer ?? q.expected_answer ?? q.expected ?? '').trim();
      const accepted = Array.isArray(q.accepted_answers)
        ? q.accepted_answers.map((x) => String(x).trim()).filter(Boolean)
        : [];
      if (answer && !accepted.includes(answer)) {
        accepted.unshift(answer);
      }
      return {
        id: typeof q.id === 'string' && q.id.trim() ? q.id.trim() : `q-${idx + 1}`,
        prompt: stripRepetitiveOpeners(q.prompt || q.question || `${idx + 1}-savolni yeching.`),
        answer: answer || '0',
        accepted_answers: accepted.length > 0 ? accepted : ['0'],
        hint: stripRepetitiveOpeners(
          q.hint || 'Yuqoridagi simulyatsiyada slayderlarni o‘zgartirib ko‘rsatkichni tekshir!'
        ),
      };
    });

  if (questions.length === 0) return null;
  return { type: 'exam', questions };
}

function buildFallbackSandboxHtml(topicText) {
  const safeTitle = String(topicText || 'Interaktiv tajriba')
    .replace(/[<>&"]/g, '')
    .slice(0, 70);
  return `<!DOCTYPE html>
<html lang="uz">
<head>
<meta charset="UTF-8" />
<style>
  * { box-sizing: border-box; }
  html, body { margin: 0; padding: 0; width: 100%; height: 100%; overflow: hidden; background: #f8fafc; font-family: system-ui, -apple-system, sans-serif; color: #0f172a; }
  .wrap { display: flex; flex-direction: column; height: 100%; padding: 16px; gap: 12px; }
  .stage { flex: 1; background: #ffffff; border: 1px solid #e2e8f0; border-radius: 18px; display: flex; align-items: center; justify-content: center; position: relative; overflow: hidden; }
  .controls { background: #ffffff; border: 1px solid #e2e8f0; border-radius: 16px; padding: 12px 16px; display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 14px; }
  .ctrl { display: flex; align-items: center; gap: 10px; font-size: 13px; font-weight: 700; }
  .badge { background: #eff6ff; color: #1d4ed8; border: 1px solid #bfdbfe; padding: 6px 12px; border-radius: 12px; font-weight: 800; font-size: 13px; }
  input[type=range] { accent-color: #2563eb; width: 130px; cursor: pointer; }
</style>
</head>
<body>
<div class="wrap">
  <div class="stage">
    <svg id="svg" viewBox="0 0 600 260" width="100%" height="100%">
      <line x1="40" y1="210" x2="560" y2="210" stroke="#cbd5e1" stroke-width="3" />
      <rect id="barA" x="140" y="110" width="90" height="100" rx="12" fill="#2563eb" />
      <rect id="barB" x="270" y="130" width="90" height="80" rx="12" fill="#10b981" />
      <rect id="barSum" x="410" y="50" width="90" height="160" rx="12" fill="#f59e0b" />
      <text x="185" y="235" text-anchor="middle" font-size="13" font-weight="700" fill="#334155">1-miqdor (A)</text>
      <text x="315" y="235" text-anchor="middle" font-size="13" font-weight="700" fill="#334155">2-miqdor (B)</text>
      <text x="455" y="235" text-anchor="middle" font-size="13" font-weight="700" fill="#334155">Jami (A + B)</text>
      <text x="300" y="28" text-anchor="middle" font-size="15" font-weight="800" fill="#0f172a">${safeTitle}</text>
    </svg>
  </div>
  <div class="controls">
    <label class="ctrl">A = <span id="valA">5</span> <input id="slA" type="range" min="1" max="12" value="5" /></label>
    <label class="ctrl">B = <span id="valB">4</span> <input id="slB" type="range" min="1" max="12" value="4" /></label>
    <div class="badge" id="out">Natija: A + B = 9 · A × B = 20</div>
  </div>
</div>
<script>
  const slA = document.getElementById('slA');
  const slB = document.getElementById('slB');
  function sync() {
    const a = Number(slA.value);
    const b = Number(slB.value);
    document.getElementById('valA').textContent = a;
    document.getElementById('valB').textContent = b;
    const hA = a * 7;
    const hB = b * 7;
    const hS = (a + b) * 7;
    const barA = document.getElementById('barA');
    const barB = document.getElementById('barB');
    const barS = document.getElementById('barSum');
    barA.setAttribute('y', 210 - hA); barA.setAttribute('height', hA);
    barB.setAttribute('y', 210 - hB); barB.setAttribute('height', hB);
    barS.setAttribute('y', 210 - hS); barS.setAttribute('height', hS);
    document.getElementById('out').textContent = 'Natija: A + B = ' + (a + b) + ' · A × B = ' + (a * b);
    window.parent.postMessage({ type: 'MIRVO_TELEMETRY', payload: { a, b, sum: a + b, product: a * b } }, '*');
  }
  slA.addEventListener('input', sync);
  slB.addEventListener('input', sync);
  sync();
</script>
</body>
</html>`;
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

async function callUpstreamChat(endpoint, apiKey, basePayload, isDashScope, isOmni, streamMode) {
  const attempts = [];

  const first = { ...basePayload, stream: streamMode };
  if (isDashScope) {
    first.enable_thinking = false;
    if (isOmni) first.modalities = ['text'];
  } else {
    first.reasoning_effort = 'none';
  }
  attempts.push(first);

  const second = { ...basePayload, stream: streamMode };
  if (isOmni && isDashScope) {
    second.modalities = ['text'];
  }
  attempts.push(second);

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

    if (resp.ok && (!streamMode || resp.body)) {
      return { ok: true, resp };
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

  const candidateBaseUrls = explicitBaseUrl
    ? [explicitBaseUrl]
    : cachedWorkingEndpoint
      ? [
          cachedWorkingEndpoint,
          ...DASHSCOPE_REGIONAL_URLS.filter((u) => u !== cachedWorkingEndpoint),
        ]
      : DASHSCOPE_REGIONAL_URLS;

  /* ==========================================================================
     MODE B: AUTO-FIX SANDBOX (`mode === "fix_code"`)
     ========================================================================== */
  if (body.mode === 'fix_code') {
    const brokenHtml = String(body.html || '').slice(0, 18000);
    const runtimeError = String(body.error || 'Unknown JS error').slice(0, 400);
    const topicPrompt = String(body.topicPrompt || '').slice(0, 200);

    if (!brokenHtml) {
      res.status(400).json({ ok: false, error: 'Missing broken html' });
      return;
    }

    for (const baseUrl of candidateBaseUrls) {
      const isDashScope = baseUrl.includes('aliyuncs.com');
      const endpoint = baseUrl.endsWith('/chat/completions')
        ? baseUrl
        : `${baseUrl}/chat/completions`;
      const models = resolveModelCandidates(configuredModel, baseUrl, false);

      for (const modelName of models) {
        const isOmni = modelName.toLowerCase().includes('omni');
        try {
          const opened = await callUpstreamChat(
            endpoint,
            rawApiKey,
            {
              model: modelName,
              messages: [
                { role: 'system', content: buildFixCodeSystemPrompt() },
                {
                  role: 'user',
                  content: `Mavzu: ${topicPrompt}\nIframe ichidagi JS xatosi: ${runtimeError}\n\nTuzatilishi kerak bo‘lgan HTML:\n${brokenHtml}`,
                },
              ],
              temperature: 0.15,
              max_tokens: 3500,
            },
            isDashScope,
            isOmni,
            false
          );

          if (!opened.ok) {
            if (opened.status === 401 && !explicitBaseUrl) break;
            continue;
          }

          cachedWorkingEndpoint = baseUrl;
          const data = await opened.resp.json();
          const content = data?.choices?.[0]?.message?.content || '';
          const fixedHtml = extractCleanHtml(content);
          if (fixedHtml && fixedHtml.includes('<html')) {
            res.status(200).json({ ok: true, html: fixedHtml });
            return;
          }
        } catch {
          // try next fallback model
        }
      }
    }

    res.status(502).json({ ok: false, error: 'Auto-fix failed' });
    return;
  }

  /* ==========================================================================
     MODE A: 3-STAGE NDJSON STREAMING (`hook` -> `sandbox` -> `exam`)
     ========================================================================== */
  const userText = String(body.userText || '').trim();
  const rawAudioB64 = String(body.audioBase64 || '')
    .trim()
    .replace(/^data:[^,]+,/, '');
  const hasAudio = rawAudioB64.length > 64;
  const rawMessages = Array.isArray(body.messages) ? body.messages : [];

  const systemPrompt = buildInfiniteSandboxSystemPrompt(hasAudio);

  const historyMessages = rawMessages
    .slice(-4)
    .filter((m) => m && typeof m.content === 'string' && m.content.trim())
    .map((m) => ({
      role: m.role === 'assistant' ? 'assistant' : 'user',
      content: m.content.slice(0, 350),
    }));

  const textInstruction = hasAudio
    ? `O‘quvchi ovozli savol yubordi${userText ? ` (${userText})` : ''}. Ovozni eshitib ketma-ket <HOOK>...</HOOK>, <SANDBOX title="..."><!DOCTYPE html>...</SANDBOX> va <EXAM>...</EXAM> qaytar!`
    : `O‘quvchi so‘radi: «${userText}». Aynan shu savolning o‘zi uchun noldan jonli, qo‘l bilan boshqariladigan interaktiv simulyatsiya va imtihon tuzib <HOOK>...</HOOK>, <SANDBOX title="..."><!DOCTYPE html>...</SANDBOX> va <EXAM>...</EXAM> tartibida qaytar!`;

  let lastDetail = 'Upstream javob qaytarmadi.';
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

      try {
        const opened = await callUpstreamChat(
          endpoint,
          rawApiKey,
          {
            model: modelName,
            messages: [
              { role: 'system', content: systemPrompt },
              ...historyMessages,
              { role: 'user', content: userContent },
            ],
            temperature: 0.3,
            max_tokens: 4800,
          },
          isDashScope,
          isOmni,
          true
        );

        if (!opened.ok || !opened.resp?.body) {
          lastDetail = `HTTP ${opened.status} (${modelName} @ ${baseUrl}): ${String(opened.errText).slice(0, 200)}`;
          if (opened.status === 401 && !explicitBaseUrl) {
            break;
          }
          authenticatedRegion = true;
          continue;
        }

        authenticatedRegion = true;
        cachedWorkingEndpoint = baseUrl;

        res.statusCode = 200;
        res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
        res.setHeader('Cache-Control', 'no-cache, no-transform');
        res.setHeader('Connection', 'keep-alive');
        res.setHeader('X-Accel-Buffering', 'no');
        res.setHeader('X-LLM-Model', modelName);
        if (typeof res.flushHeaders === 'function') {
          res.flushHeaders();
        }

        const reader = opened.resp.body.getReader();
        const decoder = new TextDecoder('utf-8');
        let sseBuffer = '';
        let fullStreamText = '';
        let hookEmitted = false;
        let sandboxEmitted = false;
        let examEmitted = false;

        const scanAndEmitStages = () => {
          // 1. Emit `hook` immediately as soon as `</HOOK>` arrives (~1s!)
          if (!hookEmitted) {
            const hookMatch = fullStreamText.match(/<HOOK[^>]*>([\s\S]*?)<\/HOOK>/i);
            if (hookMatch) {
              const hookEv = normalizeHookPayload(hookMatch[1]);
              if (hookEv) {
                hookEmitted = true;
                res.write(`${JSON.stringify(hookEv)}\n`);
              }
            } else {
              // Fallback if LLM emitted raw NDJSON line `{"type":"hook",...}\n`
              const ndHook = fullStreamText.match(/(\{"type"\s*:\s*"hook"[^\n]*\})\s*\n/);
              if (ndHook) {
                const hookEv = normalizeHookPayload(ndHook[1]);
                if (hookEv) {
                  hookEmitted = true;
                  res.write(`${JSON.stringify(hookEv)}\n`);
                }
              }
            }
          }

          // 2. Emit `sandbox` immediately as soon as `</SANDBOX>` arrives!
          if (!sandboxEmitted) {
            const sbMatch = fullStreamText.match(
              /<SANDBOX(?:\s+title="([^"]*)")?[^>]*>([\s\S]*?)<\/SANDBOX>/i
            );
            if (sbMatch) {
              const title = (sbMatch[1] || userText || 'Interaktiv simulyatsiya').trim();
              const html = extractCleanHtml(sbMatch[2]);
              if (html) {
                sandboxEmitted = true;
                res.write(
                  `${JSON.stringify({
                    type: 'sandbox',
                    title,
                    html,
                  })}\n`
                );
              }
            }
          }

          // 3. Emit `exam` immediately as soon as `</EXAM>` arrives!
          if (!examEmitted) {
            const exMatch = fullStreamText.match(/<EXAM[^>]*>([\s\S]*?)<\/EXAM>/i);
            if (exMatch) {
              const examEv = normalizeExamPayload(exMatch[1]);
              if (examEv) {
                examEmitted = true;
                res.write(`${JSON.stringify(examEv)}\n`);
              }
            }
          }
        };

        try {
          while (true) {
            const { value, done } = await reader.read();
            if (done) break;
            sseBuffer += decoder.decode(value, { stream: true });

            let nl = sseBuffer.indexOf('\n');
            while (nl !== -1) {
              const rawLine = sseBuffer.slice(0, nl).trim();
              sseBuffer = sseBuffer.slice(nl + 1);
              nl = sseBuffer.indexOf('\n');

              if (!rawLine || !rawLine.startsWith('data:')) continue;
              const dataStr = rawLine.slice(5).trim();
              if (!dataStr || dataStr === '[DONE]') continue;

              try {
                const sseObj = JSON.parse(dataStr);
                const delta = sseObj?.choices?.[0]?.delta?.content;
                if (typeof delta === 'string' && delta.length > 0) {
                  fullStreamText += delta;
                  scanAndEmitStages();
                }
              } catch {
                // ignore non-JSON SSE control frames
              }
            }
          }

          scanAndEmitStages();
        } catch {
          // Stream interrupted — recover gracefully below
        }

        // Recovery if `<HOOK>`, `<SANDBOX>`, or `<EXAM>` was truncated or unclosed at EOF
        if (!hookEmitted) {
          const fallbackText =
            'Keling, bu jarayonni quruq qoidasiz — o‘zingiz boshqaradigan jonli modelda sinab ko‘ramiz!';
          res.write(
            `${JSON.stringify({
              type: 'hook',
              mood: 'teacher',
              text: fallbackText,
              speech: cleanSpeechForModalTts(fallbackText),
            })}\n`
          );
        }

        if (!sandboxEmitted) {
          // Check if LLM wrote `<!DOCTYPE html...</html>` without `<SANDBOX>` tags
          const rawHtmlMatch = fullStreamText.match(/(<!DOCTYPE\s+html[\s\S]*?<\/html>)/i);
          const recoveredHtml = rawHtmlMatch
            ? extractCleanHtml(rawHtmlMatch[1])
            : buildFallbackSandboxHtml(userText);
          res.write(
            `${JSON.stringify({
              type: 'sandbox',
              title: userText || 'Interaktiv laboratoriya',
              html: recoveredHtml,
            })}\n`
          );
        }

        if (!examEmitted) {
          res.write(
            `${JSON.stringify({
              type: 'exam',
              questions: [
                {
                  id: 'fb-q1',
                  prompt:
                    'Simulyatsiyada A = 5 va B = 4 bo‘lganda A + B yig‘indi nechaga teng bo‘ladi?',
                  answer: '9',
                  accepted_answers: ['9', '+9'],
                  hint: 'Slayderlarda A ni 5 ga, B ni 4 ga qo‘yib pastdagi ko‘rsatkichga qarang.',
                },
                {
                  id: 'fb-q2',
                  prompt: 'A = 6 va B = 5 qilib qo‘ysangiz, A × B ko‘paytma nechaga teng chiqadi?',
                  answer: '30',
                  accepted_answers: ['30'],
                  hint: 'Olti va besh sonlari ko‘paytmasini simulyatorda tekshiring.',
                },
              ],
            })}\n`
          );
        }

        res.end();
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
    devMessage: `LLM sandbox streaming muvaffaqiyatsiz: ${lastDetail}`,
  });
}
