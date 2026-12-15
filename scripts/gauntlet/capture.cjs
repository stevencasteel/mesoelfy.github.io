#!/usr/bin/env node
/*
 * Gauntlet capture harness.
 *
 * Serves the static export in ./out, drives the ?qa=1 bridge (window.__MESO_QA__)
 * with deterministic fixed-step simulation, and writes a numbered screenshot suite
 * (00_..06_) plus telemetry.json for the Blind Critic.
 *
 * Usage: npm run build && node scripts/gauntlet/capture.cjs <outDir>
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');

const ROOT = path.resolve(__dirname, '..', '..', 'out');
const OUT_DIR = path.resolve(process.argv[2] || path.join(process.cwd(), '.gauntlet-capture'));
const VIEWPORT = { width: 1600, height: 900 };

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.txt': 'text/plain',
  '.xml': 'application/xml',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
};

function startServer() {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const urlPath = decodeURIComponent(new URL(req.url, 'http://x').pathname);
      let filePath = path.join(ROOT, urlPath);
      if (!filePath.startsWith(ROOT)) {
        res.writeHead(403);
        res.end();
        return;
      }
      if (fs.existsSync(filePath) && fs.statSync(filePath).isDirectory()) {
        filePath = path.join(filePath, 'index.html');
      }
      if (!fs.existsSync(filePath) && fs.existsSync(filePath + '.html')) {
        filePath = filePath + '.html';
      }
      if (!fs.existsSync(filePath)) {
        res.writeHead(404);
        res.end('not found');
        return;
      }
      res.writeHead(200, { 'Content-Type': MIME[path.extname(filePath)] || 'application/octet-stream' });
      fs.createReadStream(filePath).pipe(res);
    });
    server.listen(0, '127.0.0.1', () => resolve(server));
  });
}

async function main() {
  if (!fs.existsSync(path.join(ROOT, 'index.html'))) {
    console.error('No static export found in ./out — run `npm run build` first.');
    process.exit(1);
  }
  fs.mkdirSync(OUT_DIR, { recursive: true });

  const server = await startServer();
  const port = server.address().port;
  const base = `http://127.0.0.1:${port}`;

  const browser = await chromium.launch({
    args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'],
  });
  const context = await browser.newContext({ viewport: VIEWPORT, deviceScaleFactor: 1 });
  const page = await context.newPage();

  const consoleErrors = [];
  const consoleWarnings = [];
  const pageErrors = [];
  const failedRequests = [];
  const externalRequests = new Set();

  page.on('console', (msg) => {
    const text = msg.text();
    if (msg.type() === 'error') consoleErrors.push(text);
    else if (msg.type() === 'warning') consoleWarnings.push(text);
  });
  page.on('pageerror', (err) => pageErrors.push(String(err && err.message ? err.message : err)));
  page.on('requestfailed', (req) => {
    failedRequests.push({ url: req.url(), failure: req.failure() ? req.failure().errorText : 'unknown' });
  });
  page.on('request', (req) => {
    const u = req.url();
    if (!u.startsWith(base) && !u.startsWith('data:') && !u.startsWith('blob:')) externalRequests.add(new URL(u).host);
  });

  const shots = [];
  const settle = async (frames = 4) => {
    await page.evaluate(
      (n) =>
        new Promise((resolve) => {
          let i = 0;
          const tick = () => (++i >= n ? resolve() : requestAnimationFrame(tick));
          requestAnimationFrame(tick);
        }),
      frames
    );
  };
  const qa = (fn, arg) => page.evaluate(fn, arg);
  const telemetry = () => qa(() => (window.__MESO_QA__ ? window.__MESO_QA__.getTelemetry() : null));

  // Freeze the real-time engine loop (rendering continues) so the HUD, the
  // screenshot and the telemetry all describe the same simulation instant.
  const freeze = (on) =>
    qa((v) => {
      const b = window.__MESO_QA__;
      if (b && typeof b.setRealtimeFrozen === 'function') b.setRealtimeFrozen(v);
    }, on);

  const snap = async (name, description) => {
    const file = path.join(OUT_DIR, `${name}.png`);
    await settle(6);
    const t = await telemetry();
    await page.screenshot({ path: file });
    shots.push({ file: `${name}.png`, description, telemetry: t });
    console.log(`captured ${name}`);
  };

  const t0 = Date.now();
  await page.goto(`${base}/?qa=1`, { waitUntil: 'load' });
  await page.mouse.move(VIEWPORT.width - 40, VIEWPORT.height - 40);
  await page.waitForTimeout(3500);
  await snap('00_boot_sequence', 'Cold load: intro boot sequence before the player initializes the OS.');

  await page.waitForFunction(() => !!window.__MESO_QA__, null, { timeout: 30000 });
  await qa(() => window.__MESO_QA__.skipBoot());
  await page.waitForTimeout(2500);
  // From here on the simulation advances only through fixed-step stepSim calls.
  await freeze(true);
  await qa(() => window.__MESO_QA__.restoreArena(true));
  await page.mouse.move(VIEWPORT.width / 2, VIEWPORT.height * 0.55);
  await qa(() => window.__MESO_QA__.jumpScenario('MEM_LEAK_SWARM', true));
  await qa(() => window.__MESO_QA__.stepSim(1.6));
  await settle();
  await snap('01_dashboard_opening_wave', 'OS dashboard live, Sector stage 1 (MEM_LEAK_SWARM) opening wave ~1.6s in.');

  await qa(() => window.__MESO_QA__.restoreArena(true));
  await qa(() => window.__MESO_QA__.jumpScenario('FIREWALL_LOCKDOWN', true));
  await page.mouse.move(VIEWPORT.width * 0.42, VIEWPORT.height * 0.6);
  await qa(() => window.__MESO_QA__.stepSim(4.5));
  await settle();
  await snap('02_mid_combat', 'Stage 2 (FIREWALL_LOCKDOWN) mid-combat ~4.5s in, player auto-firing.');

  // Walk the ladder in order: ROOTKIT_SIEGE (stage 3) plays briefly before KERNEL_PANIC (stage 4).
  await qa(() => window.__MESO_QA__.restoreArena(true));
  await qa(() => window.__MESO_QA__.jumpScenario('ROOTKIT_SIEGE', true));
  await qa(() => window.__MESO_QA__.stepSim(1.5));
  await qa(() => window.__MESO_QA__.jumpScenario('KERNEL_PANIC', true));
  await page.mouse.move(VIEWPORT.width * 0.58, VIEWPORT.height * 0.5);
  await qa(() => window.__MESO_QA__.stepSim(7));
  await qa(() => window.__MESO_QA__.triggerOverclock('identity'));
  await qa(() => window.__MESO_QA__.stepSim(0.25));
  await settle();
  await snap('03_escalation_panel_pressure', 'Stage 3 (ROOTKIT_SIEGE) played 1.5s, then Stage 4 (KERNEL_PANIC) ~7s in: panel raids/hijacks under pressure + IDENTITY overclock just triggered.');

  await qa(() => window.__MESO_QA__.setOverdrive(100));
  await page.keyboard.down('KeyQ');
  await qa(() => window.__MESO_QA__.stepSim(0.1));
  await page.keyboard.up('KeyQ');
  await qa(() => window.__MESO_QA__.stepSim(0.7));
  await settle();
  await snap('04_overdrive_spectacle', 'OVERDRIVE activated (meter 100 + Q) during KERNEL_PANIC, ~0.8s into the surge.');

  await qa(() => window.__MESO_QA__.restoreArena(true));
  await qa(() => window.__MESO_QA__.jumpScenario('BOSS_OVERLORD', true));
  await qa(() => window.__MESO_QA__.setBossPhase(1));
  await page.mouse.move(VIEWPORT.width / 2, VIEWPORT.height * 0.72);
  await qa(() => window.__MESO_QA__.stepSim(2.2));
  await settle();
  await snap('05_boss_phase1', 'Boss stage (BOSS_OVERLORD) phase 1, ~2.2s after materialization.');

  // Pass through phase II on the way to the phase III climax.
  await qa(() => window.__MESO_QA__.setBossPhase(2));
  await qa(() => window.__MESO_QA__.stepSim(1.5));
  await qa(() => window.__MESO_QA__.setBossPhase(3));
  await qa(() => window.__MESO_QA__.stepSim(2.6));
  await settle();
  await snap('06_boss_phase3_climax', 'Boss phase 2 for 1.5s, then phase 3 climax ~2.6s after that phase change.');

  const finalTelemetry = await telemetry();
  const report = {
    capturedAt: new Date().toISOString(),
    viewport: VIEWPORT,
    renderer: 'headless chromium, SwiftShader software WebGL',
    simulation: 'after boot, real-time engine updates are frozen; the sim advances only via fixed 1/60s stepSim ticks so HUD, screenshot and telemetry share one instant',
    wallClockSeconds: Math.round((Date.now() - t0) / 100) / 10,
    consoleErrorCount: consoleErrors.length,
    pageErrorCount: pageErrors.length,
    consoleErrors,
    pageErrors,
    consoleWarnings: Array.from(new Set(consoleWarnings)).slice(0, 40),
    failedRequests,
    externalHostsRequested: Array.from(externalRequests),
    shots,
    finalTelemetry,
  };
  fs.writeFileSync(path.join(OUT_DIR, 'telemetry.json'), JSON.stringify(report, null, 2));
  console.log(`consoleErrors=${consoleErrors.length} pageErrors=${pageErrors.length} failedRequests=${failedRequests.length}`);

  await browser.close();
  server.close();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
