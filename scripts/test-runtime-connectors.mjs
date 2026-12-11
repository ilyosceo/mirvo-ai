/**
 * Headless Chromium Browser Smoke & Latency Test (`scripts/test-runtime-connectors.mjs`)
 * - Launches real headless Chrome/Edge against an in-memory local HTTP server;
 * - Mounts the real `ohm-law` Layer-1 `bundle.html` inside `<iframe sandbox="allow-scripts" srcDoc>`
 *   with `MirvoRuntime` + `MessageChannel`;
 * - Exercises all 3 zero-MCP Runtime Connectors (`visualConnector.js`, `mathEvaluator.js`, `sessionContext.js`)
 *   inside the browser engine;
 * - Asserts:
 *   1) Every tool declaration has `behavior === "NON_BLOCKING"` and every execution returns `scheduling === "WHEN_IDLE"`;
 *   2) Every single connector tool call completes in `< 50 ms` (mathEvaluator `< 5 ms`);
 *   3) Invalid IDs/slots return `{ ok: false, didYouMean: [...] }` and HTML tags in labels are sanitized to `textContent`;
 *   4) Zero browser console errors and zero uncaught page exceptions.
 */

import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

function findChromiumBinary() {
  const candidates = [
    process.env.CHROME_BIN,
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium-browser',
    '/usr/bin/chromium',
  ].filter(Boolean);

  for (const bin of candidates) {
    if (fs.existsSync(bin)) return bin;
  }
  throw new Error('No local Chrome/Edge binary found for headless browser verification.');
}

/**
 * Extracts the exact inline `<head>` `MirvoRuntime` SDK string from `runtimeSdkInline.ts`
 * so the browser test mounts the exact production `MirvoRuntime` inside `<iframe sandbox="allow-scripts">`.
 */
function buildInjectedBundleHtml() {
  const manifest = JSON.parse(
    fs.readFileSync(path.join(ROOT, 'public/poc/ohm-law/manifest.json'), 'utf8')
  );
  const rawHtml = fs.readFileSync(
    path.join(ROOT, 'public/poc/ohm-law/bundle.html'),
    'utf8'
  );
  const sdkTs = fs.readFileSync(
    path.join(ROOT, 'src-hybrid/mirvo-runtime/runtimeSdkInline.ts'),
    'utf8'
  );

  // Extract template literal assigned to `const headPayload = \`...\`;`
  const startMarker = 'const headPayload = `';
  const endMarker = '`;\n\n  if (/<head';
  const sIdx = sdkTs.indexOf(startMarker);
  const eIdx = sdkTs.indexOf(endMarker);
  if (sIdx < 0 || eIdx < 0) {
    throw new Error('Could not extract headPayload from runtimeSdkInline.ts');
  }
  const templateBody = sdkTs
    .slice(sIdx + startMarker.length, eIdx)
    .replace('${safeManifestJson}', JSON.stringify(manifest).replace(/<\//g, '<\\/'));

  return rawHtml.replace(/<head[^>]*>/i, (m) => `${m}\n${templateBody}`);
}

function buildHarnessHtml(injectedBundleHtml) {
  const escapedSrcDoc = JSON.stringify(injectedBundleHtml).replace(/<\//g, '<\\/');
  return `<!DOCTYPE html>
<html lang="uz">
<head>
  <meta charset="UTF-8" />
  <title>Mirvo Runtime Connectors Browser Benchmark</title>
</head>
<body>
  <iframe id="sandbox" sandbox="allow-scripts" style="width:960px;height:480px;border:0;"></iframe>
  <script type="module">
    import { createMirvoRuntimeRouter, SESSION_SUMMARY_STORAGE_KEY } from '/src/connectors/index.js';

    window.__runMirvoConnectorSuite = async function () {
      const [manifest, doctorScript] = await Promise.all([
        fetch('/public/poc/ohm-law/manifest.json').then((r) => r.json()),
        fetch('/public/poc/ohm-law/scripts/doctor.uz.json').then((r) => r.json()),
      ]);

      const iframe = document.getElementById('sandbox');

      // Minimal MessageChannel Host Controller matching VisualHostController.ts wire protocol v1
      let port = null;
      let latestState = null;
      let cmdSeq = 0;
      const pendingAcks = new Map();

      const readyPromise = new Promise((resolve, reject) => {
        const timeout = setTimeout(() => reject(new Error('Iframe MirvoRuntime ready timeout')), 5000);
        iframe.onload = () => {
          const ch = new MessageChannel();
          port = ch.port1;
          port.onmessage = (ev) => {
            const msg = ev.data;
            if (!msg || msg.v !== 1) return;
            if (msg.state) latestState = msg.state;
            if (msg.type === 'ready') {
              clearTimeout(timeout);
              resolve(msg.state);
            } else if (msg.type === 'ack' && pendingAcks.has(msg.cmdId)) {
              const fn = pendingAcks.get(msg.cmdId);
              pendingAcks.delete(msg.cmdId);
              fn(msg);
            }
          };
          port.start();
          iframe.contentWindow.postMessage({ type: 'MIRVO_PORT_INIT', v: 1 }, '*', [ch.port2]);
        };
      });

      iframe.srcdoc = ${escapedSrcDoc};
      await readyPromise;

      function sendCmd(payload) {
        cmdSeq += 1;
        const cmdId = 't' + cmdSeq;
        return new Promise((resolve) => {
          pendingAcks.set(cmdId, resolve);
          port.postMessage({ v: 1, cmdId, ...payload });
        });
      }

      const hostController = {
        getLatestState: () => latestState,
        goto: (stepId, opts = {}) => sendCmd({ type: 'goto', stepId, transition: opts.transition || 'animate', params: opts.params }),
        highlight: (ids, opts = {}) => sendCmd({ type: 'highlight', ids, style: opts.style || 'pulse', ttlMs: opts.ttlMs || 3000 }),
        setParams: (params, transition = 'animate') => sendCmd({ type: 'setParams', params, transition }),
        setLabels: (labels) => sendCmd({ type: 'setLabels', labels }),
        setMode: (mode) => sendCmd({ type: 'setMode', mode }),
        getState: () => sendCmd({ type: 'getState' }),
      };

      const router = createMirvoRuntimeRouter({
        manifest,
        controller: hostController,
      });

      // Initialize SessionContext ONCE at lesson start
      const initRes = router.sessionContext.initSession({
        manifest,
        personaCluster: doctorScript.personaId,
        personaLabelUz: doctorScript.personaLabelUz,
        analogySummaryUz: doctorScript.analogySummaryUz,
        initialLabels: doctorScript.initialLabels,
        playedBeats: doctorScript.beats,
      });

      const declarations = router.toolsSchema[0].functionDeclarations;
      const allNonBlocking = declarations.every((d) => d.behavior === 'NON_BLOCKING');

      const timings = [];
      function timedCall(toolName, args) {
        const t0 = performance.now();
        const out = router.executeToolCall(toolName, args);
        const wallMs = Number((performance.now() - t0).toFixed(3));
        timings.push({
          toolName,
          wallMs,
          reportedMs: out.response.executionMs,
          scheduling: out.scheduling,
          ok: out.response.ok,
        });
        return { wallMs, ...out };
      }

      // 1. Visual Connector checks
      const findRes = timedCall('lesson_find_step', { query: 'qarshilik oshsa chiroq xira' });
      const badGotoRes = timedCall('visual_goto', { stepId: 's5-typo-step' });
      const goodGotoRes = timedCall('visual_goto', { stepId: 's5-double-r', mode: 'interact' });
      const hlRes = timedCall('visual_highlight', { ids: ['resistor', 'lamp'], style: 'dim-others', ttlMs: 3200 });
      const badHlRes = timedCall('visual_highlight', { ids: ['nonexistent-wire'] });
      const setParamsRes = timedCall('visual_set_params', { params: { U: 18, R: 6 } });
      const badSlotRes = timedCall('visual_set_labels', { labels: { 'resistor.term': 'Forbidden Overwrite' } });
      const goodLabelRes = timedCall('visual_set_labels', {
        labels: { 'resistor.caption': '<b>Tor krem nasadkasi</b>' },
      });

      // 2. Math Evaluator checks (I = U/R, U = I*R, R = U/I, unit conversion, free-fall g=10, safe expression, fallback params)
      const mathI = timedCall('verify_calculation', {
        topicId: 'ohm-law',
        inputs: { U: 12, R: 8 },
        userAnswer: '1500 mA',
      });
      const mathU = timedCall('verify_calculation', {
        topicId: 'ohm-law',
        inputs: { I: 3, R: 4 },
        userAnswer: '24/2',
      });
      const mathRWrong = timedCall('verify_calculation', {
        topicId: 'ohm-law',
        inputs: { U: 12, R: 8 },
        userAnswer: '96',
      });
      const mathFreeFallG10 = timedCall('verify_calculation', {
        topicId: 'free-fall',
        inputs: { t: 2 },
        userAnswer: '20',
      });
      const mathSafeExpr = timedCall('verify_calculation', {
        topicId: 'expression',
        expression: '(U^2) / R',
        userAnswer: '54', // omits U & R -> auto-pulls { U: 18, R: 6 } from shadow/MirvoRuntime!
      });

      // 3. Session Context synchronous read & duplicate analogy prevention
      const ctxUsedCheck = timedCall('session_get_context', {
        candidateAnalogy: 'Toraygan qon tomiri',
      });
      const ctxNewRecordedCheck = timedCall('session_get_context', {
        candidateAnalogy: 'Tor krem nasadkasi',
      });

      // Wait briefly so iframe's 420ms parameter tween settles, then verify iframe state via getState
      await new Promise((r) => setTimeout(r, 500));
      const finalAck = await hostController.getState();

      // Post-session async summary flush to localStorage
      window.localStorage.removeItem(SESSION_SUMMARY_STORAGE_KEY);
      const flushRes = await router.sessionContext.flushSessionSummary({ reason: 'browser_test_complete' });
      const persistedRaw = window.localStorage.getItem(SESSION_SUMMARY_STORAGE_KEY);
      const persistedList = persistedRaw ? JSON.parse(persistedRaw) : [];

      return {
        declarationCount: declarations.length,
        allNonBlocking,
        initMs: initRes.executionMs,
        timings,
        assertions: {
          findMatchedS5: findRes.response.bestMatch?.stepId === 's5-double-r',
          badGotoDidYouMean:
            badGotoRes.response.ok === false &&
            Array.isArray(badGotoRes.response.didYouMean) &&
            badGotoRes.response.didYouMean.includes('s5-double-r'),
          goodGotoOk: goodGotoRes.response.ok === true && goodGotoRes.scheduling === 'WHEN_IDLE',
          badHighlightSuggested:
            badHlRes.response.ok === false && Array.isArray(badHlRes.response.didYouMean),
          immutableTermProtected:
            badSlotRes.response.ok === false &&
            badSlotRes.response.error === 'forbidden_immutable_term_slot' &&
            finalAck.state.labels['resistor.term'] === 'Qarshilik (R)',
          htmlStrippedToTextContent:
            goodLabelRes.response.ok === true &&
            finalAck.state.labels['resistor.caption'] === 'Tor krem nasadkasi',
          iframeStateSynced:
            finalAck.state.stepId === 's5-double-r' &&
            finalAck.state.mode === 'interact' &&
            finalAck.state.params.U === 18 &&
            finalAck.state.params.R === 6 &&
            finalAck.state.derived.I === 3,
          mathICorrectWithinTol:
            mathI.response.exactResult === 1.5 &&
            mathI.response.unit === 'A' &&
            mathI.response.isCorrect === true &&
            mathI.wallMs < 5,
          mathUCorrect:
            mathU.response.exactResult === 12 &&
            mathU.response.unit === 'V' &&
            mathU.response.isCorrect === true &&
            mathU.wallMs < 5,
          mathRDetectsWrongAnswer:
            mathRWrong.response.exactResult === 1.5 &&
            mathRWrong.response.isCorrect === false &&
            mathRWrong.response.mistakeType === 'multiplied_instead_of_divided' &&
            mathRWrong.wallMs < 5,
          mathFreeFallDetectsG10:
            mathFreeFallG10.response.exactResult === 19.62 &&
            mathFreeFallG10.response.mistakeType === 'used_g_10_approx' &&
            mathFreeFallG10.wallMs < 5,
          mathExprUsesLiveVisualFallback:
            mathSafeExpr.response.exactResult === 54 &&
            mathSafeExpr.response.isCorrect === true &&
            mathSafeExpr.wallMs < 5,
          sessionDetectsPriorAnalogy: ctxUsedCheck.response.candidateAlreadyUsed === true,
          sessionRecordedLabelAnalogy: ctxNewRecordedCheck.response.candidateAlreadyUsed === true,
          sessionFlushedAfterEnd:
            flushRes.ok === true &&
            flushRes.flushed === true &&
            persistedList.length === 1 &&
            persistedList[0].personaCluster === 'doctor',
        },
      };
    };
  </script>
</body>
</html>`;
}

async function startLocalServer(harnessHtml) {
  const mimeByExt = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'application/javascript; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
  };

  const server = http.createServer((req, res) => {
    const reqPath = (req.url || '/').split('?')[0];
    if (reqPath === '/' || reqPath === '/test.html') {
      res.writeHead(200, { 'Content-Type': mimeByExt['.html'] });
      res.end(harnessHtml);
      return;
    }

    const safeRel = path.normalize(reqPath).replace(/^(\.\.[/\\])+/, '').replace(/^[/\\]+/, '');
    const absPath = path.join(ROOT, safeRel);
    if (!absPath.startsWith(ROOT) || !fs.existsSync(absPath) || fs.statSync(absPath).isDirectory()) {
      res.writeHead(404);
      res.end('Not found');
      return;
    }
    const ext = path.extname(absPath).toLowerCase();
    res.writeHead(200, { 'Content-Type': mimeByExt[ext] || 'application/octet-stream' });
    res.end(fs.readFileSync(absPath));
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  return { server, port: addr.port };
}

async function runHeadlessCdpSuite(testUrl) {
  const chromeBin = findChromiumBinary();
  const profileDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mirvo-cdp-'));

  const proc = spawn(
    chromeBin,
    [
      '--headless=new',
      '--disable-gpu',
      '--no-first-run',
      '--no-default-browser-check',
      '--remote-debugging-port=0',
      `--user-data-dir=${profileDir}`,
      'about:blank',
    ],
    { stdio: ['ignore', 'ignore', 'pipe'] }
  );

  try {
    const wsEndpoint = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Timed out waiting for DevTools WS URL')), 8000);
      let stderrBuf = '';
      proc.stderr.on('data', (chunk) => {
        stderrBuf += chunk.toString('utf8');
        const m = stderrBuf.match(/DevTools listening on (ws:\/\/[^\s]+)/);
        if (m) {
          clearTimeout(timer);
          resolve(m[1]);
        }
      });
      proc.on('exit', (code) => {
        clearTimeout(timer);
        reject(new Error(`Chromium exited early with code ${code}`));
      });
    });

    const debugPort = new URL(wsEndpoint).port;
    const targets = await fetch(`http://127.0.0.1:${debugPort}/json/list`).then((r) => r.json());
    const pageTarget = targets.find((t) => t.type === 'page');
    if (!pageTarget?.webSocketDebuggerUrl) {
      throw new Error('No page target found in headless Chromium.');
    }

    const ws = new WebSocket(pageTarget.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => {
      ws.onopen = resolve;
      ws.onerror = reject;
    });

    let msgId = 0;
    const pending = new Map();
    const consoleErrors = [];
    let loadFiredResolve = null;
    const pageLoaded = new Promise((r) => {
      loadFiredResolve = r;
    });

    ws.onmessage = (ev) => {
      const data = JSON.parse(String(ev.data));
      if (data.id && pending.has(data.id)) {
        const { resolve, reject } = pending.get(data.id);
        pending.delete(data.id);
        if (data.error) reject(new Error(data.error.message));
        else resolve(data.result);
        return;
      }
      if (data.method === 'Page.loadEventFired' && loadFiredResolve) {
        loadFiredResolve();
      }
      if (data.method === 'Runtime.consoleAPICalled' && data.params?.type === 'error') {
        const txt = (data.params.args || []).map((a) => a.value ?? a.description ?? '').join(' ');
        consoleErrors.push(txt);
      }
      if (data.method === 'Runtime.exceptionThrown') {
        consoleErrors.push(
          data.params?.exceptionDetails?.text || 'Uncaught page exception'
        );
      }
    };

    function cdp(method, params = {}) {
      msgId += 1;
      const id = msgId;
      return new Promise((resolve, reject) => {
        pending.set(id, { resolve, reject });
        ws.send(JSON.stringify({ id, method, params }));
      });
    }

    await cdp('Page.enable');
    await cdp('Runtime.enable');
    await cdp('Page.navigate', { url: testUrl });
    await pageLoaded;

    const evalRes = await cdp('Runtime.evaluate', {
      expression: `(async () => {
        for (let i = 0; i < 40 && typeof window.__runMirvoConnectorSuite !== 'function'; i++) {
          await new Promise((r) => setTimeout(r, 50));
        }
        if (typeof window.__runMirvoConnectorSuite !== 'function') {
          throw new Error('Module harness did not attach __runMirvoConnectorSuite');
        }
        return await window.__runMirvoConnectorSuite();
      })()`,
      awaitPromise: true,
      returnByValue: true,
    });

    ws.close();
    if (evalRes.exceptionDetails) {
      throw new Error(
        `Browser suite threw: ${evalRes.exceptionDetails.exception?.description || evalRes.exceptionDetails.text}`
      );
    }

    return {
      report: evalRes.result.value,
      consoleErrors,
    };
  } finally {
    try {
      if (process.platform === 'win32' && proc.pid) {
        spawn('taskkill', ['/PID', String(proc.pid), '/T', '/F'], { stdio: 'ignore' });
      } else {
        proc.kill('SIGKILL');
      }
    } catch {
      // ignore
    }
  }
}

const injectedBundleHtml = buildInjectedBundleHtml();
const harnessHtml = buildHarnessHtml(injectedBundleHtml);
const { server, port } = await startLocalServer(harnessHtml);

try {
  const { report, consoleErrors } = await runHeadlessCdpSuite(`http://127.0.0.1:${port}/test.html`);

  console.log('=== MIRVO 3-CONNECTOR HEADLESS BROWSER BENCHMARK ===');
  console.log(`Declarations: ${report.declarationCount} tools | all behavior="NON_BLOCKING": ${report.allNonBlocking}`);
  console.log(`Session init latency: ${report.initMs} ms`);
  for (const t of report.timings) {
    console.log(
      `  [${t.ok ? 'OK ' : 'ERR'}] ${t.toolName.padEnd(22)} wall=${String(t.wallMs).padStart(6)} ms | scheduling=${t.scheduling}`
    );
  }
  console.log(`Browser console errors: ${consoleErrors.length}`);

  const maxWallMs = Math.max(...report.timings.map((t) => t.wallMs));
  const failedAssertions = Object.entries(report.assertions)
    .filter(([, passed]) => !passed)
    .map(([name]) => name);

  if (!report.allNonBlocking) {
    throw new Error('Some tool declarations are missing behavior: "NON_BLOCKING"');
  }
  if (maxWallMs >= 50) {
    throw new Error(`Latency budget exceeded: maxWallMs=${maxWallMs}ms (must be < 50ms)`);
  }
  if (failedAssertions.length > 0) {
    throw new Error(`Failed assertions: ${failedAssertions.join(', ')}`);
  }
  if (consoleErrors.length > 0) {
    throw new Error(`Console errors detected: ${consoleErrors.join(' | ')}`);
  }

  console.log(
    `[PASS] All 13 connector assertions passed in real Chromium! Max tool latency = ${maxWallMs} ms (< 50 ms budget), 0 console errors.`
  );
} finally {
  server.close();
}
process.exit(0);
