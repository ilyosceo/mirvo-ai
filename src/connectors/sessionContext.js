/**
 * Connector 3: In-Memory Session Context Connector (`sessionContext.js`)
 * - Loads `manifest.json`, active `personaCluster` (e.g., `doctor`, `student`, `oshpaz`),
 *   and `usedAnalogies[]` ONCE when a lesson session starts.
 * - Serves zero-latency (< 0.2 ms) synchronous reads during Phase 2 Q&A and Phase 3 Recall
 *   so Mirvik NEVER repeats an already-used analogy.
 * - Persists session telemetry ONLY after the lesson/Q&A ends via async `flushSessionSummary()`
 *   (`localStorage` in POC, pluggable async `transport` ready for Supabase).
 */

export const SESSION_SUMMARY_STORAGE_KEY = 'mirvo_session_summaries_v1';
const MAX_STORED_SUMMARIES = 40;

function nowMs() {
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now();
}

function roundMs(delta) {
  return Number(Math.max(0.005, delta).toFixed(3));
}

function normalizeAnalogyKey(rawKey) {
  return String(rawKey || '')
    .trim()
    .toLowerCase()
    .replace(/[‘’ʻʼ`']/g, '')
    .replace(/\s+/g, ' ')
    .slice(0, 96);
}

/**
 * Creates an in-memory session context store for a single lesson + Q&A lifecycle.
 */
export function createSessionContext(initialConfig = {}) {
  let state = null;
  let dirtySinceLastFlush = false;
  let flushCount = 0;

  function initSession({
    sessionId,
    manifest,
    personaCluster = 'student',
    personaLabelUz = '',
    analogySummaryUz = '',
    initialLabels = {},
    playedBeats = [],
    initialUsedAnalogies = [],
  } = {}) {
    const t0 = nowMs();
    const analogyMap = new Map();

    const addInternal = (rawKey, source = 'phase1') => {
      const display = String(rawKey || '').trim();
      const norm = normalizeAnalogyKey(display);
      if (!norm || norm.length < 2) return false;
      if (analogyMap.has(norm)) return false;
      analogyMap.set(norm, {
        key: norm,
        textUz: display.slice(0, 140),
        source,
        recordedAt: Date.now(),
      });
      return true;
    };

    if (analogySummaryUz) {
      addInternal(analogySummaryUz, 'persona-summary');
    }
    for (const val of Object.values(initialLabels || {})) {
      if (typeof val === 'string' && val.trim()) {
        addInternal(val, 'initial-slot');
      }
    }
    for (const item of initialUsedAnalogies || []) {
      addInternal(item, 'seed');
    }

    state = {
      sessionId:
        sessionId || `mrv-sess-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      startedAt: Date.now(),
      endedAt: null,
      manifest,
      bundleId: manifest?.bundleId || 'live-sandbox',
      topicKey: manifest?.topicKey || 'custom-topic',
      titleUz: manifest?.titleUz || 'Interaktiv dars',
      personaCluster: String(personaCluster || 'student'),
      personaLabelUz: String(personaLabelUz || personaCluster || 'O‘quvchi'),
      analogySummaryUz: String(analogySummaryUz || ''),
      playedStepIds: Array.isArray(playedBeats)
        ? playedBeats.map((b) => b.stepId).filter(Boolean)
        : [],
      analogyMap,
      toolEvents: [],
    };

    dirtySinceLastFlush = true;
    flushCount = 0;

    return {
      ok: true,
      sessionId: state.sessionId,
      personaCluster: state.personaCluster,
      usedAnalogiesCount: state.analogyMap.size,
      executionMs: roundMs(nowMs() - t0),
    };
  }

  if (initialConfig && (initialConfig.manifest || initialConfig.personaCluster)) {
    initSession(initialConfig);
  }

  /**
   * Synchronous `< 0.1 ms` recorder when Mirvik introduces a new metaphor in Phase 2/3.
   */
  function recordAnalogyUsed(keyOrPhrase, source = 'live-qa') {
    const t0 = nowMs();
    if (!state) {
      initSession({});
    }
    const display = String(keyOrPhrase || '').trim();
    const norm = normalizeAnalogyKey(display);
    if (!norm) {
      return {
        ok: false,
        error: 'empty_analogy_key',
        alreadyUsed: false,
        usedAnalogies: getUsedAnalogies(),
        executionMs: roundMs(nowMs() - t0),
      };
    }

    const alreadyUsed = state.analogyMap.has(norm);
    if (!alreadyUsed) {
      state.analogyMap.set(norm, {
        key: norm,
        textUz: display.slice(0, 140),
        source,
        recordedAt: Date.now(),
      });
      dirtySinceLastFlush = true;
    }

    return {
      ok: true,
      alreadyUsed,
      recordedKey: norm,
      usedAnalogies: getUsedAnalogies(),
      executionMs: roundMs(nowMs() - t0),
    };
  }

  function hasAnalogyBeenUsed(keyOrPhrase) {
    if (!state) return false;
    const norm = normalizeAnalogyKey(keyOrPhrase);
    if (!norm) return false;
    if (state.analogyMap.has(norm)) return true;
    for (const existingKey of state.analogyMap.keys()) {
      if (norm.length >= 6 && (existingKey.includes(norm) || norm.includes(existingKey))) {
        return true;
      }
    }
    return false;
  }

  function getUsedAnalogies() {
    if (!state) return [];
    return Array.from(state.analogyMap.values()).map((entry) => entry.textUz);
  }

  function recordToolCall(toolName, executionMs, ok = true) {
    if (!state) return;
    state.toolEvents.push({
      toolName,
      executionMs: roundMs(executionMs),
      ok: Boolean(ok),
      at: Date.now(),
    });
    if (state.toolEvents.length > 120) {
      state.toolEvents.shift();
    }
    dirtySinceLastFlush = true;
  }

  /**
   * Instant `< 0.1 ms` synchronous context read for Phase 2 Q&A and Phase 3 Recall.
   */
  function getSessionSnapshot() {
    const t0 = nowMs();
    if (!state) {
      return {
        ok: false,
        initialized: false,
        personaCluster: 'student',
        usedAnalogies: [],
        executionMs: roundMs(nowMs() - t0),
      };
    }

    return {
      ok: true,
      initialized: true,
      sessionId: state.sessionId,
      bundleId: state.bundleId,
      topicKey: state.topicKey,
      titleUz: state.titleUz,
      personaCluster: state.personaCluster,
      personaLabelUz: state.personaLabelUz,
      analogySummaryUz: state.analogySummaryUz,
      usedAnalogies: getUsedAnalogies(),
      playedStepIds: [...state.playedStepIds],
      toolCallCount: state.toolEvents.length,
      executionMs: roundMs(nowMs() - t0),
    };
  }

  /**
   * Non-blocking Gemini Live tool wrapper (`session_get_context`)
   */
  function session_get_context(rawArgs = {}) {
    const snap = getSessionSnapshot();
    if (rawArgs && typeof rawArgs.candidateAnalogy === 'string' && rawArgs.candidateAnalogy.trim()) {
      return {
        ...snap,
        candidateAnalogy: rawArgs.candidateAnalogy.trim(),
        candidateAlreadyUsed: hasAnalogyBeenUsed(rawArgs.candidateAnalogy),
      };
    }
    return snap;
  }

  /**
   * Async post-lesson persistence hook (`flushSessionSummary`) — runs ONLY after lesson/Q&A ends!
   * Writes to `localStorage` for POC (`mirvo_session_summaries_v1`) and optionally invokes an async
   * `transport(summary)` callback (ready for Supabase `lesson_sessions` insert later).
   */
  async function flushSessionSummary({ reason = 'session_end', transport } = {}) {
    if (!state) {
      return { ok: false, flushed: false, reason: 'no_active_session' };
    }
    if (!dirtySinceLastFlush && flushCount > 0) {
      return { ok: true, flushed: false, skippedDuplicate: true, sessionId: state.sessionId };
    }

    state.endedAt = Date.now();
    const summaryRecord = {
      sessionId: state.sessionId,
      bundleId: state.bundleId,
      topicKey: state.topicKey,
      titleUz: state.titleUz,
      personaCluster: state.personaCluster,
      personaLabelUz: state.personaLabelUz,
      usedAnalogies: getUsedAnalogies(),
      toolCallCount: state.toolEvents.length,
      avgToolLatencyMs:
        state.toolEvents.length > 0
          ? Number(
              (
                state.toolEvents.reduce((acc, ev) => acc + ev.executionMs, 0) /
                state.toolEvents.length
              ).toFixed(3)
            )
          : 0,
      durationSec: Number(((state.endedAt - state.startedAt) / 1000).toFixed(1)),
      reason,
      startedAtIso: new Date(state.startedAt).toISOString(),
      endedAtIso: new Date(state.endedAt).toISOString(),
    };

    let storedLocally = false;
    if (typeof window !== 'undefined' && window.localStorage) {
      try {
        const rawExisting = window.localStorage.getItem(SESSION_SUMMARY_STORAGE_KEY);
        const parsed = rawExisting ? JSON.parse(rawExisting) : [];
        const list = Array.isArray(parsed)
          ? parsed.filter((item) => item && item.sessionId !== summaryRecord.sessionId)
          : [];
        list.push(summaryRecord);
        const trimmed = list.slice(-MAX_STORED_SUMMARIES);
        window.localStorage.setItem(SESSION_SUMMARY_STORAGE_KEY, JSON.stringify(trimmed));
        storedLocally = true;
      } catch {
        storedLocally = false;
      }
    }

    let remoteResult = null;
    if (typeof transport === 'function') {
      remoteResult = await transport(summaryRecord);
    }

    dirtySinceLastFlush = false;
    flushCount += 1;

    return {
      ok: true,
      flushed: true,
      storedLocally,
      remoteResult,
      summary: summaryRecord,
    };
  }

  return {
    initSession,
    getSessionSnapshot,
    getUsedAnalogies,
    hasAnalogyBeenUsed,
    recordAnalogyUsed,
    recordToolCall,
    session_get_context,
    flushSessionSummary,
  };
}
