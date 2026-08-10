#!/usr/bin/env node
/**
 * Deterministic screenshot harness.
 *
 * Every visual-critic agent captures through this script so that comparisons are
 * apples-to-apples: same viewport, same seed, same simulated time, frozen
 * animation clocks, one settled frame.
 *
 * Single shot:
 *   node tools/shot.mjs --scenario=battle --out=shots/battle.png --advance=8
 *
 * Batch (one browser, many shots — much faster, prefer this):
 *   node tools/shot.mjs --manifest=tools/shots/default.json --outdir=shots/
 *
 * Manifest format: { "defaults": {...}, "shots": [ { "name": "...", ...overrides } ] }
 * Shot fields: name, scenario, opts, advance, seed, w, h, pixelRatio, camera,
 *              freezeTime, hideUI, settleFrames, waitMs
 *
 * Exit code is non-zero if the page logged an error, WebGL failed, or a shot
 * threw — a critic must never grade a screenshot of a broken frame.
 */
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { mkdir, writeFile, readFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/**
 * Grab an OS-assigned free port. Several critic agents capture concurrently, so
 * a fixed port would make them fight over the dev server.
 */
function freePort() {
  return new Promise((resolve, reject) => {
    const s = createServer();
    s.on('error', reject);
    s.listen(0, '127.0.0.1', () => {
      const { port } = s.address();
      s.close(() => resolve(port));
    });
  });
}

// ---------------------------------------------------------------- args
function parseArgs(argv) {
  const out = {};
  for (const a of argv.slice(2)) {
    const m = /^--([^=]+)(?:=(.*))?$/.exec(a);
    if (!m) continue;
    const [, k, v] = m;
    out[k] = v === undefined ? true : v;
  }
  return out;
}
const args = parseArgs(process.argv);

const CONFIG = {
  url: args.url || null,   // resolved in main() once a free port is picked
  width: +(args.w || args.width || 1920),
  height: +(args.h || args.height || 1080),
  pixelRatio: +(args.pixelRatio || 1),
  headless: args.headed ? false : true,
  timeout: +(args.timeout || 90000),
  outdir: args.outdir || path.join(ROOT, 'shots'),
  quiet: !!args.quiet,
};

const log = (...m) => { if (!CONFIG.quiet) console.log(...m); };

// ------------------------------------------------------- dev server mgmt
async function isUp(url) {
  try {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 1500);
    const res = await fetch(url, { signal: ctrl.signal });
    clearTimeout(t);
    return res.ok;
  } catch { return false; }
}

async function ensureServer(url) {
  if (await isUp(url)) { log(`• server already up at ${url}`); return null; }
  const port = new URL(url).port;
  log(`• starting vite dev server on :${port}…`);
  const proc = spawn('npx', ['vite', '--port', port, '--strictPort', '--host', '127.0.0.1'], {
    cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'], detached: false,
  });
  proc.stdout.on('data', () => {});
  proc.stderr.on('data', (d) => { const s = String(d); if (/error/i.test(s)) process.stderr.write(s); });

  const deadline = Date.now() + 45000;
  while (Date.now() < deadline) {
    if (await isUp(url)) { log('• server ready'); return proc; }
    await new Promise((r) => setTimeout(r, 400));
  }
  proc.kill('SIGTERM');
  throw new Error(`vite did not come up at ${url} within 45s`);
}

// ------------------------------------------------------------- browser
const GPU_ARGS = [
  '--use-angle=metal',
  '--enable-unsafe-swiftshader',
  '--ignore-gpu-blocklist',
  '--enable-gpu-rasterization',
  '--enable-zero-copy',
  '--disable-frame-rate-limit',
  '--disable-gpu-vsync',
  '--force-color-profile=srgb',
  '--disable-lcd-text',
  '--font-render-hinting=none',
  '--hide-scrollbars',
  '--mute-audio',
  '--disable-background-timer-throttling',
  '--disable-renderer-backgrounding',
  '--disable-backgrounding-occluded-windows',
];

async function launch() {
  return chromium.launch({
    headless: CONFIG.headless,
    args: GPU_ARGS,
    // A real GPU path gives correct-looking output; swiftshader is the fallback.
    chromiumSandbox: false,
  });
}

// --------------------------------------------------------------- capture
async function preparePage(browser) {
  const ctx = await browser.newContext({
    viewport: { width: CONFIG.width, height: CONFIG.height },
    deviceScaleFactor: CONFIG.pixelRatio,
    reducedMotion: 'no-preference',
    colorScheme: 'dark',
  });
  const page = await ctx.newPage();

  const consoleErrors = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text());
    else if (msg.type() === 'warning' && /THREE|WebGL|shader/i.test(msg.text())) consoleErrors.push('[warn] ' + msg.text());
  });
  page.on('pageerror', (err) => consoleErrors.push('[pageerror] ' + err.message));
  page.on('requestfailed', (req) => {
    if (!/favicon/.test(req.url())) consoleErrors.push(`[404] ${req.url()}`);
  });

  log(`• navigating ${CONFIG.url}`);
  await page.goto(CONFIG.url, { waitUntil: 'domcontentloaded', timeout: CONFIG.timeout });

  const gl = await page.evaluate(() => {
    const c = document.createElement('canvas');
    const g = c.getContext('webgl2');
    if (!g) return { ok: false };
    const dbg = g.getExtension('WEBGL_debug_renderer_info');
    return { ok: true, renderer: dbg ? g.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : 'unknown' };
  });
  if (!gl.ok) throw new Error('WebGL2 unavailable in the capture browser');
  log(`• GL: ${gl.renderer}`);

  log('• waiting for __GAME__.ready…');
  await page.waitForFunction(() => window.__GAME__ && window.__GAME__.ready, null, { timeout: CONFIG.timeout });
  await page.evaluate(() => window.__GAME__.ready);
  log('• game ready');

  return { page, ctx, consoleErrors };
}

async function captureShot(page, shot) {
  const {
    scenario, opts = {}, advance = 0, seed = 0x5eed1234,
    w = CONFIG.width, h = CONFIG.height, pixelRatio = CONFIG.pixelRatio,
    camera = null, freezeTime = 0, hideUI = false, settleFrames = 3, waitMs = 0,
  } = shot;

  const result = await page.evaluate(async (s) => {
    const G = window.__GAME__;
    G.clearErrors();
    G.pause();
    G.setViewport(s.w, s.h, s.pixelRatio);
    G.setSeed(s.seed);
    if (s.freezeTime !== null && s.freezeTime !== undefined) G.freezeTime(s.freezeTime);

    if (s.scenario) await G.loadScenario(s.scenario, s.opts);
    if (s.camera) G.setCamera(s.camera);
    if (s.advance > 0) G.advance(s.advance);

    document.getElementById('boot')?.classList.add('hidden');
    const uiRoot = document.getElementById('ui-root');
    if (uiRoot) uiRoot.style.visibility = s.hideUI ? 'hidden' : 'visible';

    // Let any lazily-compiled shader / decoded texture land, then settle frames.
    await G.game.waitForAssets();
    for (let i = 0; i < s.settleFrames; i++) {
      G.renderFrame();
      await new Promise((r) => requestAnimationFrame(r));
    }
    G.renderFrame();

    return { errors: G.errors(), stats: G.stats(), camera: G.getCamera() };
  }, { scenario, opts, advance, seed, w, h, pixelRatio, camera, freezeTime, hideUI, settleFrames });

  if (waitMs) await page.waitForTimeout(waitMs);

  await page.setViewportSize({ width: w, height: h });
  const buf = await page.screenshot({ type: 'png', animations: 'disabled', scale: 'css' });
  return { buf, ...result };
}

// ------------------------------------------------------------------ main
async function main() {
  let server = null;
  let browser = null;
  const failures = [];

  try {
    if (!CONFIG.url) CONFIG.url = `http://127.0.0.1:${await freePort()}/`;
    server = await ensureServer(CONFIG.url);
    browser = await launch();
    const { page, consoleErrors } = await preparePage(browser);

    // Build the shot list.
    let shots;
    let defaults = {};
    if (args.manifest) {
      const manifest = JSON.parse(await readFile(path.resolve(ROOT, args.manifest), 'utf8'));
      defaults = manifest.defaults || {};
      shots = manifest.shots || [];
    } else {
      shots = [{
        name: args.name || args.scenario || 'shot',
        scenario: args.scenario || null,
        advance: +(args.advance || 0),
        seed: args.seed ? +args.seed : undefined,
        camera: args.camera ? JSON.parse(args.camera) : null,
        opts: args.opts ? JSON.parse(args.opts) : {},
        hideUI: !!args.hideUI,
        freezeTime: args.freezeTime !== undefined ? +args.freezeTime : 0,
      }];
    }

    const available = await page.evaluate(() => window.__GAME__.listScenarios());
    log(`• scenarios: ${available.join(', ') || '(none registered)'}`);

    await mkdir(CONFIG.outdir, { recursive: true });
    const results = [];

    for (const raw of shots) {
      const shot = { ...defaults, ...raw };
      const name = shot.name || shot.scenario || `shot-${results.length}`;
      const outPath = args.out
        ? path.resolve(ROOT, args.out)
        : path.join(CONFIG.outdir, `${name}.png`);

      process.stdout.write(`  → ${name} … `);
      try {
        const { buf, errors, stats } = await captureShot(page, shot);
        await mkdir(path.dirname(outPath), { recursive: true });
        await writeFile(outPath, buf);
        const bad = errors.filter((e) => !/^\[warn\]/.test(e));
        if (bad.length) failures.push({ name, errors: bad });
        console.log(`ok  ${stats.drawCalls} draws / ${(stats.triangles / 1000).toFixed(0)}k tris${bad.length ? `  ⚠ ${bad.length} errors` : ''}`);
        results.push({ name, path: outPath, stats, errors });
      } catch (err) {
        console.log(`FAIL  ${err.message}`);
        failures.push({ name, errors: [err.message] });
      }
    }

    const pageErrs = consoleErrors.filter((e) => !/^\[warn\]/.test(e));
    if (pageErrs.length) {
      console.error('\n✗ page console errors:');
      for (const e of [...new Set(pageErrs)].slice(0, 30)) console.error('   ' + e);
      failures.push({ name: '(page)', errors: pageErrs });
    }

    // Optional perf pass — the performance critic grades against the budget in
    // docs/CONTRACT.md section 6. Runs live (unpaused) so it measures the real
    // frame loop, not the harness's single-frame renders.
    let perf = null;
    if (args.profile) {
      const scen = args.profileScenario || 'battle-heavy';
      const secs = +(args.profileSeconds || 5);
      process.stdout.write(`  → profiling "${scen}" for ${secs}s … `);
      perf = await page.evaluate(async ({ scen, secs }) => {
        const G = window.__GAME__;
        G.clearErrors();
        G.unfreezeTime();
        await G.loadScenario(scen, {});
        G.resume();
        const p = await G.profile(secs);
        G.pause();
        return { ...p, scenario: scen, errors: G.errors() };
      }, { scen, secs });
      const budgetOk = perf.p95 <= 16.6 && perf.drawCalls <= 350 && perf.triangles <= 1_200_000;
      console.log(`p50 ${perf.p50}ms  p95 ${perf.p95}ms  p99 ${perf.p99}ms  ${perf.drawCalls} draws  ${(perf.triangles / 1000).toFixed(0)}k tris  ${budgetOk ? '✓ within budget' : '✗ OVER BUDGET'}`);
      perf.withinBudget = budgetOk;
      if (!budgetOk) failures.push({ name: '(perf)', errors: [`p95=${perf.p95}ms draws=${perf.drawCalls} tris=${perf.triangles}`] });
    }

    const summaryPath = path.join(CONFIG.outdir, '_capture-report.json');
    await writeFile(summaryPath, JSON.stringify({ results, failures, perf, gl: true }, null, 2));
    log(`\n• ${results.length} shot(s) → ${CONFIG.outdir}`);
    log(`• report → ${summaryPath}`);

  } finally {
    await browser?.close();
    if (server) { try { process.kill(-server.pid); } catch { server.kill('SIGTERM'); } }
  }

  if (failures.length) {
    console.error(`\n✗ ${failures.length} failing shot(s) — do not grade these frames.`);
    process.exit(1);
  }
  log('\n✓ all shots clean');
}

main().catch((err) => { console.error('✗', err); process.exit(1); });
