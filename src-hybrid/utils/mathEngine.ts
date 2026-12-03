import { derivative, parse, simplify, type EvalFunction, type MathNode } from 'mathjs';
import {
  DEFAULT_BOARD_CONFIG,
  type BoardConfig,
  type BoardMode,
  type BoardTelemetry,
  type RiemannRect,
  type SceneType,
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
const MODEL_CACHE = new Map<string, CompiledMathModel>();

const SAFE_UNARY_MATH: Record<string, (v: number) => number> = {
  sin: Math.sin,
  cos: Math.cos,
  tan: Math.tan,
  asin: Math.asin,
  acos: Math.acos,
  atan: Math.atan,
  sinh: Math.sinh,
  cosh: Math.cosh,
  tanh: Math.tanh,
  sqrt: Math.sqrt,
  cbrt: Math.cbrt,
  abs: Math.abs,
  exp: Math.exp,
  log: Math.log,
  ln: Math.log,
  log10: Math.log10,
  sign: Math.sign,
  floor: Math.floor,
  ceil: Math.ceil,
  round: Math.round,
};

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

/**
 * Compiles a mathjs AST directly into a zero-allocation native JS closure `(x: number) => number`.
 * Returns `null` if the AST contains non-standard nodes, in which case we fall back to a
 * pre-allocated single-scope `compiled.evaluate(sharedScope)`.
 */
function buildFastAstClosure(node: MathNode): ((x: number) => number) | null {
  const n = node as unknown as {
    type?: string;
    value?: unknown;
    name?: string;
    op?: string;
    fn?: string | { name?: string };
    content?: MathNode;
    args?: MathNode[];
  };

  switch (n.type) {
    case 'ConstantNode': {
      const val = Number(n.value);
      if (!Number.isFinite(val)) return null;
      return () => val;
    }
    case 'SymbolNode': {
      const sym = (n.name || '').toLowerCase();
      if (sym === 'x') return (x: number) => x;
      if (sym === 'pi') return () => Math.PI;
      if (sym === 'e') return () => Math.E;
      return null;
    }
    case 'ParenthesisNode': {
      return n.content ? buildFastAstClosure(n.content) : null;
    }
    case 'OperatorNode': {
      const args = n.args || [];
      if (args.length === 1) {
        const inner = buildFastAstClosure(args[0]);
        if (!inner) return null;
        if (n.op === '-') return (x: number) => -inner(x);
        if (n.op === '+') return inner;
        return null;
      }
      if (args.length === 2) {
        const left = buildFastAstClosure(args[0]);
        const right = buildFastAstClosure(args[1]);
        if (!left || !right) return null;
        switch (n.op) {
          case '+':
            return (x: number) => left(x) + right(x);
          case '-':
            return (x: number) => left(x) - right(x);
          case '*':
            return (x: number) => left(x) * right(x);
          case '/':
            return (x: number) => left(x) / right(x);
          case '^':
            return (x: number) => Math.pow(left(x), right(x));
          default:
            return null;
        }
      }
      return null;
    }
    case 'FunctionNode': {
      const rawFnName = typeof n.fn === 'string' ? n.fn : n.fn?.name || n.name || '';
      const fnName = rawFnName.toLowerCase();
      const args = n.args || [];
      if (args.length === 1 && SAFE_UNARY_MATH[fnName]) {
        const fnImpl = SAFE_UNARY_MATH[fnName];
        const argEval = buildFastAstClosure(args[0]);
        if (!argEval) return null;
        return (x: number) => fnImpl(argEval(x));
      }
      if (args.length === 2 && (fnName === 'pow' || fnName === 'min' || fnName === 'max')) {
        const aEval = buildFastAstClosure(args[0]);
        const bEval = buildFastAstClosure(args[1]);
        if (!aEval || !bEval) return null;
        const fn2 = fnName === 'pow' ? Math.pow : fnName === 'min' ? Math.min : Math.max;
        return (x: number) => fn2(aEval(x), bEval(x));
      }
      return null;
    }
    default:
      return null;
  }
}

function createZeroAllocEvaluator(node: MathNode, compiled: EvalFunction): (x: number) => number {
  const fastClosure = buildFastAstClosure(node);
  if (fastClosure) {
    return fastClosure;
  }
  // Pre-allocate ONE reusable scope object so `compiled.evaluate` never allocates per sample
  const sharedScope = { x: 0, pi: Math.PI, e: Math.E };
  return (x: number): number => {
    sharedScope.x = x;
    try {
      const v: unknown = compiled.evaluate(sharedScope);
      return typeof v === 'number' ? v : Number.NaN;
    } catch {
      return Number.NaN;
    }
  };
}

function wrapBounded(rawEval: (x: number) => number, maxAbs: number): (x: number) => number {
  return (x: number): number => {
    if (!Number.isFinite(x)) return Number.NaN;
    const val = rawEval(x);
    return Number.isFinite(val) && Math.abs(val) <= maxAbs ? val : Number.NaN;
  };
}

/**
 * Compiles & caches any user/JSON expression safely with mathjs + zero-allocation AST evaluator.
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

  const cached = MODEL_CACHE.get(normalizedExpr);
  if (cached) {
    return cached.rawExpr === rawInput ? cached : { ...cached, rawExpr: rawInput };
  }

  let parsedNode: MathNode;
  let compiledFn: EvalFunction;
  try {
    parsedNode = parse(normalizedExpr);
    compiledFn = parsedNode.compile();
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

  let fastDerivEval: ((x: number) => number) | null = null;
  let derivativeLatex = `\\frac{d}{dx}\\left[${fnLatex}\\right]`;
  let isSymbolicDerivative = false;

  const hasNonSmoothToken = /\b(abs|sign|floor|ceil|round|mod|min|max)\s*\(/i.test(
    normalizedExpr
  );

  if (!hasNonSmoothToken) {
    try {
      const rawDeriv = derivative(parsedNode, 'x');
      const simplifiedDeriv = simplify(rawDeriv);
      const compiledDeriv = simplifiedDeriv.compile();
      compiledDeriv.evaluate({ x: 0.73, pi: Math.PI, e: Math.E });
      fastDerivEval = createZeroAllocEvaluator(simplifiedDeriv, compiledDeriv);
      derivativeLatex = cleanMathjsTex(simplifiedDeriv.toTex({ parenthesis: 'auto' }));
      isSymbolicDerivative = true;
    } catch {
      fastDerivEval = null;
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

  const rawFastFn = createZeroAllocEvaluator(parsedNode, compiledFn);
  const evalAt = wrapBounded(rawFastFn, 500);
  const plotEvalAt = wrapBounded(rawFastFn, 65);

  const centralDiffAt = (x: number): number => {
    const h = 1e-4;
    const yp = evalAt(x + h);
    const ym = evalAt(x - h);
    if (Number.isFinite(yp) && Number.isFinite(ym)) {
      const slope = (yp - ym) / (2 * h);
      return Math.abs(slope) <= 500 ? slope : Number.NaN;
    }
    const yc = evalAt(x);
    if (Number.isFinite(yp) && Number.isFinite(yc)) return (yp - yc) / h;
    if (Number.isFinite(yc) && Number.isFinite(ym)) return (yc - ym) / h;
    return Number.NaN;
  };

  const derivAt = (x: number): number => {
    if (fastDerivEval) {
      const sym = fastDerivEval(x);
      if (Number.isFinite(sym) && Math.abs(sym) <= 500) return sym;
    }
    return centralDiffAt(x);
  };

  const plotDerivAt = (x: number): number => {
    const d = derivAt(x);
    return Number.isFinite(d) && Math.abs(d) <= 65 ? d : Number.NaN;
  };

  const builtModel: CompiledMathModel = {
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

  if (MODEL_CACHE.size > 64) {
    const oldestKey = MODEL_CACHE.keys().next().value;
    if (oldestKey) MODEL_CACHE.delete(oldestKey);
  }
  MODEL_CACHE.set(normalizedExpr, builtModel);
  return builtModel;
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
 * Fast definite integral + lightweight single-polygon (or discontinuity-split) curve samples.
 */
export function computeIntegralAndPolygons(
  evalAt: (x: number) => number,
  a: number,
  b: number,
  samples = 96
): { integral: number; polygonSegments: Array<Array<[number, number]>> } {
  if (!Number.isFinite(a) || !Number.isFinite(b) || Math.abs(b - a) < 1e-6) {
    return { integral: 0, polygonSegments: [] };
  }

  const sign = b >= a ? 1 : -1;
  const left = Math.min(a, b);
  const right = Math.max(a, b);
  const steps = Math.max(64, samples);
  const dx = (right - left) / steps;

  let areaSum = 0;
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

  let prevValidY: number | null = null;
  for (let i = 0; i <= steps; i++) {
    const sx = left + i * dx;
    const sy = evalAt(sx);

    if (i > 0 && prevValidY !== null && Number.isFinite(sy) && Math.abs(sy - prevValidY) < 80) {
      areaSum += 0.5 * (prevValidY + sy) * dx;
    }
    prevValidY = Number.isFinite(sy) ? sy : null;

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
 * Midpoint Riemann sum with N in [4, 60] rectangles (clean boxes only, zero clutter dots).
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
      height: clampedY,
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
  const { integral } = computeIntegralAndPolygons(model.evalAt, a, b, 96);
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

export function formatBoardConfigJson(config: BoardConfig): string {
  const round2 = (n: number) => Number(n.toFixed(2));
  const clean = {
    engine: 'mafs_calculus' as const,
    scene_type: config.scene_type,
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
    pythagoras: {
      a: round2(config.pythagoras.a),
      b: round2(config.pythagoras.b),
    },
    theta_deg: round2(config.theta_deg),
    vectors: {
      v1: [round2(config.vectors.v1[0]), round2(config.vectors.v1[1])],
      v2: [round2(config.vectors.v2[0]), round2(config.vectors.v2[1])],
    },
    functions: config.functions,
    steps: config.steps,
  };
  return JSON.stringify(clean, null, 2).replace(
    /"bounds": \[\s*([^\n]+?),\s*([^\n]+?)\s*\]/,
    '"bounds": [$1, $2]'
  );
}

/**
 * Finds visible intersection points between two compiled functions in `[xMin, xMax]`
 * using sign-change bracketing + 16-step bisection (zero allocations per frame when memoized).
 */
export function findPairIntersections(
  evalA: (x: number) => number,
  evalB: (x: number) => number,
  xMin = -5,
  xMax = 5,
  yLimit = 3.5
): Array<[number, number]> {
  const steps = 220;
  const dx = (xMax - xMin) / steps;
  const points: Array<[number, number]> = [];

  const pushUnique = (rx: number, ry: number) => {
    if (!Number.isFinite(rx) || !Number.isFinite(ry) || Math.abs(ry) > yLimit) return;
    for (const [ex] of points) {
      if (Math.abs(ex - rx) < 0.09) return;
    }
    points.push([Number(rx.toFixed(3)), Number(ry.toFixed(3))]);
  };

  for (let i = 0; i < steps && points.length < 8; i++) {
    const x0 = xMin + i * dx;
    const x1 = x0 + dx;
    const ya0 = evalA(x0);
    const yb0 = evalB(x0);
    const ya1 = evalA(x1);
    const yb1 = evalB(x1);
    if (
      !Number.isFinite(ya0) ||
      !Number.isFinite(yb0) ||
      !Number.isFinite(ya1) ||
      !Number.isFinite(yb1)
    ) {
      continue;
    }

    const d0 = ya0 - yb0;
    const d1 = ya1 - yb1;

    if (Math.abs(d0) < 1e-4) {
      pushUnique(x0, 0.5 * (ya0 + yb0));
      continue;
    }

    // Skip asymptote jumps
    if (Math.abs(d1 - d0) > 12) continue;

    if (d0 * d1 <= 0) {
      let lo = x0;
      let hi = x1;
      let dLo = d0;
      for (let iter = 0; iter < 16; iter++) {
        const mid = 0.5 * (lo + hi);
        const ym = evalA(mid) - evalB(mid);
        if (!Number.isFinite(ym)) break;
        if (Math.abs(ym) < 1e-6) {
          lo = mid;
          hi = mid;
          break;
        }
        if (dLo * ym <= 0) {
          hi = mid;
        } else {
          lo = mid;
          dLo = ym;
        }
      }
      const rx = 0.5 * (lo + hi);
      const rya = evalA(rx);
      const ryb = evalB(rx);
      if (Number.isFinite(rya) && Number.isFinite(ryb) && Math.abs(rya - ryb) < 0.05) {
        pushUnique(rx, 0.5 * (rya + ryb));
      }
    }
  }

  return points;
}

const VALID_SCENES: SceneType[] = [
  'pythagoras',
  'unit_circle',
  'vectors',
  'functions',
  'derivative',
  'integral',
  'chalkboard',
];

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

  const rawFn = typeof parsed.fn === 'string' && parsed.fn.trim() ? parsed.fn.trim() : 'sin(x)';
  const compiled = compileMathExpression(rawFn);
  if (!compiled.ok) {
    return { ok: false, errorUz: compiled.errorUz || 'Formula xato yozilgan.' };
  }

  const rawMode = String(parsed.mode || DEFAULT_BOARD_CONFIG.mode) as BoardMode;
  const mode: BoardMode = VALID_MODES.includes(rawMode) ? rawMode : 'hybrid';

  const rawScene = String(parsed.scene_type || '') as SceneType;
  const scene_type: SceneType = VALID_SCENES.includes(rawScene)
    ? rawScene
    : mode === 'integral'
      ? 'integral'
      : mode === 'derivative'
        ? 'derivative'
        : DEFAULT_BOARD_CONFIG.scene_type;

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
      ...DEFAULT_BOARD_CONFIG,
      engine: 'mafs_calculus',
      scene_type,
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
