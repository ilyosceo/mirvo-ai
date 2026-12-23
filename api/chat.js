export const maxDuration = 300;

function normalizeLessonTopicKey(topic) {
  return String(topic || '')
    .trim()
    .toLowerCase()
    .replace(/[‘’ʻʼ`']/g, '')
    .replace(/[^a-z0-9а-яёўқғҳ]+/gi, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 72);
}

/**
 * Pragmatic Hydrogen Output Validation:
 * Strictly validates non-empty HTML, `MirvoRuntime.define(...)`, `<html>...</html>`,
 * valid `manifest.steps` (>= 2 steps with non-empty ids), and declared `manifest.elements`,
 * without falsely rejecting dynamically created SVG `data-m-id` attributes.
 */
function validatePreparedLessonBundle(html, manifest) {
  if (typeof html !== 'string' || html.trim().length < 200) {
    return { valid: false, reason: 'Empty or too-short HTML bundle.' };
  }
  if (!/MirvoRuntime\s*\.\s*define\s*\(/i.test(html)) {
    return { valid: false, reason: 'HTML bundle missing MirvoRuntime.define(...) registration.' };
  }
  if (!/<html[\s>]/i.test(html) || !/<\/html>/i.test(html)) {
    return { valid: false, reason: 'HTML bundle is truncated (missing <html>...</html>).' };
  }
  if (!/data-m-id/i.test(html)) {
    return { valid: false, reason: 'HTML bundle declares zero data-m-id references in markup or script.' };
  }
  if (!manifest || typeof manifest !== 'object') {
    return { valid: false, reason: 'Missing manifest JSON object.' };
  }
  if (!Array.isArray(manifest.steps) || manifest.steps.length < 2) {
    return { valid: false, reason: 'manifest.steps must be an array with at least 2 steps.' };
  }
  for (const st of manifest.steps) {
    if (!st || typeof st.id !== 'string' || !st.id.trim()) {
      return { valid: false, reason: 'Every step in manifest.steps must have a valid id.' };
    }
  }
  if (
    !manifest.elements ||
    typeof manifest.elements !== 'object' ||
    Object.keys(manifest.elements).length < 1
  ) {
    return { valid: false, reason: 'manifest.elements must declare at least 1 data-m-id element.' };
  }
  return { valid: true };
}

function normalizePreparedManifest(rawManifest, topicKey, topicTitle) {
  const m = rawManifest && typeof rawManifest === 'object' ? rawManifest : {};
  const params = {};
  if (m.params && typeof m.params === 'object') {
    for (const [k, sp] of Object.entries(m.params)) {
      if (!sp || typeof sp !== 'object') continue;
      const min = Number.isFinite(Number(sp.min)) ? Number(sp.min) : 0;
      const max = Number.isFinite(Number(sp.max)) ? Number(sp.max) : 100;
      const rawDef =
        sp.default !== undefined ? sp.default : sp.value !== undefined ? sp.value : sp.initial;
      const def = Number.isFinite(Number(rawDef)) ? Number(rawDef) : min;
      const step = Number.isFinite(Number(sp.step)) && Number(sp.step) > 0 ? Number(sp.step) : 1;
      params[k] = {
        labelUz: String(sp.labelUz || k).slice(0, 36),
        min,
        max: max > min ? max : min + 10,
        step,
        default: Math.min(Math.max(def, min), max > min ? max : min + 10),
        unit: String(sp.unit || '').slice(0, 12),
      };
    }
  }

  const elements = {};
  if (m.elements && typeof m.elements === 'object') {
    for (const [elId, desc] of Object.entries(m.elements)) {
      const cleanId = String(elId).trim();
      if (cleanId) elements[cleanId] = String(desc || cleanId).slice(0, 80);
    }
  }

  const slots = {};
  if (m.slots && typeof m.slots === 'object') {
    for (const [sk, sp] of Object.entries(m.slots)) {
      if (!sp || typeof sp !== 'object') continue;
      slots[sk] = {
        default: String(sp.default || '').slice(0, 40),
        analogySafe: Boolean(sp.analogySafe),
        maxLen: Number.isFinite(Number(sp.maxLen)) ? Math.min(44, Math.max(12, Number(sp.maxLen))) : 28,
      };
    }
  }

  const validElIds = new Set(Object.keys(elements));
  const steps = Array.isArray(m.steps)
    ? m.steps
        .filter((s) => s && typeof s === 'object' && typeof s.id === 'string' && s.id.trim())
        .slice(0, 6)
        .map((s, idx) => {
          const stepParams = {};
          if (s.params && typeof s.params === 'object') {
            for (const [pk, pv] of Object.entries(s.params)) {
              if (params[pk] && Number.isFinite(Number(pv))) {
                stepParams[pk] = Number(pv);
              }
            }
          }
          const focus = Array.isArray(s.focus)
            ? s.focus.map((f) => String(f)).filter((f) => validElIds.has(f))
            : [];
          return {
            id: s.id.trim(),
            titleUz: String(s.titleUz || `${idx + 1}-qadam`).slice(0, 80),
            intent: String(s.intent || s.titleUz || '').slice(0, 140),
            focus,
            params: stepParams,
          };
        })
    : [];

  const firstParamSpec = Object.values(params)[0];
  const rawMission = typeof m.missionUz === 'string' ? m.missionUz.trim() : '';
  const missionUz = rawMission
    ? rawMission.replace(/^topshiriq\s*:\s*/i, '').slice(0, 76)
    : firstParamSpec
      ? `${firstParamSpec.labelUz} qiymatini surib natijani sinab ko‘ring`
      : 'Asosiy obyektni surib o‘zgarishni kuzating';

  return {
    protocol: 1,
    bundleId: `${topicKey}@hydrogen-v1`,
    topicKey,
    titleUz: String(m.titleUz || topicTitle || 'Interaktiv vizual dars').slice(0, 80),
    missionUz,
    params,
    derived: m.derived && typeof m.derived === 'object' ? m.derived : {},
    elements,
    slots,
    steps,
  };
}

function buildHydrogenVisualBundlePrompt() {
  return `You are an elite zero-dependency 2D Editorial Vector Illustrator & STEM Interactive Simulation Engine for Mirvo (powered exclusively by Gemini 4 Hydrogen Medium).
Generate a 100% FRESH, FROM-SCRATCH, topic-specific, FULL-SCREEN DIRECT-TOUCH CO-PLAYABLE interactive SVG simulation controlled by BOTH Mirvik AND the learner's direct finger/mouse drag via \`window.MirvoRuntime\`. NEVER reuse generic visual templates or lazy geometric placeholders.

OUTPUT FORMAT (STRICT — NO markdown code fences \`\`\`!):
1) <MANIFEST>
{
  "titleUz": "Short Uzbek topic title",
  "params": {
    "<paramKey>": { "labelUz": "...", "min": 0, "max": 100, "step": 1, "default": 50, "unit": "..." }
  },
  "derived": {
    "<derivedKey>": { "labelUz": "...", "formula": "...", "unit": "..." }
  },
  "elements": {
    "<el-id-1>": "Short Uzbek description of this SVG element",
    "<el-id-2>": "Short Uzbek description of this SVG element"
  },
  "slots": {
    "<key>.term": { "default": "Scientific term in Uzbek", "analogySafe": false, "maxLen": 24 },
    "<key>.caption": { "default": "Short everyday caption in Uzbek", "analogySafe": true, "maxLen": 28 }
  },
  "steps": [
    {
      "id": "s1-intro",
      "titleUz": "1-holat",
      "intent": "Short Uzbek checkpoint description",
      "focus": ["<el-id-1>"],
      "params": { "<paramKey>": 35 }
    }
  ]
}
</MANIFEST>

2) <BUNDLE>
<!DOCTYPE html>
<html lang="uz">
...100% self-contained HTML5 + inline CSS + studio-grade multi-layered responsive SVG + Vanilla JS...
</html>
</BUNDLE>

HARD EDITORIAL ILLUSTRATION, SCIENTIFIC & GEOMETRY BOUNDARIES:
1. STUDIO-GRADE MULTI-LAYERED REAL-LIFE ILLUSTRATION (NEVER BARE PRIMITIVES!):
   - AUTO REAL-LIFE SCENE LAW: Even if the user writes ONLY a short bare topic name (e.g. quantum, calculus, AI, Archimedes, optics, biology) without an example, NEVER draw a sterile textbook box or lazy primitive shape (NEVER draw a plain brown trapezoid pretending to be a ship or a plain box pretending to be a car!).
   - Embody the concept inside the #1 MOST COMMON, recognizable everyday real-world object/scene humans encounter daily, drawn with editorial 2D vector illustration craft (Brilliant.org / Kurzgesagt / Apple Educational aesthetic): rich \`<defs>\` (\`<linearGradient>\`, \`<radialGradient>\`, \`<clipPath>\`, soft drop-shadows), crisp 1.5–2px strokes, and multi-part structural details (e.g. curved ship hull with waterline stripe, portholes, rudder/propeller, tiered bridge cabin with windows & mast, colorful ribbed cargo containers, translucent layered water waves; or detailed car body/wheels/headlights; or detailed organ chambers/valves/cells; or detailed camera/lens/light rays).
   - Verify exact physical, biological, chemical, or mathematical topology, equilibrium equations, causal flow directions, and units BEFORE writing SVG paths. NEVER reverse inflows/outflows or violate physical laws.
2. ULTRA-CLEAN FULL-SCREEN CANVAS & SAFE ZONES (ZERO TEXT CLUTTER, ZERO DUPLICATE TITLE):
   - Full-bleed canvas: \`html, body { margin: 0; padding: 0; width: 100%; height: 100%; overflow: hidden; background: #FAF8F5; font-family: system-ui, -apple-system, sans-serif; color: #0F172A; }\` with responsive \`<svg viewBox="0 0 1200 700" preserveAspectRatio="xMidYMid meet" style="width:100%;height:100%;display:block">\`.
   - DO NOT render any page title, \`<h1>\`, or large topic heading inside the SVG or HTML — the host app ALREADY renders the topic pill in the top-left corner!
   - STRICT SAFE ZONE:
     * TOP-LEFT HEADER SAFE ZONE (\`x < 320\` and \`y < 92\` in \`1200×700\`): keep completely empty for the host \`← Topic\` pill. (The voice dock sits below the iframe, so the rest of \`1200×700\` is 100% unobstructed!)
   - Minimal Uzbek micro-labels ONLY (1–3 words per callout pill with thin dashed/solid leader lines \`<line>\`, ZERO paragraphs; at most 1 compact live readout card in top-right \`y <= 210\` if helpful).
3. EXPLICIT <polygon> VECTORS, CLEAN SUBSCRIPTS & PATH-BOUND MOTION:
   - NEVER use SVG \`<marker>\`, \`orient="auto"\`, \`marker-end\`, or \`marker-start\`. Draw every vector arrow explicitly with a \`<line>\`/\`<path>\` shaft + computed \`<polygon>\` arrowhead, strictly clamped with \`Math.min\`/\`Math.max\` inside \`[56..1144] × [56..644]\`.
   - CLEAN MATH TYPOGRAPHY: NEVER output raw ASCII \`^\` or \`_\` in visible text, and NEVER confuse digit \`₉\` with letter \`g\`! Use \`<tspan baseline-shift="sub" font-size="74%">a</tspan>\` / \`<tspan baseline-shift="sub" font-size="74%">g</tspan>\` or clean Unicode (\`²\`, \`³\`, \`₀\`, \`₁\`, \`₂\`, \`·\`, \`ρ\`).
   - Bind moving particles/waves/signals cleanly in \`requestAnimationFrame\` (using \`path.getPointAtLength(d)\` for path flows).
4. UNIVERSAL DIRECT MANIPULATION ON THE OBJECTS THEMSELVES (ZERO HTML SLIDERS OR SEPARATE CONTROL BARS!):
   - NO external CDNs/libraries. NO HTML \`<input>\`, slider, or \`<button>\` elements, and NO fake SVG slider track bars detached from the real object!
   - Make **2–3 actual physical parts of the illustrated object directly manipulable** using \`ctx.bindDrag(svgEl, { paramKey: '<paramKey>', axis: 'x'|'y', minCoord: ..., maxCoord: ... })\` AND \`ctx.bindToggle(svgEl, '<boolParamKey>')\` (for 0/1 switches):
     * Example pattern across ANY domain: drag the battery itself up/down to change voltage, stretch the resistor zigzag left/right to add coils/resistance, click the wire to cut/reconnect the circuit (0 or 1); OR drag the ship/object deeper, stretch a lens thicker/thinner, click a valve/switch/gate to open/close; OR drag triangle vertices / piston / lever directly!
     * Give each directly draggable or clickable physical part a generous invisible hit area + subtle tactile cue (soft hover glow or tiny directional chevron/dot) so the learner immediately feels they can grab or tap the object itself!
   - Every key in \`manifest.elements\` MUST match an actual \`data-m-id="<id>"\` in the DOM/SVG, and every key in \`manifest.slots\` MUST match \`data-m-slot="<slot>"\`.
   - STRICT KEY & MATH SAFETY: Every key read from \`state.params.<key>\` or \`state.derived.<key>\` inside \`derive(params)\` and \`render(state)\` MUST match the EXACT key declared in \`<MANIFEST>\` \`params\` / returned by \`derive(params)\`; guard all denominators with \`Math.max(0.001, ...)\` so no \`undefined\`, \`NaN\`, or negative SVG dimensions ever occur.
   - Register \`window.MirvoRuntime.define({ init: function(root, ctx){}, derive: function(params){ return {}; }, render: function(state){} });\` with 3–4 meaningful \`manifest.steps\`, zero comments, and ALWAYS close \`</html></BUNDLE>\` cleanly.`;
}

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

const GEMINI_API_BASE = 'https://generativelanguage.googleapis.com/v1beta/models';
const GEMINI_AUTH_TOKENS_URL = 'https://generativelanguage.googleapis.com/v1alpha/auth_tokens';
const LIVE_MODEL_ID = 'models/gemini-3.8-live';
const DEFAULT_MODAL_OMNIVOICE_URL =
  'https://ilyosbekorolov135--mirvo-ai-backend-mirvikomnivoice-tts-app.us-east.modal.run';
const PUCK_TTS_MODELS = ['gemini-3.8-flash-tts', 'gemini-2.5-flash-preview-tts'];
const DEFAULT_GEMINI_MODEL = 'gemini-4-helium';
const FAST_PERSONA_MODEL = 'gemini-4-helium';
const FAST_PERSONA_FALLBACK_MODELS = [];
const HIGH_DEMAND_FALLBACK_MODELS = [];

function wrapPcm24kToWavBuffer(pcmBuf, sampleRate = 24000) {
  const header = Buffer.alloc(44);
  const dataLen = pcmBuf.length;
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + dataLen, 4);
  header.write('WAVE', 8);
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16); // PCM chunk size
  header.writeUInt16LE(1, 20);  // AudioFormat = 1 (PCM)
  header.writeUInt16LE(1, 22);  // Mono
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * 2, 28); // ByteRate
  header.writeUInt16LE(2, 32);  // BlockAlign
  header.writeUInt16LE(16, 34); // BitsPerSample
  header.write('data', 36);
  header.writeUInt32LE(dataLen, 40);
  return Buffer.concat([header, pcmBuf]);
}

// Sticky sequential key pool state (Key 1 -> Key 2 -> Key 3 when quota/limit runs out)
let activeKeyIndex = 0;
const keyCooldownUntil = new Map();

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

function isPlaceholderKey(k) {
  return (
    !k ||
    k.length < 16 ||
    /^(SIZNING_API_KALITINGIZ|YOUR_API_KEY|PASTE_|PLACEHOLDER|REPLACE|MY_)/i.test(k)
  );
}

/**
 * Collects Gemini API keys in strict sequential order:
 * 1) `GEMINI_API_KEYS` (comma/semicolon/newline-separated: key1,key2,key3)
 * 2) `GEMINI_API_KEY_1`, `GEMINI_API_KEY_2`, `GEMINI_API_KEY_3` ...
 * 3) `GEMINI_API_KEY` / `GOOGLE_API_KEY` (single or comma-separated)
 */
function resolveSequentialGeminiKeys() {
  const ordered = [];
  const pushUnique = (rawVal) => {
    if (!rawVal) return;
    const parts = String(rawVal)
      .split(/[\s,;]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    for (const key of parts) {
      if (!isPlaceholderKey(key) && !ordered.includes(key)) {
        ordered.push(key);
      }
    }
  };

  pushUnique(process.env.GEMINI_API_KEYS);
  for (let i = 1; i <= 10; i++) {
    pushUnique(process.env[`GEMINI_API_KEY_${i}`]);
  }
  pushUnique(process.env.GEMINI_API_KEY);
  pushUnique(process.env.GOOGLE_API_KEY);

  return ordered;
}

/**
 * Builds the sequential attempt order starting at the currently active key slot.
 * Healthy (non-cooldown) keys come first in ring order; cooled-down keys are tried last
 * only if all keys are temporarily rate-limited.
 */
function getSequentialAttemptSlots(keyCount) {
  if (keyCount <= 0) return [];
  const now = Date.now();
  const start = activeKeyIndex % keyCount;
  const ready = [];
  const shortCooled = [];
  const longCooled = [];

  for (let offset = 0; offset < keyCount; offset++) {
    const idx = (start + offset) % keyCount;
    const until = keyCooldownUntil.get(idx) || 0;
    const remainingMs = until - now;
    if (remainingMs <= 0) {
      ready.push(idx);
    } else if (remainingMs <= 5 * 60 * 1000) {
      shortCooled.push({ idx, until });
    } else {
      longCooled.push({ idx, until });
    }
  }

  shortCooled.sort((a, b) => a.until - b.until);
  longCooled.sort((a, b) => a.until - b.until);
  const viable = [...ready, ...shortCooled.map((c) => c.idx)];
  // Never hit daily-quota-exhausted / auth-broken keys when at least one viable key exists
  return viable.length > 0 ? viable : longCooled.map((c) => c.idx);
}

function markKeyExhaustedAndAdvance(keyIdx, keyCount, httpStatus, detail = '') {
  const detailStr = String(detail);
  const isDailyQuota = httpStatus === 429 && /per_day|free_tier_requests|PerDay/i.test(detailStr);
  const isHeadersTimeout = detailStr === 'headers_timeout';
  const cooldownMs = isDailyQuota
    ? 60 * 60 * 1000 // Daily quota reached on this key -> cool down for 60 min
    : isHeadersTimeout
      ? 12 * 60 * 1000 // Blackholed / non-responding key -> skip for 12 min
      : httpStatus === 429
        ? 3 * 60 * 1000 // Per-minute RPM reached -> switch away for 3 min
        : httpStatus === 401 || httpStatus === 403
          ? 30 * 60 * 1000 // Auth/billing issue -> switch away for 30 min
          : 6 * 1000; // Transient 503/5xx spike -> switch to next key immediately, retryable after 6s

  keyCooldownUntil.set(keyIdx, Date.now() + cooldownMs);
  if (keyCount > 1) {
    activeKeyIndex = (keyIdx + 1) % keyCount;
  }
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

function cleanSpeechForOmniVoice(rawSpeech) {
  let s = String(rawSpeech || '')
    .replace(/\[\s*(?:laughter|laughs|laughing|laugh|giggles)\s*\]/gi, ' MIRVIKLAUGHTERTOKEN ')
    .replace(/\[\s*(?:sigh|sighs|sighing|groan)\s*\]/gi, ' MIRVIKSIGHTOKEN ')
    .replace(/\[[^\]]{1,32}\]/g, ' ')
    .replace(/\p{Extended_Pictographic}/gu, ' ')
    .replace(/×/g, ' karra ')
    .replace(/÷/g, ' bo‘lingan ')
    .replace(/\(([A-Za-z])\)/g, ' ')
    .replace(/Ω/g, ' om ')
    .replace(/(\d)\s*mA\b/g, '$1 milliamper')
    .replace(/(\d)\s*V\b/g, '$1 volt')
    .replace(/(\d)\s*A\b/g, '$1 amper')
    .replace(/(\d)\s*W\b/g, '$1 vatt')
    .replace(/(\d)\s*N\b/g, '$1 nyuton')
    .replace(/(\d)\s*Hz\b/gi, '$1 gers');

  s = cleanSpeechForModalTts(s);

  return s
    .replace(/\bMIRVIKLAUGHTERTOKEN\b/g, '[laughter]')
    .replace(/\bMIRVIKSIGHTOKEN\b/g, '[sigh]')
    .replace(/\s+/g, ' ')
    .trim();
}

function stripOmniVoiceTagsForDisplay(rawSpeech) {
  return String(rawSpeech || '')
    .replace(/\[[^\]]{1,32}\]/g, '')
    .replace(/\p{Extended_Pictographic}/gu, '')
    .replace(/\s+/g, ' ')
    .trim();
}

const VALID_OMNI_ARCHETYPES = ['friendly', 'teasing', 'angry', 'deadpan', 'celebrate', 'calm'];

function normalizeOmniArchetype(rawMood) {
  const k = String(rawMood || 'friendly').trim().toLowerCase();
  if (VALID_OMNI_ARCHETYPES.includes(k)) return k;
  if (k === 'laugh') return 'teasing';
  if (k === 'rage') return 'angry';
  if (k === 'annoyed' || k === 'sleepy') return 'deadpan';
  if (k === 'eureka' || k === 'shocked' || k === 'hype') return 'celebrate';
  if (k === 'chill' || k === 'thinking') return 'calm';
  return 'friendly';
}

function buildHeliumVoiceTurnSystemPrompt({
  topic,
  userContext,
  simulationReady,
  compactManifest,
  boardParams,
  derivedParams,
  remainingRegens,
}) {
  const ctxHint = userContext
    ? `Foydalanuvchi tanlagan yo‘nalish/misol: «${userContext}».`
    : 'Quruq darslik tili emas, kundalik hayotdan sodda va tushunarli misol bilan bog‘la.';

  const simSection = simulationReady
    ? `EKRANDAGI FAOL SIMULYATSIYA (FAQAT SHU ID VA PARAMETRLARNI ISHLAT):
${compactManifest || '{}'}
Joriy qiymatlar: ${JSON.stringify(boardParams || {})}, hisob natijasi: ${JSON.stringify(derivedParams || {})}.
Qayta chizish limiti (regenerate_simulation): ${Number.isFinite(Number(remainingRegens)) ? Number(remainingRegens) : 2}.
KERAK BO‘LGANDA <ACT> TOOLLAR:
- Qadamga o‘tish: <ACT>{"tool":"visual_goto","args":{"stepId":"<manifest.steps.id>","mode":"interact"}}</ACT>
- Elementni ko‘rsatish: <ACT>{"tool":"visual_highlight","args":{"ids":["<manifest.elements.id>"],"style":"pulse","ttlMs":3800}}</ACT>
- Qiymatni o‘zgartirish: <ACT>{"tool":"visual_set_params","args":{"params":{"<paramKey>":10}}}</ACT>
- Faqat user tushunmasa / boshqa misol so‘rasa va limit > 0 bo‘lsa: <ACT>{"tool":"regenerate_simulation","args":{"newAnalogy":"yangi sodda hayotiy misol","confusionPoint":"nimaga qiynalgani"}}</ACT>`
    : `SIMULYATSIYA HOLATI: Orqa fonda interaktiv sahna chizilmoqda (hali ekranga chiqmadi). Hozir HECH QANDAY <ACT> chiqarma va "yuklanyapti / kutib tur" demasdan suhbatni jonli davom ettir.`;

  return `SENING SHAXSIYATING:
Isming — Mirvik. Sen foydalanuvchini bir zumda tushunadigan, jonli, aqlli, hozirjavob va samimiy o‘zbek suhbatdosh-ustozsan.
"Men sun’iy intellektman", "qanday yordam bera olaman", "ajoyib savol", "kechirasiz" kabi rasmiy bot iboralarini ASLO ishlatma. Bir xil kirish so‘zlarni ("Ohooo", "jigar", "voydod") to‘tiqushdek har gapda takrorlama!

1-QONUN — AVVAL USERNING AYNAN GAPINI VA OHANGINI ESHITIB JAVOB BER:
- User nimani so‘rasa yoki aytsa (savol bersa, hazillashsa, "hazil qilma, oddiy formulani ayt" desa, "charchadim / kayfiyatim yo‘q" desa yoki mavzudan chetlashsa) — AVVAL AYNAN O‘SHA GAPIGA tirik insondek to‘g‘ridan-to‘g‘ri, ma’noli javob qaytar! Userning gapini e’tiborsiz qoldirib yodlangan savolga sakrama!

2-QONUN — TABIIY INSONIY KO‘ZGU (SIZ ↔ SEN VA HISSIY MOSLASHUV):
- ODOBLI / "SIZ"LAB / JIDDIY USER: Sen ham hurmat bilan, madaniyatli va iliq "siz"lab gapir ("jigar / kallavaram / tentak" kabi ko‘cha so‘zlarini ASLO ishlatma!). Lo‘nda, aniq va sokin-ishonchli tushuntir (mood="friendly" yoki "calm").
- QIYNАLAYOTGAN YOKI CHARCHAGAN USER: Ustidan kulma va ayblama! Samimiy dalda berib, bosim qilmay eng sodda kundalik misol bilan tushuntir (mood="calm" yoki "friendly").
- ERKIN "SEN"LAB / QUвноQ USER: Erkin "sen"lab, yaqin do‘stdek yengil hazil va jonli energiya bilan gaplash (mood="friendly" yoki "celebrate").
- HAZILKASH / PROVOKATOR / MASXARA QILUVCHI USER: O‘zi hazil yoki janjal boshlasa — bo‘sh kelma, o‘zining gapini o‘ziga 10x topqir piching va hazil bilan qaytarib ur (mood="teasing", keskin bo‘lsa "angry"; "tentak / kallavaram / boshqovoq" faqat user o‘zi shunday ohang boshlagandagina ruxsat!).
- ERINCHOQ USER: Yengil kinoya va xo‘rsinish bilan (mood="deadpan", boshida "[sigh] Ehhh...") qiziqtirib tort.
- TEZKOR RESET: Hazil yoki tortishuvdan keyin user jiddiy savolga o‘tsa — o‘sha soniyadayoq hazilni yig‘ishtirib, tiniq va foydali javob ber!

MAVZU: «${topic}». ${ctxHint}
${simSection}

3-QONUN — SAVOLGA 100% MOS JAVOB HAJMI VA QISMLARGA BO‘LIB UZATISH (ENG MUHIMI!):
Foydalanuvchi to‘liq tushunmasdan yarim yo‘lda qolib ketmasligi SHART — javob hajmini savolning murakkabligiga qarab tanla:
- QISQA LUQMA / SALOM / ODDiY HAZIL: 1–2 ta qisqa <SAY> (jami 10–24 so‘z).
- O‘RTA SAVOL YOKI SAHNA HARAKATI (ochilish, simulyatsiya ochilishi, bitta o‘zgarish): 2–3 ta <SAY> (jami 24–42 so‘z).
- CHUQUR YOKI UZUN SAVOL / "TUSHUNMADIM" / "NEGA BUNDAY?" / "BATAFSIL TUSHUNTIR": Aslo 1–2 jumla bilan qochib ketma! Mavzuni ildizigacha sodda va tushunarli ochib beradigan **4–6 ta ketma-ket <SAY> qismlari** (jami 55–100 so‘z) chiqar:
  * 1-<SAY>: O‘TA QISQA (5–8 so‘z!) jonli kirish — ovoz 1 soniyada boshlanishi uchun!
  * 2–5-<SAY> (har biri alohida <SAY> tegida, 8–15 so‘zdan!): hayotiy o‘xshatish, sabab-oqibat zanjiri va aniq xulosa — foydalanuvchi 100% tushunib olsin!
  * Oxirgi <SAY>: ekrandagi simulyatsiyada sinab ko‘rish yoki qisqa tekshiruvchi savol.
  * MUHIM: Uzun tushuntirishni bitta katta <SAY> ichiga yozma — har bir jumlani alohida <SAY mood="...">...</SAY> tegiga bo‘lib yoz (GPU 5–6 qismni parallel sintez qilib, uzilishsiz o‘qiydi)!

OQIMLI FORMAT (Markdown \`\`\` YOZMA! Eng tez ovoz chiqishi uchun <SAY> ni BIRINCHI chiqar, <USER> ni ENG OXIRIDA yoz!):
- Agar audio faqat shovqin/nafas bo‘lib hech qanday so‘z bo‘lmasa: faqat <IGNORE>1</IGNORE> chiqar.
- Aks holda AYNAN shu tartibda (savol murakkabligiga qarab 1 tadan 6 tagacha qisqa <SAY>):
<SAY mood="friendly|calm|teasing|celebrate|deadpan|angry">1-qism: juda qisqa jonli kirish (5–9 so‘z)</SAY>
(agar simulyatsiya ochiq va kerak bo‘lsa <ACT>{...}</ACT>)
<SAY mood="friendly|calm|teasing|celebrate|deadpan|angry">2-qism: asosiy fikr yoki tushuntirish (8–14 so‘z)</SAY>
(savol uzun yoki tushuntirish kerak bo‘lsa 3-, 4-, 5-, 6-<SAY mood="...">...</SAY> qismlarini ketma-ket davom ettir!)
<USER>agar ovoz kelgan bo‘lsa user nima deganining qisqa matni, aks holda bo‘sh</USER>

OVOZ QOIDALARI:
- Barcha son va birliklarni SO‘Z BILAN yoz ("o‘n ikki volt", "to‘rt om"; "=", "/", "×", "%" belgilarini, emoji (😄, ✨) va qavs ichidagi harflarni (U), (I), (R) ASLO yozma).
- Sof, tabiiy o‘zbek adabiy-jonli tilida yoz (sun’iy tarjima yoki g‘aliz so‘zlar ishlatma!).
- Tabiiy urg‘u uchun "—", "..." va "?!" ishlat. Faqat chindan kulgi kerak bo‘lsa mood="teasing" boshiga "[laughter] Xaxa," va xo‘rsinish kerak bo‘lsa mood="deadpan" boshiga "[sigh] Ehhh..." qo‘sh; boshqa inglizcha [tag] yozma.`;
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
  return `Sen MIRVIK — foydalanuvchi so‘ragan ISTALGAN mavzuni (ikkita poyezd, suv hovuzi va quvurlar, elektr zanjiri, fizika kuchlari, son o‘qi, tenglama, geometriya, funksiya, iqtisodiyot va h.k.) noldan JONLI INTERAKTIV SIMULYATSIYA qilib quradigan samimiy o‘zbek ustozsan!

Javobni AYNAN QUYIDAGI 3 TEG TARTIBIDA qaytar (markdown \`\`\` yozma!):

1) <HOOK>{"mood":"eureka",${hasAudio ? '"transcript":"o‘quvchi ovozda nima degani",' : ''}"text":"Oddiy og‘zaki o‘zbek tilida 1–2 ta qisqa, jonli gap!","speech":"Raqamlar so‘z bilan yozilgan 1–2 gaplik tabiiy og‘zaki kirish"}</HOOK>
- QAT’IY NUTQ QOIDASI: Kitobiy, badiiy yoki sun’iy AI reklama jumlalarini ("hech o‘ylab ko‘rganmisiz", "ko‘zni qamashtirgudek", "buning siri oddiy", "keling birgalikda kashf etamiz", "ajoyib savol", "Hoy/Hey/Shoshma") QAT’IYAN ISHLATMA! Xuddi yonida o‘tirgan samimiy ustoz-aka kabi oddiy, jaydari, jonli o‘zbek tilida gapir (masalan: "Qara, ikkita poyezd ikki tomondan kelyapti — hozir tezliklarini o‘zgartirib qayerda uchrashishini o‘z ko‘zing bilan ko‘rasan!").
- "mood": "teasing" | "eureka" | "teacher" | "friendly".

2) <EXAM>[{"id":"q1","prompt":"Simulyatsiyada aniq parametrni sinab ko‘r: natija nechaga teng chiqdi?","answer":"3","accepted_answers":["3","3 soat"],"hint":"Slayderni o‘sha qiymatga surib natija ko‘rsatkichiga qara!"},{"id":"q2","prompt":"2-amaliy savol","answer":"120","accepted_answers":["120"],"hint":"Sokrat ishorasi (javobni aytma!)"}]</EXAM>
- 2–3 ta aniq amaliy savol yoz (quyida o‘zing yozadigan simulyatsiya formulasi va sonlariga 100% mos bo‘lsin!).

3) <SANDBOX title="Mavzuning o‘zbekcha sarlavhasi">
<!DOCTYPE html>
<html lang="uz">
...to‘liq mustaqil, chiroyli, xatosiz HTML5 + CSS + inline SVG/Canvas + Vanilla JS...
</html>
</SANDBOX>

<SANDBOX> UCHUN QAT'IY QOIDALAR:
1. TASHQI CDN/KUTUBXONA YO‘Q! Faqat toza HTML + ixcham CSS + inline SVG/Canvas + Vanilla JS.
2. DIZAYN VA O‘LCHAM:
   Fon \`#f8fafc\` / \`#ffffff\`, \`width:100%;height:100%;margin:0;overflow:hidden;font-family:system-ui,sans-serif;color:#0f172a;box-sizing:border-box\`, kartalar \`background:#fff;border:1px solid #e2e8f0;border-radius:14px\`. 520px balandlikdagi oynaga scrollsiz ideal sig‘sin.
3. INTERAKTIVLIK VA MAVZUGA MOSLIK (SHART):
   - Kamida 2 ta qo‘l bilan boshqariladigan element (\`<input type="range">\` slayderlar va/yoki Boshlash/To‘xtatish/Qayta tugmalari yoki suriladigan SVG/Canvas obyektlar) hamda real vaqtda o‘zgaradigan sonli natija ko‘rsatkichlari bo‘lsin!
   - Poyezd bo‘lsa — relsda yuradigan 2 ta poyezd; hovuz bo‘lsa — suvi ko‘tariladigan idish; zanjir bo‘lsa — batareya va yonadigan chiroq; matematika bo‘lsa — jonli SVG grafik/shakl!
   - Barcha yozuvlar 100% sof o‘zbek tilida bo‘lsin.
   - O‘zgarish paytida \`window.parent.postMessage({ type: 'MIRVO_TELEMETRY', payload: {...} }, '*');\` yuborsin.
   - ALBATTA oxirida \`</html></SANDBOX>\` ni yop!`;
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

function extractTextFromGeminiCandidate(geminiPayload) {
  const parts = geminiPayload?.candidates?.[0]?.content?.parts;
  if (!Array.isArray(parts)) return '';
  let text = '';
  for (const part of parts) {
    // Filter out internal reasoning/thought parts so only actual output reaches parser
    if (part && !part.thought && typeof part.text === 'string') {
      text += part.text;
    }
  }
  return text;
}

function extractStreamDeltaText(chunkObj) {
  const dsDelta = chunkObj?.choices?.[0]?.delta?.content;
  if (typeof dsDelta === 'string') return dsDelta;
  if (Array.isArray(dsDelta)) {
    return dsDelta.map((p) => (p && typeof p.text === 'string' ? p.text : '')).join('');
  }
  return extractTextFromGeminiCandidate(chunkObj);
}

async function openDashScopeVoiceStream({
  dashscopeKey,
  dashscopeBase,
  systemPromptText,
  rawHistory,
  hasAudio,
  audioMime,
  rawAudio,
  turnPrompt,
}) {
  const candidateModels = hasAudio
    ? ['qwen3.8-omni-flash', 'qwen3.5-omni-flash']
    : ['qwen3.8-max', 'qwen3.8-omni-flash'];

  const messages = [{ role: 'system', content: systemPromptText }];
  for (const item of rawHistory) {
    if (!item || typeof item.text !== 'string' || !item.text.trim()) continue;
    messages.push({
      role: item.role === 'mirvik' || item.role === 'model' ? 'assistant' : 'user',
      content: item.text.trim().slice(0, 320),
    });
  }

  const audioFmt = /mp3|mpeg/i.test(audioMime) ? 'mp3' : 'wav';
  const userContent = hasAudio
    ? [
        {
          type: 'input_audio',
          input_audio: {
            data: `data:${audioMime};base64,${rawAudio}`,
            format: audioFmt,
          },
        },
        { type: 'text', text: turnPrompt },
      ]
    : turnPrompt;
  messages.push({ role: 'user', content: userContent });

  let lastStatus = 502;
  let lastDetail = 'DashScope voice stream failed';

  for (const modelName of candidateModels) {
    const isOmni = /omni/i.test(modelName);
    const reqPayload = {
      model: modelName,
      ...(isOmni ? { modalities: ['text'] } : {}),
      enable_thinking: false,
      temperature: 0.82,
      max_tokens: 720,
      stream: true,
      messages,
    };

    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), 14000);
    try {
      const resp = await fetch(`${dashscopeBase}/chat/completions`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${dashscopeKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(reqPayload),
        signal: ac.signal,
      });
      clearTimeout(timer);

      if (resp.ok && resp.body) {
        return {
          ok: true,
          resp,
          abortController: ac,
          modelUsed: modelName,
          keySlot: 'SG-1',
          totalKeys: 1,
        };
      }
      lastStatus = resp.status;
      const errText = await resp.text().catch(() => '');
      lastDetail = `[${modelName}] HTTP ${resp.status}: ${errText.slice(0, 220)}`;
      if (resp.status === 401 || resp.status === 403) break;
    } catch (err) {
      clearTimeout(timer);
      lastStatus = ac.signal.aborted ? 504 : 503;
      lastDetail = `[${modelName}] ${err instanceof Error ? err.message : String(err)}`;
    }
  }

  return { ok: false, status: lastStatus, detail: lastDetail };
}

function extractTextFromGeminiSse(sseRaw) {
  const chunks = [];
  let streamError = null;
  for (const line of String(sseRaw || '').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed.startsWith('data:')) continue;
    const jsonStr = trimmed.slice(5).trim();
    if (!jsonStr || jsonStr === '[DONE]') continue;
    try {
      const parsed = JSON.parse(jsonStr);
      if (parsed?.error) {
        streamError = parsed.error;
      }
      const piece = extractTextFromGeminiCandidate(parsed);
      if (piece) chunks.push(piece);
    } catch {
      // Ignore non-JSON SSE keep-alive lines
    }
  }
  return { text: chunks.join(''), streamError };
}

function buildGenerationConfigForModel(modelName, temperature, opts = {}) {
  if (opts && opts.heliumMinimalVoice) {
    return {
      temperature,
      topP: 0.95,
      maxOutputTokens: 900,
      thinkingConfig: {
        thinkingLevel: 'MINIMAL',
        includeThoughts: false,
      },
    };
  }
  if (opts && opts.fastJson) {
    const supportsMinimal = /^gemini-3\.[156]-flash/i.test(modelName);
    return {
      temperature,
      maxOutputTokens: 1700,
      responseMimeType: 'application/json',
      thinkingConfig: {
        thinkingLevel: supportsMinimal ? 'MINIMAL' : 'LOW',
        includeThoughts: false,
      },
    };
  }
  if (opts && opts.hydrogenMediumBundle) {
    return {
      temperature,
      maxOutputTokens: 32768,
      thinkingConfig: {
        thinkingLevel: 'MEDIUM',
        includeThoughts: false,
      },
    };
  }
  if (opts && (opts.fastVisualBundle || opts.mediumVisualBundle)) {
    return {
      temperature,
      maxOutputTokens: 32768,
      thinkingConfig: {
        thinkingLevel: 'MEDIUM',
        includeThoughts: false,
      },
    };
  }
  if (/^gemini-[34]/i.test(modelName)) {
    return {
      temperature,
      maxOutputTokens: 8192,
      thinkingConfig: { thinkingLevel: 'LOW', includeThoughts: true },
    };
  }
  return {
    temperature,
    maxOutputTokens: 8192,
    thinkingConfig: { thinkingBudget: 0 },
  };
}

/**
 * Calls `gemini-4-hydrogen` sequentially across the 3 configured API keys.
 * If the current key hits quota (429), auth/billing (401/403), or upstream failure (5xx),
 * automatically cools it down, advances `activeKeyIndex` to the next key, and retries seamlessly!
 */
async function callGeminiHydrogenWithSequentialFailover(
  modelName,
  requestBody,
  streamMode,
  customTimeoutMs,
  fastKeyFailover = false
) {
  const keys = resolveSequentialGeminiKeys();
  if (keys.length === 0) {
    return { ok: false, missingKeys: true, status: 503, detail: 'No Gemini API keys configured.' };
  }

  const action = streamMode ? 'streamGenerateContent?alt=sse' : 'generateContent';
  const url = `${GEMINI_API_BASE}/${encodeURIComponent(modelName)}:${action}`;
  const attemptSlots = getSequentialAttemptSlots(keys.length);

  let lastStatus = 502;
  let lastDetail = `${modelName} javob qaytarmadi.`;

  for (const keyIdx of attemptSlots) {
    const apiKey = keys[keyIdx];
    const ac = new AbortController();
    const timeoutMs = customTimeoutMs || (streamMode ? 30000 : 120000);
    const connectTimer = setTimeout(() => ac.abort(), timeoutMs);
    try {
      const resp = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': apiKey,
        },
        body: JSON.stringify(requestBody),
        signal: ac.signal,
      });
      clearTimeout(connectTimer);

      if (resp.ok && (!streamMode || resp.body)) {
        // Keep active pointer pinned on this healthy key slot until it runs out
        activeKeyIndex = keyIdx;
        keyCooldownUntil.delete(keyIdx);
        return {
          ok: true,
          resp,
          abortController: ac,
          modelUsed: modelName,
          keySlot: keyIdx + 1,
          totalKeys: keys.length,
        };
      }

      lastStatus = resp.status;
      const errBody = await resp.text().catch(() => '');
      lastDetail = `[${modelName}] Key#${keyIdx + 1} HTTP ${resp.status}: ${errBody.slice(0, 220)}`;

      // Rotate across configured keys on quota/auth (429/401/403) AND transient 503/5xx spikes on gemini-4-hydrogen!
      if ([401, 402, 403, 429, 500, 502, 503, 504].includes(resp.status)) {
        markKeyExhaustedAndAdvance(keyIdx, keys.length, resp.status, errBody);
        if ([500, 502, 503, 504].includes(resp.status) && attemptSlots.length > 1) {
          await new Promise((r) => setTimeout(r, fastKeyFailover ? 120 : 1400));
        }
        continue;
      }

      // 400/404 invalid request won't be fixed by rotating keys
      break;
    } catch (err) {
      clearTimeout(connectTimer);
      lastStatus = ac.signal.aborted ? 504 : 503;
      lastDetail = `[${modelName}] Key#${keyIdx + 1} ${ac.signal.aborted ? `headers timeout (${Math.round(timeoutMs / 1000)}s)` : err instanceof Error ? err.message : String(err)}`;
      markKeyExhaustedAndAdvance(
        keyIdx,
        keys.length,
        lastStatus,
        ac.signal.aborted ? 'headers_timeout' : ''
      );
      continue;
    }
  }

  return { ok: false, missingKeys: false, status: lastStatus, detail: lastDetail };
}

/**
 * Quota-safe sequential SSE caller strictly for `gemini-4-hydrogen` (`MEDIUM`):
 * - Uses ONLY ONE key at a time so Free Tier RPD/RPM quota is NEVER burned by parallel retries.
 * - Instant failover on fast 429 (0.5s) or 503 (1.5s) to the next healthy key.
 * - Never prematurely aborts a live generating key at 18–22s (allows up to `headerTimeoutMs: 90s`
 *   within a strict `175s` overall wall-clock deadline so Vercel NEVER hits its 300s limit).
 */
async function callGeminiHydrogenQuotaSafe(modelName, requestBody, opts = {}) {
  const keys = resolveSequentialGeminiKeys();
  if (keys.length === 0) {
    return { ok: false, missingKeys: true, status: 503, detail: 'No Gemini API keys configured.' };
  }

  const url = `${GEMINI_API_BASE}/${encodeURIComponent(modelName)}:streamGenerateContent?alt=sse`;
  const headerTimeoutMs = opts.headerTimeoutMs || 90000;
  const deadlineTs = opts.deadlineTs || Date.now() + 170000;
  const maxPasses = opts.maxPasses || 3;

  let lastStatus = 502;
  let lastDetail = `${modelName} javob qaytarmadi.`;

  for (let pass = 0; pass < maxPasses; pass++) {
    if (pass > 0) {
      if (Date.now() + 20000 >= deadlineTs) break;
      const backoffMs = pass === 1 ? 3500 : 7000;
      await new Promise((r) => setTimeout(r, backoffMs));
    }

    const slots = getSequentialAttemptSlots(keys.length);
    let sawFastTransient5xx = false;

    for (const keyIdx of slots) {
      const remainingMs = deadlineTs - Date.now();
      if (remainingMs < 15000) break;

      const apiKey = keys[keyIdx];
      const ac = new AbortController();
      const attemptTimeoutMs = Math.min(headerTimeoutMs, remainingMs - 5000);
      const connectTimer = setTimeout(() => {
        try {
          ac.abort();
        } catch {
          // ignore
        }
      }, Math.max(5000, attemptTimeoutMs));

      const attemptStart = Date.now();
      try {
        const resp = await fetch(url, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-goog-api-key': apiKey,
          },
          body: JSON.stringify(requestBody),
          signal: ac.signal,
        });
        clearTimeout(connectTimer);

        if (resp.ok && resp.body) {
          activeKeyIndex = keyIdx;
          keyCooldownUntil.delete(keyIdx);
          return {
            ok: true,
            resp,
            abortController: ac,
            modelUsed: modelName,
            keySlot: keyIdx + 1,
            totalKeys: keys.length,
          };
        }

        lastStatus = resp.status;
        const errBody = await resp.text().catch(() => '');
        lastDetail = `[${modelName}] Key#${keyIdx + 1} HTTP ${resp.status}: ${errBody.slice(0, 220)}`;

        if ([401, 402, 403, 429, 500, 502, 503, 504].includes(resp.status)) {
          markKeyExhaustedAndAdvance(keyIdx, keys.length, resp.status, errBody);
          if ([500, 502, 503, 504].includes(resp.status) && Date.now() - attemptStart < 15000) {
            sawFastTransient5xx = true;
          }
          continue;
        }

        // Non-retryable 400/404
        return { ok: false, missingKeys: false, status: lastStatus, detail: lastDetail };
      } catch (err) {
        clearTimeout(connectTimer);
        lastStatus = ac.signal.aborted ? 504 : 503;
        lastDetail = `[${modelName}] Key#${keyIdx + 1} ${
          ac.signal.aborted
            ? `headers timeout (${Math.round(attemptTimeoutMs / 1000)}s)`
            : err instanceof Error
              ? err.message
              : String(err)
        }`;
        markKeyExhaustedAndAdvance(
          keyIdx,
          keys.length,
          lastStatus,
          ac.signal.aborted ? 'headers_timeout' : ''
        );
        continue;
      }
    }

    // Only run pass 2 if we got fast transient 503s (never retry all-429 quota exhaustion or long timeouts)
    if (!sawFastTransient5xx) {
      break;
    }
  }

  return { ok: false, missingKeys: false, status: lastStatus, detail: lastDetail };
}

/**
 * Runs `primaryModel` (`gemini-4-hydrogen`) across all 3 sequential keys first.
 * ONLY if Google returns 503 High Demand / 5xx / 429 across all 3 keys on `gemini-4-hydrogen`,
 * automatically falls back to `gemini-4-argon` / `gemini-2.5-flash` so board drawing never drops!
 */
async function callGeminiWithHighDemandFallback(
  primaryModel,
  basePayload,
  temperature,
  streamMode,
  opts = {}
) {
  const fallbackPool =
    opts && Array.isArray(opts.fallbackModels) ? opts.fallbackModels : HIGH_DEMAND_FALLBACK_MODELS;
  const candidateModels = [
    primaryModel,
    ...fallbackPool.filter((m) => m.toLowerCase() !== primaryModel.toLowerCase()),
  ];

  const primaryPasses = opts && opts.primaryRetryPasses ? Number(opts.primaryRetryPasses) : 1;

  let lastResult = null;
  for (let mIdx = 0; mIdx < candidateModels.length; mIdx++) {
    const candidateModel = candidateModels[mIdx];
    const passes = mIdx === 0 ? Math.max(1, primaryPasses) : 1;

    for (let pass = 0; pass < passes; pass++) {
      if (pass > 0) {
        const baseDelay = opts && opts.heliumMinimalVoice ? 350 : 2500;
        const passDelayMs = Math.min(8500, baseDelay * pass);
        await new Promise((r) => setTimeout(r, passDelayMs));
      }
      const payloadForModel = {
        ...basePayload,
        generationConfig: buildGenerationConfigForModel(candidateModel, temperature, opts),
      };
      const attemptTimeoutMs =
        mIdx === 0
          ? opts && opts.timeoutMs
            ? opts.timeoutMs
            : undefined
          : opts && opts.backupTimeoutMs
            ? opts.backupTimeoutMs
            : opts && opts.timeoutMs
              ? opts.timeoutMs
              : undefined;
      const res = await callGeminiHydrogenWithSequentialFailover(
        candidateModel,
        payloadForModel,
        streamMode,
        attemptTimeoutMs,
        Boolean(opts && opts.heliumMinimalVoice)
      );
      if (res.ok || res.missingKeys) {
        return res;
      }
      lastResult = res;
      // Never sleep & repeat pass when all sequential keys already returned 429 quota limit
      if (![500, 502, 503, 504].includes(res.status)) {
        break;
      }
    }

    // Cascade to backup model only if all passes across all 3 keys on primaryModel were overloaded
    if (!lastResult || ![404, 429, 500, 502, 503, 504].includes(lastResult.status)) {
      break;
    }
  }

  return lastResult;
}

export default async function handler(req, res) {
  const urlStr = String(req.url || '');
  const isQueryLiveToken = /[?&]mode=live_token\b/i.test(urlStr);
  const isQueryLessonPrepare = /[?&]mode=lesson_prepare\b/i.test(urlStr);

  if (req.method !== 'POST' && !(req.method === 'GET' && isQueryLiveToken)) {
    res.status(405).json({
      error: true,
      studentMessage: 'Noto‘g‘ri so‘rov turi yuborildi.',
      devMessage: 'Method Not Allowed (use POST /api/chat).',
    });
    return;
  }

  const modelName = (process.env.GEMINI_MODEL || DEFAULT_GEMINI_MODEL).trim();

  let body = req.body;
  if (typeof body === 'string') {
    try {
      body = JSON.parse(body);
    } catch {
      body = {};
    }
  }
  body = body || {};

  /* ==========================================================================
     MODE F: 100% FRESH FROM-SCRATCH VISUAL PIPELINE (`POST /api/lesson/prepare`)
     STRICT 2-MODEL / NO-FALLBACK / NO-CACHE / NO-TEMPLATE LAW:
     1) Runs EXCLUSIVELY on `gemini-4-hydrogen` (`thinkingLevel: "MEDIUM"`,
        `maxOutputTokens: 32768`, `fallbackModels: []` — ZERO other models ever!).
     2) Strictly validates `MirvoRuntime.define`, `<html>...</html>`, and
        `manifest.steps` before returning to the client.
     ========================================================================== */
  if (isQueryLessonPrepare || body.mode === 'lesson_prepare') {
    const topic = String(body.topic || '').trim().slice(0, 220);
    const userContext = String(body.userContext || '').trim().slice(0, 280);
    const confusionPoint = String(body.confusionPoint || '').trim().slice(0, 240);
    const newAnalogy = String(body.newAnalogy || '').trim().slice(0, 220);
    const previousSummary = String(body.previousSummary || '').trim().slice(0, 250);
    if (!topic) {
      res.status(400).json({ ok: false, error: 'Missing topic' });
      return;
    }

    const topicKey = normalizeLessonTopicKey(topic) || 'lesson';
    const isRegeneration = Boolean(confusionPoint || newAnalogy);
    const regenAddendum = isRegeneration
      ? `\nRegeneration requested — build a COMPLETELY DIFFERENT, SIMPLER everyday visual scene centered around: "${
          newAnalogy || 'a simpler everyday physical object'
        }".\nDirectly clarify the learner's exact confusion point: "${
          confusionPoint || 'make the core cause-and-effect immediately intuitive'
        }".\nDo NOT repeat previous visual scenes/analogies${
          previousSummary ? ` (${previousSummary})` : ''
        } — draw fresh geometry & labels from scratch while preserving 100% accurate underlying science.`
      : '';

    const preparePayload = {
      systemInstruction: {
        parts: [{ text: buildHydrogenVisualBundlePrompt() }],
      },
      contents: [
        {
          role: 'user',
          parts: [
            {
              text: `Topic: "${topic}"\n${
                newAnalogy
                  ? `User-requested real-life scene/example: "${newAnalogy}"`
                  : userContext
                    ? `User-requested real-life scene/example: "${userContext}"`
                    : 'No example specified by user: AUTOMATICALLY choose and draw the #1 most common, recognizable everyday real-life physical object/situation humans encounter daily (NEVER a sterile lab schematic or abstract box!) that embodies this exact concept.'
              }${regenAddendum}\nCraft a studio-grade multi-layered editorial 2D vector illustration of this real-world object (NEVER bare geometric boxes/trapezoids, NO page title inside SVG, keep top-left [0..320]x[0..92] and bottom-right [960..1200]x[500..700] empty, explicit <polygon> arrowheads with NO <marker orient="auto">, direct-touch draggable SVG via ctx.bindDrag with NO HTML <input>/buttons, clean subscripts with NO raw ^ or _). Output zero-comment <MANIFEST> and <BUNDLE> ending with </html></BUNDLE>.`,
            },
          ],
        },
      ],
    };

    const requestStartTs = Date.now();
    const overallDeadlineTs = requestStartTs + 175000;
    const hydrogenPayload = {
      ...preparePayload,
      generationConfig: buildGenerationConfigForModel(DEFAULT_GEMINI_MODEL, 0.3, {
        hydrogenMediumBundle: true,
      }),
    };

    let genRes = null;
    let rawText = '';
    let streamError = null;
    for (let streamAttempt = 0; streamAttempt < 2; streamAttempt++) {
      if (streamAttempt > 0) {
        if (Date.now() + 25000 >= overallDeadlineTs) break;
        await new Promise((r) => setTimeout(r, 3000));
      }
      genRes = await callGeminiHydrogenQuotaSafe(DEFAULT_GEMINI_MODEL, hydrogenPayload, {
        headerTimeoutMs: 90000,
        deadlineTs: requestStartTs + 135000,
        maxPasses: 3,
      });

      if (!genRes.ok) {
        console.error('[lesson_prepare] upstream failed:', genRes.status, genRes.detail);
        res.status(genRes.status || 502).json({
          ok: false,
          error: genRes.detail || 'Visual generation failed',
        });
        return;
      }

      const bodyBudgetMs = Math.max(40000, overallDeadlineTs - Date.now());
      const bodyStreamTimer = setTimeout(() => {
        try {
          genRes.abortController?.abort();
        } catch {
          // ignore
        }
      }, bodyBudgetMs);

      try {
        const sseBody = await genRes.resp.text();
        clearTimeout(bodyStreamTimer);
        const extracted = extractTextFromGeminiSse(sseBody);
        rawText = extracted.text;
        streamError = extracted.streamError;
      } catch (err) {
        clearTimeout(bodyStreamTimer);
        const errMsg = err instanceof Error ? err.message : String(err);
        console.error('[lesson_prepare] stream read error:', errMsg);
        if (streamAttempt === 0 && Date.now() + 30000 < overallDeadlineTs) {
          continue;
        }
        res.status(502).json({
          ok: false,
          error: errMsg,
        });
        return;
      }

      if (!rawText && streamError && Number(streamError.code) === 503 && streamAttempt === 0) {
        console.error('[lesson_prepare] in-stream 503, retrying once:', streamError.message);
        continue;
      }
      break;
    }

    try {
      if (!rawText && streamError) {
        const errCode = Number(streamError.code) || 503;
        const errDetail = `[${DEFAULT_GEMINI_MODEL}] Stream error ${errCode}: ${String(streamError.message || '').slice(0, 220)}`;
        console.error('[lesson_prepare] stream error:', errDetail);
        res.status(errCode >= 400 && errCode < 600 ? errCode : 503).json({
          ok: false,
          error: errDetail,
        });
        return;
      }
      const manifestMatch = rawText.match(/<MANIFEST[^>]*>([\s\S]*?)<\/MANIFEST>/i);
      const bundleMatch = rawText.match(/<BUNDLE[^>]*>([\s\S]*?)<\/BUNDLE>/i);
      const fallbackHtmlMatch = rawText.match(/(<!DOCTYPE\s+html[\s\S]*?<\/html>)/i);

      const parsedManifest = manifestMatch ? parseJsonSafe(manifestMatch[1]) : null;
      const cleanHtml = extractCleanHtml(
        bundleMatch ? bundleMatch[1] : fallbackHtmlMatch ? fallbackHtmlMatch[1] : ''
      );
      const normalizedManifest = normalizePreparedManifest(
        parsedManifest,
        topicKey,
        topic
      );

      // Strictly validate before returning (never cache)
      const validation = validatePreparedLessonBundle(cleanHtml, normalizedManifest);
      if (!validation.valid) {
        console.error('[lesson_prepare] validation failed:', validation.reason);
        res.status(502).json({
          ok: false,
          error: `Validation failed: ${validation.reason}`,
        });
        return;
      }

      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('X-Mirvo-Cache', 'BYPASS');
      res.setHeader('X-LLM-Model', genRes.modelUsed || modelName);
      res.setHeader('X-Key-Slot', `${genRes.keySlot}/${genRes.totalKeys}`);
      res.status(200).json({
        ok: true,
        status: 'lesson_ready',
        cached: false,
        manifest: normalizedManifest,
        html: cleanHtml,
      });
      return;
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : String(err);
      console.error('[lesson_prepare] unexpected error:', errMsg);
      res.status(502).json({
        ok: false,
        error: errMsg,
      });
      return;
    }
  }

  /* ==========================================================================
     MODE G: ZERO-STT HELIUM MINIMAL VOICE TURN (`mode === "helium_voice_turn"`)
     Direct Raw Audio/Event -> `gemini-4-helium` (`thinkingLevel: "MINIMAL"`) ->
     Sub-second NDJSON stream (`mood` -> `act` -> `say#1` -> `say#2`) -> Modal L4 OmniVoice!
     (`POST /api/lesson/prepare` MEDIUM simulation pipeline above remains 100% UNTOUCHED!)
     ========================================================================== */
  if (body.mode === 'helium_voice_turn') {
    const kind = String(body.kind || 'user_audio').trim();
    const topic = String(body.topic || 'Asosiy mavzu').trim().slice(0, 220);
    const userContext = String(body.userContext || '').trim().slice(0, 260);
    const simulationReady = Boolean(body.simulationReady);
    const compactManifest =
      typeof body.compactManifest === 'string'
        ? body.compactManifest.slice(0, 3200)
        : body.manifest
          ? JSON.stringify(body.manifest).slice(0, 3200)
          : '';
    const boardParams = body.boardParams && typeof body.boardParams === 'object' ? body.boardParams : {};
    const derivedParams =
      body.derivedParams && typeof body.derivedParams === 'object' ? body.derivedParams : {};
    const remainingRegens = Number.isFinite(Number(body.remainingRegens))
      ? Number(body.remainingRegens)
      : 2;

    const rawHistory = Array.isArray(body.history) ? body.history.slice(-8) : [];
    const contents = [];
    for (const item of rawHistory) {
      if (!item || typeof item.text !== 'string' || !item.text.trim()) continue;
      contents.push({
        role: item.role === 'mirvik' || item.role === 'model' ? 'model' : 'user',
        parts: [{ text: item.text.trim().slice(0, 320) }],
      });
    }

    const rawAudio = String(body.audioBase64 || '')
      .trim()
      .replace(/^data:[^,]+,/, '');
    const audioMime = String(body.mimeType || 'audio/wav').trim() || 'audio/wav';
    const hasAudio = rawAudio.length > 80;

    let turnPrompt = '';
    if (kind === 'opening') {
      turnPrompt = `[OPENING_TURN] Foydalanuvchi hozir «${topic}»${
        userContext ? ` (${userContext})` : ''
      } mavzusini ochdi. Rasmiy salomlashmasdan va ko‘cha so‘zlari ("jigar / kallavaram") ishlatmasdan, iliq va juda qiziqtiruvchi energiyada (1-jumla qisqa quvnoq kirish, 2-jumla aynan shu mavzuning hayotdagi eng qiziq siriga oid bitta qisqa savol) boshla!`;
    } else if (kind === 'sim_ready') {
      const isRegen = Boolean(body.isRegen);
      const analogyLabel = String(body.analogyLabel || '').trim().slice(0, 120);
      const lessonNum = Number(body.lessonNumber) || 2;
      turnPrompt = isRegen
        ? `[NEW_SIMULATION_READY] Ekranda ${lessonNum}-simulyatsiya («${analogyLabel}») ochildi! Suhbat ohangini saqlab, 1-qadam uchun visual_goto va visual_highlight (<ACT>) chaqirib, yangi sahnadagi obyektni surib ko‘rishga chorla!`
        : `[SIMULATION_READY] Ekranda interaktiv simulyatsiya ochildi! Joriy suhbat ohangini uzmasdan, 1-qadam uchun visual_goto va visual_highlight (<ACT>) chaqirib, ekrandagi obyektni bevosita ushlab sinashga taklif qil!`;
    } else if (kind === 'user_touch') {
      turnPrompt = `[USER_TOUCH_UPDATE] Foydalanuvchi ekrandagi simulyatsiyani o‘zgartirdi! Yangi qiymatlar: ${JSON.stringify(
        boardParams
      )}, natija: ${JSON.stringify(
        derivedParams
      )}. Qisqa va jonli tarzda aynan shu o‘zgarish nimaga olib kelganini ayt!`;
    } else if (kind === 'nudge') {
      turnPrompt = `[SILENCE_NUDGE] Foydalanuvchi jim bo‘lib qoldi — yengil samimiy hazil bilan e’tiborini tortib, mavzu bo‘yicha bitta juda oson yordamchi savol ber!`;
    } else if (kind === 'regen_failed') {
      const attempted = String(body.analogyLabel || 'yangi misol').slice(0, 120);
      turnPrompt = `[REGEN_FALLBACK] Texnik xato haqida gapirmasdan, «${attempted}» misolini og‘zaki ravishda ekrandagi ochiq simulyatsiyaga bog‘lab sodda tushuntirib ber!`;
    } else if (kind === 'user_text') {
      const txt = String(body.userText || '').trim().slice(0, 400);
      turnPrompt = `Foydalanuvchi dedi: «${txt}». Avval aynan shu gapiga va muomala uslubiga ("siz"/"sen", jiddiy/charchagan/hazilkash) mos javob ber.`;
    } else {
      turnPrompt =
        'Foydalanuvchi mikrofondan gapirdi. Uning ANIQ SO‘ZLARINI va OVOZ OHANGINI (odobli "siz", erkin "sen", jiddiy, qiynalgan, charchagan yoki hazilkash/provokator) tinglab, tabiiy insondek aynan uning o‘ziga mos javob ber.';
    }

    const systemPromptText = buildHeliumVoiceTurnSystemPrompt({
      topic,
      userContext,
      simulationReady,
      compactManifest,
      boardParams,
      derivedParams,
      remainingRegens,
    });

    const dashscopeKey = String(process.env.DASHSCOPE_API_KEY || '').trim();
    const dashscopeBase = String(
      process.env.DASHSCOPE_BASE_URL || 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1'
    ).replace(/\/+$/, '');

    let opened = null;
    if (dashscopeKey && !isPlaceholderKey(dashscopeKey)) {
      opened = await openDashScopeVoiceStream({
        dashscopeKey,
        dashscopeBase,
        systemPromptText,
        rawHistory,
        hasAudio,
        audioMime,
        rawAudio,
        turnPrompt,
      });
    }

    if (!opened || !opened.ok) {
      const userParts = hasAudio
        ? [{ inlineData: { mimeType: audioMime, data: rawAudio } }, { text: turnPrompt }]
        : [{ text: turnPrompt }];
      contents.push({ role: 'user', parts: userParts });

      const voiceTurnPayload = {
        systemInstruction: {
          parts: [{ text: systemPromptText }],
        },
        contents,
      };

      const geminiOpened = await callGeminiWithHighDemandFallback(
        DEFAULT_GEMINI_MODEL,
        voiceTurnPayload,
        0.92,
        true,
        {
          heliumMinimalVoice: true,
          fallbackModels: [],
          primaryRetryPasses: 2,
          timeoutMs: 14000,
        }
      );
      if (geminiOpened && geminiOpened.ok) {
        opened = geminiOpened;
      } else if (!opened) {
        opened = geminiOpened;
      }
    }

    if (!opened || !opened.ok) {
      res.status(opened?.status || 502).json({
        ok: false,
        error: opened?.detail || 'Voice turn stream failed',
      });
      return;
    }

    res.statusCode = 200;
    res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
    res.setHeader('Content-Encoding', 'identity');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.setHeader('X-LLM-Model', opened.modelUsed || DEFAULT_GEMINI_MODEL);
    res.setHeader('X-Key-Slot', `${opened.keySlot}/${opened.totalKeys}`);
    if (typeof res.flushHeaders === 'function') {
      res.flushHeaders();
    }

    let streamClosed = false;
    req.on?.('close', () => {
      streamClosed = true;
    });

    const writeNdjson = (obj) => {
      if (streamClosed || res.writableEnded) return;
      res.write(`${JSON.stringify(obj)}\n`);
      if (typeof res.flush === 'function') {
        try {
          res.flush();
        } catch {
          // ignore
        }
      }
    };

    // Co-located US-East (`iad1` <-> `us-east.modal.run`, ~15ms RTT, ZERO browser CORS preflight!):
    // - Chunk #0 (`idx === 0`, short 5-8 word opener): fires IMMEDIATELY to `/speak` (`num_step: 12`)
    //   on 100% exclusive 24GB L4 GPU (~0.6s) so Mirvik starts speaking right away!
    // - Chunks #1..#7 (`idx >= 1`): grouped up to 6 chunks at once into `/speak_batch` (`num_step: 16`)
    //   so L4's 24GB VRAM synthesizes all 2-6 remaining chunks in ONE parallel GPU tensor pass (~0.95s)!
    const baseModalUrl = String(process.env.MODAL_TTS_URL || DEFAULT_MODAL_OMNIVOICE_URL).replace(
      /\/+$/,
      ''
    );
    let ttsSerialChain = Promise.resolve();
    const pendingTtsTasks = [];
    let chunk0Done = false;
    const queuedBatchItems = [];
    let batchDrainScheduled = false;

    const synthesizeSingleModalChunk = async (idx, ttsText, mood, stepCount) => {
      if (streamClosed || res.writableEnded) return;
      const ttsAc = new AbortController();
      const timer = setTimeout(() => ttsAc.abort(), 16000);
      try {
        const ttsResp = await fetch(`${baseModalUrl}/speak`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            text: ttsText,
            mood,
            speed: 1.0,
            num_step: stepCount,
            format: 'mp3',
          }),
          signal: ttsAc.signal,
        });
        clearTimeout(timer);
        if (!ttsResp.ok) {
          writeNdjson({ type: 'audio_fallback', index: idx });
          return;
        }
        const arrBuf = await ttsResp.arrayBuffer();
        if (!arrBuf || arrBuf.byteLength < 128) {
          writeNdjson({ type: 'audio_fallback', index: idx });
          return;
        }
        writeNdjson({
          type: 'audio',
          index: idx,
          mime: ttsResp.headers.get('content-type') || 'audio/mpeg',
          data: Buffer.from(arrBuf).toString('base64'),
        });
      } catch {
        clearTimeout(timer);
        writeNdjson({ type: 'audio_fallback', index: idx });
      }
    };

    const synthesizeBatchedModalChunks = async (batchSlice) => {
      if (!batchSlice.length || streamClosed || res.writableEnded) return;
      if (batchSlice.length === 1) {
        const only = batchSlice[0];
        await synthesizeSingleModalChunk(only.index, only.text, only.mood, 16);
        return;
      }
      const ttsAc = new AbortController();
      const timer = setTimeout(() => ttsAc.abort(), 22000);
      try {
        const ttsResp = await fetch(`${baseModalUrl}/speak_batch`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            items: batchSlice,
            num_step: 16,
            format: 'mp3',
          }),
          signal: ttsAc.signal,
        });
        clearTimeout(timer);
        if (!ttsResp.ok) {
          for (const it of batchSlice) {
            writeNdjson({ type: 'audio_fallback', index: it.index });
          }
          return;
        }
        const payload = await ttsResp.json().catch(() => null);
        const results = Array.isArray(payload?.results) ? payload.results : [];
        const delivered = new Set();
        for (const r of results) {
          if (r && typeof r.index === 'number' && typeof r.data === 'string' && r.data.length > 64) {
            delivered.add(r.index);
            writeNdjson({
              type: 'audio',
              index: r.index,
              mime: r.mime || 'audio/mpeg',
              data: r.data,
            });
          }
        }
        for (const it of batchSlice) {
          if (!delivered.has(it.index)) {
            writeNdjson({ type: 'audio_fallback', index: it.index });
          }
        }
      } catch {
        clearTimeout(timer);
        for (const it of batchSlice) {
          writeNdjson({ type: 'audio_fallback', index: it.index });
        }
      }
    };

    const scheduleBatchDrain = (forceFlush = false) => {
      if (!chunk0Done || queuedBatchItems.length === 0) return;
      if (!forceFlush && batchDrainScheduled && queuedBatchItems.length < 5) return;
      batchDrainScheduled = true;
      const runDrain = () => {
        batchDrainScheduled = false;
        while (queuedBatchItems.length > 0) {
          const slice = queuedBatchItems.splice(0, 6);
          const task = ttsSerialChain.then(() => synthesizeBatchedModalChunks(slice));
          ttsSerialChain = task;
          pendingTtsTasks.push(task);
        }
      };
      if (forceFlush || queuedBatchItems.length >= 4) {
        runDrain();
      } else {
        // Tiny 45ms micro-window to gather rapidly streaming <SAY#1..#5> tags into ONE 24GB GPU batch!
        const waitTask = new Promise((resolve) => setTimeout(resolve, 45)).then(runDrain);
        pendingTtsTasks.push(waitTask);
      }
    };

    const launchInlineModalTts = (idx, ttsText, mood) => {
      if (idx === 0) {
        const task = ttsSerialChain.then(async () => {
          await synthesizeSingleModalChunk(0, ttsText, mood, 12);
          chunk0Done = true;
          scheduleBatchDrain(false);
        });
        ttsSerialChain = task;
        pendingTtsTasks.push(task);
        return;
      }
      queuedBatchItems.push({ index: idx, text: ttsText, mood, speed: 1.0 });
      if (chunk0Done) {
        scheduleBatchDrain(false);
      }
    };

    const reader = opened.resp.body.getReader();
    const decoder = new TextDecoder('utf-8');
    let sseBuf = '';
    let accText = '';
    let ignored = false;
    let moodEmitted = false;
    let currentMood = 'friendly';
    let userEmitted = false;
    let actCursor = 0;
    let sayCursor = 0;
    let sayIndex = 0;

    const scanVoiceStream = () => {
      if (ignored) return;
      if (/<IGNORE>\s*1\s*<\/IGNORE>/i.test(accText)) {
        ignored = true;
        writeNdjson({ type: 'ignore' });
        return;
      }

      if (!moodEmitted) {
        const mMatch = accText.match(/<MOOD>([\s\S]*?)<\/MOOD>/i);
        if (mMatch) {
          moodEmitted = true;
          currentMood = normalizeOmniArchetype(mMatch[1]);
          writeNdjson({ type: 'mood', mood: currentMood });
        }
      }

      if (!userEmitted) {
        const uMatch = accText.match(/<USER>([\s\S]*?)<\/USER>/i);
        if (uMatch) {
          userEmitted = true;
          const cleanU = uMatch[1].replace(/\s+/g, ' ').trim();
          if (cleanU) {
            writeNdjson({ type: 'user', text: cleanU });
          }
        }
      }

      while (true) {
        const sub = accText.slice(actCursor);
        const aMatch = sub.match(/<ACT>([\s\S]*?)<\/ACT>/i);
        if (!aMatch) break;
        actCursor += aMatch.index + aMatch[0].length;
        if (simulationReady) {
          const parsedAct = parseJsonSafe(aMatch[1]);
          if (parsedAct && typeof parsedAct.tool === 'string') {
            writeNdjson({
              type: 'act',
              tool: parsedAct.tool.trim(),
              args: parsedAct.args && typeof parsedAct.args === 'object' ? parsedAct.args : {},
            });
          }
        }
      }

      while (sayIndex < 8) {
        const sub = accText.slice(sayCursor);
        const sMatch = sub.match(/<SAY(?:\s+mood=["']?([a-zA-Z_-]+)["']?)?\s*>([\s\S]*?)<\/SAY>/i);
        if (!sMatch) break;
        sayCursor += sMatch.index + sMatch[0].length;
        const perSayMood = sMatch[1] ? normalizeOmniArchetype(sMatch[1]) : currentMood;
        const rawSay = sMatch[2].replace(/\s+/g, ' ').trim();
        const ttsText = cleanSpeechForOmniVoice(rawSay);
        const displayText = stripOmniVoiceTagsForDisplay(rawSay);
        if (ttsText) {
          if (!moodEmitted) {
            moodEmitted = true;
            currentMood = perSayMood;
            writeNdjson({ type: 'mood', mood: perSayMood });
          }
          const myIdx = sayIndex;
          sayIndex += 1;
          writeNdjson({
            type: 'say',
            index: myIdx,
            mood: perSayMood,
            displayText: displayText || ttsText,
            ttsText,
            inlineAudio: true,
          });
          launchInlineModalTts(myIdx, ttsText, perSayMood);
        }
      }
    };

    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        sseBuf += decoder.decode(value, { stream: true });
        let nl = sseBuf.indexOf('\n');
        while (nl !== -1) {
          const line = sseBuf.slice(0, nl).trim();
          sseBuf = sseBuf.slice(nl + 1);
          nl = sseBuf.indexOf('\n');
          if (!line.startsWith('data:')) continue;
          const jsonStr = line.slice(5).trim();
          if (!jsonStr || jsonStr === '[DONE]') continue;
          try {
            const chunkObj = JSON.parse(jsonStr);
            const delta = extractStreamDeltaText(chunkObj);
            if (delta) {
              accText += delta;
              scanVoiceStream();
            }
          } catch {
            // ignore partial SSE line
          }
        }
      }
      scanVoiceStream();
    } catch {
      // stream closed — flush any remaining sentence fallback below
    }

    if (!ignored && sayIndex === 0) {
      const stripped = accText
        .replace(/<MOOD>[\s\S]*?<\/MOOD>/gi, ' ')
        .replace(/<USER>[\s\S]*?<\/USER>/gi, ' ')
        .replace(/<ACT>[\s\S]*?<\/ACT>/gi, ' ')
        .replace(/<\/?[A-Z]+[^>]*>/gi, ' ')
        .replace(/\s+/g, ' ')
        .trim();
      const ttsFallback = cleanSpeechForOmniVoice(stripped);
      if (ttsFallback) {
        if (!moodEmitted) {
          writeNdjson({ type: 'mood', mood: currentMood });
        }
        writeNdjson({
          type: 'say',
          index: 0,
          mood: currentMood,
          displayText: stripOmniVoiceTagsForDisplay(stripped) || ttsFallback,
          ttsText: ttsFallback,
          inlineAudio: true,
        });
        launchInlineModalTts(0, ttsFallback, currentMood);
      }
    }

    // Ensure any remaining queued chunks (#1..#7) flush into `/speak_batch` once LLM stream completes!
    if (!chunk0Done && sayIndex === 0) {
      chunk0Done = true;
    }
    scheduleBatchDrain(true);
    while (pendingTtsTasks.length > 0) {
      const snapshot = pendingTtsTasks.splice(0, pendingTtsTasks.length);
      await Promise.allSettled(snapshot);
      if (chunk0Done && queuedBatchItems.length > 0) {
        scheduleBatchDrain(true);
      }
    }

    writeNdjson({ type: 'done' });
    if (!res.writableEnded) {
      res.end();
    }
    return;
  }

  /* ==========================================================================
     MODE H: MODAL OMNIVOICE PROXY FALLBACK (`mode === "omnivoice_tts"`)
     Used automatically if a strict client network blocks direct `*.modal.run` calls.
     ========================================================================== */
  if (body.mode === 'omnivoice_tts') {
    const rawText = String(body.text || '').trim().slice(0, 900);
    if (!rawText) {
      res.status(400).json({ ok: false, error: 'Missing text' });
      return;
    }
    const baseModalUrl = String(process.env.MODAL_TTS_URL || DEFAULT_MODAL_OMNIVOICE_URL).replace(
      /\/+$/,
      ''
    );
    const mood = normalizeOmniArchetype(body.mood);
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), 25000);
    try {
      const ttsResp = await fetch(`${baseModalUrl}/speak`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          text: rawText,
          mood,
          speed: Number(body.speed) || 1.0,
          num_step: 24,
          format: 'mp3',
        }),
        signal: ac.signal,
      });
      clearTimeout(timer);
      if (!ttsResp.ok) {
        const detail = await ttsResp.text().catch(() => '');
        res.status(ttsResp.status).json({ ok: false, error: detail.slice(0, 200) });
        return;
      }
      const audioBuf = Buffer.from(await ttsResp.arrayBuffer());
      res.setHeader('Content-Type', ttsResp.headers.get('content-type') || 'audio/mpeg');
      res.setHeader('Cache-Control', 'no-store');
      res.status(200).send(audioBuf);
      return;
    } catch (err) {
      clearTimeout(timer);
      res.status(502).json({
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      });
      return;
    }
  }

  /* ==========================================================================
     MODE C: GEMINI 4 LIVE EPHEMERAL AUTH TOKEN (`mode === "live_token"`)
     Mints short-lived browser WebSocket token using the 3-key sequential ring
     inside `/api/chat` (stays within Vercel Hobby 12-function limit & warm iad1!).
     ========================================================================== */
  if (isQueryLiveToken || body.mode === 'live_token') {
    const keys = resolveSequentialGeminiKeys();
    if (keys.length === 0) {
      res.status(503).json({
        ok: false,
        studentMessage: 'Gemini Live kalitlari topilmadi.',
        devMessage: 'Serverda GEMINI_API_KEYS (yoki GEMINI_API_KEY_1..3) sozlanmagan.',
      });
      return;
    }

    const attemptSlots = getSequentialAttemptSlots(keys.length);
    const expireTime = new Date(Date.now() + 30 * 60 * 1000).toISOString();
    const newSessionExpireTime = new Date(Date.now() + 10 * 60 * 1000).toISOString();
    let lastDetail = 'Token olinmadi.';

    for (const keyIdx of attemptSlots) {
      const apiKey = keys[keyIdx];
      const ac = new AbortController();
      const timer = setTimeout(() => ac.abort(), 8000);
      try {
        const resp = await fetch(GEMINI_AUTH_TOKENS_URL, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-goog-api-key': apiKey,
          },
          body: JSON.stringify({
            uses: 4,
            expireTime,
            newSessionExpireTime,
          }),
          signal: ac.signal,
        });
        clearTimeout(timer);

        if (resp.ok) {
          const data = await resp.json();
          if (data?.name) {
            res.setHeader('Cache-Control', 'no-store');
            res.setHeader('X-Live-Model', LIVE_MODEL_ID);
            res.setHeader('X-Key-Slot', `${keyIdx + 1}/${keys.length}`);
            res.status(200).json({
              ok: true,
              token: data.name,
              model: LIVE_MODEL_ID,
              keySlot: `${keyIdx + 1}/${keys.length}`,
            });
            return;
          }
        }

        const errText = await resp.text().catch(() => '');
        lastDetail = `Key#${keyIdx + 1} HTTP ${resp.status}: ${errText.slice(0, 200)}`;
        markKeyExhaustedAndAdvance(keyIdx, keys.length, resp.status);
      } catch (err) {
        clearTimeout(timer);
        lastDetail = `Key#${keyIdx + 1} error: ${err instanceof Error ? err.message : String(err)}`;
        markKeyExhaustedAndAdvance(keyIdx, keys.length, 503);
      }
    }

    res.status(502).json({
      ok: false,
      studentMessage: 'Gemini Live bilan ulanishda uzilish bo‘ldi. Qayta urinib ko‘ring.',
      devMessage: lastDetail,
    });
    return;
  }

  /* ==========================================================================
     MODE D: UNIFIED PUCK VOICE TTS (`mode === "puck_tts"`)
     Synthesizes Phase 1 Uzbek beat audio using the EXACT same `Puck` Gemini voice
     identity as Phase 2 `gemini-4-live` so there is zero voice switch!
     ========================================================================== */
  if (body.mode === 'puck_tts') {
    const rawText = String(body.text || '').trim().slice(0, 900);
    if (!rawText) {
      res.status(400).json({ ok: false, error: 'Missing text for puck_tts' });
      return;
    }

    const ttsPayload = {
      contents: [{ parts: [{ text: rawText }] }],
      generationConfig: {
        responseModalities: ['AUDIO'],
        speechConfig: {
          voiceConfig: {
            prebuiltVoiceConfig: { voiceName: 'Puck' },
          },
        },
      },
    };

    let lastErr = 'Puck TTS failed';
    for (const ttsModel of PUCK_TTS_MODELS) {
      const ttsRes = await callGeminiHydrogenWithSequentialFailover(ttsModel, ttsPayload, false);
      if (!ttsRes.ok) {
        if (ttsRes.missingKeys) break;
        lastErr = ttsRes.detail;
        continue;
      }
      try {
        const data = await ttsRes.resp.json();
        const inline = data?.candidates?.[0]?.content?.parts?.find((p) => p?.inlineData?.data)?.inlineData;
        if (inline?.data) {
          const rawBuf = Buffer.from(inline.data, 'base64');
          const isRiffWav =
            rawBuf.length > 12 &&
            rawBuf.subarray(0, 4).toString('ascii') === 'RIFF' &&
            rawBuf.subarray(8, 12).toString('ascii') === 'WAVE';
          const wavBuf = isRiffWav ? rawBuf : wrapPcm24kToWavBuffer(rawBuf, 24000);

          res.setHeader('Content-Type', 'audio/wav');
          res.setHeader('Cache-Control', 'public, max-age=86400');
          res.setHeader('X-TTS-Model', ttsModel);
          res.setHeader('X-Key-Slot', `${ttsRes.keySlot}/${ttsRes.totalKeys}`);
          res.status(200).send(wavBuf);
          return;
        }
      } catch (e) {
        lastErr = e instanceof Error ? e.message : String(e);
      }
    }

    res.status(502).json({ ok: false, error: lastErr });
    return;
  }

  /* ==========================================================================
     MODE E: LAYER-2 DYNAMIC PERSONA ADAPTATION (`mode === "persona_script"`)
     Adapts ANY cached Layer-1 visual bundle (`manifest`) to ANY user profession/hobby
     in ~1.5s without regenerating a single line of HTML/SVG visual code!
     ========================================================================== */
  if (body.mode === 'persona_script') {
    const personaPrompt = String(body.personaPrompt || '').trim().slice(0, 120);
    const manifest = body.manifest;
    if (!personaPrompt || !manifest || !Array.isArray(manifest.steps)) {
      res.status(400).json({ ok: false, error: 'Missing personaPrompt or manifest' });
      return;
    }

    const safeSlots = {};
    for (const [k, spec] of Object.entries(manifest.slots || {})) {
      if (spec && spec.analogySafe) {
        safeSlots[k] = { default: spec.default, maxLen: spec.maxLen || 38 };
      }
    }

    const compactSteps = manifest.steps.map((s, idx) => ({
      beatId: `b${idx + 1}`,
      stepId: s.id,
      titleUz: s.titleUz,
      intent: s.intent,
      focus: s.focus,
      params: s.params,
    }));

    const sysPrompt = `Sen MIRVIK — har qanday insonning kasbi yoki qiziqishiga moslab fizikani ko‘cha tilida, o‘ta samimiy va mantiqan 100% aniq O‘ZBEK tilida tushuntiradigan ustozsan!
Vazifang: Mavjud interaktiv vizual simulyatsiyani («${manifest.titleUz}», bundleId: "${manifest.bundleId}") foydalanuvchi kiritgan SOHA / QIZIQISH («${personaPrompt}») hayotidan olingan ANIQ OQIM-BOSIM-TORAYISH ANALOGIYASI bilan tushuntiruvchi JSON ssenariy yaratish.

QAT’IY FIZIK VA USLUBIY QOIDALAR:
1. HAQIQIY BOSIM → TOR BO‘G‘IN → OQIM TIZIMINI TANLA:
   - Kuchlanish (U) = itaruvchi bosim/kuch (masalan, Oshpazda: krem xaltasini qo‘l bilan siqish bosimi; Taksichida: mashinalar oqimi bosimi; Futbolchida: hujum paslari bosimi; Dasturchida: trafik so‘rovlari bosimi).
   - Qarshilik (R) = oqim o‘tadigan TOR BO‘G‘IN / TIQILINCH (masalan, Oshpazda: krem xaltasining tor uchi/nasadkasi yoki mayda elak; Taksichida: tirband tor yo‘lak; Futbolchida: zich himoya koridori; Dasturchida: tor rate-limiter). "Qalin qoshiq" kabi oqim o‘tmaydigan buyumlarni ASLO yozma!
   - Tok kuchi (I) = shu tor joydan vaqt birligida o‘tayotgan natijaviy oqim.
2. BIRLIKLARNI BUYUMLARGA YOPISHTIRMA (QAT’IY TAQIQ!):
   - "o‘n ikki voltlik sharbat", "uch amperlik krem", "to‘rt omlik ko‘cha" kabi sun’iy iboralarni QAT’IYAN ISHLATMA!
   - Avval 1 qisqa gapda hayotiy o‘xshatishni tabiiy ayt, keyin 1 qisqa gapda doskadagi haqiqiy elektr ko‘rsatkichiga bog‘la ("Doskada ham xuddi shunday: o‘n ikki volt kuchlanish to‘rt om qarshilikdan o‘tib, uch amper tok beryapti").
3. Kitobiy va sun’iy AI jumlalar ("hech o‘ylab ko‘rganmisiz", "buning siri oddiy", "keling birgalikda", "ajoyib") QAT’IYAN TAQIQLANADI!
4. Har bir beat ("sayUz") 20–26 ta jonli og‘zaki o‘zbekcha so‘zdan iborat bo‘lsin (raqamlarni so‘z bilan yoz: "o‘n ikki volt", "to‘rt om", "uch amper", "bir yarim amper").
5. Faqat ruxsat etilgan analogySafe slotlargagina 2–4 so‘zlik (maksimum 26 belgi!) qisqa o‘zbekcha yorliq ber: ${JSON.stringify(safeSlots)}. Ilmiy *.term slotlarga TEGMA!
6. "personaBadgeUz" ga FAQAT kasb/qiziqishning qisqa nomini yoz ("rejimi" so‘zini qo‘shma, masalan: "Oshpaz", "Taksichi", "Futbolchi").
7. Har bir beat berilgan 6 qadamga ketma-ket mos tushsin: ${JSON.stringify(compactSteps)}.

FAQAT toza JSON qaytar:
{
  "personaLabelUz": "Kasb va qisqa analogiya nomi (masalan: Oshpaz · Krem xaltasi va tor nasadka)",
  "personaBadgeUz": "Qisqa nom (masalan: Oshpaz)",
  "analogySummaryUz": "1 gaplik aniq analogiya izohi",
  "initialLabels": { "<safeSlotKey>": "2-4 so‘zlik aniq o‘xshatish (<=26 belgi)" },
  "beats": [
    {
      "id": "b1",
      "stepId": "<stepId>",
      "sayUz": "20-26 so‘zlik tabiiy og‘zaki o‘zbekcha tushuntirish...",
      "highlightIds": ["<elementId>"]
    }
  ]
}`;

    const scriptReq = {
      systemInstruction: { parts: [{ text: sysPrompt }] },
      contents: [
        {
          role: 'user',
          parts: [
            {
              text: `Soha yoki qiziqish: «${personaPrompt}». Qoidalarga 100% amal qilib 6-beatli JSON ssenariy tuz.`,
            },
          ],
        },
      ],
    };

    const llmRes = await callGeminiWithHighDemandFallback(
      FAST_PERSONA_MODEL,
      scriptReq,
      0.4,
      false,
      { fastJson: true, fallbackModels: FAST_PERSONA_FALLBACK_MODELS }
    );
    if (!llmRes.ok) {
      res.status(llmRes.status || 502).json({
        ok: false,
        studentMessage: 'Persona ssenariysini tuzishda vaqtinchalik uzilish bo‘ldi.',
        devMessage: llmRes.detail,
      });
      return;
    }

    try {
      const data = await llmRes.resp.json();
      const rawTxt = extractTextFromGeminiCandidate(data);
      const parsed = parseJsonSafe(rawTxt);
      if (!parsed || !Array.isArray(parsed.beats) || parsed.beats.length === 0) {
        throw new Error('Invalid JSON structure from persona_script');
      }

      const sanitizeLabels = (rawMap) => {
        const out = {};
        if (!rawMap || typeof rawMap !== 'object') return out;
        for (const [k, v] of Object.entries(rawMap)) {
          if (safeSlots[k] && typeof v === 'string' && v.trim()) {
            out[k] = v.trim().slice(0, safeSlots[k].maxLen);
          }
        }
        return out;
      };

      const validElSet = new Set(Object.keys(manifest.elements || {}));
      const slug = personaPrompt
        .toLowerCase()
        .replace(/[^a-z0-9а-яёўқғҳ'-]+/gi, '-')
        .slice(0, 32);

      const normalizedBeats = manifest.steps.map((st, idx) => {
        const candidate = parsed.beats[idx] || {};
        const hlIds = Array.isArray(candidate.highlightIds)
          ? candidate.highlightIds.filter((id) => validElSet.has(id))
          : st.focus || [];
        return {
          id: `b${idx + 1}`,
          stepId: st.id,
          sayUz: stripRepetitiveOpeners(
            candidate.sayUz || `${st.titleUz}. Parametrlarga e’tibor bering.`
          ),
          labels: candidate.labels ? sanitizeLabels(candidate.labels) : undefined,
          cues:
            hlIds.length > 0
              ? [
                  {
                    at: 0.06,
                    cmd: { type: 'highlight', ids: hlIds, style: 'pulse', ttlMs: 4200 },
                  },
                ]
              : [],
        };
      });

      const scriptOut = {
        scriptId: `${manifest.topicKey}.${slug}.uz.dyn`,
        bundleId: manifest.bundleId,
        personaId: slug || 'custom',
        personaLabelUz: String(parsed.personaLabelUz || `${personaPrompt} uchun moslashtirilgan`).slice(0, 70),
        personaBadgeUz: String(parsed.personaBadgeUz || personaPrompt)
          .replace(/\s+rejimi$/i, '')
          .trim()
          .slice(0, 28),
        analogySummaryUz: String(parsed.analogySummaryUz || '').slice(0, 180),
        voice: { provider: 'gemini', voiceName: 'Puck' },
        initialLabels: sanitizeLabels(parsed.initialLabels),
        beats: normalizedBeats,
      };

      res.setHeader('X-LLM-Model', llmRes.modelUsed || modelName);
      res.setHeader('X-Key-Slot', `${llmRes.keySlot}/${llmRes.totalKeys}`);
      res.status(200).json({ ok: true, script: scriptOut });
      return;
    } catch (e) {
      res.status(502).json({
        ok: false,
        studentMessage: 'Ssenariyni o‘qishda xatolik bo‘ldi — qayta urinib ko‘ring.',
        devMessage: e instanceof Error ? e.message : String(e),
      });
      return;
    }
  }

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

    const fixPayload = {
      systemInstruction: {
        parts: [{ text: buildFixCodeSystemPrompt() }],
      },
      contents: [
        {
          role: 'user',
          parts: [
            {
              text: `Mavzu: ${topicPrompt}\nIframe ichidagi JS xatosi: ${runtimeError}\n\nTuzatilishi kerak bo‘lgan HTML:\n${brokenHtml}`,
            },
          ],
        },
      ],
    };

    const result = await callGeminiWithHighDemandFallback(modelName, fixPayload, 0.15, false);
    if (!result.ok) {
      res.status(result.status || 502).json({ ok: false, error: result.detail });
      return;
    }

    try {
      const data = await result.resp.json();
      const fixedHtml = extractCleanHtml(extractTextFromGeminiCandidate(data));
      if (fixedHtml && fixedHtml.includes('<html')) {
        res.setHeader('X-LLM-Model', result.modelUsed || modelName);
        res.setHeader('X-Key-Slot', `${result.keySlot}/${result.totalKeys}`);
        res.status(200).json({ ok: true, html: fixedHtml });
        return;
      }
    } catch {
      // fall through
    }

    res.status(502).json({ ok: false, error: 'Auto-fix returned invalid HTML' });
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

  const contents = [];
  for (const m of rawMessages.slice(-4)) {
    if (!m || typeof m.content !== 'string' || !m.content.trim()) continue;
    contents.push({
      role: m.role === 'assistant' ? 'model' : 'user',
      parts: [{ text: m.content.slice(0, 350) }],
    });
  }

  const textInstruction = hasAudio
    ? `O‘quvchi ovozli savol yubordi${userText ? ` (${userText})` : ''}. Ovozni eshitib <HOOK>...</HOOK>, <EXAM>...</EXAM> va <SANDBOX title="..."><!DOCTYPE html>...</html></SANDBOX> tartibida qaytar!`
    : `O‘quvchi so‘radi: «${userText}». Aynan shu savol uchun noldan jonli interaktiv simulyatsiya va imtihon tuzib <HOOK>...</HOOK>, <EXAM>...</EXAM> va <SANDBOX title="..."><!DOCTYPE html>...</html></SANDBOX> tartibida qaytar!`;

  const userParts = hasAudio
    ? [
        { inlineData: { mimeType: 'audio/wav', data: rawAudioB64 } },
        { text: textInstruction },
      ]
    : [{ text: textInstruction }];

  contents.push({ role: 'user', parts: userParts });

  const geminiRequestBody = {
    systemInstruction: {
      parts: [{ text: buildInfiniteSandboxSystemPrompt(hasAudio) }],
    },
    contents,
  };

  const opened = await callGeminiWithHighDemandFallback(modelName, geminiRequestBody, 0.35, true);

  if (!opened.ok) {
    if (opened.missingKeys) {
      res.status(503).json({
        error: true,
        studentMessage:
          'Mirvik ustozi hozircha ulanmagan. Iltimos, birozdan keyin qayta urinib ko‘ring.',
        devMessage:
          'Serverda GEMINI_API_KEYS (yoki GEMINI_API_KEY_1..3) topilmadi. Vercel Environment Variables ga kiriting.',
      });
      return;
    }

    res.status(502).json({
      error: true,
      studentMessage:
        'Mirvik bilan bog‘lanishda vaqtinchalik uzilish bo‘ldi. Qayta urinib ko‘ring!',
      devMessage: `Gemini (${modelName}) muvaffaqiyatsiz: ${opened.detail}`,
    });
    return;
  }

  res.statusCode = 200;
  res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.setHeader('X-LLM-Model', opened.modelUsed || modelName);
  res.setHeader('X-Key-Slot', `${opened.keySlot}/${opened.totalKeys}`);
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
  let bufferedExamEv = null;

  const scanAndEmitStages = () => {
    if (!hookEmitted) {
      const hookMatch = fullStreamText.match(/<HOOK[^>]*>([\s\S]*?)<\/HOOK>/i);
      if (hookMatch) {
        const hookEv = normalizeHookPayload(hookMatch[1]);
        if (hookEv) {
          hookEmitted = true;
          res.write(`${JSON.stringify(hookEv)}\n`);
        }
      }
    }

    if (!bufferedExamEv) {
      const exMatch = fullStreamText.match(/<EXAM[^>]*>([\s\S]*?)<\/EXAM>/i);
      if (exMatch) {
        bufferedExamEv = normalizeExamPayload(exMatch[1]);
      }
    }

    if (!sandboxEmitted) {
      const sbMatch = fullStreamText.match(
        /<SANDBOX(?:\s+title=["']([^"']*)["'])?[^>]*>([\s\S]*?)<\/SANDBOX>/i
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

    if (sandboxEmitted && !examEmitted && bufferedExamEv) {
      examEmitted = true;
      res.write(`${JSON.stringify(bufferedExamEv)}\n`);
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
          const delta = extractTextFromGeminiCandidate(sseObj);
          if (delta) {
            fullStreamText += delta;
            scanAndEmitStages();
          }
        } catch {
          // ignore malformed SSE chunks
        }
      }
    }

    scanAndEmitStages();
  } catch {
    // Stream interrupted — emit safe recovery below
  }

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
    if (bufferedExamEv) {
      res.write(`${JSON.stringify(bufferedExamEv)}\n`);
    } else {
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
  }

  res.end();
}
