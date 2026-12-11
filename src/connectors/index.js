/**
 * Unified Mirvo Zero-MCP Non-Blocking Runtime Connectors Hub (`src/connectors/index.js`)
 * - Combines `visualConnector`, `mathEvaluator`, and `sessionContext` under a single `< 5 ms`
 *   synchronous / non-blocking Gemini Live tool router.
 * - Declares ALL tools with `behavior: "NON_BLOCKING"` and schedules responses with
 *   `scheduling: "WHEN_IDLE"` (verified via Context7 `/googleapis/js-genai` & live `gemini-4-live` WS).
 */

import { createVisualConnector, rankDidYouMean, sanitizePlainTextLabel } from './visualConnector.js';
import {
  createMathEvaluator,
  DEFAULT_TOLERANCE,
  evaluateSafeExpression,
  mergeInputsWithVisualFallback,
  parseNumericAnswer,
  parseStudentAnswer,
  STANDARD_GRAVITY_G,
  SUPPORTED_MATH_TOPICS,
  verify_calculation,
} from './mathEvaluator.js';
import { createSessionContext, SESSION_SUMMARY_STORAGE_KEY } from './sessionContext.js';

export {
  createVisualConnector,
  rankDidYouMean,
  sanitizePlainTextLabel,
  createMathEvaluator,
  verify_calculation,
  evaluateSafeExpression,
  parseStudentAnswer,
  parseNumericAnswer,
  mergeInputsWithVisualFallback,
  DEFAULT_TOLERANCE,
  STANDARD_GRAVITY_G,
  SUPPORTED_MATH_TOPICS,
  createSessionContext,
  SESSION_SUMMARY_STORAGE_KEY,
};

function nowMs() {
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now();
}

/**
 * Builds the non-blocking Gemini Live `tools` declaration array for a loaded `MirvoBundleManifest`
 * (or math-only + session tools when running in open-ended `LiveSandbox` without a Layer-1 manifest).
 *
 * Every declaration strictly sets `behavior: "NON_BLOCKING"` so Mirvik's audio output stream
 * NEVER stalls while the client validates and updates the board.
 */
export function buildNonBlockingLiveToolsSchema(manifest = null) {
  const declarations = [];

  if (manifest && Array.isArray(manifest.steps)) {
    const stepIds = manifest.steps.map((s) => s.id);
    const elementIds = Object.keys(manifest.elements || {});
    const safeSlotKeys = Object.entries(manifest.slots || {})
      .filter(([, spec]) => Boolean(spec && spec.analogySafe))
      .map(([k]) => k);

    const paramProperties = {};
    for (const [pk, spec] of Object.entries(manifest.params || {})) {
      paramProperties[pk] = {
        type: 'NUMBER',
        description: `${spec.labelUz} (${spec.min}..${spec.max} ${spec.unit})`,
      };
    }

    const labelProperties = {};
    for (const sk of safeSlotKeys) {
      const sp = manifest.slots[sk];
      labelProperties[sk] = {
        type: 'STRING',
        description: `Plain-text Uzbek analogy caption for ${sk} (max ${sp.maxLen || 28} chars, no HTML).`,
      };
    }

    declarations.push(
      {
        name: 'visual_goto',
        behavior: 'NON_BLOCKING',
        description:
          'Jump the already-loaded visual simulation to a specific checkpoint stepId and optional interaction mode ("view" or "interact") without regenerating the board.',
        parameters: {
          type: 'OBJECT',
          properties: {
            stepId: {
              type: 'STRING',
              description: `Target checkpoint stepId. Valid IDs: ${stepIds.join(', ')}.`,
            },
            mode: {
              type: 'STRING',
              enum: ['view', 'interact'],
              description: 'Optional slider lock mode ("interact" lets the student drag sliders).',
            },
          },
          required: ['stepId'],
        },
      },
      {
        name: 'visual_highlight',
        behavior: 'NON_BLOCKING',
        description:
          'Spotlight 1 to 3 visual elements on the board by data-m-id while explaining.',
        parameters: {
          type: 'OBJECT',
          properties: {
            ids: {
              type: 'ARRAY',
              items: { type: 'STRING' },
              description: `Element IDs to highlight. Valid IDs: ${elementIds.join(', ')}.`,
            },
            style: {
              type: 'STRING',
              enum: ['pulse', 'ring', 'dim-others'],
              description: 'Visual highlight treatment (default "dim-others").',
            },
            ttlMs: {
              type: 'NUMBER',
              description: 'Highlight duration in milliseconds (300..15000).',
            },
          },
          required: ['ids'],
        },
      },
      {
        name: 'visual_set_params',
        behavior: 'NON_BLOCKING',
        description:
          'Smoothly update numeric simulation parameters live on the existing visual board.',
        parameters: {
          type: 'OBJECT',
          properties: {
            params: {
              type: 'OBJECT',
              properties: paramProperties,
              description: 'Map of parameter keys to numeric values.',
            },
          },
          required: ['params'],
        },
      },
      {
        name: 'visual_set_labels',
        behavior: 'NON_BLOCKING',
        description:
          'Inject fresh persona-tailored plain-text analogy captions into allowlisted analogySafe slots (scientific *.term slots are immutable).',
        parameters: {
          type: 'OBJECT',
          properties: {
            labels: {
              type: 'OBJECT',
              properties: labelProperties,
              description: `Map of allowlisted analogySafe slot keys (${safeSlotKeys.join(', ')}) to short Uzbek plain-text captions.`,
            },
          },
          required: ['labels'],
        },
      },
      {
        name: 'lesson_find_step',
        behavior: 'NON_BLOCKING',
        description:
          'Fast local search over the loaded lesson manifest by Uzbek/English concept keyword to find the best checkpoint stepId for Phase 3 recall.',
        parameters: {
          type: 'OBJECT',
          properties: {
            query: {
              type: 'STRING',
              description: 'Concept or student question keywords (e.g. "qarshilik oshsa", "grafik qiyaligi").',
            },
          },
          required: ['query'],
        },
      }
    );
  }

  declarations.push(
    {
      name: 'verify_calculation',
      behavior: 'NON_BLOCKING',
      description:
        'Deterministic local math/physics calculator and student answer verifier (±0.01 tolerance). NEVER check student math in your head — always call verify_calculation first, then respond using its exactResult and hintForMirvik. Automatically pulls live visual params (e.g. U, R) if omitted from inputs.',
      parameters: {
        type: 'OBJECT',
        properties: {
          topicId: {
            type: 'STRING',
            description: `STEM topic key ("${manifest?.topicKey || 'ohm-law'}", "free-fall", "expression", "two-trains", "uniform-motion", "pythagoras", "linear-function").`,
          },
          inputs: {
            type: 'OBJECT',
            description:
              'Optional known variables (e.g. { "U": 12, "R": 8 } or { "t": 2 }). Omitted fields automatically fall back to current MirvoRuntime visual params.',
          },
          expression: {
            type: 'STRING',
            description:
              'Optional formula string when topicId="expression" (e.g. "0.5 * m * v^2" or "(U^2) / R"). Evaluated safely without eval.',
          },
          userAnswer: {
            type: 'STRING',
            description:
              'Student answer to verify (supports exact numbers, comma decimals "1,5", fractions "3/2", and units "1500 mA").',
          },
          targetVariable: {
            type: 'STRING',
            description: 'Optional variable to solve for (e.g. "I", "U", "R", "P", "h", "v", "t").',
          },
          unit: {
            type: 'STRING',
            description: 'Optional expected base unit when evaluating a custom expression (e.g. "A", "V", "m", "s").',
          },
        },
      },
    },
    {
      name: 'session_get_context',
      behavior: 'NON_BLOCKING',
      description:
        'Instant in-memory read of active personaCluster and usedAnalogies[] so you never repeat an already-used metaphor, plus optional candidateAnalogy duplicate check.',
      parameters: {
        type: 'OBJECT',
        properties: {
          candidateAnalogy: {
            type: 'STRING',
            description: 'Optional new analogy phrase to check against usedAnalogies[] before speaking.',
          },
        },
      },
    }
  );

  return [{ functionDeclarations: declarations }];
}

/**
 * Creates a unified `< 50 ms` zero-MCP runtime dispatcher wiring all 3 connectors together.
 */
export function createMirvoRuntimeRouter({
  manifest = null,
  controller = null,
  sessionContext = null,
  getVisualParams = null,
  onVisualMutation,
  onToolExecuted,
} = {}) {
  const ctxStore = sessionContext || createSessionContext(manifest ? { manifest } : {});
  const visual = manifest
    ? createVisualConnector({
        manifest,
        controller,
        onVisualMutation,
      })
    : null;

  function resolveLiveVisualParams() {
    const fromExternal =
      typeof getVisualParams === 'function' ? getVisualParams() || {} : {};
    const fromManifestDefaults = {};
    if (manifest?.params) {
      for (const [pk, spec] of Object.entries(manifest.params)) {
        fromManifestDefaults[pk] = manifest.steps?.[0]?.params?.[pk] ?? spec.default;
      }
    }
    const fromLiveRuntime =
      controller && typeof controller.getLatestState === 'function'
        ? controller.getLatestState()?.params || {}
        : {};
    // `visual.getShadowState()` auto-syncs from live runtime after any 420ms host tween settles,
    // while preserving immediate optimistic updates during batched non-blocking tool calls!
    const fromAuthoritativeVisual = visual ? visual.getShadowState().params : {};

    return {
      ...fromManifestDefaults,
      ...fromExternal,
      ...fromLiveRuntime,
      ...fromAuthoritativeVisual,
    };
  }

  function executeToolCall(toolName, rawArgs = {}) {
    const t0 = nowMs();
    const args = rawArgs && typeof rawArgs === 'object' ? rawArgs : {};
    let response;

    switch (toolName) {
      case 'visual_goto':
        response = visual
          ? visual.visual_goto(args)
          : { ok: false, error: 'visual_bundle_not_mounted', executionMs: 0.05 };
        break;

      case 'visual_highlight':
        response = visual
          ? visual.visual_highlight(args)
          : { ok: false, error: 'visual_bundle_not_mounted', executionMs: 0.05 };
        break;

      case 'visual_set_params':
        response = visual
          ? visual.visual_set_params(args)
          : { ok: false, error: 'visual_bundle_not_mounted', executionMs: 0.05 };
        break;

      case 'visual_set_labels':
        if (!visual) {
          response = { ok: false, error: 'visual_bundle_not_mounted', executionMs: 0.05 };
        } else {
          response = visual.visual_set_labels(args);
          if (response.ok && response.updatedLabels) {
            for (const caption of Object.values(response.updatedLabels)) {
              ctxStore.recordAnalogyUsed(caption, 'visual_set_labels');
            }
          }
        }
        break;

      case 'lesson_find_step':
        response = visual
          ? visual.lesson_find_step(args)
          : { ok: false, error: 'visual_bundle_not_mounted', executionMs: 0.05 };
        break;

      case 'verify_calculation':
        response = verify_calculation({
          topicId:
            args.topicId ||
            (typeof args.expression === 'string' && args.expression.trim()
              ? 'expression'
              : manifest?.topicKey || 'ohm-law'),
          inputs: args.inputs || {},
          fallbackParams: resolveLiveVisualParams(),
          expression: args.expression,
          unit: args.unit,
          userAnswer: args.userAnswer,
          targetVariable: args.targetVariable,
          tolerance: args.tolerance,
        });
        break;

      case 'session_get_context':
        response = ctxStore.session_get_context(args);
        break;

      case 'recordAnalogyUsed':
      case 'session_record_analogy':
        response = ctxStore.recordAnalogyUsed(args.key || args.analogyKey || '', 'live-tool');
        break;

      default:
        response = {
          ok: false,
          error: 'unknown_tool',
          requestedTool: toolName,
          didYouMean: visual
            ? [
                'visual_goto',
                'visual_highlight',
                'visual_set_params',
                'visual_set_labels',
                'lesson_find_step',
                'verify_calculation',
                'session_get_context',
              ]
            : ['verify_calculation', 'session_get_context'],
          executionMs: Number((nowMs() - t0).toFixed(3)),
        };
        break;
    }

    const totalMs = Number(Math.max(0.01, nowMs() - t0).toFixed(3));
    ctxStore.recordToolCall(toolName, totalMs, response.ok);
    onToolExecuted?.({ toolName, args, response, totalMs });

    return {
      scheduling: 'WHEN_IDLE',
      response: {
        ...response,
        executionMs: response.executionMs ?? totalMs,
      },
    };
  }

  return {
    toolsSchema: buildNonBlockingLiveToolsSchema(manifest),
    executeToolCall,
    visual,
    sessionContext: ctxStore,
    verify_calculation,
  };
}
