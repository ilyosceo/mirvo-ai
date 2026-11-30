import { derivative, parse, simplify, type EvalFunction, type MathNode } from 'mathjs';
import {
  DEFAULT_BOARD_CONFIG,
  type BoardConfig,
  type BoardMode,
  type BoardTelemetry,
  type RiemannRect,
} from '../types/board';

export interface CompiledMathModel {
  ok: boolean;
  rawExpr: string;
  normalizedExpr: string;
  errorUz: string | null;
  fnLatex: string;
  derivativeLatex: string;
  isSymbolicDerivative: boolean;
  evalAt: (x: number) => number;
  plotEvalAt: (x: number) => number;
  derivAt: (x: number) => number;
  plotDerivAt: (x: number) => number;
}

const VALID_MODES: BoardMode[] = ['hybrid', 'derivative', 'integral', 'json'];

export function normalizeFormulaInput(raw: string): string {
  return (raw || '')
    .trim()
    .replace(/^(?:f\s*\(\s*x\s*\)|y)\s*=\s*/i, '')
    .replace(/−/g, '-')
    .replace(/×/g, '*')
    .replace(/÷/g, '/')
    .replace(/π/g, 'pi')
    .replace(/\bln\s*\(/gi, 'log(');
}

function cleanMathjsTex(tex: string): string {
  return tex
    .replace(/\\mathrm\{sin\}/g, '\\sin')
    .replace(/\\mathrm\{cos\}/g, '\\cos')
    .replace(/\\mathrm\{tan\}/g, '\\tan')
    .replace(/\\mathrm\{exp\}/g, '\\exp')
    .replace(/\\mathrm\{log\}/g, '\\ln')
    .replace(/\\mathrm\{abs\}\s*\\left\(\s*([^)]+?)\s*\\right\)/g, '\\left|$1\\right|')
    .replace(/\\cdot\s*([a-zA-Z\\])/g, ' $1');
}

function safeEvalReal(compiled: EvalFunction, x: number, maxAbs = 500): number {
  if (!Number.isFinite(x)) return Number.NaN;
  try {
    const val: unknown = compiled.evaluate({ x, pi: Math.PI, e: Math.E });
    if (typeof val !== 'number' || !Number.isFinite(val) || Math.abs(val) > maxAbs) {
      return Number.NaN;
    }
    return val;
  } catch {
    return Number.NaN;
  }
}

/**
 * Compiles any user/JSON expression strictly with mathjs (NEVER eval or new Function).
 * Uses symbolic derivative first, falling back seamlessly to central difference h = 1e-4.
 */
export function compileMathExpression(rawInput: string): CompiledMathModel {
  const normalizedExpr = normalizeFormulaInput(rawInput);
  if (!normalizedExpr) {
    return createInvalidModel(rawInput, 'Formula bo‘sh bo‘lmasligi kerak (masalan: sin(x)).');
  }
  if (/[=;:{}]/.test(normalizedExpr)) {
    return createInvalidModel(
      rawInput,
      'Faqat x ga bog‘liq matematik ifoda yozing (tenglik yoki nuqtali vergulsiz).'
    );
  }

  let parsedNode: MathNode;
  let compiledFn: EvalFunction;
  try {
    parsedNode = parse(normalizedExpr);
    compiledFn = parsedNode.compile();
    // Probe for undefined symbols/functions (e.g. typing `z + 1` or `foo(x)`)
    compiledFn.evaluate({ x: 0.73, pi: Math.PI, e: Math.E });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    if (/Undefined symbol|Undefined function/i.test(msg)) {
      return createInvalidModel(
        rawInput,
        `Noma’lum belgi yoki funksiya (${msg}). O‘zgaruvchi sifatida faqat x ishlating.`
      );
    }
    return createInvalidModel(
      rawInput,
      `Formula sintaksisida xatolik bor: "${normalizedExpr}". Masalan: x^3 - 3*x yoki sin(x).`
    );
  }

  let fnLatex = normalizedExpr;
  try {
    fnLatex = cleanMathjsTex(parsedNode.toTex({ parenthesis: 'auto' }));
  } catch {
    fnLatex = normalizedExpr;
  }

  let symbolicDerivCompiled: EvalFunction | null = null;
  let derivativeLatex = `\\frac{d}{dx}\\left[${fnLatex}\\right]`;
  let isSymbolicDerivative = false;

  // For piecewise/non-smooth functions like abs(x), sign(x), floor(x), ceil(x), round(x),
  // prefer central difference so corners & composite expressions stay 100% stable.
  const hasNonSmoothToken = /\b(abs|sign|floor|ceil|round|mod|min|max)\s*\(/i.test(
    normalizedExpr
  );

  if (!hasNonSmoothToken) {
    try {
      const rawDeriv = derivative(parsedNode, 'x');
      const simplifiedDeriv = simplify(rawDeriv);
      symbolicDerivCompiled = simplifiedDeriv.compile();
      symbolicDerivCompiled.evaluate({ x: 0.73, pi: Math.PI, e: Math.E });
      derivativeLatex = cleanMathjsTex(simplifiedDeriv.toTex({ parenthesis: 'auto' }));
      isSymbolicDerivative = true;
    } catch {
      symbolicDerivCompiled = null;
      isSymbolicDerivative = false;
    }
  } else {
    try {
      const rawDeriv = simplify(derivative(parsedNode, 'x'));
      derivativeLatex = cleanMathjsTex(rawDeriv.toTex({ parenthesis: 'auto' }));
    } catch {
      derivativeLatex = `\\frac{f(x+h)-f(x-h)}{2h}`;
    }
  }

  const evalAt = (x: number): number => safeEvalReal(compiledFn, x, 500);
  const plotEvalAt = (x: number): number => safeEvalReal(compiledFn, x, 65);

  const centralDiffAt = (x: number): number => {
    const h = 1e-4;
    const yp = evalAt(x + h);
    const ym = evalAt(x - h);
    if (Number.isFinite(yp) && Number.isFinite(ym)) {
      const slope = (yp - ym) / (2 * h);
      return Math.abs(slope) <= 500 ? slope : Number.NaN;
    }
    const yc = evalAt(x);
    if (Number.isFinite(yp) && Number.isFinite(yc)) {
      return (yp - yc) / h;
    }
    if (Number.isFinite(yc) && Number.isFinite(ym)) {
      return (yc - ym) / h;
    }
    return Number.NaN;
  };

  const derivAt = (x: number): number => {
    if (symbolicDerivCompiled) {
      const sym = safeEvalReal(symbolicDerivCompiled, x, 500);
      if (Number.isFinite(sym)) return sym;
    }
    return centralDiffAt(x);
  };

  const plotDerivAt = (x: number): number => {
    const d = derivAt(x);
    return Number.isFinite(d) && Math.abs(d) <= 65 ? d : Number.NaN;
  };

  return {
    ok: true,
    rawExpr: rawInput,
    normalizedExpr,
    errorUz: null,
    fnLatex,
    derivativeLatex,
    isSymbolicDerivative,
    evalAt,
    plotEvalAt,
    derivAt,
    plotDerivAt,
  };
}

function createInvalidModel(rawInput: string, errorUz: string): CompiledMathModel {
  const fallback = compileMathExpression('sin(x)');
  return {
    ...fallback,
    ok: false,
    rawExpr: rawInput,
    errorUz,
  };
}

/**
 * Composite trapezoidal definite integral (>= 200 samples) + discontinuity-safe polygon segments
 * so functions like 1/x or tan(x) never crash Mafs Polygon rendering.
 */
export function computeIntegralAndPolygons(
  evalAt: (x: number) => number,
  a: number,
  b: number,
  samples = 240
): { integral: number; polygonSegments: Array<Array<[number, number]>> } {
  if (!Number.isFinite(a) || !Number.isFinite(b) || Math.abs(b - a) < 1e-6) {
    return { integral: 0, polygonSegments: [] };
  }

  const sign = b >= a ? 1 : -1;
  const left = Math.min(a, b);
  const right = Math.max(a, b);
  const steps = Math.max(120, samples);
  const dx = (right - left) / steps;

  let areaSum = 0;
  for (let i = 0; i < steps; i++) {
    const x0 = left + i * dx;
    const x1 = x0 + dx;
    const y0 = evalAt(x0);
    const y1 = evalAt(x1);
    if (Number.isFinite(y0) && Number.isFinite(y1) && Math.abs(y1 - y0) < 80) {
      areaSum += 0.5 * (y0 + y1) * dx;
    }
  }

  const polySteps = 160;
  const polyDx = (right - left) / polySteps;
  const polygonSegments: Array<Array<[number, number]>> = [];
  let currentCurvePts: Array<[number, number]> = [];

  const flushSegment = () => {
    if (currentCurvePts.length >= 2) {
      const startX = currentCurvePts[0][0];
      const endX = currentCurvePts[currentCurvePts.length - 1][0];
      polygonSegments.push([[startX, 0], ...currentCurvePts, [endX, 0]]);
    }
    currentCurvePts = [];
  };

  for (let i = 0; i <= polySteps; i++) {
    const sx = left + i * polyDx;
    const sy = evalAt(sx);
    if (!Number.isFinite(sy) || Math.abs(sy) > 55) {
      flushSegment();
      continue;
    }
    if (currentCurvePts.length > 0) {
      const prevY = currentCurvePts[currentCurvePts.length - 1][1];
      if (Math.abs(sy - prevY) > 35 && sy * prevY < 0) {
        flushSegment();
      }
    }
    currentCurvePts.push([sx, sy]);
  }
  flushSegment();

  return {
    integral: sign * areaSum,
    polygonSegments,
  };
}

/**
 * Midpoint Riemann sum with N in [4, 60] rectangles.
 */
export function computeMidpointRiemann(
  evalAt: (x: number) => number,
  a: number,
  b: number,
  rawN: number
): { sum: number; n: number; rectangles: RiemannRect[] } {
  const n = Math.max(4, Math.min(60, Math.round(rawN || 12)));
  if (!Number.isFinite(a) || !Number.isFinite(b) || Math.abs(b - a) < 1e-6) {
    return { sum: 0, n, rectangles: [] };
  }

  const sign = b >= a ? 1 : -1;
  const left = Math.min(a, b);
  const right = Math.max(a, b);
  const dx = (right - left) / n;

  let sum = 0;
  const rectangles: RiemannRect[] = [];

  for (let i = 0; i < n; i++) {
    const x0 = left + i * dx;
    const x1 = x0 + dx;
    const xm = x0 + 0.5 * dx;
    const yMid = evalAt(xm);
    if (!Number.isFinite(yMid) || Math.abs(yMid) > 80) continue;
    sum += sign * yMid * dx;
    const clampedY = Math.max(-50, Math.min(50, yMid));
    rectangles.push({
      x0,
      x1,
      xm,
      height: yMid,
      points: [
        [x0, 0],
        [x0, clampedY],
        [x1, clampedY],
        [x1, 0],
      ],
    });
  }

  return { sum, n, rectangles };
}

export function buildTangentEquationLatex(x0: number, y0: number, slope: number): string {
  if (!Number.isFinite(y0) || !Number.isFinite(slope)) {
    return '\\text{Urinma ushbu nuqtada aniqlanmagan}';
  }
  const yStr = y0.toFixed(2);
  if (Math.abs(slope) < 1e-3) {
    return `y = ${yStr}`;
  }
  const absM = Math.abs(slope).toFixed(2);
  const mSign = slope >= 0 ? '+' : '-';
  const absX = Math.abs(x0).toFixed(2);
  const xPart =
    Math.abs(x0) < 1e-3 ? 'x' : x0 >= 0 ? `(x - ${absX})` : `(x + ${absX})`;
  return `y = ${yStr} ${mSign} ${absM}${xPart}`;
}

export function computeBoardTelemetry(
  config: BoardConfig,
  model: CompiledMathModel
): BoardTelemetry {
  const fx = model.evalAt(config.x);
  const dfx = model.derivAt(config.x);
  const [a, b] = config.bounds;
  const { integral } = computeIntegralAndPolygons(model.evalAt, a, b, 240);
  const riemann = computeMidpointRiemann(model.evalAt, a, b, config.layers.riemannN);

  const safeDfx = Number.isFinite(dfx) ? dfx : 0;
  const slopeStepDx = Math.abs(safeDfx) > 2.2 ? 0.5 : 1.0;
  const slopeStepDy = safeDfx * slopeStepDx;

  return {
    fn: model.normalizedExpr,
    fnLatex: model.fnLatex,
    derivativeLatex: model.derivativeLatex,
    isSymbolicDerivative: model.isSymbolicDerivative,
    mode: config.mode,
    x: config.x,
    fx: Number.isFinite(fx) ? fx : 0,
    dfx,
    tangentLatex: buildTangentEquationLatex(config.x, fx, dfx),
    slopeStepDx,
    slopeStepDy,
    bounds: [a, b],
    integral,
    riemannSum: riemann.sum,
    riemannN: riemann.n,
    riemannError: Math.abs(integral - riemann.sum),
    isNearExtremum: Number.isFinite(dfx) && Math.abs(dfx) < 0.05,
  };
}

/**
 * Formats BoardConfig cleanly as a compact 14-line JSON document matching SKILL.md Section 3.
 */
export function formatBoardConfigJson(config: BoardConfig): string {
  const round2 = (n: number) => Number(n.toFixed(2));
  const clean = {
    engine: 'mafs_calculus' as const,
    fn: config.fn,
    mode: config.mode,
    x: round2(config.x),
    bounds: [round2(config.bounds[0]), round2(config.bounds[1])],
    layers: {
      derivative: Boolean(config.layers.derivative),
      tangent: Boolean(config.layers.tangent),
      integral: Boolean(config.layers.integral),
      riemann: Boolean(config.layers.riemann),
      riemannN: Math.max(4, Math.min(60, Math.round(config.layers.riemannN))),
    },
  };
  return JSON.stringify(clean, null, 2).replace(
    /"bounds": \[\s*([^\n]+?),\s*([^\n]+?)\s*\]/,
    '"bounds": [$1, $2]'
  );
}

/**
 * Parses and validates 15-line JSON input for applyBoardJson(json).
 */
export function parseAndValidateBoardJson(rawJson: string): {
  ok: boolean;
  config?: BoardConfig;
  errorUz?: string;
} {
  let parsed: Record<string, unknown>;
  try {
    const obj = JSON.parse(rawJson);
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) {
      return { ok: false, errorUz: 'JSON obyekt formatida bo‘lishi kerak: { ... }.' };
    }
    parsed = obj as Record<string, unknown>;
  } catch (err: unknown) {
    const detail = err instanceof Error ? err.message : 'Sintaksis xatosi';
    return {
      ok: false,
      errorUz: `JSON formati noto‘g‘ri (${detail}). Qavslar va vergullarni tekshiring.`,
    };
  }

  const rawFn = typeof parsed.fn === 'string' ? parsed.fn.trim() : '';
  if (!rawFn) {
    return { ok: false, errorUz: '"fn" maydoniga matematik formula yozilishi shart (masalan: "sin(x)").' };
  }

  const compiled = compileMathExpression(rawFn);
  if (!compiled.ok) {
    return { ok: false, errorUz: compiled.errorUz || 'Formula xato yozilgan.' };
  }

  const rawMode = String(parsed.mode || DEFAULT_BOARD_CONFIG.mode) as BoardMode;
  const mode: BoardMode = VALID_MODES.includes(rawMode) ? rawMode : 'hybrid';

  const rawX = Number(parsed.x);
  const x = Number.isFinite(rawX) ? Math.max(-12, Math.min(12, rawX)) : DEFAULT_BOARD_CONFIG.x;

  let bounds: [number, number] = [...DEFAULT_BOARD_CONFIG.bounds];
  if (Array.isArray(parsed.bounds) && parsed.bounds.length === 2) {
    const b0 = Number(parsed.bounds[0]);
    const b1 = Number(parsed.bounds[1]);
    if (Number.isFinite(b0) && Number.isFinite(b1)) {
      bounds = [Math.max(-12, Math.min(12, b0)), Math.max(-12, Math.min(12, b1))];
    }
  }

  const rawLayers =
    parsed.layers && typeof parsed.layers === 'object'
      ? (parsed.layers as Record<string, unknown>)
      : {};

  const riemannN = Number.isFinite(Number(rawLayers.riemannN))
    ? Math.max(4, Math.min(60, Math.round(Number(rawLayers.riemannN))))
    : DEFAULT_BOARD_CONFIG.layers.riemannN;

  return {
    ok: true,
    config: {
      engine: 'mafs_calculus',
      fn: compiled.normalizedExpr,
      mode,
      x,
      bounds,
      layers: {
        derivative:
          typeof rawLayers.derivative === 'boolean'
            ? rawLayers.derivative
            : DEFAULT_BOARD_CONFIG.layers.derivative,
        tangent:
          typeof rawLayers.tangent === 'boolean'
            ? rawLayers.tangent
            : DEFAULT_BOARD_CONFIG.layers.tangent,
        integral:
          typeof rawLayers.integral === 'boolean'
            ? rawLayers.integral
            : DEFAULT_BOARD_CONFIG.layers.integral,
        riemann:
          typeof rawLayers.riemann === 'boolean'
            ? rawLayers.riemann
            : DEFAULT_BOARD_CONFIG.layers.riemann,
        riemannN,
      },
    },
  };
}
