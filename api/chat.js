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
      const def = Number.isFinite(Number(sp.default)) ? Number(sp.default) : min;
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
  return `You are an elite zero-dependency SVG/Canvas interactive science & math visualizer engine for Mirvo.
Generate a 100% FRESH, FROM-SCRATCH, topic-specific, DIRECT-TOUCH CO-PLAYABLE interactive SVG visual bundle controlled by BOTH Mirvik AND the learner's direct finger/mouse drag on SVG objects via \`window.MirvoRuntime\`. NEVER reuse generic visual templates or pre-built shells — design the exact geometry, topology, and animation specifically for the requested topic.

OUTPUT FORMAT (STRICT — NO markdown code fences \`\`\`!):
1) <MANIFEST>
{
  "titleUz": "Short Uzbek topic title",
  "missionUz": "Short hands-on Uzbek goal for learner (<= 64 chars, no prefix), e.g. Filtr sezgirligini 80% dan oshiring",
  "params": {
    "<paramKey>": { "labelUz": "...", "min": 0, "max": 100, "step": 1, "default": 50, "unit": "..." }
  },
  "derived": {
    "<derivedKey>": { "labelUz": "...", "formula": "...", "unit": "..." }
  },
  "elements": {
    "<el-id-1>": "Concise Uzbek spotlight callout explaining what this part does (<= 68 chars, IN UZBEK!)",
    "<el-id-2>": "Concise Uzbek spotlight callout for this element (<= 68 chars, IN UZBEK!)"
  },
  "slots": {
    "<key>.term": { "default": "Scientific term in Uzbek", "analogySafe": false, "maxLen": 24 },
    "<key>.caption": { "default": "Short everyday caption in Uzbek", "analogySafe": true, "maxLen": 28 }
  },
  "steps": [
    {
      "id": "s1-intro",
      "titleUz": "1. Qisqa bosqich nomi",
      "intent": "Concise Uzbek spotlight note for this step (<= 72 chars)",
      "focus": ["<el-id-1>"],
      "params": { "<paramKey>": 50 }
    }
  ]
}
</MANIFEST>

2) <BUNDLE>
<!DOCTYPE html>
<html lang="uz">
...100% self-contained HTML5 + inline CSS + crisp responsive SVG + Vanilla JS...
</html>
</BUNDLE>

HARD QUALITY, SCIENTIFIC & GEOMETRY BOUNDARIES:
1. MANDATORY REAL-LIFE EMBODIMENT & SCIENTIFIC TOPOLOGY VERIFICATION:
   - AUTO REAL-LIFE SCENE LAW: Even if the user writes ONLY a short bare topic name or the world's most complex/abstract topic (quantum, calculus, electromagnetism, thermodynamics, biology, economics) without specifying an example, NEVER draw a sterile school-laboratory schematic or abstract textbook box when a real-world object demonstrates it! Automatically embody the simulation inside the single MOST COMMON everyday real-life object/scene humans encounter daily (e.g. ship on water, hydraulic car jack lifting a car, bicycle wheel dynamo lighting a headlamp, ambulance siren approaching a pedestrian, roller-coaster car on a curve, child swing, airplane wing in wind, garden hose/water tower, cell in salt water, shop queue) while overlaying the 100% exact scientific vectors, formulas, and units onto that real-life object!
   - Before writing a single SVG path, verify the exact physical, biological, chemical, or mathematical flow direction, node connectivity, chamber/organ/circuit junctions, valve/arrow orientation, causal order, and equation/unit consistency.
   - NEVER reverse inflows/outflows, skip required junctions, or distort real topology just to make a loop shorter or simpler.
   - If the user provided a specific everyday metaphor/context, build that exact real-life scene and keep the underlying scientific mechanism, flow directions, and math 100% accurate.
2. STRICT VISUAL GEOMETRY, VECTOR & SAFE-ZONE BOUNDARIES:
   - Use an explicit responsive SVG \`viewBox="0 0 960 560"\` with generous safe margins (\`>= 48px\` inset on all 4 sides — keep all shapes and labels inside \`[48..912] × [48..512]\`) so nothing ever clips on mobile (390px) or desktop (1280px).
   - MIRVIK MASCOT SAFE ZONE (BOTTOM-RIGHT 140×140px): NEVER place any \`<text>\`, readout card, legend, or label inside the bottom-right corner (\`x > 790\` and \`y > 390\` in \`960×560\` viewBox). Place readout cards and labels in top-right (\`y <= 360\`), top-left, or bottom-left.
   - ARROWHEAD & VECTOR CLAMPING RULES (NO \`<marker orient="auto">\`!):
     * NEVER use SVG \`<marker>\`, \`orient="auto"\`, \`marker-end\`, or \`marker-start\` (they rotate sideways on vertical/dynamic lines). Always draw arrowheads explicitly with \`<polygon>\` computed from the shaft tip \`(x2, y2)\` and unit vector \`(ux, uy)\` (e.g. down arrow at \`(x, y2)\`: \`points="x,y2 x-6,y2-11 x+6,y2-11"\`; up arrow at \`(x, y2)\`: \`points="x,y2 x-6,y2+11 x+6,y2+11"\`).
     * Strictly clamp EVERY dynamic vector length, arrow tip, bar, and moving body with \`Math.min\` / \`Math.max\` inside its container walls and inside \`[48..912] × [48..512]\` — NO vector or arrow may ever pierce tank/floor walls or cross over text labels.
     * Keep active marker dots (\`<circle>\`) computed directly from the live curve/surface coordinate in \`render()\`.
   - ZERO text-over-shape or text-over-path overlap: place crisp label badges/callouts in clear open space outside motion/vector corridors with high-contrast typography on \`#FAF8F5\` background.
   - PATH-BOUND MOTION: bind ALL moving flow particles, charges, fluid drops, blood cells, photons, or signals directly to real \`<path id="...">\` SVG trajectories using \`path.getTotalLength()\` and \`path.getPointAtLength(d)\` in \`requestAnimationFrame\` so nothing ever drifts outside walls, pipes, wires, or chambers.
3. ZERO EXTERNAL DEPENDENCIES & DIRECT-TOUCH CO-PLAYABLE SVG STAGE (NO HTML SLIDERS):
   - No CDNs, no Google Fonts, no external JS/CSS libraries. Pure HTML + CSS + inline SVG + Vanilla JS only.
   - NO HTML FORM CONTROLS: Do NOT render any HTML \`<input>\`, slider bar, \`<button>\`, quiz, chat box, or external control deck!
   - DIRECT-TOUCH SVG MANIPULATION (MANDATORY): Make 1 or 2 primary SVG objects/handles directly grabbable & draggable on the canvas with a finger or mouse (e.g. dragging the ship/cargo up-down to change load/density, pulling a force vector tip, dragging a light-ray handle or graph point). Add a subtle tactile SVG grab indicator (e.g. dashed ring or handle dot) on the draggable SVG element and wire it inside \`init(root, ctx)\` using \`ctx.bindDrag(svgEl, { paramKey: '<paramKey>', axis: 'x'|'y', minCoord: 160, maxCoord: 440 })\` (or \`ctx.bindDrag(svgEl, { paramKey: '<paramKey>', mapPoint: function(pt, st){ return ...; } })\` for angular/radial drag).
   - Full-viewport clean canvas: \`html, body { margin: 0; padding: 0; width: 100%; height: 100%; overflow: hidden; background: #FAF8F5; font-family: system-ui, -apple-system, sans-serif; color: #161615; }\`.
4. CLEAN UZBEK MICRO-LABELS, TYPOGRAPHY & MANDATORY \`MirvoRuntime.define\` CONTRACT:
   - All visible text inside the SVG MUST be concise Uzbek micro-labels only (1–4 words per badge, NO paragraphs or walls of text).
   - CLEAN MATH TYPOGRAPHY: NEVER output raw ASCII \`^\` or \`_\` in any visible SVG \`<text>\`, \`<tspan>\`, or slot default (e.g. NEVER write \`F_A\`, \`V_botgan\`, \`m/s^2\`, \`10^3\`). Always use clean Unicode (\`²\`, \`³\`, \`₀\`, \`₁\`, \`₂\`, \`·\`, \`ρ\`) or \`<tspan baseline-shift="sub" font-size="75%">...</tspan>\`.
   - Every key in \`manifest.elements\` MUST match an actual DOM/SVG element's \`data-m-id="<id>"\` (either in static SVG or created in \`init()\`), and every key in \`manifest.slots\` MUST match a \`data-m-slot="<slot>"\`.
  - Register the state machine inside an inline \`<script>\` at the bottom of \`<body>\`:
     window.MirvoRuntime.define({
       init: function(root, ctx) {},
       derive: function(params) { return {}; },
       render: function(state) {}
     });
   - Provide 3 to 4 meaningful checkpoints in \`manifest.steps\` with distinct \`params\` and \`focus\` arrays matching \`manifest.elements\` keys so Mirvik can choreograph via \`visual_goto\`, \`visual_highlight\`, \`visual_set_params\`, and \`visual_set_labels\`.
5. HIGH-CRAFT COMPACT CODE DISCIPLINE (<= 260 LINES TOTAL):
   - ZERO comments anywhere: NO HTML \`<!-- -->\`, NO CSS \`/* */\`, NO JS \`//\` comments.
   - Craft crisp, recognizable, high-aesthetic SVG silhouettes of the real-life everyday object (clean gradients, clear moving parts, tactile grab handle ring, accurate live gauges/vectors) using concise single-line CSS and clean JS helpers; keep manifest to 2–3 params, 4–6 elements, 2–4 slots, 3–4 steps.
   - ALWAYS close \`</html></BUNDLE>\` cleanly.`;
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
const LIVE_MODEL_ID = 'models/gemini-4-live';
const PUCK_TTS_MODELS = ['gemini-3.8-flash-tts', 'gemini-2.5-flash-preview-tts'];
const DEFAULT_GEMINI_MODEL = 'gemini-4-hydrogen';
const FAST_PERSONA_MODEL = 'gemini-3.5-flash-lite';
const FAST_PERSONA_FALLBACK_MODELS = [
  'gemini-3.6-flash',
  'gemini-3.1-flash-lite',
  'gemini-4-hydrogen',
];
const HIGH_DEMAND_FALLBACK_MODELS = [
  'gemini-3.1-flash-lite',
  'gemini-3.5-flash-lite',
  'gemini-3.8-flash',
];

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
  const cooled = [];

  for (let offset = 0; offset < keyCount; offset++) {
    const idx = (start + offset) % keyCount;
    const until = keyCooldownUntil.get(idx) || 0;
    if (until <= now) {
      ready.push(idx);
    } else {
      cooled.push({ idx, until });
    }
  }

  cooled.sort((a, b) => a.until - b.until);
  return [...ready, ...cooled.map((c) => c.idx)];
}

function markKeyExhaustedAndAdvance(keyIdx, keyCount, httpStatus) {
  const cooldownMs =
    httpStatus === 429
      ? 10 * 60 * 1000 // Quota / RPM exhausted -> switch away for 10 min
      : httpStatus === 401 || httpStatus === 403
        ? 30 * 60 * 1000 // Auth/billing issue -> switch away for 30 min
        : 30 * 1000; // Transient 5xx/503 -> switch away for 30s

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

function buildGenerationConfigForModel(modelName, temperature, opts = {}) {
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
  if (opts && (opts.fastVisualBundle || opts.mediumVisualBundle)) {
    if (/^gemini-4-hydrogen/i.test(modelName) || /^gemini-[34]/i.test(modelName)) {
      return {
        temperature,
        maxOutputTokens: 16384,
        thinkingConfig: {
          thinkingLevel: 'LOW',
          includeThoughts: false,
        },
      };
    }
    return {
      temperature,
      maxOutputTokens: 16384,
      thinkingConfig: { thinkingBudget: 512, includeThoughts: false },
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
  customTimeoutMs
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
          modelUsed: modelName,
          keySlot: keyIdx + 1,
          totalKeys: keys.length,
        };
      }

      lastStatus = resp.status;
      const errBody = await resp.text().catch(() => '');
      lastDetail = `[${modelName}] Key#${keyIdx + 1} HTTP ${resp.status}: ${errBody.slice(0, 220)}`;

      // Per-key quota / auth errors -> rotate immediately to the next API key in the ring
      if ([401, 402, 403, 429].includes(resp.status)) {
        markKeyExhaustedAndAdvance(keyIdx, keys.length, resp.status);
        continue;
      }

      // Global model overload (503 High Demand / 5xx) or 400/404 won't be fixed by waiting 3x on the same model:
      // break immediately so callGeminiWithHighDemandFallback cascades to the fast backup model in 0ms!
      break;
    } catch (err) {
      clearTimeout(connectTimer);
      lastStatus = 503;
      lastDetail = `[${modelName}] Key#${keyIdx + 1} ${ac.signal.aborted ? `timeout (${Math.round(timeoutMs / 1000)}s)` : err instanceof Error ? err.message : String(err)}`;
      if (ac.signal.aborted) {
        // Upstream model stalled past timeoutMs -> cascade immediately to backup model instead of hanging 3x!
        break;
      }
      continue;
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
        await new Promise((r) => setTimeout(r, 1500 * pass));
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
        attemptTimeoutMs
      );
      if (res.ok || res.missingKeys) {
        return res;
      }
      lastResult = res;
      if (![429, 500, 502, 503, 504].includes(res.status)) {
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
     MODE G: ~1.1s INSTANT INTERACTIVE WARMUP STAGE (`mode === "lesson_warmup"`)
     Generates a 100% dynamic 3-node visual concept sketch + A/B prediction mini-game
     for ANY topic so the 72% left whiteboard comes alive immediately while Hydrogen runs!
     ========================================================================== */
  if (body.mode === 'lesson_warmup') {
    const topic = String(body.topic || '').trim().slice(0, 220);
    const userContext = String(body.userContext || '').trim().slice(0, 240);
    if (!topic) {
      res.status(400).json({ ok: false, error: 'Missing topic' });
      return;
    }

    const warmupSysPrompt = `Sen Mirvo interaktiv dars doskasining tezkor ssenariy tuzuvchisisan.
Berilgan mavzu (va agar bo‘lsa foydalanuvchi misoli) uchun insonlar kundalik hayotda ENG KO‘P UCHRATADIGAN aniq real buyum yoki vaziyatni tanla va FAQAT toza JSON qaytar!
QAT’IY QOIDALAR:
1. Quruq darslik ta’rifi va og‘ir falsafiy savollar TAQIQLANADI! Oddiy o‘quvchi 3 soniyada qiziqib topa oladigan aniq, hayotiy A/B bashorat savolini tuz.
2. "nodes" aniq 3 ta qisqa vizual bosqichdan iborat bo‘lsin (1-kirish, 2-jarayon/mexanizm, 3-natija).
3. "optionA" va "optionB" oldiga "A)" yoki "B)" yozma (UI o‘zi qo‘yadi), har biri <= 44 belgi bo‘lsin.
4. "correctOption" faqat "A" yoki "B" bo‘lsin.

JSON format:
{
  "sceneTitleUz": "Mavzu va aniq kundalik hayotiy vaziyat sarlavhasi (<= 76 belgi)",
  "analogySceneUz": "Tanlangan hayotiy buyum/jarayon (<= 46 belgi)",
  "nodes": [
    { "step": 1, "titleUz": "1. Qisqa nom (<= 28 belgi)", "kind": "input" },
    { "step": 2, "titleUz": "2. Qisqa nom (<= 28 belgi)", "kind": "process" },
    { "step": 3, "titleUz": "3. Qisqa nom (<= 28 belgi)", "kind": "output" }
  ],
  "questionUz": "Aniq hayotiy bashorat savoli (<= 115 belgi)?",
  "optionA": "Birinchi taxmin (<= 44 belgi)",
  "optionB": "Ikkinchi taxmin (<= 44 belgi)",
  "correctOption": "B",
  "explainCorrectUz": "Nega aynan shu javob to‘g‘riligi haqida 1 ta jonli hayotiy gap (<= 115 belgi)"
}`;

    const warmupPayload = {
      systemInstruction: { parts: [{ text: warmupSysPrompt }] },
      contents: [
        {
          role: 'user',
          parts: [
            {
              text: `Mavzu: "${topic}"${
                userContext
                  ? `\nFoydalanuvchi misoli: "${userContext}"`
                  : '\nFoydalanuvchi misol bermadi — odamlar har kuni ko‘radigan eng tanish real hayotiy misolni tanla.'
              }`,
            },
          ],
        },
      ],
    };

    const llmRes = await callGeminiWithHighDemandFallback(
      FAST_PERSONA_MODEL,
      warmupPayload,
      0.35,
      false,
      { fastJson: true, timeoutMs: 8000, fallbackModels: FAST_PERSONA_FALLBACK_MODELS }
    );

    if (!llmRes.ok) {
      res.status(llmRes.status || 502).json({ ok: false, error: llmRes.detail });
      return;
    }

    try {
      const data = await llmRes.resp.json();
      const parsed = parseJsonSafe(extractTextFromGeminiCandidate(data));
      if (!parsed || typeof parsed !== 'object') {
        throw new Error('Invalid warmup JSON');
      }

      const rawNodes = Array.isArray(parsed.nodes) ? parsed.nodes : [];
      const kinds = ['input', 'process', 'output'];
      const nodes = [0, 1, 2].map((i) => {
        const item = rawNodes[i] && typeof rawNodes[i] === 'object' ? rawNodes[i] : {};
        const rawTitle = String(item.titleUz || `${i + 1}-bosqich`).trim().slice(0, 34);
        const numbered = /^\d+\./.test(rawTitle) ? rawTitle : `${i + 1}. ${rawTitle}`;
        return {
          step: i + 1,
          titleUz: numbered,
          kind: kinds[i],
        };
      });

      const stripOptionPrefix = (s) =>
        String(s || '')
          .trim()
          .replace(/^[AB]\s*[).:-]\s*/i, '')
          .slice(0, 52);

      const cleanOptionA = stripOptionPrefix(parsed.optionA) || 'Tashqi shakl o‘zgaradi';
      const cleanOptionB = stripOptionPrefix(parsed.optionB) || 'Ichki bog‘lanish hal qiladi';
      const correctOption = String(parsed.correctOption || 'B').trim().toUpperCase() === 'A' ? 'A' : 'B';

      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('X-LLM-Model', llmRes.modelUsed || FAST_PERSONA_MODEL);
      res.status(200).json({
        ok: true,
        warmup: {
          sceneTitleUz: String(parsed.sceneTitleUz || topic).trim().slice(0, 84),
          analogySceneUz: String(parsed.analogySceneUz || userContext || topic).trim().slice(0, 52),
          nodes,
          questionUz: String(parsed.questionUz || 'Seningcha bu jarayonda birinchi bo‘lib nima yuz beradi?')
            .trim()
            .slice(0, 125),
          optionA: cleanOptionA,
          optionB: cleanOptionB,
          correctOption,
          explainCorrectUz: String(parsed.explainCorrectUz || '').trim().slice(0, 130),
        },
      });
      return;
    } catch (e) {
      res.status(502).json({
        ok: false,
        error: e instanceof Error ? e.message : String(e),
      });
      return;
    }
  }

  /* ==========================================================================
     MODE F: 100% FRESH FROM-SCRATCH VISUAL PIPELINE (`POST /api/lesson/prepare`)
     STRICT NO-CACHE / NO-TEMPLATE RULE:
     1) Every single request invokes `gemini-4-hydrogen` fresh from scratch.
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
              }${regenAddendum}\nLock exact scientific topology, flow direction, and formulas with high visual craft, then output zero-comment <MANIFEST> and <BUNDLE> (<=260 lines total, 100% fresh from scratch, direct-touch draggable SVG objects via ctx.bindDrag with NO HTML <input>/buttons, explicit <polygon> arrowheads with NO <marker orient="auto">, clamped vectors inside walls, NO raw ^ or _ in visible text, path-bound getPointAtLength motion) ending with </html></BUNDLE>.`,
            },
          ],
        },
      ],
    };

    const genRes = await callGeminiWithHighDemandFallback(
      modelName,
      preparePayload,
      0.3,
      false,
      { timeoutMs: 32000, backupTimeoutMs: 22000, fastVisualBundle: true, primaryRetryPasses: 1 }
    );

    if (!genRes.ok) {
      res.status(genRes.status || 502).json({
        ok: false,
        error: genRes.detail || 'Visual generation failed',
      });
      return;
    }

    try {
      const payload = await genRes.resp.json();
      const rawText = extractTextFromGeminiCandidate(payload);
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
            activeKeyIndex = keyIdx;
            keyCooldownUntil.delete(keyIdx);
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
