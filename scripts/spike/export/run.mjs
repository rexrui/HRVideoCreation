/**
 * ADR-0012 Spike 一键实证 Runner。
 *
 * 做四件事：
 *  1. 起两个零依赖静态服务（普通 / COOP+COEP），分别取证跨域隔离与 SAB；
 *  2. 用仓库已装的 playwright-core 驱动 Chromium 跑 A/C/B 三条合成路线，
 *     另在系统 Google Chrome 与 Playwright WebKit（Safari 内核）取能力矩阵；
 *  3. 对每个产物做 ffprobe（分辨率/时长/编码/音轨）；
 *  4. 用 verify.html 在 Chromium 与 WebKit 实际加载/seek/播放产物。
 *
 * 用法：node scripts/spike/export/run.mjs
 * 可选：HEADFUL=1 显示浏览器窗口；SKIP_FFMPEG=1 跳过 ffmpeg.wasm 路线。
 * 产物：scripts/spike/export/out/* 与 out/evidence.json。
 */
import { createRequire } from 'node:module';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { readdirSync, readFileSync, writeFileSync, existsSync, globSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { startServer } from './server.mjs';

const execFileAsync = promisify(execFile);
const HERE = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(HERE, '../../..');
const OUT_DIR = join(HERE, 'out');

function loadPlaywrightCore() {
  const require = createRequire(import.meta.url);
  const candidates = [
    process.env.PLAYWRIGHT_CORE_PATH,
    join(REPO_ROOT, 'node_modules/playwright-core'),
    join(REPO_ROOT, '../HRVideoCreation/node_modules/playwright-core'),
    ...globSync(join(REPO_ROOT, '../HRVideoCreation/node_modules/.pnpm/playwright-core@*/node_modules/playwright-core')),
    ...globSync(join(REPO_ROOT, 'node_modules/.pnpm/playwright-core@*/node_modules/playwright-core')),
  ].filter(Boolean);
  for (const candidate of candidates) {
    try {
      const pw = require(candidate);
      if (pw?.chromium) {
        console.log(`[runner] playwright-core <- ${candidate}`);
        return pw;
      }
    } catch { /* try next */ }
  }
  throw new Error('找不到 playwright-core；可用 PLAYWRIGHT_CORE_PATH 指定');
}

const pw = loadPlaywrightCore();

/** WebKit 用仓库外已缓存的 playwright 1.51（与 ~/Library/Caches/ms-playwright/webkit-2140 匹配）。 */
function loadWebKitPlaywright() {
  const require = createRequire(import.meta.url);
  const candidates = [
    process.env.PLAYWRIGHT_WEBKIT_CORE_PATH,
    '/Users/RexHua/node_modules/playwright-core',
    '/Users/RexHua/node_modules/playwright',
    join(REPO_ROOT, 'node_modules/playwright-core'),
    ...globSync(join(REPO_ROOT, '../HRVideoCreation/node_modules/.pnpm/playwright-core@*/node_modules/playwright-core')),
  ].filter(Boolean);
  for (const candidate of candidates) {
    try {
      const mod = require(candidate);
      if (mod?.webkit) {
        console.log(`[runner] webkit playwright <- ${candidate}`);
        return mod;
      }
    } catch { /* next */ }
  }
  console.warn('[runner] 未找到可驱动已缓存 WebKit 的 playwright，回退主版本（可能需要 npx playwright install webkit）');
  return pw;
}
const pwWk = loadWebKitPlaywright();

const HEADFUL = process.env.HEADFUL === '1';
const CHROMIUM_ARGS = ['--autoplay-policy=no-user-gesture-required', '--disable-background-timer-throttling'];

async function collectCapabilities(browserName, launchOptions = {}) {
  const engine = browserName === 'webkit' ? pwWk : pw;
  const browser = await engine[browserName].launch({ headless: !HEADFUL, args: CHROMIUM_ARGS, ...launchOptions });
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e?.stack ?? e)));
  await page.goto('http://127.0.0.1:8799/public/lab.html?autorun=cap', { waitUntil: 'load' });
  await page.waitForFunction(() => window.__spike?.done === true, { timeout: 60_000 });
  const caps = await page.evaluate(() => window.__spike.metrics);
  caps.browserLabel = launchOptions.label ?? browserName;
  caps.pageErrors = errors;
  await browser.close();
  return caps;
}

async function runRoute(route, { query = '', port = 8799, timeoutMs = 240_000 } = {}) {
  const browser = await pw.chromium.launch({ headless: !HEADFUL, args: CHROMIUM_ARGS });
  const context = await browser.newContext();
  const page = await context.newPage();
  const consoleErrors = [];
  const pageErrors = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text());
  });
  page.on('pageerror', (e) => pageErrors.push(String(e?.stack ?? e)));

  const url = `http://127.0.0.1:${port}/public/lab.html?autorun=${route}${query}`;
  console.log(`[runner] route ${route} <- ${url}`);
  await page.goto(url, { waitUntil: 'load' });
  let result;
  try {
    await page.waitForFunction(() => window.__spike?.done === true, { timeout: timeoutMs });
    result = await page.evaluate(() => window.__spike);
  } catch (error) {
    const logTail = await page.locator('#log').textContent().catch(() => '');
    result = { done: true, error: `runner timeout/failure: ${error.message}`, logTail };
  }
  result.consoleErrors = consoleErrors;
  result.pageErrors = pageErrors;
  await context.close();
  await browser.close();
  return result;
}

async function verifyInBrowser(browserKind, filePath) {
  const engine = browserKind === 'webkit' ? pwWk : pw;
  const browser = await engine[browserKind].launch({ headless: !HEADFUL, args: CHROMIUM_ARGS });
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(`http://127.0.0.1:8799/public/verify.html?file=${encodeURIComponent(filePath)}`, { waitUntil: 'load' });
  await page.waitForFunction(() => window.__verify?.done === true, { timeout: 30_000 });
  const report = await page.evaluate(() => window.__verify);
  report.browser = browserKind;
  report.pageErrors = errors;
  await browser.close();
  return report;
}

async function ffprobe(file) {
  const path = join(OUT_DIR, file);
  if (!existsSync(path)) return { file, missing: true };
  const { stdout } = await execFileAsync('ffprobe', [
    '-v', 'error',
    '-show_entries', 'format=duration,size,bit_rate:stream=index,codec_type,codec_name,profile,width,height,r_frame_rate,sample_rate,channels,pix_fmt',
    '-of', 'json',
    path,
  ]);
  return { file, ...JSON.parse(stdout) };
}

async function main() {
  const server = await startServer(8799);
  const coepServer = await startServer(8800, { coep: true });
  const evidence = { startedAt: new Date().toISOString(), node: process.version, headful: HEADFUL, capabilities: {}, routes: {}, playback: {}, ffprobe: {} };

  const ONLY = process.env.ONLY ? process.env.ONLY.split(',').map((s) => s.trim()) : null;
  const want = (name) => !ONLY || ONLY.includes(name);

  // 1) 能力矩阵：bundled Chromium / 系统 Chrome / WebKit / Firefox(可选)
  const capJobs = [
    want('cap-chromium') && ['chromium-bundled', () => collectCapabilities('chromium', { label: 'chromium-bundled' })],
    want('cap-chrome') && ['chrome-system', () => collectCapabilities('chromium', { label: 'chrome-system', channel: 'chrome' })],
    want('cap-webkit') && ['webkit', () => collectCapabilities('webkit', { label: 'webkit' })],
    want('cap-firefox') && ['firefox', () => collectCapabilities('firefox', { label: 'firefox' })],
    want('cap-coep') && ['chromium-coep', async () => {
      const browser = await pw.chromium.launch({ headless: !HEADFUL, args: CHROMIUM_ARGS });
      const page = await browser.newPage();
      await page.goto('http://127.0.0.1:8800/public/lab.html?autorun=cap', { waitUntil: 'load' });
      await page.waitForFunction(() => window.__spike?.done === true, { timeout: 60_000 });
      const caps = await page.evaluate(() => window.__spike.metrics);
      caps.browserLabel = 'chromium-coep(COOP+COEP)';
      await browser.close();
      return caps;
    }],
  ].filter(Boolean);
  for (const [label, job] of capJobs) {
    try {
      evidence.capabilities[label] = await job();
      console.log(`[runner] caps ${label}: WR=${evidence.capabilities[label].hasWebCodecs} MR=${evidence.capabilities[label].hasMediaRecorder} isolated=${evidence.capabilities[label].crossOriginIsolated}`);
    } catch (error) {
      evidence.capabilities[label] = { fatal: String(error?.message ?? error) };
      console.warn(`[runner] caps ${label} failed: ${error.message}`);
    }
  }

  // 2) 三条路线（Chromium）+ 音频边界变体
  let routeSpecs = [
    { id: 'rec-vp9', autorun: 'rec-vp9' },
    { id: 'rec-vp8', autorun: 'rec-vp8' },
    { id: 'rec-mp4', autorun: 'rec-mp4' },
    { id: 'webcodecs', autorun: 'webcodecs' },
    { id: 'webcodecs-silent', autorun: 'webcodecs', query: '&asset=silent&tag=silent' },
    { id: 'webcodecs-mute', autorun: 'webcodecs', query: '&mute=1&tag=mute' },
  ];
  if (process.env.SKIP_FFMPEG !== '1') routeSpecs.push({ id: 'ffmpeg', autorun: 'ffmpeg' });
  if (ONLY) routeSpecs = routeSpecs.filter((r) => ONLY.includes(r.id));
  for (const spec of routeSpecs) {
    const timeout = spec.id === 'ffmpeg' ? 420_000 : 180_000;
    evidence.routes[spec.id] = await runRoute(spec.autorun, { query: spec.query ?? '', timeoutMs: timeout });
    const status = evidence.routes[spec.id].error
      ? `ERROR: ${evidence.routes[spec.id].error}`
      : `OK ${evidence.routes[spec.id].metrics?.bytes ?? '?'} bytes`;
    console.log(`[runner] ${spec.id}: ${status}`);
  }

  // 3) ffprobe 全部产物
  const files = readdirSync(OUT_DIR).filter((f) => /\.(mp4|webm)$/.test(f));
  for (const file of files) {
    evidence.ffprobe[file] = await ffprobe(file);
  }

  // 4) 产物在 Chromium / WebKit 的真实播放验证（含 ffmpeg 标准 H.264/AAC 对照样本，
  //    用于区分“产物不合规”与“Playwright OSS WebKit 不含专利解码器”的环境限制）
  const verifyTargets = [
    ...files.map((file) => ({ key: file, path: `/out/${file}` })),
    { key: 'control-fixture-h264-aac.mp4', path: '/public/assets/demo-a-8s-aac.mp4' },
  ];
  for (const target of verifyTargets) {
    evidence.playback[target.key] = {};
    for (const kind of ['chromium', 'webkit']) {
      try {
        evidence.playback[target.key][kind] = await verifyInBrowser(kind, target.path);
        const r = evidence.playback[target.key][kind];
        console.log(`[runner] verify ${target.key} in ${kind}: ok=${r.ok} code=${r.mediaErrorCode ?? '-'}`);
      } catch (error) {
        evidence.playback[target.key][kind] = { fatal: String(error?.message ?? error) };
        console.warn(`[runner] verify ${target.key} in ${kind} failed: ${error.message}`);
      }
    }
  }

  evidence.finishedAt = new Date().toISOString();
  writeFileSync(join(OUT_DIR, 'evidence.json'), JSON.stringify(evidence, null, 2));
  console.log(`[runner] evidence -> ${join(OUT_DIR, 'evidence.json')}`);

  server.close();
  coepServer.close();
  process.exit(0);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
