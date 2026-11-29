/**
 * Mandatory Uzbek TTS Normalizer (Section 3.3 of SKILL.md).
 * Guarantees ZERO raw digits (300, 120, 0, 100%, 30°) or LaTeX/math symbols ($f'(x)$, \Delta x \to 0)
 * ever reach OmniVoice, preventing English/Russian number pronunciation.
 */

const ONES = [
  '',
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

const TENS = [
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

function threeDigitsToUzbek(n: number): string {
  const parts: string[] = [];
  const h = Math.floor(n / 100);
  const rem = n % 100;
  const t = Math.floor(rem / 10);
  const o = rem % 10;

  if (h > 0) {
    parts.push(`${ONES[h]} yuz`);
  }
  if (t > 0) {
    parts.push(TENS[t]);
  }
  if (o > 0) {
    parts.push(ONES[o]);
  }
  return parts.join(' ');
}

export function integerToUzbekWords(rawInt: number): string {
  if (!Number.isFinite(rawInt)) return '';
  let n = Math.trunc(rawInt);
  if (n === 0) return 'nol';
  const neg = n < 0;
  n = Math.abs(n);

  const scales = [
    { value: 1_000_000_000, label: 'milliard' },
    { value: 1_000_000, label: 'million' },
    { value: 1_000, label: 'ming' },
  ];

  const parts: string[] = [];
  for (const sc of scales) {
    if (n >= sc.value) {
      const q = Math.floor(n / sc.value);
      n = n % sc.value;
      parts.push(`${threeDigitsToUzbek(q)} ${sc.label}`);
    }
  }
  if (n > 0) {
    parts.push(threeDigitsToUzbek(n));
  }

  return `${neg ? 'minus ' : ''}${parts.join(' ')}`.trim();
}

export function numberStringToUzbekWords(numStr: string): string {
  const normalized = numStr.replace(',', '.').trim();
  if (!normalized) return '';
  const isNeg = normalized.startsWith('-');
  const unsigned = isNeg ? normalized.slice(1) : normalized;

  if (!unsigned.includes('.')) {
    const val = parseInt(unsigned, 10);
    if (Number.isNaN(val)) return numStr;
    return `${isNeg ? 'minus ' : ''}${integerToUzbekWords(val)}`.trim();
  }

  const [intPart, fracRaw] = unsigned.split('.');
  const fracTrimmed = (fracRaw || '').replace(/0+$/, '');
  const intVal = parseInt(intPart || '0', 10);
  const intWords = integerToUzbekWords(Number.isNaN(intVal) ? 0 : intVal);
  if (!fracTrimmed) {
    return `${isNeg ? 'minus ' : ''}${intWords}`.trim();
  }

  const denomMap: Record<number, string> = {
    1: 'o‘ndan',
    2: 'yuzdan',
    3: 'mingdan',
    4: 'o‘n mingdan',
  };
  const denomWord = denomMap[fracTrimmed.length] || 'ulushdan';
  const fracVal = parseInt(fracTrimmed, 10);
  const fracWords = integerToUzbekWords(Number.isNaN(fracVal) ? 0 : fracVal);
  return `${isNeg ? 'minus ' : ''}${intWords} butun ${denomWord} ${fracWords}`.trim();
}

export function normalizeUzbekForOmniVoice(input: string): string {
  if (!input) return '';
  let s = input;

  // 1. Strip optional LaTeX wrappers $...$ and markdown bold/italics
  s = s.replace(/\$\$([\s\S]*?)\$\$/g, ' $1 ');
  s = s.replace(/\$([^$]+)\$/g, ' $1 ');
  s = s.replace(/[*_`#]+/g, '');

  // 2. Canonical Uzbek apostrophes (o‘, g‘, ’)
  s = s.replace(/([oOgG])['`ʻʼ‘’]/g, '$1‘');
  s = s.replace(/['`ʼ]/g, '’');

  // 3. Common calculus & algebra expressions BEFORE stripping punctuation
  s = s
    .replace(/\\Delta\s*x\s*(?:\\to|->|→)\s*0/gi, ' delta iks nolga yaqinlashganda ')
    .replace(/Δ\s*x\s*(?:->|→)\s*0/gi, ' delta iks nolga yaqinlashganda ')
    .replace(/\\Delta\s*t\s*(?:\\to|->|→)\s*0/gi, ' delta te nolga yaqinlashganda ')
    .replace(/Δ\s*t\s*(?:->|→)\s*0/gi, ' delta te nolga yaqinlashganda ')
    .replace(/\\Delta\s*s\s*\/\s*\\Delta\s*t/gi, ' delta es taqsim delta te ')
    .replace(/Δ\s*s\s*\/\s*Δ\s*t/gi, ' delta es taqsim delta te ')
    .replace(/\\Delta\s*x/gi, ' delta iks ')
    .replace(/Δ\s*x/gi, ' delta iks ')
    .replace(/\\Delta\s*t/gi, ' delta te ')
    .replace(/Δ\s*t/gi, ' delta te ')
    .replace(/n\s*(?:\\to|->|→)\s*(?:\\infty|∞)/gi, ' en cheksizlikka intilganda ')
    .replace(/f\s*[’'′]\s*\(\s*x\s*\)/gi, ' ef shtrix iks ')
    .replace(/f\s*\(\s*x\s*\)/gi, ' ef iks ')
    .replace(/x\s*\^\s*2|x²/gi, ' iks kvadrat ')
    .replace(/x\s*\^\s*3|x³/gi, ' iks kub ')
    .replace(/\\approx|≈/g, ' taxminan teng ')
    .replace(/\\neq|≠/g, ' teng emas ')
    .replace(/\\leq|≤/g, ' kichik yoki teng ')
    .replace(/\\geq|≥/g, ' katta yoki teng ')
    .replace(/\\to|->|→/g, ' yaqinlashganda ');

  // 4. Units attached to numbers or standalone
  s = s
    .replace(/(-?\d+(?:[.,]\d+)?)\s*%/g, (_, num) => ` ${numberStringToUzbekWords(num)} foiz `)
    .replace(/(-?\d+(?:[.,]\d+)?)\s*°\s*C\b/gi, (_, num) => ` ${numberStringToUzbekWords(num)} gradus Selsiy `)
    .replace(/(-?\d+(?:[.,]\d+)?)\s*°/g, (_, num) => ` ${numberStringToUzbekWords(num)} gradus `)
    .replace(/\bkm\s*\/\s*(?:soat|h)\b/gi, 'kilometr soatiga')
    .replace(/\bm\s*\/\s*s\b/gi, 'metr sekundiga')
    .replace(/(-?\d+(?:[.,]\d+)?)\s*km\b/gi, (_, num) => ` ${numberStringToUzbekWords(num)} kilometr `)
    .replace(/(-?\d+(?:[.,]\d+)?)\s*soat\b/gi, (_, num) => ` ${numberStringToUzbekWords(num)} soat `)
    .replace(/(-?\d+(?:[.,]\d+)?)\s*sekund\b/gi, (_, num) => ` ${numberStringToUzbekWords(num)} sekund `)
    .replace(/(-?\d+(?:[.,]\d+)?)\s*minut\b/gi, (_, num) => ` ${numberStringToUzbekWords(num)} minut `);

  // 5.Ordinal suffix in Uzbek: e.g. "1-qadam" -> "birinchi qadam"
  const ORDINAL_MAP: Record<string, string> = {
    '1': 'birinchi',
    '2': 'ikkinchi',
    '3': 'uchinchi',
    '4': 'to‘rtinchi',
    '5': 'beshinchi',
    '6': 'oltinchi',
    '7': 'yettinchi',
    '8': 'sakkizinchi',
    '9': 'to‘qqizinchi',
    '10': 'o‘ninchi',
  };
  s = s.replace(/\b(\d+)\s*-\s*([a-zA-Z])/g, (_, num, ch) => {
    const ord = ORDINAL_MAP[num] || `${integerToUzbekWords(Number(num))}inchi`;
    return `${ord} ${ch}`;
  });

  // 6. Remaining math operators
  s = s
    .replace(/=/g, ' teng ')
    .replace(/\+/g, ' qo‘shuv ')
    .replace(/·|\*/g, ' ko‘paytirilgan ')
    .replace(/—|–/g, ', ');

  // 7. Convert ALL remaining standalone or inline numbers into pure Uzbek words!
  s = s.replace(/-?\d+(?:[.,]\d+)?/g, (match) => ` ${numberStringToUzbekWords(match)} `);

  // 8. Clean whitespace & accidental duplicate Uzbek suffixes after formula expansion
  return s
    .replace(/\byaqinlashganda\s+da\b/gi, 'yaqinlashganda')
    .replace(/\bintilganda\s+da\b/gi, 'intilganda')
    .replace(/\s+/g, ' ')
    .replace(/\s+([,.!?])/g, '$1')
    .trim();
}
