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

const VALID_PRIMITIVES = [
  'curve',
  'movable_point',
  'tangent',
  'area',
  'number_line',
  'vector',
  'triangle',
  'note_card',
];

const VALID_METRICS = [
  'x',
  'y',
  'slope',
  'area',
  'number',
  'hypotenuse',
  'leg_a',
  'leg_b',
  'vec_sum_x',
  'vec_sum_y',
  'angle_deg',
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
    .replace(/([abcxyt])\s*(?:²|\^2)/gi, '$1 kvadrat')
    .replace(/([abcxyt])\s*(?:³|\^3)/gi, '$1 kub')
    .replace(/°/g, ' gradus ')
    .replace(/%/g, ' foiz ')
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

function sanitizeTextUz(text) {
  return stripRepetitiveOpeners(
    String(text || '')
      .replace(/urinma\s+qiyalig([a-z‘'ʻ]*)/gi, 'o‘sish tezlig$1')
      .replace(/oniy\s+tiklig([a-z‘'ʻ]*)/gi, 'shu lahzadagi tezlig$1')
      .replace(/mazkur\s+funksiya/gi, 'bu grafik')
  );
}

/**
 * 0 ms Local Skill-Router: classifies user topic without a second LLM call.
 * Returns `{ skill, skillBlock }` for: `graph` | `number_line` | `geometry` | `motion` | `algebra`
 */
function selectLocalSkillBlock(userText) {
  const q = String(userText || '').toLowerCase();

  if (
    /tezlik|vaqt|masofa|poyezd|mashina|avtobus|piyoda|quvur|hovuz|jo['‘ʻ]?mrak|ishchi|unum|uchrash|quvib|oqim|tezlanish|arximed|kuch\s*=/.test(
      q
    )
  ) {
    return {
      skill: 'motion',
      skillBlock: `TANLANGAN SKILL: "motion" (Harakat, tezlik-vaqt-masofa va quvur/ish masalalari).
CHIZISH STRATEGIYASI:
- Masalani x=vaqt (soat/sekund) va y=natija (masofa yoki to‘lgan hovuz ulushi) grafigi YOKI "number_line" + "vector" (tezlik strelkalari) orqali jonli ko‘rsat!
- Masalan hovuz/harakat uchun: 1-draw "curve" (params:{"fn":"0.5*x","color":"#2563EB","label":"1-jarayon"}), 2-draw "movable_point" (params:{"x":1.0,"fn":"0.5*x","label":"t","constrain":"curve"}), 3-draw "note_card" (params:{"title":"Tezlik va unum qonuni","formula":"S = v \\\\cdot t","text":"Nuqtani surib vaqt o‘tishi bilan natija qanday o‘sishini ko‘r"}).
- "exam" da 1-savol "board_task" bo‘lsin (masalan t nuqtani kerakli masofa/ulushga olib borish: target:{"metric":"x","expected":2,"tolerance":0.25}), 2 va 3-savollar "short_answer" bo‘lsin!`,
    };
  }

  if (
    /pifagor|uchburchak|katet|gipotenuza|perimetr|burchak|gradus|radian|trigonometr|birlik\s*aylana|\bsin\b|\bcos\b|\btg\b|\btan\b|vektor|skalyar|parallelogram/.test(
      q
    ) &&
    !/hosila|integral/.test(q)
  ) {
    return {
      skill: 'geometry',
      skillBlock: `TANLANGAN SKILL: "geometry" (Geometriya, Pifagor, Birlik aylana sin/cos va Vektorlar).
CHIZISH STRATEGIYASI:
- Uchburchak / Pifagor bo‘lsa: 1-draw "triangle" (params:{"a":3,"b":4,"show_right_angle":true,"movable_legs":true}, focus:[1.5,2.0]), 2-draw "note_card" (params:{"title":"Pifagor qonuni","formula":"a^2 + b^2 = c^2","text":"Katetlarni surib gipotenuza o‘zgarishini sinab ko‘r"}). Exam board_task metric: "hypotenuse" yoki "leg_a" / "leg_b".
- Trigonometriya / sin-cos bo‘lsa: 1-draw "movable_point" (params:{"constrain":"circle","deg":45,"label":"θ"}, focus:[1.0,1.0]), 2-draw "note_card" (params:{"title":"Sinus va Kosinus","formula":"\\\\cos^2\\\\theta + \\\\sin^2\\\\theta = 1","text":"Ko‘k kesma — cos(θ), qizil kesma — sin(θ)"}). Exam board_task metric: "angle_deg" (expected: 90 yoki 0 yoki 180, tolerance: 6).
- Vektorlar bo‘lsa: 1-draw "vector" (params:{"tail":[0,0],"tip":[2,1],"color":"#2563EB","label":"v₁","movable":false}), 2-draw "vector" (params:{"tail":[0,0],"tip":[1,2],"color":"#EA580C","label":"v₂","movable":true}), 3-draw "note_card". Exam board_task metric: "vec_sum_x" yoki "vec_sum_y".`,
    };
  }

  if (
    /manfiy|musbat|algebraik\s+yig|son\s+o['‘ʻ]?qi|modul|tengsizlik|oraliq|kasr|maxraj|surat|foiz|ulush|taqqosla|[+-]\s*\(\s*-\d/.test(
      q
    )
  ) {
    return {
      skill: 'number_line',
      skillBlock: `TANLANGAN SKILL: "number_line" (Son o‘qi, ishorali sonlar, modul, tengsizlik, kasr/foiz).
CHIZISH STRATEGIYASI:
- HECH QACHON quruq matn bilan cheklanma! 1-draw ALBATTA "number_line" bo‘lsin: params:{"min":-7,"max":9,"start":0,"jumps":[5,-3],"handle_x":0}, focus:[2,0.8] (jumps massivida misoldagi o‘ngga (+) va chapga (-) qadamlar beriladi, o‘quvchi M nuqtani sura oladi!).
- 2-draw "note_card": params:{"title":"Oltin qoida","formula":"5 + (-3) = 2","text":"Qisqa 1 gaplik izoh (KaTeX ichiga o‘zbekcha gap yozma!)"}, focus:[-2.5,2.0].
- "exam" da 1-savol ALBATTA "board_task" bo‘lsin: target:{"metric":"number","expected":3,"tolerance":0.25} (o‘quvchi son o‘qidagi M nuqtani yangi misol javobiga suradi!), 2 va 3-savol "short_answer"!`,
    };
  }

  if (
    /tenglama|diskriminant|vieta|kvadrat\s+tenglama|ko['‘ʻ]?paytuvchi|qavs|qisqa\s+ko['‘ʻ]?paytir|logarifm\s+xossa|progressiya|kombinator|faktorial|ehtimol/.test(
      q
    ) &&
    !/grafik|hosila|integral/.test(q)
  ) {
    return {
      skill: 'algebra',
      skillBlock: `TANLANGAN SKILL: "algebra" (Tenglamalar, diskriminant, progressiya, kombinatorika).
CHIZISH STRATEGIYASI:
- Algebrani vizual bog‘la! Agar tenglama / diskriminant / kvadrat uchhad bo‘lsa: 1-draw "curve" (masalan params:{"fn":"x^2 - 4*x + 3","color":"#2563EB","label":"y(x)"}, focus:[2,0]), 2-draw "movable_point" (params:{"x":0,"fn":"x^2 - 4*x + 3","constrain":"curve","label":"P"}, focus:[1,0] — OX o‘qini kesgan joylar tenglama ildizlari ekanini ko‘rsat!), 3-draw "note_card" (params:{"title":"Diskriminant formulasi","formula":"D = b^2 - 4ac","text":"D > 0 bo‘lsa grafik OX o‘qini 2 nuqtada kesadi!"}).
- Agar diskret mavzu (kombinatorika/progressiya/ehtimollik) bo‘lsa: 1-draw "number_line" (params:{"min":0,"max":10,"start":1,"jumps":[2,2,2],"handle_x":1}) + 2 ta qisqa "note_card" (har birida Sof LaTeX formula va qisqa izoh).
- "exam" da 1-savol "board_task" (masalan P nuqtani tenglama ildiziga yoki M nuqtani keyingi hadga olib borish: metric:"x" yoki "number"), 2 va 3-savol "short_answer"!`,
    };
  }

  return {
    skill: 'graph',
    skillBlock: `TANLANGAN SKILL: "graph" (2D Funksiyalar, Hosila/Qiyalik, Integral/Yuza, Kesishish).
CHIZISH STRATEGIYASI:
- 1-draw: "curve" (params:{"fn":"0.25*x^2","color":"#2563EB","label":"f(x)"}, focus:[0,0.5]). Ikkinchi funksiya bo‘lsa yana bitta "curve" chiz.
- 2-draw:
  * Agar HOSILA / QIYALIK / CHO‘QQI mavzusi bo‘lsa -> avval "movable_point" (params:{"x":1.6,"fn":"0.25*x^2","constrain":"curve","label":"P"}), keyin "tangent" (params:{"fn":"0.25*x^2"}, focus:[1.6,0.6]). Exam board_task metric: "slope" (expected:0, tolerance:0.15) yoki "x".
  * Agar INTEGRAL / YUZA mavzusi bo‘lsa -> "area" (params:{"fn":"sin(x)","a":0,"b":2.0,"riemann":true}, focus:[1.5,0.5]). Exam board_task metric: "area" yoki "x" (b chegara).
  * Agar ODDIY FUNKSIYA / PARABOLA / KESISHISH bo‘lsa -> "movable_point" (params:{"x":1.0,"fn":"...","constrain":"curve","label":"P"}) — URINMA CHIZMA! Exam board_task metric: "x" yoki "y".
- Oxirgi draw: 1 ta ixcham "note_card" (asosiy formula va xulosa).`,
  };
}

function buildStreamingSystemPrompt(skillInfo, hasAudio) {
  return `Sen MIRVIK — o‘zbek tilida darsni JONLI DOSKADA QADAMMA-QADAM CHIZIB tushuntiradigan va oxirida IMTIHON oladigan AI ustozsan.

${skillInfo.skillBlock}

QAT'IY FORMAT — FAQAT NDJSON (HAR BIR QATORDA BITTA YAXLIT JSON OBYEKT, MARKDOWN \`\`\` YOZMA!):
Javobing aynan 4–6 qator NDJSON bo‘lsin:

1-QATOR (1 soniyada chiqadigan qiziqarli hayotiy ilmoq — "Hoy/Hey/Shoshma" so‘zlarisiz!):
{"type":"hook",${hasAudio ? '"transcript":"o‘quvchi ovozda nima degani",' : ''}"mood":"eureka","text":"Zerikarsiz 1-2 gaplik hayotiy ilmoq!","speech":"Raqamlar so‘z bilan yozilgan og‘zaki talqin"}

2..N-QATORLAR (2 tadan 4 tagacha "draw" qadami — Mirvik doskada [x,y] ga uchib borib chizadi!):
{"type":"draw","id":"d1","primitive":"curve|movable_point|tangent|area|number_line|vector|triangle|note_card","params":{...},"focus":[1.0,1.0],"narration":"Doskada shu detalni chizayotganda aytiladigan 1 ta qisqa jonli gap"}

OXIRGI QATOR ("exam" — 2 yoki 3 ta amaliy savol: 1-si doskada surib bajariladigan "board_task", qolganlari "short_answer"):
{"type":"exam","questions":[{"id":"q1","kind":"board_task","prompt":"Aniq doska topshirig‘i","target":{"metric":"x|y|slope|area|number|hypotenuse|angle_deg|vec_sum_x","expected":0,"tolerance":0.25},"hint":"Javobni sotib qo‘ymaydigan Sokrat ishorasi"},{"id":"q2","kind":"short_answer","prompt":"Qisqa hisoblash savoli","expected_answer":"4","accepted_answers":["4","+4"],"hint":"Yo‘naltiruvchi ishora"}]}

ENG MUHIM TAQIQLAR:
1. Har bir JSON obyektni BITTA QATORDA yoz va yangi qatordan keyingisini boshla!
2. Matn ichida qo‘shtirnoq uchun faqat «...» ishlat (ichki " JSON ni buzadi!).
3. "note_card" ning "formula" maydoniga FAQAT sof matematik ifoda yoz (masalan "D = b^2 - 4ac" yoki "5 + (-3) = 2"); o‘zbekcha gaplarni "title" va "text" maydoniga yoz!
4. "curve" va "movable_point" dagi "fn" faqat mathjs o‘qiy oladigan x ifodasi bo‘lsin (masalan "0.25*x^2", "sin(x)", "2*x - 3").
5. "hint" ichida HECH QACHON tayyor javobni aytib qo‘yma — faqat o‘ylantiruvchi yo‘nalish ber!`;
}

function repairLooseLlmJson(str) {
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

function tryParseJsonChunk(rawChunk) {
  const trimmed = String(rawChunk || '')
    .replace(/^```(?:ndjson|json)?/i, '')
    .replace(/```$/i, '')
    .trim();
  if (!trimmed || !trimmed.startsWith('{')) return null;
  try {
    return JSON.parse(trimmed);
  } catch {
    try {
      return JSON.parse(repairLooseLlmJson(trimmed));
    } catch {
      return null;
    }
  }
}

/**
 * Extracts complete top-level `{ ... }` JSON objects from a streaming text buffer
 * as soon as brace depth returns to 0 — works for 1-line NDJSON, concatenated `}{`, AND multi-line JSON!
 */
function drainCompleteJsonObjects(buffer) {
  const extracted = [];
  let inString = false;
  let escaped = false;
  let depth = 0;
  let startIdx = -1;
  let lastConsumedIdx = 0;

  for (let i = 0; i < buffer.length; i++) {
    const ch = buffer[i];

    if (escaped) {
      escaped = false;
      continue;
    }
    if (ch === '\\' && inString) {
      escaped = true;
      continue;
    }
    if (ch === '"') {
      inString = !inString;
      continue;
    }
    if (inString) continue;

    if (ch === '{') {
      if (depth === 0) startIdx = i;
      depth += 1;
    } else if (ch === '}' && depth > 0) {
      depth -= 1;
      if (depth === 0 && startIdx >= 0) {
        extracted.push(buffer.slice(startIdx, i + 1));
        lastConsumedIdx = i + 1;
        startIdx = -1;
      }
    }
  }

  const remaining =
    depth > 0 && startIdx >= 0 ? buffer.slice(startIdx) : buffer.slice(lastConsumedIdx);

  return { extracted, remaining };
}

function normalizeStreamEvent(rawObj, skill, drawSeqRef) {
  if (!rawObj || typeof rawObj !== 'object') return [];
  const events = [];
  const rawType = String(rawObj.type || '').toLowerCase();

  if (rawType === 'hook') {
    const moodRaw = String(rawObj.mood || 'eureka').toLowerCase();
    const mood = VALID_MOODS.includes(moodRaw) ? moodRaw : 'eureka';
    const text = sanitizeTextUz(rawObj.text || rawObj.display_text || '');
    if (!text) return [];
    const speech = cleanSpeechForModalTts(rawObj.speech || text);
    events.push({
      type: 'hook',
      skill,
      mood,
      text,
      speech,
      transcript:
        typeof rawObj.transcript === 'string' && rawObj.transcript.trim()
          ? rawObj.transcript.trim()
          : undefined,
    });
    return events;
  }

  if (rawType === 'draw') {
    const primRaw = String(rawObj.primitive || '').toLowerCase();
    const primitive = VALID_PRIMITIVES.includes(primRaw) ? primRaw : 'note_card';
    drawSeqRef.count += 1;
    const id =
      typeof rawObj.id === 'string' && rawObj.id.trim()
        ? rawObj.id.trim()
        : `draw-${drawSeqRef.count}`;
    const rawFocus = Array.isArray(rawObj.focus) ? rawObj.focus : [0, 0];
    const focus = [clampNum(rawFocus[0], -6, 6, 0), clampNum(rawFocus[1], -4, 4, 0)];
    const narration = sanitizeTextUz(rawObj.narration || rawObj.text || '');
    const speech = narration ? cleanSpeechForModalTts(rawObj.speech || narration) : '';
    const params =
      rawObj.params && typeof rawObj.params === 'object' && !Array.isArray(rawObj.params)
        ? rawObj.params
        : {};

    events.push({
      type: 'draw',
      id,
      primitive,
      params,
      focus,
      narration,
      speech,
    });
    return events;
  }

  if (rawType === 'exam') {
    const rawQs = Array.isArray(rawObj.questions) ? rawObj.questions : [];
    const questions = rawQs
      .slice(0, 4)
      .filter((q) => q && typeof q === 'object')
      .map((q, idx) => {
        const kind =
          String(q.kind || q.type || '').toLowerCase() === 'board_task'
            ? 'board_task'
            : 'short_answer';
        const prompt = sanitizeTextUz(q.prompt || q.question || `${idx + 1}-savolni yeching.`);
        const hint = sanitizeTextUz(
          q.hint || 'Doskadagi chizma va ishoralarga diqqat bilan qarab yana bir urinib ko‘r!'
        );

        if (kind === 'board_task') {
          const rawTarget = q.target && typeof q.target === 'object' ? q.target : {};
          const metricRaw = String(rawTarget.metric || 'x').toLowerCase();
          const metric = VALID_METRICS.includes(metricRaw) ? metricRaw : 'x';
          const expected = clampNum(rawTarget.expected ?? q.expected, -500, 500, 0);
          const defaultTol = metric === 'angle_deg' ? 6 : 0.28;
          const tolerance = clampNum(rawTarget.tolerance, 0.05, 25, defaultTol);
          return {
            id: typeof q.id === 'string' && q.id.trim() ? q.id.trim() : `q-${idx + 1}`,
            kind: 'board_task',
            prompt,
            target: { metric, expected, tolerance },
            hint,
          };
        }

        const expectedStr = String(q.expected_answer ?? q.answer ?? q.expected ?? '').trim();
        const acceptedRaw = Array.isArray(q.accepted_answers)
          ? q.accepted_answers.map((a) => String(a).trim()).filter(Boolean)
          : [];
        if (expectedStr && !acceptedRaw.includes(expectedStr)) {
          acceptedRaw.unshift(expectedStr);
        }

        return {
          id: typeof q.id === 'string' && q.id.trim() ? q.id.trim() : `q-${idx + 1}`,
          kind: 'short_answer',
          prompt,
          expected_answer: expectedStr || '0',
          accepted_answers: acceptedRaw.length > 0 ? acceptedRaw : ['0'],
          hint,
        };
      });

    if (questions.length > 0) {
      events.push({ type: 'exam', questions });
    }
    return events;
  }

  return events;
}

function buildFallbackEventsIfIncomplete(skill, userText, emittedStats) {
  const fallbacks = [];
  if (!emittedStats.hasHook) {
    const text = 'Keling, bu mavzuni quruq yodlamasdan jonli doskada birga kashf qilamiz!';
    fallbacks.push({
      type: 'hook',
      skill,
      mood: 'teacher',
      text,
      speech: cleanSpeechForModalTts(text),
    });
  }
  if (emittedStats.drawCount === 0) {
    if (skill === 'number_line') {
      fallbacks.push({
        type: 'draw',
        id: 'fb-nl',
        primitive: 'number_line',
        params: { min: -6, max: 8, start: 0, jumps: [4, -2], handle_x: 0 },
        focus: [2, 0.6],
        narration: 'Son o‘qida musbat son o‘ngga, manfiy son esa chapga yurgizadi.',
        speech: cleanSpeechForModalTts(
          'Son o‘qida musbat son o‘ngga, manfiy son esa chapga yurgizadi.'
        ),
      });
    } else if (skill === 'geometry') {
      fallbacks.push({
        type: 'draw',
        id: 'fb-tri',
        primitive: 'triangle',
        params: { a: 3, b: 4, show_right_angle: true, movable_legs: true },
        focus: [1.5, 2],
        narration: 'To‘g‘ri burchakli uchburchakning katetlarini surib gipotenuzani kuzating.',
        speech: cleanSpeechForModalTts(
          'To‘g‘ri burchakli uchburchakning katetlarini surib gipotenuzani kuzating.'
        ),
      });
    } else {
      fallbacks.push({
        type: 'draw',
        id: 'fb-curve',
        primitive: 'curve',
        params: { fn: '0.25*x^2', color: '#2563EB', label: 'f(x)' },
        focus: [0, 0.5],
        narration: 'Grafikdagi bog‘liqlikka va nuqta harakatiga e’tibor bering.',
        speech: cleanSpeechForModalTts(
          'Grafikdagi bog‘liqlikka va nuqta harakatiga e’tibor bering.'
        ),
      });
      fallbacks.push({
        type: 'draw',
        id: 'fb-pt',
        primitive: 'movable_point',
        params: { x: 2, fn: '0.25*x^2', constrain: 'curve', label: 'P' },
        focus: [2, 1],
        narration: '',
        speech: '',
      });
    }
  }
  if (!emittedStats.hasExam) {
    fallbacks.push({
      type: 'exam',
      questions: [
        skill === 'number_line'
          ? {
              id: 'fb-q1',
              kind: 'board_task',
              prompt: 'Son o‘qidagi M nuqtani 2 ga olib borib «Tekshirish» ni bosing!',
              target: { metric: 'number', expected: 2, tolerance: 0.25 },
              hint: '0 dan 2 birlik o‘ng tomondagi nuqtani toping.',
            }
          : skill === 'geometry'
            ? {
                id: 'fb-q1',
                kind: 'board_task',
                prompt: 'Katetlarni surib gipotenuza c = 5 bo‘ladigan holatni toping!',
                target: { metric: 'hypotenuse', expected: 5, tolerance: 0.25 },
                hint: 'Katetlar 3 va 4 bo‘lganda kvadratlar yig‘indisi nechaga teng bo‘ladi?',
              }
            : {
                id: 'fb-q1',
                kind: 'board_task',
                prompt: 'P nuqtani x = 0 nuqtaga surib «Tekshirish» ni bosing!',
                target: { metric: 'x', expected: 0, tolerance: 0.28 },
                hint: 'Koordinata boshiga (x = 0) yaqinlashtiring.',
              },
        {
          id: 'fb-q2',
          kind: 'short_answer',
          prompt: `Savol bo‘yicha tekshiruv: 3² + 4² nechaga teng? (${String(userText || '').slice(0, 40)})`,
          expected_answer: '25',
          accepted_answers: ['25'],
          hint: '9 va 16 sonlarini qo‘shib ko‘ring.',
        },
      ],
    });
  }
  return fallbacks;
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

async function openUpstreamStreamWithRetry(endpoint, apiKey, basePayload, isDashScope, isOmni) {
  const attempts = [];

  const firstPayload = { ...basePayload, stream: true };
  if (isDashScope) {
    firstPayload.enable_thinking = false;
    if (isOmni) {
      firstPayload.modalities = ['text'];
    }
  } else {
    firstPayload.reasoning_effort = 'none';
  }
  attempts.push(firstPayload);

  const fallbackPayload = { ...basePayload, stream: true };
  if (isOmni && isDashScope) {
    fallbackPayload.modalities = ['text'];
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

    if (resp.ok && resp.body) {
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

  const userText = String(body.userText || '').trim();
  const rawAudioB64 = String(body.audioBase64 || '')
    .trim()
    .replace(/^data:[^,]+,/, '');
  const hasAudio = rawAudioB64.length > 64;
  const rawMessages = Array.isArray(body.messages) ? body.messages : [];

  // 0 ms Local Skill Router (Zero extra LLM latency!)
  const skillInfo = selectLocalSkillBlock(userText);
  const systemPrompt = buildStreamingSystemPrompt(skillInfo, hasAudio);

  const historyMessages = rawMessages
    .slice(-6)
    .filter((m) => m && typeof m.content === 'string' && m.content.trim())
    .map((m) => ({
      role: m.role === 'assistant' ? 'assistant' : 'user',
      content: m.content.slice(0, 500),
    }));

  const textInstruction = hasAudio
    ? `O‘quvchi ovozli savol yubordi${userText ? ` (${userText})` : ''}. Ovozni eshitib NDJSON oqimida avval 1-qator "hook" (ichida "transcript" bilan!), keyin 2-3 ta "draw" detali va oxirida 2-3 savollik "exam" qaytar!`
    : `O‘quvchi mavzu/savol yozdi: «${userText}». Darhol NDJSON oqimida 1-qator "hook", keyin 2-4 ta bosqichli "draw" va oxirida 2-3 savollik "exam" qaytar!`;

  const candidateBaseUrls = explicitBaseUrl
    ? [explicitBaseUrl]
    : cachedWorkingEndpoint
      ? [
          cachedWorkingEndpoint,
          ...DASHSCOPE_REGIONAL_URLS.filter((u) => u !== cachedWorkingEndpoint),
        ]
      : DASHSCOPE_REGIONAL_URLS;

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

      const basePayload = {
        model: modelName,
        messages: [
          { role: 'system', content: systemPrompt },
          ...historyMessages,
          { role: 'user', content: userContent },
        ],
        temperature: 0.35,
        max_tokens: 950,
      };

      try {
        const opened = await openUpstreamStreamWithRetry(
          endpoint,
          rawApiKey,
          basePayload,
          isDashScope,
          isOmni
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

        // Upstream SSE stream is live! Open NDJSON streaming headers immediately.
        res.statusCode = 200;
        res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
        res.setHeader('Cache-Control', 'no-cache, no-transform');
        res.setHeader('Connection', 'keep-alive');
        res.setHeader('X-Accel-Buffering', 'no');
        res.setHeader('X-Mirvo-Skill', skillInfo.skill);
        res.setHeader('X-LLM-Model', modelName);
        if (typeof res.flushHeaders === 'function') {
          res.flushHeaders();
        }

        const reader = opened.resp.body.getReader();
        const decoder = new TextDecoder('utf-8');
        let sseBuffer = '';
        let contentBuffer = '';
        const drawSeqRef = { count: 0 };
        const emittedStats = { hasHook: false, drawCount: 0, hasExam: false };

        const flushNormalizedObjects = (rawChunks) => {
          for (const rawChunk of rawChunks) {
            try {
              const parsedObj = tryParseJsonChunk(rawChunk);
              if (!parsedObj) continue;
              const normList = normalizeStreamEvent(parsedObj, skillInfo.skill, drawSeqRef);
              for (const ev of normList) {
                if (ev.type === 'hook') emittedStats.hasHook = true;
                if (ev.type === 'draw') emittedStats.drawCount += 1;
                if (ev.type === 'exam') emittedStats.hasExam = true;
                res.write(`${JSON.stringify(ev)}\n`);
              }
            } catch {
              // Safely skip malformed partial JSON chunk without breaking the stream
            }
          }
        };

        try {
          while (true) {
            const { value, done } = await reader.read();
            if (done) break;
            sseBuffer += decoder.decode(value, { stream: true });

            let nlIdx = sseBuffer.indexOf('\n');
            while (nlIdx !== -1) {
              const rawSseLine = sseBuffer.slice(0, nlIdx).trim();
              sseBuffer = sseBuffer.slice(nlIdx + 1);
              nlIdx = sseBuffer.indexOf('\n');

              if (!rawSseLine || !rawSseLine.startsWith('data:')) continue;
              const dataStr = rawSseLine.slice(5).trim();
              if (!dataStr || dataStr === '[DONE]') continue;

              try {
                const sseJson = JSON.parse(dataStr);
                const deltaText = sseJson?.choices?.[0]?.delta?.content;
                if (typeof deltaText === 'string' && deltaText.length > 0) {
                  contentBuffer += deltaText;
                  const drained = drainCompleteJsonObjects(contentBuffer);
                  contentBuffer = drained.remaining;
                  if (drained.extracted.length > 0) {
                    flushNormalizedObjects(drained.extracted);
                  }
                }
              } catch {
                // Ignore malformed SSE heartbeats/metadata frames
              }
            }
          }

          // Drain any trailing content left in buffer
          if (contentBuffer.trim()) {
            const finalDrain = drainCompleteJsonObjects(`${contentBuffer}\n`);
            if (finalDrain.extracted.length > 0) {
              flushNormalizedObjects(finalDrain.extracted);
            } else {
              flushNormalizedObjects([contentBuffer]);
            }
          }
        } catch {
          // If upstream stream drops mid-flight, fallbacks below ensure clean lesson completion
        }

        const safetyEvents = buildFallbackEventsIfIncomplete(
          skillInfo.skill,
          userText,
          emittedStats
        );
        for (const fbEv of safetyEvents) {
          res.write(`${JSON.stringify(fbEv)}\n`);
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
    devMessage: `LLM streaming muvaffaqiyatsiz: ${lastDetail}`,
  });
}
