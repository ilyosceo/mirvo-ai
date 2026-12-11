/**
 * Connector 1: Client-Side Visual Controller Connector (`visualConnector.js`)
 * - Zero-dependency Vanilla ES Module (< 2 ms synchronous validation + non-blocking MessageChannel dispatch).
 * - Bridges Gemini Live non-blocking tool calls to the sandboxed `MirvoRuntime` iframe.
 * - Strictly validates stepIds, element IDs, parameter keys, and `analogySafe` label slots against `manifest.json`,
 *   returning `{ ok: false, didYouMean: [...] }` on mismatch so Gemini self-corrects without stalling speech.
 */

const VALID_MODES = ['view', 'interact'];
const VALID_HIGHLIGHT_STYLES = ['pulse', 'ring', 'dim-others'];

/**
 * Bilingual Uzbek + English concept synonyms for fast (< 1 ms) local step search
 * without any remote vector DB or MCP call during live voice Q&A.
 */
const UZ_EN_CONCEPT_SYNONYMS = {
  kuchlanish: ['voltage', 'push', 'pressure', 'bosim', 'batareya', 'battery', 'volt', 'u'],
  bosim: ['pressure', 'push', 'voltage', 'kuchlanish', 'battery', 'itaruvchi'],
  qarshilik: ['resistance', 'bottleneck', 'choke', 'torayish', 'resistor', 'om', 'ohm', 'r', 'qisilsa'],
  torayish: ['bottleneck', 'choke', 'resistance', 'qarshilik', 'resistor'],
  tok: ['current', 'flow', 'oqim', 'ammeter', 'amper', 'i'],
  oqim: ['flow', 'current', 'tok', 'ammeter', 'particles', 'wire'],
  chiroq: ['lamp', 'bulb', 'light', 'glow', 'power', 'yorqinlik', 'xira', 'dims', 'lampochka'],
  lampochka: ['lamp', 'chiroq', 'light', 'dims', 'yorqinlik'],
  grafik: ['graph', 'slope', 'qiyalik', 'chiziq', 'iu-graph', 'koordinata'],
  qiyalik: ['slope', 'graph', 'grafik', 'iu-graph', '1/r'],
  formula: ['nisbat', 'synthesis', 'equation', 'formula-card', 'u/r'],
  ikki: ['double', '2x', 'baravar', '24', '8'],
};

function nowMs() {
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now();
}

function roundMs(delta) {
  return Number(Math.max(0.01, delta).toFixed(3));
}

/**
 * Pure plain-text sanitizer for `textContent` label injection (strips all HTML tags & control characters).
 */
export function sanitizePlainTextLabel(rawValue, maxLen = 28) {
  const cleaned = String(rawValue ?? '')
    .replace(/<[^>]*>/g, '')
    .replace(/[\u0000-\u001F\u007F]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned.slice(0, maxLen);
}

/**
 * Lightweight bounded Levenshtein distance for fast `< 0.2 ms` `didYouMean` suggestions.
 */
function editDistance(a, b) {
  const s = a.toLowerCase();
  const t = b.toLowerCase();
  if (s === t) return 0;
  if (!s.length) return t.length;
  if (!t.length) return s.length;

  const prev = new Array(t.length + 1);
  const curr = new Array(t.length + 1);
  for (let j = 0; j <= t.length; j++) prev[j] = j;

  for (let i = 1; i <= s.length; i++) {
    curr[0] = i;
    for (let j = 1; j <= t.length; j++) {
      const cost = s[i - 1] === t[j - 1] ? 0 : 1;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
    }
    for (let j = 0; j <= t.length; j++) prev[j] = curr[j];
  }
  return prev[t.length];
}

/**
 * Ranks candidate IDs from `manifest.json` by substring match + normalized edit distance.
 */
export function rankDidYouMean(input, candidates, limit = 3) {
  const list = Array.isArray(candidates) ? candidates : [];
  if (list.length === 0) return [];
  const needle = String(input || '').trim().toLowerCase();
  if (!needle) return list.slice(0, limit);

  return list
    .map((candidate) => {
      const cLow = candidate.toLowerCase();
      const containsBonus =
        cLow.includes(needle) || needle.includes(cLow) ? -5 : 0;
      const prefixBonus =
        cLow.startsWith(needle.slice(0, 2)) ? -1.5 : 0;
      const dist = editDistance(needle, cLow) / Math.max(needle.length, cLow.length, 1);
      return { candidate, score: dist + containsBonus + prefixBonus };
    })
    .sort((a, b) => a.score - b.score)
    .slice(0, limit)
    .map((item) => item.candidate);
}

function clampManifestParam(spec, rawVal) {
  let num = Number(rawVal);
  if (!Number.isFinite(num)) num = spec.default;
  if (num < spec.min) num = spec.min;
  if (num > spec.max) num = spec.max;
  if (spec.step && spec.step > 0) {
    num = Math.round(num / spec.step) * spec.step;
  }
  return Number(num.toFixed(4));
}

/**
 * Deterministically computes derived readouts on the host for instant `< 1 ms` non-blocking ack payloads.
 */
function computeFastDerived(manifest, params) {
  if (!manifest || !params) return {};
  if (manifest.topicKey === 'ohm-law' || (params.U !== undefined && params.R !== undefined)) {
    const U = Number(params.U ?? 12);
    const R = Math.max(0.0001, Number(params.R ?? 4));
    return {
      I: Number((U / R).toFixed(2)),
      P: Number(((U * U) / R).toFixed(1)),
    };
  }
  return {};
}

function tokenizeSearch(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/[‘’ʻʼ`']/g, '')
    .split(/[^a-z0-9а-яёўқғҳ]+/i)
    .filter((tok) => tok.length >= 1);
}

/**
 * Creates a zero-MCP, `< 2 ms` Client-Side Visual Controller Connector bound to a `MirvoBundleManifest`
 * and a `VisualHostController` (`MessageChannel` bridge).
 */
export function createVisualConnector({ manifest, controller, onVisualMutation } = {}) {
  if (!manifest || !Array.isArray(manifest.steps)) {
    throw new Error('createVisualConnector requires a valid MirvoBundleManifest.');
  }

  const stepsById = new Map(manifest.steps.map((s) => [s.id, s]));
  const stepIds = manifest.steps.map((s) => s.id);
  const elementIds = Object.keys(manifest.elements || {});
  const paramKeys = Object.keys(manifest.params || {});
  const safeSlotKeys = Object.entries(manifest.slots || {})
    .filter(([, spec]) => Boolean(spec && spec.analogySafe))
    .map(([key]) => key);

  // Pre-index steps once on load (< 0.3 ms) for O(1) keyword recall in `lesson_find_step`
  const indexedSteps = manifest.steps.map((step, index) => {
    const focusDescriptions = (step.focus || [])
      .map((elId) => `${elId} ${manifest.elements?.[elId] || ''}`)
      .join(' ');
    const paramSummary = Object.entries(step.params || {})
      .map(([k, v]) => `${k}=${v} ${k}${v}`)
      .join(' ');
    const corpus = `${step.id} ${step.titleUz} ${step.intent} ${focusDescriptions} ${paramSummary}`;
    const tokenSet = new Set(tokenizeSearch(corpus));
    return {
      step,
      order: index + 1,
      corpusLower: corpus.toLowerCase(),
      tokenSet,
    };
  });

  // Track shadow optimistic state so rapid chained non-blocking calls always compose cleanly
  let shadowState = {
    stepId: manifest.steps[0]?.id || '',
    mode: 'interact',
    params: Object.fromEntries(
      paramKeys.map((k) => [
        k,
        manifest.steps[0]?.params?.[k] ?? manifest.params[k].default,
      ])
    ),
    labels: Object.fromEntries(
      Object.entries(manifest.slots || {}).map(([k, sp]) => [k, sp.default])
    ),
  };

  let lastHostParamMutationAt = -10000;

  function syncShadowFromController() {
    // Do not clobber optimistic host params while a 420ms iframe parameter tween is still in flight
    if (nowMs() - lastHostParamMutationAt < 520) return;
    const live = controller && typeof controller.getLatestState === 'function'
      ? controller.getLatestState()
      : null;
    if (live && live.stepId) {
      shadowState = {
        stepId: live.stepId,
        mode: live.mode || shadowState.mode,
        params: { ...shadowState.params, ...(live.params || {}) },
        labels: { ...shadowState.labels, ...(live.labels || {}) },
      };
    }
  }

  /**
   * Non-blocking `visual_goto({ stepId, mode })`
   */
  function visual_goto(rawArgs = {}) {
    const t0 = nowMs();
    syncShadowFromController();

    const stepId = String(rawArgs.stepId ?? '').trim();
    const targetStep = stepsById.get(stepId);
    if (!targetStep) {
      return {
        ok: false,
        error: 'unknown_step',
        requestedStepId: stepId,
        didYouMean: rankDidYouMean(stepId, stepIds),
        executionMs: roundMs(nowMs() - t0),
      };
    }

    let nextMode = shadowState.mode;
    if (rawArgs.mode !== undefined && rawArgs.mode !== null && rawArgs.mode !== '') {
      const candidateMode = String(rawArgs.mode).trim().toLowerCase();
      if (!VALID_MODES.includes(candidateMode)) {
        return {
          ok: false,
          error: 'invalid_mode',
          requestedMode: rawArgs.mode,
          didYouMean: VALID_MODES,
          executionMs: roundMs(nowMs() - t0),
        };
      }
      nextMode = candidateMode;
    }

    const nextParams = { ...shadowState.params };
    for (const [pk, pv] of Object.entries(targetStep.params || {})) {
      if (manifest.params?.[pk]) {
        nextParams[pk] = clampManifestParam(manifest.params[pk], pv);
      }
    }

    shadowState.stepId = targetStep.id;
    shadowState.mode = nextMode;
    shadowState.params = nextParams;
    lastHostParamMutationAt = nowMs();
    const derived = computeFastDerived(manifest, nextParams);

    // Fire-and-forget over MessageChannel so voice stream never blocks on 420ms parameter tween!
    if (controller) {
      if (rawArgs.mode !== undefined) {
        void controller.setMode(nextMode);
      }
      void controller.goto(targetStep.id, { transition: 'animate' });
    }

    onVisualMutation?.({
      tool: 'visual_goto',
      stepId: targetStep.id,
      titleUz: targetStep.titleUz,
      mode: nextMode,
      params: nextParams,
      derived,
    });

    return {
      ok: true,
      ack: 'dispatched',
      stepId: targetStep.id,
      titleUz: targetStep.titleUz,
      focus: targetStep.focus,
      mode: nextMode,
      params: nextParams,
      derived,
      executionMs: roundMs(nowMs() - t0),
    };
  }

  /**
   * Non-blocking `visual_highlight({ ids, style, ttlMs })`
   */
  function visual_highlight(rawArgs = {}) {
    const t0 = nowMs();
    const rawIds = Array.isArray(rawArgs.ids)
      ? rawArgs.ids
      : typeof rawArgs.ids === 'string'
        ? [rawArgs.ids]
        : [];
    const ids = rawIds.map((x) => String(x).trim()).filter(Boolean);

    if (ids.length === 0) {
      return {
        ok: false,
        error: 'empty_highlight_ids',
        didYouMean: elementIds.slice(0, 4),
        executionMs: roundMs(nowMs() - t0),
      };
    }

    const invalidIds = ids.filter((id) => !manifest.elements?.[id]);
    if (invalidIds.length > 0) {
      return {
        ok: false,
        error: 'unknown_element',
        invalidIds,
        didYouMean: rankDidYouMean(invalidIds[0], elementIds, 4),
        executionMs: roundMs(nowMs() - t0),
      };
    }

    const rawStyle = rawArgs.style ? String(rawArgs.style).trim().toLowerCase() : 'pulse';
    if (!VALID_HIGHLIGHT_STYLES.includes(rawStyle)) {
      return {
        ok: false,
        error: 'invalid_highlight_style',
        requestedStyle: rawArgs.style,
        didYouMean: VALID_HIGHLIGHT_STYLES,
        executionMs: roundMs(nowMs() - t0),
      };
    }

    const ttlNum = Number(rawArgs.ttlMs);
    const ttlMs = Number.isFinite(ttlNum)
      ? Math.max(300, Math.min(15000, Math.round(ttlNum)))
      : 4500;

    if (controller) {
      void controller.highlight(ids, { style: rawStyle, ttlMs });
    }

    onVisualMutation?.({
      tool: 'visual_highlight',
      ids,
      style: rawStyle,
      ttlMs,
    });

    return {
      ok: true,
      ack: 'dispatched',
      highlighted: ids,
      style: rawStyle,
      ttlMs,
      executionMs: roundMs(nowMs() - t0),
    };
  }

  /**
   * Non-blocking `visual_set_params({ params })`
   */
  function visual_set_params(rawArgs = {}) {
    const t0 = nowMs();
    syncShadowFromController();

    // Support canonical `{ params: { U: 18, R: 6 } }` and flat `{ U: 18 }` fallback
    let candidateMap =
      rawArgs && typeof rawArgs.params === 'object' && rawArgs.params !== null && !Array.isArray(rawArgs.params)
        ? rawArgs.params
        : null;

    if (!candidateMap) {
      const extracted = {};
      for (const [k, v] of Object.entries(rawArgs || {})) {
        if (k !== 'params') extracted[k] = v;
      }
      candidateMap = extracted;
    }

    const incomingEntries = Object.entries(candidateMap);
    if (incomingEntries.length === 0) {
      return {
        ok: false,
        error: 'empty_params',
        didYouMean: paramKeys,
        executionMs: roundMs(nowMs() - t0),
      };
    }

    const invalidKeys = incomingEntries
      .map(([k]) => k)
      .filter((k) => !manifest.params?.[k]);
    if (invalidKeys.length > 0) {
      return {
        ok: false,
        error: 'unknown_param',
        invalidKeys,
        didYouMean: rankDidYouMean(invalidKeys[0], paramKeys),
        executionMs: roundMs(nowMs() - t0),
      };
    }

    const clampedPatch = {};
    for (const [k, rawVal] of incomingEntries) {
      const numVal = Number(rawVal);
      if (!Number.isFinite(numVal)) {
        return {
          ok: false,
          error: 'non_numeric_param',
          param: k,
          received: rawVal,
          allowedRange: { min: manifest.params[k].min, max: manifest.params[k].max },
          executionMs: roundMs(nowMs() - t0),
        };
      }
      clampedPatch[k] = clampManifestParam(manifest.params[k], numVal);
    }

    const mergedParams = { ...shadowState.params, ...clampedPatch };
    shadowState.params = mergedParams;
    lastHostParamMutationAt = nowMs();
    const derived = computeFastDerived(manifest, mergedParams);

    if (controller) {
      void controller.setParams(clampedPatch, 'animate');
    }

    onVisualMutation?.({
      tool: 'visual_set_params',
      params: mergedParams,
      derived,
    });

    return {
      ok: true,
      ack: 'dispatched',
      updatedParams: clampedPatch,
      params: mergedParams,
      derived,
      executionMs: roundMs(nowMs() - t0),
    };
  }

  /**
   * Non-blocking `visual_set_labels({ labels })`
   * Strictly restricts updates to `analogySafe: true` slots and pure `textContent` strings.
   */
  function visual_set_labels(rawArgs = {}) {
    const t0 = nowMs();
    syncShadowFromController();

    let incomingLabels =
      rawArgs && typeof rawArgs.labels === 'object' && rawArgs.labels !== null && !Array.isArray(rawArgs.labels)
        ? rawArgs.labels
        : null;

    // Graceful compatibility if called with `{ slotKey, captionUz }`
    if (!incomingLabels && typeof rawArgs.slotKey === 'string') {
      incomingLabels = { [rawArgs.slotKey]: rawArgs.captionUz ?? '' };
    }

    const entries = Object.entries(incomingLabels || {});
    if (entries.length === 0) {
      return {
        ok: false,
        error: 'empty_labels',
        didYouMean: safeSlotKeys,
        executionMs: roundMs(nowMs() - t0),
      };
    }

    for (const [slotKey] of entries) {
      const slotSpec = manifest.slots?.[slotKey];
      if (!slotSpec || !slotSpec.analogySafe) {
        return {
          ok: false,
          error: slotSpec ? 'forbidden_immutable_term_slot' : 'unknown_slot',
          rejectedSlot: slotKey,
          didYouMean: rankDidYouMean(slotKey, safeSlotKeys, 4),
          executionMs: roundMs(nowMs() - t0),
        };
      }
    }

    const sanitizedPatch = {};
    for (const [slotKey, rawText] of entries) {
      const slotSpec = manifest.slots[slotKey];
      const safeText = sanitizePlainTextLabel(rawText, slotSpec.maxLen || 28);
      sanitizedPatch[slotKey] = safeText || slotSpec.default;
    }

    shadowState.labels = { ...shadowState.labels, ...sanitizedPatch };

    if (controller) {
      void controller.setLabels(sanitizedPatch);
    }

    onVisualMutation?.({
      tool: 'visual_set_labels',
      labels: sanitizedPatch,
    });

    return {
      ok: true,
      ack: 'dispatched',
      updatedLabels: sanitizedPatch,
      executionMs: roundMs(nowMs() - t0),
    };
  }

  /**
   * Non-blocking `lesson_find_step({ query })`
   * Fast `< 1 ms` in-memory keyword + bilingual STEM synonym match over `manifest.json`.
   */
  function lesson_find_step(rawArgs = {}) {
    const t0 = nowMs();
    const query = String(rawArgs.query ?? '').trim();
    if (!query) {
      return {
        ok: false,
        error: 'empty_query',
        didYouMean: stepIds,
        executionMs: roundMs(nowMs() - t0),
      };
    }

    const rawTokens = tokenizeSearch(query);
    const expandedTokens = new Set(rawTokens);
    for (const tok of rawTokens) {
      for (const [stem, syns] of Object.entries(UZ_EN_CONCEPT_SYNONYMS)) {
        if (tok.includes(stem) || stem.includes(tok)) {
          expandedTokens.add(stem);
          for (const syn of syns) expandedTokens.add(syn);
        }
      }
    }

    const scored = indexedSteps
      .map((entry) => {
        let score = 0;
        const qLower = query.toLowerCase();
        if (entry.step.id.toLowerCase() === qLower) score += 12;
        if (entry.corpusLower.includes(qLower)) score += 6;

        for (const tok of expandedTokens) {
          if (entry.tokenSet.has(tok)) {
            score += rawTokens.includes(tok) ? 3 : 1.5;
          } else if (tok.length >= 3 && entry.corpusLower.includes(tok)) {
            score += rawTokens.includes(tok) ? 2 : 1;
          }
        }
        return {
          stepId: entry.step.id,
          titleUz: entry.step.titleUz,
          intent: entry.step.intent,
          focus: entry.step.focus,
          params: entry.step.params,
          score: Number(score.toFixed(2)),
        };
      })
      .filter((item) => item.score > 0)
      .sort((a, b) => b.score - a.score);

    if (scored.length === 0) {
      return {
        ok: false,
        error: 'no_matching_step',
        query,
        didYouMean: stepIds,
        availableSteps: manifest.steps.map((s) => ({ stepId: s.id, titleUz: s.titleUz })),
        executionMs: roundMs(nowMs() - t0),
      };
    }

    return {
      ok: true,
      query,
      bestMatch: scored[0],
      matches: scored.slice(0, 3),
      executionMs: roundMs(nowMs() - t0),
    };
  }

  return {
    visual_goto,
    visual_highlight,
    visual_set_params,
    visual_set_labels,
    lesson_find_step,
    getShadowState: () => {
      syncShadowFromController();
      return {
        ...shadowState,
        params: { ...shadowState.params },
        labels: { ...shadowState.labels },
      };
    },
  };
}
