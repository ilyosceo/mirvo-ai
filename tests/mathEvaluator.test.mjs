import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  createMirvoRuntimeRouter,
  verify_calculation,
} from '../src/connectors/index.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const manifest = JSON.parse(
  fs.readFileSync(path.join(__dirname, '../public/poc/ohm-law/manifest.json'), 'utf8')
);

// Warm JIT once before strict < 5 ms per-call timing assertions
verify_calculation({ topicId: 'ohm-law', inputs: { U: 12, R: 4 }, userAnswer: 3 });

function callUnder5Ms(fn, label) {
  const t0 = performance.now();
  const res = fn();
  const elapsedMs = performance.now() - t0;
  assert.ok(
    elapsedMs < 5,
    `${label} took ${elapsedMs.toFixed(3)} ms (exceeded < 5 ms budget)`
  );
  return { res, elapsedMs };
}

test('1. exact match (ohm-law I = U / R) in < 5 ms', () => {
  const { res } = callUnder5Ms(
    () =>
      verify_calculation({
        topicId: 'ohm-law',
        inputs: { U: 12, R: 8 },
        userAnswer: 1.5,
      }),
    'exact match'
  );
  assert.equal(res.ok, true);
  assert.equal(res.exactResult, 1.5);
  assert.equal(res.unit, 'A');
  assert.equal(res.isCorrect, true);
  assert.equal(res.mistakeType, null);
  assert.ok(res.hintForMirvik.length > 0);
});

test('2. comma decimal ("1,5") in < 5 ms', () => {
  const { res } = callUnder5Ms(
    () =>
      verify_calculation({
        topicId: 'ohm-law',
        inputs: { U: 12, R: 8 },
        userAnswer: '1,5',
      }),
    'comma decimal'
  );
  assert.equal(res.ok, true);
  assert.equal(res.exactResult, 1.5);
  assert.equal(res.isCorrect, true);
  assert.equal(res.explanationData.parsedUserAnswer, 1.5);
});

test('3. fraction ("3/2") in < 5 ms', () => {
  const { res } = callUnder5Ms(
    () =>
      verify_calculation({
        topicId: 'ohm-law',
        inputs: { U: 12, R: 8 },
        userAnswer: '3/2',
      }),
    'fraction 3/2'
  );
  assert.equal(res.ok, true);
  assert.equal(res.exactResult, 1.5);
  assert.equal(res.isCorrect, true);
  assert.equal(res.explanationData.parsedUserAnswer, 1.5);
});

test('4. unit conversion ("1500 mA" -> 1.5 A) in < 5 ms', () => {
  const { res } = callUnder5Ms(
    () =>
      verify_calculation({
        topicId: 'ohm-law',
        inputs: { U: 12, R: 8 },
        userAnswer: '1500 mA',
      }),
    'unit conversion 1500 mA'
  );
  assert.equal(res.ok, true);
  assert.equal(res.exactResult, 1.5);
  assert.equal(res.unit, 'A');
  assert.equal(res.isCorrect, true);
  assert.equal(res.explanationData.detectedUnit, 'mA');
  assert.equal(res.explanationData.parsedUserAnswer, 1.5);
});

test('5. detects multiplied_instead_of_divided (U=12, R=8 -> user says 96) in < 5 ms', () => {
  const { res } = callUnder5Ms(
    () =>
      verify_calculation({
        topicId: 'ohm-law',
        inputs: { U: 12, R: 8 },
        userAnswer: '96',
      }),
    'multiplied_instead_of_divided'
  );
  assert.equal(res.ok, true);
  assert.equal(res.exactResult, 1.5);
  assert.equal(res.isCorrect, false);
  assert.equal(res.mistakeType, 'multiplied_instead_of_divided');
  assert.match(res.hintForMirvik, /ko‘paytirib|bo‘lish/i);
});

test('6. detects used_g_10_approx in free-fall (t=2s -> user says 20 instead of 19.62) in < 5 ms', () => {
  const { res } = callUnder5Ms(
    () =>
      verify_calculation({
        topicId: 'free-fall',
        inputs: { t: 2 },
        userAnswer: '20',
      }),
    'used_g_10_approx height'
  );
  assert.equal(res.ok, true);
  assert.equal(res.exactResult, 19.62);
  assert.equal(res.unit, 'm');
  assert.equal(res.isCorrect, false);
  assert.equal(res.mistakeType, 'used_g_10_approx');
  assert.match(res.hintForMirvik, /9\.81/);
});

test('7. safe expression evaluator without eval (computes formula & blocks injection) in < 5 ms', () => {
  const { res: validRes } = callUnder5Ms(
    () =>
      verify_calculation({
        topicId: 'expression',
        expression: '(U^2) / R + sqrt(16)',
        inputs: { U: 12, R: 4 },
        userAnswer: '40',
      }),
    'safe expression valid'
  );
  assert.equal(validRes.ok, true);
  assert.equal(validRes.exactResult, 40);
  assert.equal(validRes.isCorrect, true);

  const { res: blockedRes } = callUnder5Ms(
    () =>
      verify_calculation({
        topicId: 'expression',
        expression: 'process.exit(1)',
        inputs: {},
      }),
    'safe expression injection block'
  );
  assert.equal(blockedRes.ok, false);
  assert.equal(blockedRes.error, 'invalid_expression');
});

test('8. automatic fallback to live MirvoRuntime params when model omits inputs in < 5 ms', () => {
  const mockController = {
    getLatestState: () => ({
      stepId: 's5-double-r',
      mode: 'interact',
      params: { U: 18, R: 12 },
      derived: { I: 1.5, P: 27 },
      labels: {},
    }),
    goto: () => Promise.resolve(),
    highlight: () => Promise.resolve(),
    setParams: () => Promise.resolve(),
    setLabels: () => Promise.resolve(),
    setMode: () => Promise.resolve(),
  };

  const router = createMirvoRuntimeRouter({
    manifest,
    controller: mockController,
  });

  // Model omits BOTH U and R -> pulls { U: 18, R: 12 } from MirvoRuntime -> 18/12 = 1.5 A == "1500 mA"
  const { res: fullFallback } = callUnder5Ms(
    () =>
      router.executeToolCall('verify_calculation', {
        topicId: 'ohm-law',
        userAnswer: '1500 mA',
      }),
    'router full fallback'
  );
  assert.equal(fullFallback.scheduling, 'WHEN_IDLE');
  assert.equal(fullFallback.response.ok, true);
  assert.equal(fullFallback.response.exactResult, 1.5);
  assert.equal(fullFallback.response.isCorrect, true);
  assert.deepEqual(fullFallback.response.usedFallbackParams, { U: 18, R: 12 });

  // Model supplies only R: 6, omits U -> pulls U: 18 from MirvoRuntime -> 18/6 = 3 A
  const { res: partialFallback } = callUnder5Ms(
    () =>
      router.executeToolCall('verify_calculation', {
        topicId: 'ohm-law',
        inputs: { R: 6 },
        userAnswer: '3',
      }),
    'router partial fallback'
  );
  assert.equal(partialFallback.response.exactResult, 3);
  assert.equal(partialFallback.response.isCorrect, true);
  assert.deepEqual(partialFallback.response.usedFallbackParams, { U: 18 });
});
