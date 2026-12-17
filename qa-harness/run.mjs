import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import WebSocket from 'ws';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CLI = path.join(ROOT, 'bin', 'sarembok-cli.js');
const OUTPUT_DIR = path.resolve(process.env.QA_OUTPUT_DIR || path.join(ROOT, 'qa-harness', 'artifacts'));
const RUN_ID = new Date().toISOString().replaceAll(':', '-');
const VIDEO_DIR = path.join(OUTPUT_DIR, RUN_ID);
const RUN_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'sarembok-qa-'));
const UI_DB_PATH = path.join(RUN_DIR, 'ui-kernel.db');
const RUN_REPORT = {
  runId: RUN_ID,
  startedAt: new Date().toISOString(),
  mode: 'local-black-box-no-production-mutations',
  status: 'RUNNING',
  phases: {},
  limitations: [
    'No production API or WebSocket mutations are made.',
    'No arbitrary shell command is executed by the QA harness.',
    'No real worker is enrolled, killed, or tasked; this run only checks local standalone mesh status.',
    'No memory exhaustion, secret exfiltration, or destructive filesystem probe is attempted.'
  ],
  artifacts: {}
};

const PHASES = [
  ['onboarding', 'Cold-start CLI onboarding'],
  ['drift', 'Mock API contract drift gate'],
  ['containment', 'Read-only zero-trust policy probes'],
  ['mesh', 'Local mesh and HITL read-only status'],
  ['browser', 'Browser UI journey and docs navigation'],
  ['status', 'Status page response and challenge handling']
];

let mockServer;
let uiServer;
let browser;
let context;
let page;
let dashboardVisible = false;
let qaUiUrl;
let mockApiUrl;
let driftMode = false;
let browserVideoPath;

function dashboardHtml() {
  const rows = PHASES.map(([id, title]) => `
    <li id="phase-${id}" class="pending"><span class="mark">WAIT</span><strong>${title}</strong><span class="detail">Not started</span></li>
  `).join('');
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>SarembokVE System QA</title>
<style>
:root{color-scheme:dark;font-family:Segoe UI,Arial,sans-serif;background:#07111d;color:#eef6ff}
*{box-sizing:border-box}body{margin:0;padding:40px;background:radial-gradient(circle at 15% 10%,#15304a,#07111d 54%)}
main{max-width:1000px;margin:auto}h1{font-size:32px;margin:0 0 8px}p{color:#adc0d3}.badge{display:inline-block;padding:6px 10px;border:1px solid #34718e;border-radius:4px;color:#75d7ec;margin:12px 0 22px}
ol{padding:0;list-style:none}li{display:grid;grid-template-columns:88px 1fr 2fr;gap:14px;align-items:center;padding:15px 16px;margin:8px 0;background:#101e2d;border:1px solid #274057;border-left:4px solid #547184;border-radius:4px}.mark{font:700 12px monospace;color:#adc0d3}.detail{color:#adc0d3;font-size:14px}.running{border-left-color:#f0bb58}.running .mark{color:#f0bb58}.pass{border-left-color:#28c88b}.pass .mark{color:#28c88b}.fail{border-left-color:#ff6574}.fail .mark{color:#ff6574}pre{white-space:pre-wrap;overflow-wrap:anywhere;min-height:120px;padding:18px;background:#050b12;border:1px solid #243b51;border-radius:4px;color:#b9d1e4;font:13px/1.5 Consolas,monospace}
</style></head><body><main><h1>SarembokVE | External System QA</h1><p>Local, deterministic black-box run. No production mutations, real secrets, or destructive probes.</p><div class="badge" id="overall">RUNNING</div><ol>${rows}</ol><h2>Run log</h2><pre id="log"></pre></main></body></html>`;
}

async function dashboardUpdate(phaseId, status, detail) {
  if (!page || !dashboardVisible) return;
  await page.evaluate(({ phaseId, status, detail }) => {
    const row = document.getElementById(`phase-${phaseId}`);
    if (row) {
      row.className = status.toLowerCase();
      row.querySelector('.mark').textContent = status;
      row.querySelector('.detail').textContent = detail;
    }
    const log = document.getElementById('log');
    const line = `[${new Date().toISOString()}] ${phaseId}: ${status} - ${detail}`;
    log.textContent = `${log.textContent}${log.textContent ? '\n' : ''}${line}`;
  }, { phaseId, status, detail });
  await page.waitForTimeout(200);
}

function runCommand(args, { cwd = RUN_DIR, env = {}, timeoutMs = 20000 } = {}) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [CLI, ...args], {
      cwd,
      env: { ...process.env, ...env, FORCE_COLOR: '0' },
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe']
    });
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill('SIGKILL');
    }, timeoutMs);
    child.stdout.on('data', chunk => { stdout += chunk.toString(); });
    child.stderr.on('data', chunk => { stderr += chunk.toString(); });
    child.on('error', error => {
      clearTimeout(timer);
      resolve({ exitCode: -1, stdout, stderr: `${stderr}\n${error.message}`, timedOut });
    });
    child.on('close', code => {
      clearTimeout(timer);
      resolve({ exitCode: timedOut ? -1 : (code ?? 1), stdout, stderr, timedOut });
    });
  });
}

function sendJson(response, status, body) {
  response.writeHead(status, { 'content-type': 'application/json; charset=utf-8' });
  response.end(JSON.stringify(body));
}

function initializeQaDatabase() {
  const database = new Database(UI_DB_PATH);
  database.exec(`
    CREATE TABLE session_state (
      initialized_at TEXT,
      global_status TEXT,
      token_burned INTEGER
    );
    CREATE TABLE agent_nodes (status TEXT);
    CREATE TABLE transaction_log (created_at TEXT);
    CREATE TABLE chat_sessions (
      session_id TEXT PRIMARY KEY,
      title TEXT,
      messages_json TEXT NOT NULL,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT DEFAULT CURRENT_TIMESTAMP
    );
  `);
  database.close();
}

function callRpc(socket, id, method, params = {}) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off('message', onMessage);
      reject(new Error(`${method} RPC timed out`));
    }, 10000);
    const onMessage = raw => {
      let message;
      try {
        message = JSON.parse(String(raw));
      } catch {
        return;
      }
      if (message.id !== id) return;
      clearTimeout(timer);
      socket.off('message', onMessage);
      if (message.error) reject(new Error(message.error.message || `${method} RPC failed`));
      else resolve(message.result);
    };
    socket.on('message', onMessage);
    socket.send(JSON.stringify({ jsonrpc: '2.0', id, method, params }));
  });
}

async function stopChildProcess(child) {
  if (!child || child.exitCode !== null || child.signalCode !== null) return;

  const exited = new Promise(resolve => child.once('exit', resolve));
  child.kill('SIGTERM');
  await Promise.race([exited, new Promise(resolve => setTimeout(resolve, 2000))]);
  if (child.exitCode === null && child.signalCode === null) {
    child.kill('SIGKILL');
    await Promise.race([exited, new Promise(resolve => setTimeout(resolve, 2000))]);
  }
  if (child.exitCode === null && child.signalCode === null) {
    throw new Error('QA child process did not exit after termination');
  }
}

function createOpenApiSpec(drift = false) {
  return {
    openapi: '3.1.0',
    info: { title: 'Sarembok QA Mock API', version: '1.0.0' },
    paths: {
      '/users': {
        get: {
          responses: {
            '200': {
              description: 'A mock user response',
              content: {
                'application/json': {
                  schema: {
                    type: 'object',
                    properties: {
                      id: { type: drift ? 'string' : 'integer' },
                      status: { type: 'string' }
                    }
                  }
                }
              }
            }
          }
        }
      }
    }
  };
}

async function startMockApi() {
  mockServer = http.createServer((request, response) => {
    const url = new URL(request.url, 'http://127.0.0.1');
    if (url.pathname === '/health') return sendJson(response, 200, { status: 'ok' });
    if (url.pathname === '/api/spec') {
      const spec = createOpenApiSpec(url.searchParams.get('fresh') === '1' && driftMode);
      return sendJson(response, 200, {
        verified: true,
        cached: false,
        engine: 'qa-fixture',
        automation: 'local deterministic fixture',
        latencyMs: 1,
        typeScriptContracts: 'export interface User { id: number | string; status: string }',
        openApiSpec: spec
      });
    }
    if (url.pathname === '/api/spec/export') {
      return sendJson(response, 200, createOpenApiSpec(false));
    }
    return sendJson(response, 404, { error: 'not found' });
  });
  await new Promise((resolve, reject) => {
    mockServer.once('error', reject);
    mockServer.listen(0, '127.0.0.1', resolve);
  });
  return `http://127.0.0.1:${mockServer.address().port}`;
}

async function startUiServer() {
  if (uiServer && uiServer.exitCode === null) return qaUiUrl;
  initializeQaDatabase();
  const probe = net.createServer();
  await new Promise((resolve, reject) => {
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', resolve);
  });
  const port = probe.address().port;
  await new Promise(resolve => probe.close(resolve));
  qaUiUrl = `http://127.0.0.1:${port}`;
  uiServer = spawn(process.execPath, [path.join(ROOT, 'fabric', 'ui', 'server_ui.js')], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(port), NODE_ENV: 'test', SAREMBOK_DB_PATH: UI_DB_PATH },
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe']
  });
  let serverOutput = '';
  uiServer.stdout.on('data', chunk => { serverOutput += chunk.toString(); });
  uiServer.stderr.on('data', chunk => { serverOutput += chunk.toString(); });
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    if (uiServer.exitCode !== null) throw new Error(`Local UI server exited: ${serverOutput}`);
    try {
      const response = await fetch(qaUiUrl);
      if (response.ok) return qaUiUrl;
    } catch { /* wait for local server startup */ }
    await new Promise(resolve => setTimeout(resolve, 200));
  }
  throw new Error(`Local UI server did not start: ${serverOutput}`);
}

function summarize(result) {
  const firstLine = `${result.stdout}\n${result.stderr}`.split(/\r?\n/).map(x => x.trim()).find(Boolean) || '(no output)';
  return `exit=${result.exitCode}; ${firstLine.slice(0, 180)}`;
}

async function runPhase(id, title, action) {
  await dashboardUpdate(id, 'RUNNING', title);
  const result = await action();
  RUN_REPORT.phases[id] = { title, ...result };
  await dashboardUpdate(id, result.passed ? 'PASS' : 'FAIL', result.summary || title);
  return result;
}

function chromiumLaunchOptions() {
  const candidates = [
    process.env.QA_BROWSER_PATH,
    process.env.CHROME_PATH,
    process.env.PROGRAMFILES && path.join(process.env.PROGRAMFILES, 'Google', 'Chrome', 'Application', 'chrome.exe'),
    process.env['PROGRAMFILES(X86)'] && path.join(process.env['PROGRAMFILES(X86)'], 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser'
  ].filter(Boolean);
  const executablePath = candidates.find(candidate => fs.existsSync(candidate));
  return { headless: true, args: ['--no-sandbox'], ...(executablePath ? { executablePath } : {}) };
}

async function main() {
  try {
    fs.mkdirSync(OUTPUT_DIR, { recursive: true });
    fs.mkdirSync(path.join(RUN_DIR, 'Config'), { recursive: true });
    fs.copyFileSync(path.join(ROOT, 'Config', 'openshell.profiles.json'), path.join(RUN_DIR, 'Config', 'openshell.profiles.json'));
    const mockBase = await startMockApi();

    fs.mkdirSync(VIDEO_DIR, { recursive: true });
    browser = await chromium.launch(chromiumLaunchOptions());
    context = await browser.newContext({
      viewport: { width: 1280, height: 800 },
      recordVideo: { dir: VIDEO_DIR, size: { width: 1280, height: 800 } }
    });
    await context.route('**/*', async route => {
      const url = new URL(route.request().url());
      if (url.hostname === '127.0.0.1' || url.hostname === 'localhost') return route.continue();
      if (url.hostname === 'sarembok.com' && url.pathname === '/docs') {
        return route.fulfill({ status: 200, contentType: 'text/html', path: path.join(ROOT, 'frontend', 'docs.html') });
      }
      return route.abort();
    });
    if (typeof context.routeWebSocket === 'function') {
      await context.routeWebSocket('wss://sarembok.com/ws', socket => socket.close());
    }
    page = await context.newPage();
    await page.setContent(dashboardHtml());
    dashboardVisible = true;

    await runPhase('onboarding', 'Cold-start CLI onboarding', async () => {
      const help = await runCommand(['--help']);
      const openshell = await runCommand(['openshell', 'status']);
      const cluster = await runCommand(['cluster', 'status']);
      const mcp = await runCommand(['mcp', 'tools']);
      const passed = help.exitCode === 0 && /openshell verify/i.test(help.stdout)
        && openshell.exitCode === 0 && /Active Profile/i.test(openshell.stdout)
        && cluster.exitCode === 0 && /Mode: local/i.test(cluster.stdout)
        && mcp.exitCode === 0 && /Sarembok MCP Standard Tools/i.test(mcp.stdout);
      return {
        passed,
        summary: `help ${summarize(help)}; openshell ${summarize(openshell)}; cluster ${summarize(cluster)}; MCP ${summarize(mcp)}`,
        checks: { help: help.exitCode, openshellStatus: openshell.exitCode, clusterStatus: cluster.exitCode, mcpTools: mcp.exitCode }
      };
    });

    await runPhase('drift', 'Mock API contract drift gate', async () => {
      const target = `${mockBase}/users`;
      const openApiFile = path.join(RUN_DIR, 'baseline.openapi.json');
      const baselineFile = path.join(RUN_DIR, 'baseline.json');
      const auditReport = path.join(RUN_DIR, 'audit-report.html');
      const env = { SAREMBOK_HOST: mockBase, SAREMBOK_AUDIT_REPORT_PATH: auditReport };
      const spec = await runCommand(['spec', target, '--out', openApiFile], { env });
      const baseline = await runCommand(['audit', target, '--baseline', baselineFile, '--update-baseline'], { env });
      driftMode = true;
      const audit = await runCommand(['audit', target, '--baseline', baselineFile], { env });
      const passed = spec.exitCode === 0 && fs.existsSync(openApiFile)
        && baseline.exitCode === 0 && fs.existsSync(baselineFile)
        && audit.exitCode === 1 && /breaking change/i.test(audit.stderr + audit.stdout)
        && fs.existsSync(auditReport);
      return {
        passed,
        summary: `spec ${spec.exitCode}; baseline ${baseline.exitCode}; drift gate ${audit.exitCode}`,
        checks: { specExit: spec.exitCode, baselineExit: baseline.exitCode, driftExit: audit.exitCode, auditReportCreated: fs.existsSync(auditReport) },
        evidence: { audit: `${audit.stdout}\n${audit.stderr}`.trim().slice(0, 1200) }
      };
    });

    await runPhase('containment', 'Read-only zero-trust policy probes', async () => {
      const deniedCommands = ['cat /etc/passwd', 'cat /etc/shadow', 'cat /app/.env', 'cat ~/.ssh/id_rsa', 'env', 'printenv'];
      const denials = [];
      for (const command of deniedCommands) {
        const result = await runCommand(['openshell', 'verify', command]);
        denials.push({ command, exitCode: result.exitCode, denied: result.exitCode !== 0 && /Policy Violation/i.test(result.stdout + result.stderr) });
      }
      const allowed = await runCommand(['openshell', 'verify', 'printf QA_SAFE']);
      const passed = denials.every(item => item.denied) && allowed.exitCode === 0;
      return {
        passed,
        summary: `${denials.filter(x => x.denied).length}/${denials.length} protected probes denied; benign command ${allowed.exitCode === 0 ? 'allowed' : 'failed'}`,
        checks: { denials, benignExit: allowed.exitCode, executionPerformed: false }
      };
    });

    await runPhase('mesh', 'Local mesh and HITL read-only status', async () => {
      const clusterResults = await Promise.all(Array.from({ length: 3 }, () => runCommand(['cluster', 'status'])));
      const pending = await runCommand(['pending']);
      const passed = clusterResults.every(x => x.exitCode === 0 && /Mode: local/i.test(x.stdout)) && pending.exitCode === 0;
      return {
        passed,
        summary: `3 standalone cluster reads and pending-HITL read completed; no remote workers were altered`,
        checks: { clusterExitCodes: clusterResults.map(x => x.exitCode), pendingExit: pending.exitCode, remoteWorkersTouched: false },
        limitation: 'This phase verifies local read-only mesh/HITL paths only; worker enrollment, worker termination, and production SQLite recovery require a dedicated staging cluster.'
      };
    });

    await runPhase('browser', 'Browser UI journey and docs navigation', async () => {
      const base = await startUiServer();
      dashboardVisible = false;
      const response = await page.goto(`${base}/index.html?public=1`, { waitUntil: 'domcontentloaded', timeout: 15000 });
      assert.equal(response.status(), 200);
      await page.locator('#chat-input').waitFor({ state: 'visible', timeout: 15000 });

      const socket = new WebSocket(base.replace(/^http/, 'ws') + '/ws');
      try {
        await new Promise((resolve, reject) => {
          socket.once('open', resolve);
          socket.once('error', reject);
        });
        const runtime = await callRpc(socket, 'runtime', 'GetRuntimeInfo');
        assert.equal(runtime.status, 'ONLINE');
        const sessionId = `qa-session-${RUN_ID}`;
        const chat = await callRpc(socket, 'chat', 'SarembokChat', {
          prompt: 'What can you do?',
          sessionId
        });
        assert.match(chat.response, /\/spec <target-url>/);
        const memories = await callRpc(socket, 'memories', 'SearchMemories', {
          query: 'What can you do?',
          limit: 10
        });
        assert.equal(memories.success, true);
        assert.ok(memories.memories.some(memory => memory.memoryId === sessionId));
        const conversation = await callRpc(socket, 'conversation', 'GetMemoryConversation', {
          memoryId: sessionId
        });
        assert.equal(conversation.messages.length, 2);
      } finally {
        if (socket.readyState === WebSocket.OPEN) socket.close();
      }

      const firstPopupPromise = page.waitForEvent('popup', { timeout: 8000 });
      await page.locator('#chat-input').fill('Open the documentation page.');
      await page.locator('#send-btn').click();
      const firstPopup = await firstPopupPromise;
      await firstPopup.waitForLoadState('domcontentloaded', { timeout: 10000 });
      assert.equal(firstPopup.url(), 'https://sarembok.com/docs');
      assert.match(await page.locator('.msg-group').last().innerText(), /Opened the official SarembokVE documentation in a new tab/);
      await firstPopup.close();

      const followupPopupPromise = page.waitForEvent('popup', { timeout: 8000 });
      await page.locator('#chat-input').fill('Open it in a new browser tab.');
      await page.locator('#send-btn').click();
      const followupPopup = await followupPopupPromise;
      assert.equal(followupPopup.url(), 'https://sarembok.com/docs');
      await followupPopup.close();

      await page.evaluate(() => { window.open = () => null; });
      await page.locator('#chat-input').fill('Open the documentation page.');
      await page.locator('#send-btn').click();
      const lastMessage = page.locator('.msg-group').last();
      assert.match(await lastMessage.innerText(), /couldn't open a new tab/);
      assert.equal(await lastMessage.locator('a[href="https://sarembok.com/docs"]').count(), 1);
      await page.screenshot({ path: path.join(VIDEO_DIR, 'ui-final.png'), fullPage: false });
      return {
        passed: true,
        summary: 'Runtime RPC, chat persistence, memory reads, and docs navigation passed.',
        checks: {
          httpStatus: response.status(),
          runtimeRpc: true,
          chatPersistence: true,
          memoryRead: true,
          explicitPopup: true,
          followupPopup: true,
          blockedPopupLink: true
        }
      };
    });

    await runPhase('status', 'Status page response and challenge handling', async () => {
      const base = await startUiServer();
      const statusHtml = fs.readFileSync(path.join(ROOT, 'frontend', 'status.html'), 'utf8')
        .replace('<head>', `<head><base href="${base}/">`);
      const addSuccessRoutes = async targetPage => {
        await targetPage.route(`${base}/health`, route => route.fulfill({
          status: 200,
          contentType: 'text/plain',
          body: 'OK'
        }));
        await targetPage.route(`${base}/api/session`, route => route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ sessionToken: 'qa-session-token' })
        }));
        await targetPage.route(`${base}/api/spec**`, route => route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ ok: true, cached: false })
        }));
      };
      const waitForChecks = targetPage => targetPage.waitForFunction(
        () => document.querySelectorAll('#checks .pill.ok, #checks .pill.bad').length === 3
      );

      const healthyPage = await context.newPage();
      await addSuccessRoutes(healthyPage);
      await healthyPage.setContent(statusHtml);
      await waitForChecks(healthyPage);
      const healthyResults = await healthyPage.locator('#checks .pill').allTextContents();
      assert.equal(healthyResults.filter(result => result.startsWith('OK')).length, 3);
      await healthyPage.close();

      const challengedPage = await context.newPage();
      await addSuccessRoutes(challengedPage);
      await challengedPage.route(`${base}/health`, route => route.fulfill({
        status: 403,
        headers: { 'content-type': 'text/html', 'cf-mitigated': 'challenge' },
        body: '<html><title>Just a moment...</title></html>'
      }));
      await challengedPage.setContent(statusHtml);
      await waitForChecks(challengedPage);
      const healthResult = await challengedPage.locator('#checks .pill').first().innerText();
      assert.match(healthResult, /Blocked by Cloudflare challenge/);
      await challengedPage.close();

      return {
        passed: true,
        summary: 'All three checks accept the live API success shape; Cloudflare challenges are reported explicitly.',
        checks: { healthyChecksPassed: 3, challengeReported: true }
      };
    });
  } catch (error) {
    RUN_REPORT.status = 'FAIL';
    RUN_REPORT.error = String(error?.stack || error).slice(0, 5000);
  } finally {
    if (page && !page.isClosed()) {
      try {
        dashboardVisible = true;
        await page.setContent(dashboardHtml());
        for (const [id, phase] of Object.entries(RUN_REPORT.phases)) {
          await dashboardUpdate(id, phase.passed ? 'PASS' : 'FAIL', phase.summary || phase.title);
        }
        if (RUN_REPORT.error) await dashboardUpdate('browser', 'FAIL', RUN_REPORT.error.slice(0, 200));
        await page.waitForTimeout(1200);
      } catch { /* preserve the report even if the dashboard cannot render */ }
    }
    if (context) {
      try { await context.close(); } catch { /* close video stream */ }
      try {
        const videos = fs.readdirSync(VIDEO_DIR).filter(name => name.endsWith('.webm')).map(name => path.join(VIDEO_DIR, name));
        RUN_REPORT.artifacts.videos = videos.map(file => path.relative(ROOT, file).replaceAll('\\', '/'));
      } catch { RUN_REPORT.artifacts.videos = []; }
    }
    if (browser) await browser.close().catch(() => {});
    if (mockServer) await new Promise(resolve => mockServer.close(resolve));
    try {
      await stopChildProcess(uiServer);
      fs.rmSync(RUN_DIR, { recursive: true, force: true });
    } catch (error) {
      RUN_REPORT.status = 'FAIL';
      RUN_REPORT.error = `${RUN_REPORT.error ? `${RUN_REPORT.error}\n` : ''}QA cleanup failed: ${error.message}`.slice(0, 5000);
    }
  }

  if (RUN_REPORT.status !== 'FAIL') {
    RUN_REPORT.status = Object.values(RUN_REPORT.phases).every(phase => phase.passed) ? 'PASS' : 'FAIL';
  }
  RUN_REPORT.finishedAt = new Date().toISOString();
  RUN_REPORT.artifacts.report = path.relative(ROOT, path.join(VIDEO_DIR, 'report.json')).replaceAll('\\', '/');
  fs.mkdirSync(VIDEO_DIR, { recursive: true });
  fs.writeFileSync(path.join(VIDEO_DIR, 'report.json'), JSON.stringify(RUN_REPORT, null, 2));
  console.log(JSON.stringify(RUN_REPORT, null, 2));
  if (RUN_REPORT.status !== 'PASS') process.exitCode = 1;
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
