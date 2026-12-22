#!/usr/bin/env node
/*
 * Screenshots the whole flow (title, wave card, upgrade draft, boss, victory, defeat, browse) from
 * the static export, using the ?qa=1 bridge to skip the fighting.
 *
 *   npm run build && NODE_PATH=$(npm root -g) node scripts/screens.cjs <outDir>
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');

const ROOT = path.resolve(__dirname, '..', 'out');
const OUT = path.resolve(process.argv[2] || '.screens');
const MIME = { '.html': 'text/html', '.js': 'application/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' };

const serve = () =>
  new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      let file = path.join(ROOT, decodeURIComponent(new URL(req.url, 'http://x').pathname));
      if (fs.existsSync(file) && fs.statSync(file).isDirectory()) file = path.join(file, 'index.html');
      if (!file.startsWith(ROOT) || !fs.existsSync(file)) return res.writeHead(404).end();
      res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' });
      fs.createReadStream(file).pipe(res);
    });
    server.listen(0, '127.0.0.1', () => resolve({ server, url: `http://127.0.0.1:${server.address().port}` }));
  });

(async () => {
  if (!fs.existsSync(path.join(ROOT, 'index.html'))) throw new Error('Run `npm run build` first.');
  fs.mkdirSync(OUT, { recursive: true });
  const { server, url } = await serve();
  const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const page = await browser.newPage({ viewport: { width: 1440, height: 810 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));

  const shot = async (name) => {
    await page.screenshot({ path: path.join(OUT, `${name}.png`) });
    console.log('captured', name);
  };
  const qa = (fn) => page.evaluate(fn);
  const draft = () => page.waitForSelector('[aria-label="Choose an upgrade"]', { timeout: 40000 });

  await page.goto(`${url}/?qa=1`);
  await page.waitForTimeout(2500);
  await shot('1_title');
  await page.keyboard.press('Enter');
  await page.waitForTimeout(1200);
  await page.mouse.move(720, 420);
  await shot('2_first_wave');

  for (let wave = 1; wave <= 5; wave++) {
    await qa(() => window.__MESO_QA__.clearWave());
    await draft();
    await page.waitForTimeout(800);
    if (wave === 1) await shot('3_upgrade_draft');
    await page.keyboard.press('Digit1');
    await page.waitForSelector('[aria-label="Choose an upgrade"]', { state: 'detached' });
  }
  await page.waitForSelector('.boss', { timeout: 40000 });
  await page.waitForTimeout(2500);
  await shot('4_boss');
  await qa(() => window.__MESO_QA__.clearWave());
  await page.waitForSelector('[aria-label="Victory"]', { timeout: 60000 });
  await page.waitForTimeout(1200);
  await shot('5_victory');

  await page.keyboard.press('Enter');
  await page.waitForTimeout(1200);
  await qa(() => window.__MESO_QA__.failRun());
  await page.waitForSelector('[aria-label="Defeat"]', { timeout: 30000 });
  await page.waitForTimeout(1200);
  await shot('6_defeat');
  await page.getByRole('button', { name: /Browse the portfolio/ }).click();
  await page.waitForTimeout(1500);
  await shot('7_browse');

  // The music lives on a remote host; a blocked download there is not a game error
  const real = errors.filter((e) => !e.includes('ERR_TUNNEL_CONNECTION_FAILED'));
  console.log(`errors: ${real.length}`, real.slice(0, 5));
  await browser.close();
  server.close();
  process.exit(real.length ? 1 : 0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
