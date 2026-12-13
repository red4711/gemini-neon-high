#!/usr/bin/env node
/**
 * Headless-Chrome fixture test runner for gemini-neon-high.user.js and discover.js.
 *
 * Loads tests/fixture.html in headless Chromium via Chrome DevTools Protocol (CDP),
 * injects the real gemini-neon-high.user.js userscript, and asserts end-to-end
 * selection, anti-loop, SPA navigation, pause toggle, signed-out guard, and
 * standalone discover.js execution.
 */

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(__dirname, '..');

const USERSCRIPT_SRC = fs.readFileSync(path.join(PROJECT_ROOT, 'gemini-neon-high.user.js'), 'utf8');
const DISCOVER_SRC = fs.readFileSync(path.join(PROJECT_ROOT, 'discover.js'), 'utf8');
const FIXTURE_HTML = fs.readFileSync(path.join(__dirname, 'fixture.html'), 'utf8');

function findChromeBinary() {
  const candidates = [
    process.env.CHROME_BIN,
    '/usr/local/bin/chromium',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
  ].filter(Boolean);
  for (const bin of candidates) {
    if (fs.existsSync(bin)) return bin;
  }
  throw new Error(`No Chromium/Chrome binary found. Checked: ${candidates.join(', ')}`);
}

function startFixtureServer() {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const url = new URL(req.url, 'http://127.0.0.1');
      if (url.pathname === '/app' || url.pathname.startsWith('/app/')) {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(FIXTURE_HTML);
        return;
      }
      res.writeHead(404);
      res.end('Not found');
    });
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolve({ server, baseUrl: `http://127.0.0.1:${port}` });
    });
  });
}

async function launchChrome(chromeBin) {
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gemini-neon-test-'));
  const proc = spawn(
    chromeBin,
    [
      '--headless=new',
      '--no-sandbox',
      '--disable-gpu',
      '--window-size=1280,800',
      '--remote-debugging-port=0',
      `--user-data-dir=${userDataDir}`,
      'about:blank',
    ],
    { stdio: ['ignore', 'pipe', 'pipe'] }
  );

  const wsUrl = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Timed out waiting for Chromium DevTools endpoint')), 20000);
    proc.stderr.on('data', (chunk) => {
      const match = chunk.toString().match(/DevTools listening on (ws:\/\/[^\s]+)/);
      if (match) {
        clearTimeout(timer);
        resolve(match[1]);
      }
    });
    proc.on('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`Chromium exited unexpectedly with code ${code}`));
    });
  });

  const port = new URL(wsUrl).port;
  const targets = await fetch(`http://127.0.0.1:${port}/json/list`).then((r) => r.json());
  const pageTarget = targets.find((t) => t.type === 'page');
  if (!pageTarget) throw new Error('No page target found in Chromium');

  const ws = new WebSocket(pageTarget.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    ws.onopen = resolve;
    ws.onerror = reject;
  });

  let nextId = 1;
  const pending = new Map();
  const consoleErrors = [];

  ws.onmessage = (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.method === 'Runtime.exceptionThrown') {
      consoleErrors.push(msg.params.exceptionDetails?.text || 'Uncaught exception');
    }
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) reject(new Error(msg.error.message));
      else resolve(msg.result);
    }
  };

  const send = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const id = nextId++;
      pending.set(id, { resolve, reject });
      ws.send(JSON.stringify({ id, method, params }));
    });

  await send('Page.enable');
  await send('Runtime.enable');

  async function navigate(url) {
    const loaded = new Promise((resolve) => {
      const orig = ws.onmessage;
      const listener = (ev) => {
        orig(ev);
        const msg = JSON.parse(ev.data);
        if (msg.method === 'Page.loadEventFired') {
          ws.onmessage = orig;
          resolve();
        }
      };
      ws.onmessage = listener;
    });
    await send('Page.navigate', { url });
    await loaded;
  }

  async function evaluate(expression) {
    const res = await send('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    if (res.exceptionDetails) {
      throw new Error(`Page eval error: ${res.exceptionDetails.text} ${res.exceptionDetails.exception?.description || ''}`);
    }
    return res.result?.value;
  }

  async function close() {
    try {
      ws.close();
    } catch (_) {
      // ignore
    }
    proc.kill('SIGKILL');
    fs.rmSync(userDataDir, { recursive: true, force: true });
  }

  return { navigate, evaluate, close, consoleErrors };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitForCondition(fn, timeoutMs = 4000, intervalMs = 60) {
  const deadline = Date.now() + timeoutMs;
  let lastVal = null;
  while (Date.now() < deadline) {
    lastVal = await fn();
    if (lastVal) return lastVal;
    await sleep(intervalMs);
  }
  return lastVal;
}

async function runTests() {
  const chromeBin = findChromeBinary();
  const { server, baseUrl } = await startFixtureServer();
  const browser = await launchChrome(chromeBin);

  try {
    // --- Scenario 1: Layout A (gem-menu + thinking_level submenu), Auto/medium -> Neon/high ---
    await browser.navigate(`${baseUrl}/app?layout=gem-menu&initialModel=auto&initialLevel=medium`);
    await browser.evaluate(USERSCRIPT_SRC);

    const s1 = await waitForCondition(async () => {
      const [st, u] = await browser.evaluate('[window.__fixture.getState(), window.__geminiNeonHigh.getState()]');
      return st.model === 'Gemini 4 Neon' && st.thought_level === 'high' && !st.menuOpen && u.status === 'resolved'
        ? st
        : null;
    });
    assert.ok(s1, 'Scenario 1 failed to settle on Gemini 4 Neon + high');
    const u1 = await browser.evaluate('window.__geminiNeonHigh.getState()');
    assert.equal(s1.model, 'Gemini 4 Neon');
    assert.equal(s1.thought_level, 'high');
    assert.equal(u1.model, 'Gemini 4 Neon');
    assert.equal(u1.thought_level, 'high');
    assert.equal(u1.status, 'resolved');

    // Simulate keystrokes in prompt box and verify zero additional picker clicks
    const clicksBeforeTyping = s1.modeButtonClicks;
    await browser.evaluate(`(() => {
      const box = document.getElementById('prompt-box');
      for (let i = 0; i < 10; i++) {
        box.textContent += 'a';
        box.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', bubbles: true }));
      }
    })()`);
    await sleep(600);
    const s1AfterTyping = await browser.evaluate('window.__fixture.getState()');
    assert.equal(s1AfterTyping.modeButtonClicks, clicksBeforeTyping, 'Userscript must not click picker on keystrokes');
    console.log(
      `PASS [Scenario 1 — gem-menu layout]: selection routine resolved to model=${s1.model}, thought_level=${s1.thought_level} (0 extra clicks on keystrokes)`
    );

    // --- Scenario 2: Layout B (<thinking-level-picker>), Neon/xhigh -> Neon/high (must not confuse xhigh with high) ---
    await browser.navigate(`${baseUrl}/app?layout=thinking-picker&initialModel=neon&initialLevel=xhigh`);
    await browser.evaluate(USERSCRIPT_SRC);

    const s2 = await waitForCondition(async () => {
      const st = await browser.evaluate('window.__fixture.getState()');
      return st.model === 'Gemini 4 Neon' && st.thought_level === 'high' && !st.menuOpen ? st : null;
    });
    assert.ok(s2, 'Scenario 2 failed to move from xhigh to high');
    assert.equal(s2.model, 'Gemini 4 Neon');
    assert.equal(s2.thought_level, 'high');
    console.log(
      `PASS [Scenario 2 — thinking-level-picker layout]: xhigh -> model=${s2.model}, thought_level=${s2.thought_level}`
    );

    // --- Scenario 3: SPA route change + Pause toggle + Resume ---
    await browser.evaluate(`(() => {
      window.__fixture.resetPicker('auto', 'low');
      history.pushState({}, '', '/app/new-thread-1');
    })()`);
    const s3Route = await waitForCondition(async () => {
      const st = await browser.evaluate('window.__fixture.getState()');
      return st.model === 'Gemini 4 Neon' && st.thought_level === 'high' && !st.menuOpen ? st : null;
    });
    assert.ok(s3Route, 'Scenario 3 SPA route change did not re-apply Neon + high');

    // Pause and verify SPA navigation does NOT touch the UI
    await browser.evaluate(`(() => {
      window.__geminiNeonHigh.pause();
      window.__fixture.resetPicker('auto', 'low');
      history.pushState({}, '', '/app/new-thread-2');
    })()`);
    await sleep(700);
    const s3Paused = await browser.evaluate('window.__fixture.getState()');
    assert.equal(s3Paused.modelKey, 'auto', 'Paused userscript must not change model');
    assert.equal(s3Paused.thought_level, 'low', 'Paused userscript must not change thinking level');

    // Resume and verify it restores Neon + high
    await browser.evaluate('window.__geminiNeonHigh.resume()');
    const s3Resumed = await waitForCondition(async () => {
      const st = await browser.evaluate('window.__fixture.getState()');
      return st.model === 'Gemini 4 Neon' && st.thought_level === 'high' && !st.menuOpen ? st : null;
    });
    assert.ok(s3Resumed, 'Resuming userscript did not restore Neon + high');
    console.log(
      `PASS [Scenario 3 — SPA route + pause/resume]: resolved to model=${s3Resumed.model}, thought_level=${s3Resumed.thought_level}`
    );

    // --- Scenario 4: Signed-out / locked Neon option does not loop ---
    await browser.navigate(`${baseUrl}/app?layout=gem-menu&initialModel=auto&initialLevel=low&signedOut=1`);
    await browser.evaluate(USERSCRIPT_SRC);
    const u4 = await waitForCondition(async () => {
      const u = await browser.evaluate('window.__geminiNeonHigh.getState()');
      return u.status === 'blocked-model-disabled' ? u : null;
    });
    assert.ok(u4, 'Scenario 4 did not enter blocked-model-disabled state');
    await sleep(700);
    const s4 = await browser.evaluate('window.__fixture.getState()');
    assert.equal(s4.menuOpen, false, 'Menu should be closed after blocked-model-disabled');
    assert.ok(s4.modeButtonClicks <= 2, `Expected <=2 clicks on locked menu, got ${s4.modeButtonClicks}`);
    console.log(
      `PASS [Scenario 4 — signed-out anti-loop guard]: status=${u4.status}, clicks=${s4.modeButtonClicks}, menuOpen=${s4.menuOpen}`
    );

    // --- Scenario 5: Manual switch to Neon when ENFORCE_MODEL=false ---
    await browser.navigate(`${baseUrl}/app?layout=gem-menu&initialModel=auto&initialLevel=low`);
    await browser.evaluate(USERSCRIPT_SRC.replace('ENFORCE_MODEL: true', 'ENFORCE_MODEL: false'));
    const u5Skip = await waitForCondition(async () => {
      const u = await browser.evaluate('window.__geminiNeonHigh.getState()');
      return u.status === 'skipped-non-neon' ? u : null;
    });
    assert.ok(u5Skip, 'Scenario 5 should skip while active model is Auto');
    // Now simulate user manually switching model to 4 Neon
    await browser.evaluate(`window.__fixture.resetPicker('neon', 'low')`);
    const s5 = await waitForCondition(async () => {
      const [st, u] = await browser.evaluate('[window.__fixture.getState(), window.__geminiNeonHigh.getState()]');
      return st.model === 'Gemini 4 Neon' && st.thought_level === 'high' && !st.menuOpen && u.status === 'resolved'
        ? st
        : null;
    });
    assert.ok(s5, 'Scenario 5 failed to enforce high after manual switch to Neon');
    console.log(
      `PASS [Scenario 5 — ENFORCE_MODEL=false + manual switch to Neon]: resolved to model=${s5.model}, thought_level=${s5.thought_level}`
    );

    // --- Scenario 6: Standalone discover.js smoke test (no userscript loaded) ---
    await browser.navigate(`${baseUrl}/app?layout=gem-menu&initialModel=neon&initialLevel=medium`);
    const report = await browser.evaluate(DISCOVER_SRC);
    assert.ok(report && report.dom && report.storage, 'discover.js did not return report object');
    assert.ok(report.dom.beforeOpen.modeSwitchers.length >= 1, 'discover.js missed modeSwitcher');
    assert.ok(report.dom.afterOpen.menuItems.length >= 4, 'discover.js missed mode menu items');
    assert.ok(report.dom.afterThinkingExpand.thinkingNodes.length >= 1, 'discover.js missed thinking nodes');
    assert.equal(report.suggestedConfigSelectors.modeButton, 'button[data-test-id="bard-mode-menu-button"]');
    console.log(
      `PASS [Scenario 6 — standalone discover.js]: captured ${report.dom.afterOpen.menuItems.length} menu items, ${report.dom.afterThinkingExpand.thinkingNodes.length} thinking nodes`
    );

    assert.equal(browser.consoleErrors.length, 0, `Uncaught page errors: ${browser.consoleErrors.join('; ')}`);
    console.log('ASSERT PASS: selection routine resolves to model=Gemini 4 Neon, thought_level=high');
  } finally {
    await browser.close();
    server.close();
  }
}

runTests().catch((err) => {
  console.error('FIXTURE TEST FAILED:', err);
  process.exit(1);
});
