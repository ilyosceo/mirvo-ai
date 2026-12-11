/**
 * Unified Mirvo Zero-MCP Non-Blocking Runtime Connectors Hub (`src/connectors/index.js`)
 * - Combines `visualConnector`, `mathEvaluator`, and `sessionContext` under a single `< 5 ms`
 *   synchronous / non-blocking Gemini Live tool router.
 * - Supports manifest-agnostic upfront `NON_BLOCKING` declarations at `t = 0` (`LIVE_BRIDGE`)
 *   and zero-reconnect late binding via `attachVisualTarget(manifest, controller)` when
 *   `[SIMULATION_READY]` arrives (`LIVE_SIM`).
 * - Pre-mount guard: if any `visual_*` tool is called before the iframe is ready, immediately
 *   returns `{ ok: false, error: "not_ready_yet" }` with `scheduling: "SILENT"` and zero crash.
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
 * Builds the topic-agnostic, non-blocking Gemini Live `tools` declaration array.
 * Pass `includeGenericVisualTools: true` during `LIVE_BRIDGE` so the visual tools are declared
 * upfront at `t = 0` with ZERO hardcoded topic enums and ZERO WebSocket reconnect when
 * `manifest.json` arrives later!
 */
export function buildNonBlockingLiveToolsSchema(manifest = null, opts = {}) {
  const declarations = [];
  const hasManifest = Boolean(manifest && Array.isArray(manifest.steps));
  const includeVisualTools = hasManifest || Boolean(opts && opts.includeGenericVisualTools);

  if (includeVisualTools) {
    const stepIds = hasManifest ? manifest.steps.map((s) => s.id) : [];
    const elementIds = hasManifest ? Object.keys(manifest.elements || {}) : [];
    const safeSlotKeys = hasManifest
      ? Object.entries(manifest.slots || {})
          .filter(([, spec]) => Boolean(spec && spec.analogySafe))
          .map(([k]) => k)
      : [];

    const paramProperties = {};
    if (hasManifest) {
      for (const [pk, spec] of Object.entries(manifest.params || {})) {
        paramProperties[pk] = {
          type: 'NUMBER',
          description: `${spec.labelUz} (${spec.min}..${spec.max} ${spec.unit})`,
        };
      }
    }

    const labelProperties = {};
    if (hasManifest) {
      for (const sk of safeSlotKeys) {
        const sp = manifest.slots[sk];
        labelProperties[sk] = {
          type: 'STRING',
          description: `Plain-text analogy caption for ${sk} (max ${sp.maxLen || 28} chars, no HTML).`,
        };
      }
    }

    declarations.push(
      {
        name: 'visual_goto',
        behavior: 'NON_BLOCKING',
        description:
          'Jump the mounted interactive simulation to a checkpoint stepId (ONLY call AFTER receiving [SIMULATION_READY]).',
        parameters: {
          type: 'OBJECT',
          properties: {
            stepId: {
              type: 'STRING',
              description: hasManifest
                ? `Target checkpoint stepId. Valid IDs: ${stepIds.join(', ')}.`
                : 'Target checkpoint stepId from the [SIMULATION_READY] manifest.',
            },
            mode: {
              type: 'STRING',
              enum: ['view', 'interact'],
              description: 'Visual interaction mode (keep "view" during Mirvik-driven presentation).',
            },
          },
          required: ['stepId'],
        },
      },
      {
        name: 'visual_highlight',
        behavior: 'NON_BLOCKING',
        description:
          'Spotlight 1 to 3 visual elements by data-m-id while explaining (ONLY call AFTER receiving [SIMULATION_READY]).',
        parameters: {
          type: 'OBJECT',
          properties: {
            ids: {
              type: 'ARRAY',
              items: { type: 'STRING' },
              description: hasManifest
                ? `Element IDs to highlight. Valid IDs: ${elementIds.join(', ')}.`
                : 'Element IDs from the [SIMULATION_READY] manifest elements map.',
            },
            style: {
              type: 'STRING',
              enum: ['pulse', 'ring', 'dim-others'],
              description: 'Highlight style ("pulse", "ring", or "dim-others").',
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
          'Smoothly animate numeric simulation parameters on the mounted visual (ONLY call AFTER receiving [SIMULATION_READY]).',
        parameters: {
          type: 'OBJECT',
          properties: {
            params: {
              type: 'OBJECT',
              ...(Object.keys(paramProperties).length > 0 ? { properties: paramProperties } : {}),
              description: 'Map of manifest parameter keys to numeric values.',
            },
          },
          required: ['params'],
        },
      },
      {
        name: 'visual_set_labels',
        behavior: 'NON_BLOCKING',
        description:
          'Update allowlisted analogySafe plain-text caption slots on the mounted visual (ONLY call AFTER receiving [SIMULATION_READY]).',
        parameters: {
          type: 'OBJECT',
          properties: {
            labels: {
              type: 'OBJECT',
              ...(Object.keys(labelProperties).length > 0 ? { properties: labelProperties } : {}),
              description: hasManifest
                ? `Allowlisted analogySafe slot keys (${safeSlotKeys.join(', ')}) mapped to short plain-text captions.`
                : 'Map of allowlisted analogySafe slot keys from the [SIMULATION_READY] manifest to short plain-text captions.',
            },
          },
          required: ['labels'],
        },
      }
    );

    if (hasManifest) {
      declarations.push({
        name: 'lesson_find_step',
        behavior: 'NON_BLOCKING',
        description:
          'Fast local search over the loaded lesson manifest by concept keywords to find the best checkpoint stepId.',
        parameters: {
          type: 'OBJECT',
          properties: {
            query: {
              type: 'STRING',
              description: 'Concept or question keywords.',
            },
          },
          required: ['query'],
        },
      });
    }
  }

  if (!opts || opts.includeUtilityTools !== false) {
    declarations.push(
      {
        name: 'verify_calculation',
        behavior: 'NON_BLOCKING',
        description:
          'Deterministic local math/physics calculator and student answer verifier (±0.01 tolerance). NEVER check student math in your head — always call verify_calculation first, then respond using its exactResult and hintForMirvik.',
        parameters: {
          type: 'OBJECT',
          properties: {
            topicId: {
              type: 'STRING',
              description: 'Topic key or "expression" for arbitrary formulas.',
            },
            inputs: {
              type: 'OBJECT',
              description: 'Optional numeric variables; omitted fields fall back to active visual params.',
            },
            expression: {
              type: 'STRING',
              description: 'Optional formula string when topicId="expression" (evaluated safely without eval).',
            },
            userAnswer: {
              type: 'STRING',
              description: 'Optional student answer to verify.',
            },
            targetVariable: {
              type: 'STRING',
              description: 'Optional variable to solve for.',
            },
            unit: {
              type: 'STRING',
              description: 'Optional expected base unit.',
            },
          },
        },
      },
      {
        name: 'session_get_context',
        behavior: 'NON_BLOCKING',
        description:
          'Instant in-memory read of active personaCluster and usedAnalogies[] so you never repeat an already-used metaphor.',
        parameters: {
          type: 'OBJECT',
          properties: {
            candidateAnalogy: {
              type: 'STRING',
              description: 'Optional new analogy phrase to check against usedAnalogies[].',
            },
          },
        },
      }
    );
  }

  return [{ functionDeclarations: declarations }];
}

/**
 * Creates a unified `< 50 ms` zero-MCP runtime dispatcher wiring all 3 connectors together.
 * Supports late visual attachment via `attachVisualTarget(manifest, controller)` once the
 * hidden iframe emits `{ v: 1, type: "ready" }`.
 */
export function createMirvoRuntimeRouter({
  manifest = null,
  controller = null,
  sessionContext = null,
  getVisualParams = null,
  includeGenericVisualTools = false,
  includeUtilityTools = true,
  onVisualMutation,
  onToolExecuted,
} = {}) {
  const ctxStore = sessionContext || createSessionContext(manifest ? { manifest } : {});
  let activeManifest = manifest;
  let activeController = controller;
  let visual = manifest
    ? createVisualConnector({
        manifest,
        controller,
        onVisualMutation,
      })
    : null;

  function attachVisualTarget(nextManifest, nextController) {
    activeManifest = nextManifest;
    activeController = nextController;
    visual = nextManifest
      ? createVisualConnector({
          manifest: nextManifest,
          controller: nextController,
          onVisualMutation,
        })
      : null;
  }

  function detachVisualTarget() {
    activeManifest = null;
    activeController = null;
    visual = null;
  }

  function resolveLiveVisualParams() {
    const fromExternal =
      typeof getVisualParams === 'function' ? getVisualParams() || {} : {};
    const fromManifestDefaults = {};
    if (activeManifest?.params) {
      for (const [pk, spec] of Object.entries(activeManifest.params)) {
        fromManifestDefaults[pk] = activeManifest.steps?.[0]?.params?.[pk] ?? spec.default;
      }
    }
    const fromLiveRuntime =
      activeController && typeof activeController.getLatestState === 'function'
        ? activeController.getLatestState()?.params || {}
        : {};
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
    const isVisualTool = toolName.startsWith('visual_') || toolName === 'lesson_find_step';

    // Safety Guard #1: Pre-mount tool guard — never crash or disrupt speech if visual_* arrives early!
    if (isVisualTool && !visual) {
      const earlyRes = {
        ok: false,
        error: 'not_ready_yet',
        executionMs: Number(Math.max(0.01, nowMs() - t0).toFixed(3)),
      };
      ctxStore.recordToolCall(toolName, earlyRes.executionMs, false);
      onToolExecuted?.({ toolName, args, response: earlyRes, totalMs: earlyRes.executionMs });
      return {
        scheduling: 'SILENT',
        response: earlyRes,
      };
    }

    let response;

    switch (toolName) {
      case 'visual_goto':
        response = visual.visual_goto(args);
        break;

      case 'visual_highlight':
        response = visual.visual_highlight(args);
        break;

      case 'visual_set_params':
        response = visual.visual_set_params(args);
        break;

      case 'visual_set_labels':
        response = visual.visual_set_labels(args);
        if (response.ok && response.updatedLabels) {
          for (const caption of Object.values(response.updatedLabels)) {
            ctxStore.recordAnalogyUsed(caption, 'visual_set_labels');
          }
        }
        break;

      case 'lesson_find_step':
        response = visual.lesson_find_step(args);
        break;

      case 'verify_calculation':
        response = verify_calculation({
          topicId:
            args.topicId ||
            (typeof args.expression === 'string' && args.expression.trim()
              ? 'expression'
              : activeManifest?.topicKey || 'expression'),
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
    toolsSchema: buildNonBlockingLiveToolsSchema(manifest, {
      includeGenericVisualTools,
      includeUtilityTools,
    }),
    executeToolCall,
    attachVisualTarget,
    detachVisualTarget,
    isVisualReady: () => Boolean(visual),
    get visual() {
      return visual;
    },
    sessionContext: ctxStore,
    verify_calculation,
  };
}
