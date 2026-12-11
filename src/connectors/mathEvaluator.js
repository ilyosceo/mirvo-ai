/**
 * Connector 2: Deterministic Zero-Dependency Math/Physics Evaluator (`src/connectors/mathEvaluator.js`)
 * - Pure Vanilla JS STEM calculator & student answer verifier (< 1 ms execution, zero `eval` / `new Function`).
 * - Supports:
 *   1) `ohm-law` (I = U / R, U = I · R, R = U / I, P = U² / R)
 *   2) `free-fall` (h = 0.5 · g · t², v = g · t, t = √(2h / g), v = √(2gh) with g = 9.81 m/s²)
 *   3) `expression` (safe recursive-descent arithmetic/function parser without `eval`)
 *   4) Secondary STEM topics (`two-trains`, `uniform-motion`, `pythagoras`, `linear-function`)
 * - Parses comma decimals (`"1,5"`), fractions (`"3/2"`), and SI/Uzbek unit conversions (`"1500 mA"` -> `1.5 A`).
 * - Pulls live `MirvoRuntime` visual `params` automatically when inputs are omitted.
 * - Diagnoses conceptual mistakes (`multiplied_instead_of_divided`, `used_g_10_approx`, etc.) and returns `hintForMirvik`.
 */

export const DEFAULT_TOLERANCE = 0.01;
export const STANDARD_GRAVITY_G = 9.81;

export const SUPPORTED_MATH_TOPICS = [
  'ohm-law',
  'free-fall',
  'expression',
  'uniform-motion',
  'two-trains',
  'pythagoras',
  'linear-function',
];

function nowMs() {
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now();
}

function roundMs(delta) {
  return Number(Math.max(0.005, delta).toFixed(3));
}

function roundTo(val, decimals = 4) {
  const factor = Math.pow(10, decimals);
  return Math.round(val * factor) / factor;
}

function approxEqual(a, b, tol = 0.01) {
  return Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) <= tol + 1e-9;
}

/* ============================================================================
   1. UNIT CONVERSION & FLEXIBLE STUDENT ANSWER PARSER
   Supports exact numbers, comma decimals (`1,5`), fractions (`3/2`), and
   SI/Uzbek prefixed units (`1500 mA` -> `1.5 A`, `0.5 kΩ` -> `500 Ω`, `50 sm` -> `0.5 m`).
   ============================================================================ */

const UNIT_CONVERSION_TABLE = {
  A: {
    a: 1,
    amp: 1,
    amper: 1,
    ma: 1e-3,
    milliamper: 1e-3,
    miliamper: 1e-3,
    ua: 1e-6,
    µa: 1e-6,
    μa: 1e-6,
    mikroamper: 1e-6,
    ka: 1e3,
    kiloamper: 1e3,
  },
  V: {
    v: 1,
    volt: 1,
    mv: 1e-3,
    millivolt: 1e-3,
    milivolt: 1e-3,
    uv: 1e-6,
    µv: 1e-6,
    μv: 1e-6,
    kv: 1e3,
    kilovolt: 1e3,
  },
  'Ω': {
    'ω': 1,
    om: 1,
    ohm: 1,
    ohms: 1,
    'mω': 1e-3,
    mom: 1e-3,
    milliohm: 1e-3,
    milliom: 1e-3,
    'kω': 1e3,
    kom: 1e3,
    kohm: 1e3,
    kiloom: 1e3,
    kiloohm: 1e3,
    megom: 1e6,
    megaom: 1e6,
  },
  W: {
    w: 1,
    vt: 1,
    vatt: 1,
    watt: 1,
    mw: 1e-3,
    mvt: 1e-3,
    millivatt: 1e-3,
    kw: 1e3,
    kvt: 1e3,
    kilovatt: 1e3,
  },
  m: {
    m: 1,
    metr: 1,
    meter: 1,
    mm: 1e-3,
    millimetr: 1e-3,
    cm: 1e-2,
    sm: 1e-2,
    santimetr: 1e-2,
    dm: 1e-1,
    km: 1e3,
    kilometr: 1e3,
  },
  s: {
    s: 1,
    sek: 1,
    sec: 1,
    sekund: 1,
    soniya: 1,
    ms: 1e-3,
    millisekund: 1e-3,
    min: 60,
    daqiqa: 60,
    h: 3600,
    hr: 3600,
    soat: 3600,
  },
  'm/s': {
    'm/s': 1,
    'm/sek': 1,
    'cm/s': 1e-2,
    'sm/s': 1e-2,
    'km/h': 1 / 3.6,
    'km/soat': 1 / 3.6,
  },
};

/**
 * Parses a student's numeric answer (number, comma decimal, fraction, or value + unit)
 * and converts it into `expectedBaseUnit` when a known unit suffix is present.
 */
export function parseStudentAnswer(raw, expectedBaseUnit = '') {
  if (raw === undefined || raw === null || raw === '') return null;
  if (typeof raw === 'number') {
    return Number.isFinite(raw)
      ? { value: raw, rawNumeric: raw, detectedUnit: null, scaleFactor: 1 }
      : null;
  }

  let cleaned = String(raw)
    .trim()
    .replace(/^[a-zA-Z_Δ]+\s*=\s*/, '')
    .replace(/^minus\s+/i, '-')
    .replace(/^plyus\s+/i, '+')
    .replace(/[−–]/g, '-')
    .replace(/,/g, '.')
    .trim();

  if (!cleaned) return null;

  let rawNumeric = null;
  let unitRest = '';

  // 1) Fraction: e.g. "3/2", "-3 / 2 A", "1500/1000 mA"
  const fracMatch = cleaned.match(
    /^([+-]?\d+(?:\.\d+)?)\s*\/\s*([+-]?\d+(?:\.\d+)?)(?:\s*(.*))?$/
  );
  if (fracMatch) {
    const num = Number(fracMatch[1]);
    const den = Number(fracMatch[2]);
    if (!Number.isFinite(num) || !Number.isFinite(den) || Math.abs(den) < 1e-12) {
      return null;
    }
    rawNumeric = num / den;
    unitRest = (fracMatch[3] || '').trim();
  } else {
    // 2) Standard decimal / scientific number + optional unit suffix
    const numMatch = cleaned.match(
      /^([+-]?\d+(?:\.\d+)?(?:e[+-]?\d+)?)(?:\s*(.*))?$/i
    );
    if (!numMatch) return null;
    rawNumeric = Number(numMatch[1]);
    if (!Number.isFinite(rawNumeric)) return null;
    unitRest = (numMatch[2] || '').trim();
  }

  let scaleFactor = 1;
  let detectedUnit = null;

  if (unitRest && expectedBaseUnit && UNIT_CONVERSION_TABLE[expectedBaseUnit]) {
    // Handle case-sensitive Mega-ohm ("MΩ", "MOhm") vs milli-ohm ("mΩ", "mOm")
    const trimmedUnit = unitRest.replace(/[.!]+$/, '').trim();
    if (
      expectedBaseUnit === 'Ω' &&
      /^M(?:Ω|ω|om|ohm)s?$/.test(trimmedUnit)
    ) {
      scaleFactor = 1e6;
      detectedUnit = trimmedUnit;
    } else {
      const unitKey = trimmedUnit.toLowerCase();
      const map = UNIT_CONVERSION_TABLE[expectedBaseUnit];
      if (Object.prototype.hasOwnProperty.call(map, unitKey)) {
        scaleFactor = map[unitKey];
        detectedUnit = trimmedUnit;
      }
    }
  }

  return {
    value: rawNumeric * scaleFactor,
    rawNumeric,
    detectedUnit,
    scaleFactor,
  };
}

export function parseNumericAnswer(raw, expectedBaseUnit = '') {
  const parsed = parseStudentAnswer(raw, expectedBaseUnit);
  return parsed ? parsed.value : null;
}

function toFiniteInput(val, baseUnit = '') {
  if (val === undefined || val === null || val === '') return null;
  const parsed = parseStudentAnswer(val, baseUnit);
  return parsed && Number.isFinite(parsed.value) ? parsed.value : null;
}

/* ============================================================================
   2. SAFE RECURSIVE-DESCENT EXPRESSION EVALUATOR (ZERO `eval` / `new Function`)
   Supports: +, -, *, /, ^, **, parentheses, unary +/-, variables, and safe Math fns.
   ============================================================================ */

const SAFE_MATH_CONSTANTS = Object.freeze({
  pi: Math.PI,
  PI: Math.PI,
  e: Math.E,
  E: Math.E,
  g: STANDARD_GRAVITY_G,
});

const SAFE_MATH_FUNCTIONS = Object.freeze({
  sqrt: (x) => Math.sqrt(x),
  abs: (x) => Math.abs(x),
  sin: (x) => Math.sin(x),
  cos: (x) => Math.cos(x),
  tan: (x) => Math.tan(x),
  asin: (x) => Math.asin(x),
  acos: (x) => Math.acos(x),
  atan: (x) => Math.atan(x),
  ln: (x) => Math.log(x),
  log: (x) => Math.log10(x),
  log10: (x) => Math.log10(x),
  exp: (x) => Math.exp(x),
  round: (x) => Math.round(x),
  floor: (x) => Math.floor(x),
  ceil: (x) => Math.ceil(x),
  pow: (x, y) => Math.pow(x, y),
  hypot: (x, y) => Math.hypot(x, y),
  min: (...xs) => Math.min(...xs),
  max: (...xs) => Math.max(...xs),
});

function tokenizeExpression(exprStr) {
  const src = String(exprStr || '').trim();
  if (!src) throw new Error('Empty mathematical expression.');
  if (src.length > 256) throw new Error('Expression exceeds maximum length (256 chars).');

  const tokens = [];
  let i = 0;

  while (i < src.length) {
    const ch = src[i];
    if (/\s/.test(ch)) {
      i += 1;
      continue;
    }

    // Numbers (supports dot decimal and scientific notation)
    if (/\d/.test(ch) || (ch === '.' && /\d/.test(src[i + 1] || ''))) {
      let start = i;
      while (i < src.length && /[\d.]/.test(src[i])) i += 1;
      if (i < src.length && (src[i] === 'e' || src[i] === 'E')) {
        i += 1;
        if (src[i] === '+' || src[i] === '-') i += 1;
        while (i < src.length && /\d/.test(src[i])) i += 1;
      }
      const num = Number(src.slice(start, i));
      if (!Number.isFinite(num)) {
        throw new Error(`Invalid number literal "${src.slice(start, i)}"`);
      }
      tokens.push({ type: 'num', value: num });
      continue;
    }

    // Identifiers (variables or allowlisted functions — dots/brackets strictly forbidden to prevent property traversal)
    if (/[a-zA-Z_Δ]/.test(ch)) {
      let start = i;
      while (i < src.length && /[a-zA-Z0-9_Δ]/.test(src[i])) i += 1;
      tokens.push({ type: 'id', value: src.slice(start, i) });
      continue;
    }

    // Power `**`
    if (ch === '*' && src[i + 1] === '*') {
      tokens.push({ type: 'op', value: '^' });
      i += 2;
      continue;
    }

    if ('+-*/^'.includes(ch) || ch === '·' || ch === '×' || ch === '÷') {
      const normOp = ch === '·' || ch === '×' ? '*' : ch === '÷' ? '/' : ch;
      tokens.push({ type: 'op', value: normOp });
      i += 1;
      continue;
    }

    if (ch === '(' || ch === ')' || ch === ',') {
      tokens.push({ type: 'punct', value: ch });
      i += 1;
      continue;
    }

    throw new Error(`Disallowed character "${ch}" in expression.`);
  }

  return tokens;
}

/**
 * Evaluates a mathematical expression safely without `eval` or `Function`.
 */
export function evaluateSafeExpression(exprStr, rawVariables = {}) {
  const tokens = tokenizeExpression(exprStr);
  const vars = Object.create(null);

  for (const [ck, cv] of Object.entries(SAFE_MATH_CONSTANTS)) {
    vars[ck] = cv;
  }
  for (const [vk, vv] of Object.entries(rawVariables || {})) {
    if (vk === 'expression') continue;
    const num = toFiniteInput(vv);
    if (num !== null) {
      vars[vk] = num;
    }
  }

  let pos = 0;
  const peek = () => tokens[pos] || null;
  const consume = () => tokens[pos++] || null;

  function parseAddSub() {
    let left = parseMulDiv();
    while (peek()?.type === 'op' && (peek().value === '+' || peek().value === '-')) {
      const op = consume().value;
      const right = parseMulDiv();
      left = op === '+' ? left + right : left - right;
    }
    return left;
  }

  function parseMulDiv() {
    let left = parsePower();
    while (peek()?.type === 'op' && (peek().value === '*' || peek().value === '/')) {
      const op = consume().value;
      const right = parsePower();
      if (op === '/') {
        if (Math.abs(right) < 1e-12) {
          throw new Error('Division by zero in expression.');
        }
        left = left / right;
      } else {
        left = left * right;
      }
    }
    return left;
  }

  function parsePower() {
    const base = parseUnary();
    if (peek()?.type === 'op' && peek().value === '^') {
      consume();
      const exp = parsePower(); // right-associative
      return Math.pow(base, exp);
    }
    return base;
  }

  function parseUnary() {
    if (peek()?.type === 'op' && (peek().value === '+' || peek().value === '-')) {
      const op = consume().value;
      const inner = parseUnary();
      return op === '-' ? -inner : inner;
    }
    return parsePrimary();
  }

  function parsePrimary() {
    const tok = peek();
    if (!tok) {
      throw new Error('Unexpected end of expression.');
    }

    if (tok.type === 'num') {
      consume();
      return tok.value;
    }

    if (tok.type === 'punct' && tok.value === '(') {
      consume();
      const val = parseAddSub();
      const closing = consume();
      if (!closing || closing.type !== 'punct' || closing.value !== ')') {
        throw new Error('Missing closing parenthesis ")".');
      }
      return val;
    }

    if (tok.type === 'id') {
      consume();
      const name = tok.value;

      // Function call: fn(arg1, arg2, ...)
      if (peek()?.type === 'punct' && peek().value === '(') {
        consume(); // '('
        const fnKey = name.toLowerCase();
        if (!Object.prototype.hasOwnProperty.call(SAFE_MATH_FUNCTIONS, fnKey)) {
          throw new Error(`Unsupported or unsafe function "${name}".`);
        }
        const args = [];
        if (!(peek()?.type === 'punct' && peek().value === ')')) {
          args.push(parseAddSub());
          while (peek()?.type === 'punct' && peek().value === ',') {
            consume();
            args.push(parseAddSub());
          }
        }
        const closeFn = consume();
        if (!closeFn || closeFn.type !== 'punct' || closeFn.value !== ')') {
          throw new Error(`Missing ")" after function "${name}".`);
        }
        if (args.length === 0) {
          throw new Error(`Function "${name}" requires at least 1 argument.`);
        }
        const fnResult = SAFE_MATH_FUNCTIONS[fnKey](...args);
        if (!Number.isFinite(fnResult)) {
          throw new Error(`Function "${name}" produced a non-finite result.`);
        }
        return fnResult;
      }

      // Variable / constant lookup
      if (Object.prototype.hasOwnProperty.call(vars, name)) {
        return vars[name];
      }
      throw new Error(`Unknown variable "${name}".`);
    }

    throw new Error(`Unexpected token "${tok.value}".`);
  }

  const result = parseAddSub();
  if (pos < tokens.length) {
    throw new Error(`Unexpected trailing token "${tokens[pos].value}".`);
  }
  if (!Number.isFinite(result)) {
    throw new Error('Expression evaluated to a non-finite value.');
  }
  return result;
}

/* ============================================================================
   3. AUTOMATIC VISUAL `params` FALLBACK MERGER
   Pulls current `U`, `R`, `t`, `h`, etc. from `MirvoRuntime` when omitted by LLM.
   ============================================================================ */

export function mergeInputsWithVisualFallback(
  topicId,
  explicitInputs = {},
  fallbackParams = {},
  targetVariable = null
) {
  const cleanExplicit =
    explicitInputs && typeof explicitInputs === 'object' ? { ...explicitInputs } : {};
  const cleanFallback =
    fallbackParams && typeof fallbackParams === 'object' ? fallbackParams : {};
  const usedFallbackParams = {};

  if (!cleanFallback || Object.keys(cleanFallback).length === 0) {
    return { mergedInputs: cleanExplicit, usedFallbackParams };
  }

  const isOhm = topicId === 'ohm-law' || topicId === 'ohm' || topicId === 'ohm_law';
  if (isOhm) {
    const hasU = cleanExplicit.U !== undefined || cleanExplicit.u !== undefined || cleanExplicit.voltage !== undefined;
    const hasR = cleanExplicit.R !== undefined || cleanExplicit.r !== undefined || cleanExplicit.resistance !== undefined;
    const hasI = cleanExplicit.I !== undefined || cleanExplicit.i !== undefined || cleanExplicit.current !== undefined;
    const providedCount = Number(hasU) + Number(hasR) + Number(hasI);
    const target = targetVariable ? String(targetVariable).trim().toUpperCase() : null;

    const pullIfMissing = (key) => {
      if (cleanExplicit[key] === undefined && cleanFallback[key] !== undefined) {
        cleanExplicit[key] = cleanFallback[key];
        usedFallbackParams[key] = cleanFallback[key];
      }
    };

    if (target === 'I' || target === 'P') {
      if (!hasU) pullIfMissing('U');
      if (!hasR) pullIfMissing('R');
    } else if (target === 'U') {
      if (!hasR) pullIfMissing('R');
      if (!hasI) pullIfMissing('I');
    } else if (target === 'R') {
      if (!hasU) pullIfMissing('U');
      if (!hasI) pullIfMissing('I');
    } else if (providedCount < 2) {
      // Model omitted one or both inputs (e.g. `inputs: {}` or `inputs: { R: 8 }`): pull missing U/R from live board!
      if (!hasU) pullIfMissing('U');
      if (!hasR) pullIfMissing('R');
    }

    return { mergedInputs: cleanExplicit, usedFallbackParams };
  }

  for (const [fk, fv] of Object.entries(cleanFallback)) {
    if (cleanExplicit[fk] === undefined && fv !== undefined) {
      cleanExplicit[fk] = fv;
      usedFallbackParams[fk] = fv;
    }
  }

  return { mergedInputs: cleanExplicit, usedFallbackParams };
}

/* ============================================================================
   4. TOPIC SOLVERS + PEDAGOGICAL MISTAKE DIAGNOSTICS (`mistakeType` + `hintForMirvik`)
   ============================================================================ */

function evaluateOhmLaw(inputs = {}, explicitTarget) {
  const U = toFiniteInput(inputs.U ?? inputs.u ?? inputs.voltage, 'V');
  const R = toFiniteInput(inputs.R ?? inputs.r ?? inputs.resistance, 'Ω');
  const I = toFiniteInput(inputs.I ?? inputs.i ?? inputs.current, 'A');
  const target = explicitTarget ? String(explicitTarget).trim().toUpperCase() : null;

  // 1) Power P = U^2 / R or P = U * I
  if (target === 'P') {
    if (U !== null && R !== null) {
      if (R <= 0) return { error: 'division_by_zero', detail: 'Resistance R must be > 0 Ω.' };
      const raw = (U * U) / R;
      return {
        solvedVariable: 'P',
        rawExact: raw,
        unit: 'W',
        formula: 'P = U² / R',
        substituted: `${U}² / ${R} = ${roundTo(raw, 4)}`,
        cleanInputs: { U, R },
        diagnostics: [
          {
            when: (ans) => approxEqual(ans, U / R, 0.02),
            mistakeType: 'forgot_voltage_squared',
            hintForMirvik: `O‘quvchi quvvat P = U² / R o‘rniga tok kuchi I = U / R ni hisobladi. U ni kvadratga ko‘paytirib R ga bo‘lish kerakligini ayt (aniq javob: ${roundTo(raw, 4)} W).`,
          },
          {
            when: (ans) => approxEqual(ans, U * U * R, 0.05),
            mistakeType: 'multiplied_instead_of_divided',
            hintForMirvik: `O‘quvchi U² ni R ga bo‘lish o‘rniga ko‘paytirib yubordi. P = U² / R = ${roundTo(raw, 4)} W bo‘lishini tushuntir.`,
          },
        ],
      };
    }
    if (U !== null && I !== null) {
      const raw = U * I;
      return {
        solvedVariable: 'P',
        rawExact: raw,
        unit: 'W',
        formula: 'P = U · I',
        substituted: `${U} · ${I} = ${roundTo(raw, 4)}`,
        cleanInputs: { U, I },
        diagnostics: [
          {
            when: (ans) => Math.abs(I) > 1e-9 && approxEqual(ans, U / I, 0.02),
            mistakeType: 'divided_instead_of_multiplied',
            hintForMirvik: `Quvvat P ni topishda bo‘lish emas, U va I ko‘paytiriladi: P = U · I = ${roundTo(raw, 4)} W.`,
          },
        ],
      };
    }
  }

  // 2) Current I = U / R
  if ((target === 'I' || (target === null && I === null)) && U !== null && R !== null) {
    if (R <= 0) {
      return { error: 'division_by_zero', detail: 'Resistance R must be strictly greater than 0 Ω.' };
    }
    const raw = U / R;
    return {
      solvedVariable: 'I',
      rawExact: raw,
      unit: 'A',
      formula: 'I = U / R',
      substituted: `${U} / ${R} = ${roundTo(raw, 4)}`,
      cleanInputs: { U, R },
      derivedPowerW: roundTo((U * U) / R, 2),
      diagnostics: [
        {
          when: (ans) => Math.abs(U * R - raw) > 0.02 && approxEqual(ans, U * R, 0.05),
          mistakeType: 'multiplied_instead_of_divided',
          hintForMirvik: `O‘quvchi kuchlanish U (${U} V) ni qarshilik R (${R} Ω) ga bo‘lish o‘rniga ko‘paytirib yubordi! Om qonunida I = U / R = ${roundTo(raw, 4)} A chiqishini muloyim tushuntir.`,
        },
        {
          when: (ans) => Math.abs(U) > 1e-9 && Math.abs(R / U - raw) > 0.02 && approxEqual(ans, R / U, 0.02),
          mistakeType: 'inverted_division',
          hintForMirvik: `O‘quvchi R ni U ga teskari bo‘lib qo‘ydi (${roundTo(R / U, 2)}). Kuchlanish U ni qarshilik R ga bo‘lish kerak: I = ${U} / ${R} = ${roundTo(raw, 4)} A.`,
        },
        {
          when: (ans, parsedObj) =>
            !parsedObj?.detectedUnit && approxEqual(ans, raw * 1000, 1),
          mistakeType: 'unit_scale_mismatch',
          hintForMirvik: `O‘quvchi javobni milliamperda (${roundTo(raw * 1000, 1)} mA) aytdi, lekin birlik yozmadi — amperda I = ${roundTo(raw, 4)} A bo‘lishini eslat.`,
        },
      ],
    };
  }

  // 3) Voltage U = I * R
  if ((target === 'U' || (target === null && U === null)) && I !== null && R !== null) {
    if (R < 0) return { error: 'invalid_domain', detail: 'Resistance R cannot be negative.' };
    const raw = I * R;
    return {
      solvedVariable: 'U',
      rawExact: raw,
      unit: 'V',
      formula: 'U = I · R',
      substituted: `${I} · ${R} = ${roundTo(raw, 4)}`,
      cleanInputs: { I, R },
      derivedPowerW: roundTo(I * I * R, 2),
      diagnostics: [
        {
          when: (ans) =>
            (R > 0 && Math.abs(I / R - raw) > 0.02 && approxEqual(ans, I / R, 0.02)) ||
            (Math.abs(I) > 1e-9 && Math.abs(R / I - raw) > 0.02 && approxEqual(ans, R / I, 0.02)),
          mistakeType: 'divided_instead_of_multiplied',
          hintForMirvik: `Kuchlanish U ni topish uchun bo‘lish emas, tok kuchi I (${I} A) va qarshilik R (${R} Ω) ko‘paytiriladi: U = I · R = ${roundTo(raw, 4)} V.`,
        },
      ],
    };
  }

  // 4) Resistance R = U / I
  if ((target === 'R' || (target === null && R === null)) && U !== null && I !== null) {
    if (Math.abs(I) < 1e-12) {
      return { error: 'division_by_zero', detail: 'Current I cannot be 0 A when solving R = U / I.' };
    }
    const raw = U / I;
    return {
      solvedVariable: 'R',
      rawExact: raw,
      unit: 'Ω',
      formula: 'R = U / I',
      substituted: `${U} / ${I} = ${roundTo(raw, 4)}`,
      cleanInputs: { U, I },
      derivedPowerW: roundTo(U * I, 2),
      diagnostics: [
        {
          when: (ans) => Math.abs(U * I - raw) > 0.02 && approxEqual(ans, U * I, 0.05),
          mistakeType: 'multiplied_instead_of_divided',
          hintForMirvik: `Qarshilik R ni topishda U va I ni ko‘paytirish emas, kuchlanish U ni tok kuchi I ga bo‘lish kerak: R = ${U} / ${I} = ${roundTo(raw, 4)} Ω.`,
        },
        {
          when: (ans) => Math.abs(U) > 1e-9 && Math.abs(I / U - raw) > 0.02 && approxEqual(ans, I / U, 0.02),
          mistakeType: 'inverted_division',
          hintForMirvik: `O‘quvchi I / U qilib teskari bo‘ldi — qarshilik R = U / I = ${roundTo(raw, 4)} Ω bo‘ladi.`,
        },
      ],
    };
  }

  // 5) All three supplied -> default verify I = U / R
  if (U !== null && R !== null && R > 0) {
    return evaluateOhmLaw({ U, R }, 'I');
  }

  return {
    error: 'insufficient_inputs',
    detail: 'Provide any two of { U, R, I } (or active board U, R) for ohm-law.',
  };
}

function evaluateFreeFall(inputs = {}, explicitTarget) {
  const t = toFiniteInput(inputs.t ?? inputs.time, 's');
  const h = toFiniteInput(inputs.h ?? inputs.height ?? inputs.s ?? inputs.distance, 'm');
  const v = toFiniteInput(inputs.v ?? inputs.velocity ?? inputs.speed, 'm/s');
  const g = toFiniteInput(inputs.g) ?? STANDARD_GRAVITY_G;
  const target = explicitTarget ? String(explicitTarget).trim().toLowerCase() : null;

  if (g <= 0) {
    return { error: 'invalid_domain', detail: 'Gravity g must be > 0 m/s².' };
  }

  // 1) Velocity from time: v = g * t (when target === 'v' and t is given)
  if (target === 'v' && t !== null) {
    if (t < 0) return { error: 'invalid_domain', detail: 'Time t cannot be negative.' };
    const raw = g * t;
    const approx10 = 10 * t;
    return {
      solvedVariable: 'v',
      rawExact: raw,
      unit: 'm/s',
      formula: 'v = g · t',
      substituted: `${g} · ${t} = ${roundTo(raw, 4)}`,
      cleanInputs: { g, t },
      diagnostics: [
        {
          when: (ans) => Math.abs(approx10 - raw) > 0.01 && approxEqual(ans, approx10, Math.max(0.05, approx10 * 0.005)),
          mistakeType: 'used_g_10_approx',
          hintForMirvik: `O‘quvchi v = g · t formulasini to‘g‘ri ishlatdi, lekin g ≈ 10 m/s² deb yaxlitlab ${roundTo(approx10, 2)} m/s topdi. Aniq g = ${g} m/s² bilan v = ${roundTo(raw, 4)} m/s chiqishini ayt!`,
        },
        {
          when: (ans) => t > 0 && approxEqual(ans, g / t, 0.05),
          mistakeType: 'divided_instead_of_multiplied',
          hintForMirvik: `Tezlik v = g · t ko‘paytma bilan topiladi (bo‘lish emas): aniq natija ${roundTo(raw, 4)} m/s.`,
        },
      ],
    };
  }

  // 2) Height / fall distance from time: h = 0.5 * g * t^2 (default when t is given)
  if ((target === 'h' || target === 's' || (target === null && h === null)) && t !== null) {
    if (t < 0) return { error: 'invalid_domain', detail: 'Time t cannot be negative.' };
    const raw = 0.5 * g * t * t;
    const approx10 = 0.5 * 10 * t * t;
    const forgotHalf = g * t * t;
    const forgotSquare = 0.5 * g * t;
    return {
      solvedVariable: 'h',
      rawExact: raw,
      unit: 'm',
      formula: 'h = ½ · g · t²',
      substituted: `0.5 · ${g} · ${t}² = ${roundTo(raw, 4)}`,
      cleanInputs: { g, t },
      diagnostics: [
        {
          when: (ans) =>
            Math.abs(approx10 - raw) > 0.01 &&
            approxEqual(ans, approx10, Math.max(0.05, approx10 * 0.005)),
          mistakeType: 'used_g_10_approx',
          hintForMirvik: `O‘quvchi h = ½·g·t² formulasini to‘ppa-to‘g‘ri qo‘lladi, faqat g ≈ 10 m/s² olib ${roundTo(approx10, 2)} m topdi. Aniq g = ${g} m/s² bilan h = ${roundTo(raw, 4)} m bo‘lishini samimiy tushuntir!`,
        },
        {
          when: (ans) =>
            t > 0 &&
            (approxEqual(ans, forgotHalf, 0.08) || approxEqual(ans, 10 * t * t, 0.1)),
          mistakeType: 'forgot_half_factor',
          hintForMirvik: `O‘quvchi ½ (0.5) koeffitsiyentini unutib g·t² ni hisobladi. Erkin tushishda h = ½·g·t² = ${roundTo(raw, 4)} m bo‘ladi.`,
        },
        {
          when: (ans) => t !== 1 && t > 0 && approxEqual(ans, forgotSquare, 0.05),
          mistakeType: 'forgot_time_squared',
          hintForMirvik: `Vaqt t kvadratga oshirilishi kerak (t² = ${roundTo(t * t, 2)}): h = ½·g·t² = ${roundTo(raw, 4)} m.`,
        },
      ],
    };
  }

  // 3) Velocity from height: v = sqrt(2 * g * h)
  if (target === 'v' && h !== null) {
    if (h < 0) return { error: 'invalid_domain', detail: 'Height h cannot be negative.' };
    const raw = Math.sqrt(2 * g * h);
    const approx10 = Math.sqrt(2 * 10 * h);
    return {
      solvedVariable: 'v',
      rawExact: raw,
      unit: 'm/s',
      formula: 'v = √(2 · g · h)',
      substituted: `√(2 · ${g} · ${h}) = ${roundTo(raw, 4)}`,
      cleanInputs: { g, h },
      diagnostics: [
        {
          when: (ans) =>
            Math.abs(approx10 - raw) > 0.01 &&
            approxEqual(ans, approx10, Math.max(0.05, approx10 * 0.005)),
          mistakeType: 'used_g_10_approx',
          hintForMirvik: `O‘quvchi g ≈ 10 m/s² bilan yaxlitlab hisobladi (${roundTo(approx10, 2)} m/s). Aniq g = ${g} m/s² da v = ${roundTo(raw, 4)} m/s chiqadi.`,
        },
      ],
    };
  }

  // 4) Fall time from height: t = sqrt(2 * h / g)
  if ((target === 't' || (target === null && t === null)) && h !== null) {
    if (h < 0) return { error: 'invalid_domain', detail: 'Height h cannot be negative.' };
    const raw = Math.sqrt((2 * h) / g);
    const approx10 = Math.sqrt((2 * h) / 10);
    return {
      solvedVariable: 't',
      rawExact: raw,
      unit: 's',
      formula: 't = √(2h / g)',
      substituted: `√(2 · ${h} / ${g}) = ${roundTo(raw, 4)}`,
      cleanInputs: { g, h },
      diagnostics: [
        {
          when: (ans) =>
            Math.abs(approx10 - raw) > 0.01 &&
            approxEqual(ans, approx10, Math.max(0.03, approx10 * 0.005)),
          mistakeType: 'used_g_10_approx',
          hintForMirvik: `O‘quvchi formulani to‘g‘ri oldi, lekin g ≈ 10 m/s² deb hisoblab ${roundTo(approx10, 2)} s topdi. Aniq g = ${g} m/s² da t = ${roundTo(raw, 4)} s bo‘ladi.`,
        },
      ],
    };
  }

  // 5) Time from velocity: t = v / g
  if ((target === 't' || (target === null && t === null)) && v !== null) {
    const raw = v / g;
    const approx10 = v / 10;
    return {
      solvedVariable: 't',
      rawExact: raw,
      unit: 's',
      formula: 't = v / g',
      substituted: `${v} / ${g} = ${roundTo(raw, 4)}`,
      cleanInputs: { g, v },
      diagnostics: [
        {
          when: (ans) =>
            Math.abs(approx10 - raw) > 0.01 &&
            approxEqual(ans, approx10, Math.max(0.03, approx10 * 0.005)),
          mistakeType: 'used_g_10_approx',
          hintForMirvik: `O‘quvchi g ≈ 10 m/s² ishlatib ${roundTo(approx10, 2)} s oldi; g = ${g} m/s² bilan t = ${roundTo(raw, 4)} s chiqadi.`,
        },
        {
          when: (ans) => approxEqual(ans, v * g, 0.1),
          mistakeType: 'multiplied_instead_of_divided',
          hintForMirvik: `Vaqtni topishda v ni g ga ko‘paytirish emas, bo‘lish kerak: t = v / g = ${roundTo(raw, 4)} s.`,
        },
      ],
    };
  }

  return {
    error: 'insufficient_inputs',
    detail: 'Provide { t } or { h } (or { v }) for free-fall calculation.',
  };
}

function evaluateExpressionTopic(exprRaw, inputs = {}, unitHint = '') {
  const expr = String(exprRaw ?? inputs.expression ?? '').trim();
  if (!expr) {
    return {
      error: 'missing_expression',
      detail: 'Provide an arithmetic `expression` string (e.g. "U / R" or "0.5 * g * t^2").',
    };
  }

  try {
    const raw = evaluateSafeExpression(expr, inputs);
    const cleanInputs = {};
    for (const [k, v] of Object.entries(inputs)) {
      if (k === 'expression') continue;
      const num = toFiniteInput(v);
      if (num !== null) cleanInputs[k] = num;
    }

    const diagnostics = [];
    // Detect simple A / B vs A * B swap inside custom expressions
    const simpleDiv = expr.match(/^\s*([a-zA-Z0-9_.]+)\s*\/\s*([a-zA-Z0-9_.]+)\s*$/);
    if (simpleDiv) {
      try {
        const swappedMul = evaluateSafeExpression(`${simpleDiv[1]} * ${simpleDiv[2]}`, inputs);
        diagnostics.push({
          when: (ans) => Math.abs(swappedMul - raw) > 0.02 && approxEqual(ans, swappedMul, 0.05),
          mistakeType: 'multiplied_instead_of_divided',
          hintForMirvik: `O‘quvchi ${expr} ifodada bo‘lish o‘rniga ko‘paytirib yubordi. Aniq javob: ${roundTo(raw, 4)}.`,
        });
      } catch {
        // ignore optional diagnostic
      }
    }

    return {
      solvedVariable: 'expr',
      rawExact: raw,
      unit: String(unitHint || ''),
      formula: expr,
      substituted: `${expr} = ${roundTo(raw, 4)}`,
      cleanInputs,
      diagnostics,
    };
  } catch (err) {
    return {
      error: 'invalid_expression',
      detail: err instanceof Error ? err.message : String(err),
    };
  }
}

function evaluateSecondaryStemTopic(topicId, inputs = {}) {
  if (topicId === 'two-trains') {
    const d = toFiniteInput(inputs.distance ?? inputs.d ?? inputs.s);
    const v1 = toFiniteInput(inputs.v1);
    const v2 = toFiniteInput(inputs.v2);
    if (d === null || v1 === null || v2 === null || v1 + v2 <= 0) {
      return { error: 'insufficient_inputs', detail: 'Provide { distance, v1, v2 } with v1 + v2 > 0.' };
    }
    const raw = d / (v1 + v2);
    return {
      solvedVariable: 't',
      rawExact: raw,
      unit: 'h',
      formula: 't = d / (v₁ + v₂)',
      substituted: `${d} / (${v1} + ${v2}) = ${roundTo(raw, 4)}`,
      cleanInputs: { distance: d, v1, v2 },
    };
  }

  if (topicId === 'uniform-motion') {
    const s = toFiniteInput(inputs.s ?? inputs.distance, 'm');
    const v = toFiniteInput(inputs.v ?? inputs.speed, 'm/s');
    const t = toFiniteInput(inputs.t ?? inputs.time, 's');
    if (s === null && v !== null && t !== null) {
      const raw = v * t;
      return {
        solvedVariable: 's',
        rawExact: raw,
        unit: 'm',
        formula: 's = v · t',
        substituted: `${v} · ${t} = ${roundTo(raw, 4)}`,
        cleanInputs: { v, t },
      };
    }
    if (v === null && s !== null && t !== null && t > 0) {
      const raw = s / t;
      return {
        solvedVariable: 'v',
        rawExact: raw,
        unit: 'm/s',
        formula: 'v = s / t',
        substituted: `${s} / ${t} = ${roundTo(raw, 4)}`,
        cleanInputs: { s, t },
      };
    }
    if (t === null && s !== null && v !== null && v > 0) {
      const raw = s / v;
      return {
        solvedVariable: 't',
        rawExact: raw,
        unit: 's',
        formula: 't = s / v',
        substituted: `${s} / ${v} = ${roundTo(raw, 4)}`,
        cleanInputs: { s, v },
      };
    }
    return { error: 'insufficient_inputs', detail: 'Provide two of { s, v, t }.' };
  }

  if (topicId === 'pythagoras') {
    const a = toFiniteInput(inputs.a);
    const b = toFiniteInput(inputs.b);
    const c = toFiniteInput(inputs.c);
    if (a !== null && b !== null && a > 0 && b > 0 && c === null) {
      const raw = Math.hypot(a, b);
      return {
        solvedVariable: 'c',
        rawExact: raw,
        unit: 'unit',
        formula: 'c = √(a² + b²)',
        substituted: `√(${a}² + ${b}²) = ${roundTo(raw, 4)}`,
        cleanInputs: { a, b },
      };
    }
    if (c !== null && a !== null && c > a && a > 0) {
      const raw = Math.sqrt(c * c - a * a);
      return {
        solvedVariable: 'b',
        rawExact: raw,
        unit: 'unit',
        formula: 'b = √(c² − a²)',
        substituted: `√(${c}² − ${a}²) = ${roundTo(raw, 4)}`,
        cleanInputs: { a, c },
      };
    }
    return { error: 'insufficient_inputs', detail: 'Provide legs { a, b } or { a, c } with c > a > 0.' };
  }

  if (topicId === 'linear-function') {
    const k = toFiniteInput(inputs.k ?? inputs.m ?? 1);
    const x = toFiniteInput(inputs.x);
    const b = toFiniteInput(inputs.b ?? 0);
    if (k === null || x === null || b === null) {
      return { error: 'insufficient_inputs', detail: 'Provide { k, x, b } for y = k·x + b.' };
    }
    const raw = k * x + b;
    return {
      solvedVariable: 'y',
      rawExact: raw,
      unit: '',
      formula: 'y = k · x + b',
      substituted: `${k} · ${x} + ${b} = ${roundTo(raw, 4)}`,
      cleanInputs: { k, x, b },
    };
  }

  return null;
}

/**
 * Deterministic STEM calculation & student answer verifier (`< 1 ms`, `±0.01` default tolerance).
 */
export function verify_calculation(rawArgs = {}) {
  const t0 = nowMs();
  const hasExprArg =
    typeof rawArgs.expression === 'string' && rawArgs.expression.trim().length > 0;
  const rawTopic = String(
    rawArgs.topicId || (hasExprArg ? 'expression' : 'ohm-law')
  )
    .trim()
    .toLowerCase();

  const tolerance =
    typeof rawArgs.tolerance === 'number' && rawArgs.tolerance > 0
      ? rawArgs.tolerance
      : DEFAULT_TOLERANCE;

  const { mergedInputs, usedFallbackParams } = mergeInputsWithVisualFallback(
    rawTopic,
    rawArgs.inputs || {},
    rawArgs.fallbackParams || {},
    rawArgs.targetVariable
  );

  let solved = null;
  let canonicalTopicId = rawTopic;

  if (rawTopic === 'ohm-law' || rawTopic === 'ohm' || rawTopic === 'ohm_law') {
    canonicalTopicId = 'ohm-law';
    solved = evaluateOhmLaw(mergedInputs, rawArgs.targetVariable);
  } else if (rawTopic === 'free-fall' || rawTopic === 'free_fall' || rawTopic === 'freefall') {
    canonicalTopicId = 'free-fall';
    solved = evaluateFreeFall(mergedInputs, rawArgs.targetVariable);
  } else if (rawTopic === 'expression' || rawTopic === 'expr' || hasExprArg) {
    canonicalTopicId = 'expression';
    solved = evaluateExpressionTopic(rawArgs.expression, mergedInputs, rawArgs.unit);
  } else if (SUPPORTED_MATH_TOPICS.includes(rawTopic)) {
    solved = evaluateSecondaryStemTopic(rawTopic, mergedInputs);
  } else {
    return {
      ok: false,
      error: 'unsupported_topic',
      requestedTopicId: rawTopic,
      didYouMean: SUPPORTED_MATH_TOPICS,
      exactResult: null,
      unit: '',
      isCorrect: false,
      mistakeType: 'unsupported_topic',
      hintForMirvik: `Bu mavzu (${rawTopic}) mathEvaluator ro‘yxatida yo‘q; expression rejimidan foydalan.`,
      explanationData: {
        reason: `Topic "${rawTopic}" is not registered in deterministic mathEvaluator.`,
      },
      executionMs: roundMs(nowMs() - t0),
    };
  }

  if (!solved || solved.error) {
    return {
      ok: false,
      error: solved?.error || 'evaluation_failed',
      exactResult: null,
      unit: '',
      isCorrect: false,
      mistakeType: solved?.error || 'evaluation_failed',
      hintForMirvik: `Hisoblash uchun yetarli parametr berilmadi (${solved?.detail || 'inputs xato'}). Doskadagi qiymatlarni tekshir.`,
      explanationData: {
        topicId: canonicalTopicId,
        detail: solved?.detail || 'Invalid calculation inputs.',
        receivedInputs: mergedInputs,
        usedFallbackParams,
      },
      executionMs: roundMs(nowMs() - t0),
    };
  }

  const exactResult = roundTo(solved.rawExact, 4);
  const hasUserAnswer =
    rawArgs.userAnswer !== undefined &&
    rawArgs.userAnswer !== null &&
    String(rawArgs.userAnswer).trim() !== '';

  const parsedObj = hasUserAnswer
    ? parseStudentAnswer(rawArgs.userAnswer, solved.unit)
    : null;
  const parsedUserAnswer = parsedObj ? roundTo(parsedObj.value, 6) : null;
  const absDiff =
    parsedObj !== null ? roundTo(Math.abs(parsedObj.value - solved.rawExact), 6) : null;

  const isCorrect = !hasUserAnswer
    ? true
    : parsedObj !== null && Math.abs(parsedObj.value - solved.rawExact) <= tolerance + 1e-9;

  let mistakeType = null;
  let hintForMirvik = '';

  if (!hasUserAnswer) {
    hintForMirvik = `Aniq hisob natijasi: ${solved.formula} bo‘yicha ${exactResult}${solved.unit ? ' ' + solved.unit : ''}. Aynan shu sonni ayt!`;
  } else if (isCorrect) {
    const convertedNote =
      parsedObj?.detectedUnit && parsedObj.scaleFactor !== 1
        ? ` (${rawArgs.userAnswer} = ${exactResult} ${solved.unit} birlik konvertatsiyasi to‘g‘ri!)`
        : '';
    hintForMirvik = `O‘quvchining javobi to‘g‘ri: ${exactResult}${solved.unit ? ' ' + solved.unit : ''}${convertedNote}. Uni qisqa maqtab rag‘batlantir!`;
  } else if (parsedObj === null) {
    mistakeType = 'unparseable_answer';
    hintForMirvik = `O‘quvchi sonli javob aytmadi («${rawArgs.userAnswer}»). Aniq javob ${solved.formula} = ${exactResult}${solved.unit ? ' ' + solved.unit : ''} ekaniga yo‘naltir.`;
  } else {
    const matchedDiag = (solved.diagnostics || []).find((d) => {
      try {
        return Boolean(d.when(parsedObj.value, parsedObj));
      } catch {
        return false;
      }
    });

    if (matchedDiag) {
      mistakeType = matchedDiag.mistakeType;
      hintForMirvik = matchedDiag.hintForMirvik;
    } else {
      mistakeType = 'numeric_mismatch';
      hintForMirvik = `O‘quvchi ${parsedUserAnswer}${solved.unit ? ' ' + solved.unit : ''} dedi, lekin ${solved.formula} (${solved.substituted}) bo‘yicha aniq javob ${exactResult}${solved.unit ? ' ' + solved.unit : ''}. Xatosini muloyim ko‘rsatib qayta hisoblashga yordam ber.`;
    }
  }

  return {
    ok: true,
    exactResult,
    unit: solved.unit,
    isCorrect,
    mistakeType,
    hintForMirvik,
    usedFallbackParams,
    explanationData: {
      topicId: canonicalTopicId,
      solvedVariable: solved.solvedVariable,
      formula: solved.formula,
      substituted: solved.substituted,
      inputs: solved.cleanInputs,
      usedFallbackParams,
      parsedUserAnswer,
      detectedUnit: parsedObj?.detectedUnit || null,
      absDiff,
      tolerance,
      mistakeType,
      hintForMirvik,
      ...(solved.derivedPowerW !== undefined ? { derivedPowerW: solved.derivedPowerW } : {}),
    },
    executionMs: roundMs(nowMs() - t0),
  };
}

export function createMathEvaluator({ getVisualParams } = {}) {
  return {
    verify_calculation: (args = {}) => {
      const liveFallback =
        args.fallbackParams ||
        (typeof getVisualParams === 'function' ? getVisualParams() : undefined) ||
        {};
      return verify_calculation({
        ...args,
        fallbackParams: liveFallback,
      });
    },
    evaluateSafeExpression,
    parseStudentAnswer,
    parseNumericAnswer,
    SUPPORTED_MATH_TOPICS,
  };
}
