#!/usr/bin/env node
/* global window */
/**
 * M1.5-C1 真实编码验证 + R1 帧精确证据（ADR-0012 §8/§9-R1/R8/R9；任务 C1-6/8）。
 *
 * 做四件事（全部本机可复现，CI 是否跑 ffprobe 由 C4 与 ubuntu ffmpeg 协商）：
 *  1. 确保烧帧号 fixture（缺失则调 make_fixtures.py，Pillow 生成 + ffmpeg 编码）；
 *  2. 确保 apps/web/dist 含 export-harness.html（缺则跑 pnpm build），
 *     起 vite preview（默认 4317）；
 *  3. Playwright chromium 打开 export-harness.html，走**产品代码**
 *     renderVideo 真实编码 4 个规格组合（720×1280 / 1080×1920 / 1920×1080 /
 *     1080×1080，R9），回收 MP4 base64 与每帧 16×16 源帧指纹；
 *  4. ffprobe 断言 h264/yuv420p/30fps/90 帧/尺寸 + moov 前置（R8/§8.1），
 *     并把浏览器顺序 seek 得到的帧指纹与 ffmpeg 顺序解码的 fixture 帧做
 *     逐帧最优匹配（90/90、无重复/跳帧）——R1 自动化证据。
 *
 * 可选 --long：追加 2 个 30s 长 GOP 样本（各 900 帧，R1 长 GOP 要求）。
 * 产物与 evidence.json 写 .fixtures-cache/export-verify/（gitignore）。
 *
 * 用法：node scripts/export-verify/verify.mjs [--port 4317] [--skip-build] [--long]
 */
import { spawn, spawnSync } from 'node:child_process';
import {
  createReadStream,
  existsSync,
  mkdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { createServer } from 'node:http';
import { dirname, join, normalize, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { chromium } from '@playwright/test';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const webDir = join(repoRoot, 'apps/web');
const cacheDir = join(repoRoot, '.fixtures-cache', 'export-verify');
const outDir = join(cacheDir, 'out');
mkdirSync(outDir, { recursive: true });

const args = new Set(process.argv.slice(2));
const PORT = Number(process.env.EXPORT_VERIFY_PORT ?? 4317);
const FIXTURE_PORT = Number(process.env.EXPORT_FIXTURE_PORT ?? 4319);
const BASE_URL = `http://127.0.0.1:${PORT}`;
const FIXTURE_BASE_URL = `http://127.0.0.1:${FIXTURE_PORT}`;
const RUN_LONG = args.has('--long');
const SKIP_BUILD = args.has('--skip-build');
const ONLY = [...args]
  .find((a) => a.startsWith('--only='))
  ?.slice('--only='.length);

const SHORT_FIXTURE = 'frameburn-720x1280-3s.mp4';
const LONG_FIXTURES = [
  'frameburn-longgop-a-720x1280-30s.mp4',
  'frameburn-longgop-b-1280x720-30s.mp4',
];

const CASES = [
  {
    id: '720x1280-9x16',
    fixture: SHORT_FIXTURE,
    width: 720,
    height: 1280,
    resolution: '720',
    ratio: '9:16',
    frames: 90,
    r1: true,
  },
  {
    id: '1080x1920-9x16',
    fixture: SHORT_FIXTURE,
    width: 1080,
    height: 1920,
    resolution: '1080',
    ratio: '9:16',
    frames: 90,
  },
  {
    id: '1920x1080-16x9',
    fixture: SHORT_FIXTURE,
    width: 1920,
    height: 1080,
    resolution: '1080',
    ratio: '16:9',
    frames: 90,
  },
  {
    id: '1080x1080-1x1',
    fixture: SHORT_FIXTURE,
    width: 1080,
    height: 1080,
    resolution: '1080',
    ratio: '1:1',
    frames: 90,
  },
];

if (RUN_LONG) {
  CASES.push(
    {
      id: 'longgop-a-720x1280-30s',
      fixture: LONG_FIXTURES[0],
      width: 720,
      height: 1280,
      resolution: '720',
      ratio: '9:16',
      frames: 900,
      r1: true,
      timeoutMs: 600_000,
    },
    {
      id: 'longgop-b-1280x720-30s',
      fixture: LONG_FIXTURES[1],
      width: 1280,
      height: 720,
      resolution: '720',
      ratio: '16:9',
      frames: 900,
      r1: true,
      // 横屏 16:9 下按画框宽缩放的花字盒较大，posY=0.82 会压到 fixture
      // 底部条码带（R1 身份区）；R1 只验帧顺序，关闭花字避免遮挡。
      caption: false,
      timeoutMs: 600_000,
    },
  );
}

function run(cmd, cmdArgs, options = {}) {
  const result = spawnSync(cmd, cmdArgs, {
    cwd: repoRoot,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    ...options,
  });
  if (result.status !== 0 && !options.allowFailure) {
    throw new Error(
      `${cmd} ${cmdArgs.join(' ')} failed (${result.status}):\n${result.stderr ?? result.stdout}`,
    );
  }
  return result;
}

function ensureFixtures() {
  const needed = [SHORT_FIXTURE, ...(RUN_LONG ? LONG_FIXTURES : [])];
  const missing = needed.filter((name) => !existsSync(join(cacheDir, name)));
  if (missing.length === 0) return;
  console.log('生成缺失 fixture（Pillow + ffmpeg）…', missing);
  if (missing.includes(SHORT_FIXTURE)) {
    run('python3', [
      'scripts/export-verify/make_fixtures.py',
      '--name',
      'frameburn-720x1280-3s',
      '--width',
      '720',
      '--height',
      '1280',
      '--seconds',
      '3',
      '--gop',
      '60',
    ]);
  }
  if (RUN_LONG)
    run('python3', ['scripts/export-verify/make_fixtures.py', '--all']);
}

function ensureBuild() {
  const harnessHtml = join(webDir, 'dist', 'export-harness.html');
  if (SKIP_BUILD && existsSync(harnessHtml)) return;
  if (existsSync(harnessHtml)) return;
  console.log('未发现 dist/export-harness.html，执行 pnpm build…');
  run('pnpm', ['build'], { cwd: repoRoot, stdio: 'inherit' });
}

async function waitForServer() {
  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${BASE_URL}/export-harness.html`);
      if (res.ok) return;
    } catch {
      // 服务器未起，继续等。
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`preview server 在 ${BASE_URL} 60s 内未就绪`);
}

function startPreview() {
  const child = spawn(
    'pnpm',
    [
      'exec',
      'vite',
      'preview',
      '--host',
      '127.0.0.1',
      '--port',
      String(PORT),
      '--strictPort',
    ],
    { cwd: webDir, stdio: ['ignore', 'pipe', 'pipe'] },
  );
  child.stdout.on('data', (chunk) =>
    process.stdout.write(`[preview] ${chunk}`),
  );
  child.stderr.on('data', (chunk) =>
    process.stderr.write(`[preview] ${chunk}`),
  );
  return child;
}

/**
 * fixture 静态服务器：必须支持 HTTP Range（206）。Playwright route.fulfill
 * 不支持 Range，Chromium 媒体管线对 79KB 小文件也会发 Range 并在 200 全量
 * 响应下出现 seek 钳回 0（实测逐帧画面恒为首帧，R1 必然失败）。真实静态
 * 服务器 + CORS * 同时验证渲染器对跨域源设 crossOrigin=anonymous 的逻辑。
 */
function startFixtureServer() {
  const server = createServer((req, res) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    const pathname = decodeURIComponent((req.url ?? '/').split('?')[0] ?? '/');
    const file = normalize(join(cacheDir, pathname));
    if (!file.startsWith(cacheDir)) {
      res.writeHead(403);
      res.end();
      return;
    }
    let size;
    try {
      size = statSync(file).size;
    } catch {
      res.writeHead(404);
      res.end();
      return;
    }
    const range = req.headers.range;
    if (range) {
      const match = /bytes=(\d*)-(\d*)/.exec(range);
      let start = match?.[1] ? Number(match[1]) : 0;
      let end = match?.[2] ? Number(match[2]) : size - 1;
      if (start >= size) {
        res.writeHead(416, { 'Content-Range': `bytes */${size}` });
        res.end();
        return;
      }
      end = Math.min(end, size - 1);
      res.writeHead(206, {
        'Content-Range': `bytes ${start}-${end}/${size}`,
        'Accept-Ranges': 'bytes',
        'Content-Length': end - start + 1,
        'Content-Type': 'video/mp4',
      });
      createReadStream(file, { start, end }).pipe(res);
    } else {
      res.writeHead(200, {
        'Content-Length': size,
        'Accept-Ranges': 'bytes',
        'Content-Type': 'video/mp4',
      });
      createReadStream(file).pipe(res);
    }
  });
  return new Promise((resolvePromise, reject) => {
    server.on('error', reject);
    server.listen(FIXTURE_PORT, '127.0.0.1', () => resolvePromise(server));
  });
}

function ffprobe(file) {
  const result = run(
    'ffprobe',
    [
      '-v',
      'error',
      '-select_streams',
      'v:0',
      '-show_entries',
      'stream=codec_name,profile,width,height,pix_fmt,r_frame_rate,avg_frame_rate,nb_frames',
      '-show_entries',
      'format=duration',
      '-of',
      'json',
      file,
    ],
    { allowFailure: true },
  );
  if (result.status !== 0) throw new Error(`ffprobe 失败：${result.stderr}`);
  return JSON.parse(result.stdout);
}

/**
 * R1 帧身份解码：从**产物 MP4** 底部条码带逐帧解码 24bit 全局帧号。
 * 条码几何与 make_fixtures.py draw_frame 的底部条带严格同公式：
 *   pad=max(8, w//60)；cellW=(w-2pad)//24；cellH=max(24,h//40)；
 *   bx=pad；by=h-cellH-2pad。
 * 经 H.264 有损编码后巨大高对比色块仍可稳定二值化（阈值 100）。
 * 直接验证「顺序 seek → 绘制 → 编码 → 封装」全链路的帧顺序/重复/跳帧，
 * 比跨缩放路径的像素 MAE 更可靠（实测后者噪声大）。
 */
function barcodeCrop(width, height) {
  const pad = Math.max(8, Math.floor(width / 60));
  const cellWidth = Math.floor((width - 2 * pad) / 24);
  const stripWidth = cellWidth * 24;
  const cellHeight = Math.max(24, Math.floor(height / 40));
  const x = pad;
  const y = height - cellHeight - 2 * pad;
  return { stripWidth, cellHeight, x, y };
}

function readBarcodeSequence(mp4Path, width, height) {
  const crop = barcodeCrop(width, height);
  const result = run(
    'ffmpeg',
    [
      '-hide_banner',
      '-loglevel',
      'error',
      '-i',
      mp4Path,
      '-vf',
      `crop=${crop.stripWidth}:${crop.cellHeight}:${crop.x}:${crop.y},scale=24:1:flags=area,format=gray`,
      '-f',
      'rawvideo',
      '-pix_fmt',
      'gray',
      '-',
    ],
    { maxBuffer: 256 * 1024 * 1024, encoding: null },
  );
  const raw = result.stdout;
  const frameCount = Math.floor(raw.length / 24);
  const sequence = [];
  for (let f = 0; f < frameCount; f += 1) {
    let value = 0;
    for (let bit = 0; bit < 24; bit += 1) {
      if (raw[f * 24 + bit] > 100) value |= 1 << (23 - bit);
    }
    sequence.push(value);
  }
  return { crop, frameCount, sequence };
}

/** R1 汇总：解码序列必须恰为 0..N-1（顺序、无重复、无跳帧）。 */
function evaluateBarcodeR1(mp4Path, testCase) {
  const decoded = readBarcodeSequence(mp4Path, testCase.width, testCase.height);
  const mismatches = [];
  let adjacentDuplicates = 0;
  for (let i = 0; i < decoded.sequence.length; i += 1) {
    if (decoded.sequence[i] !== i)
      mismatches.push({ frame: i, decoded: decoded.sequence[i] });
    if (i > 0 && decoded.sequence[i] === decoded.sequence[i - 1])
      adjacentDuplicates += 1;
  }
  const exactOrder = decoded.sequence.filter((value, i) => value === i).length;
  return {
    method: 'burned-24bit-barcode-in-output-mp4',
    decodedFrames: decoded.frameCount,
    expectedFrames: testCase.frames,
    exactOrder,
    adjacentDuplicates,
    mismatchCount: mismatches.length,
    firstMismatches: mismatches.slice(0, 12),
    firstSequence: decoded.sequence.slice(0, 18),
    pass:
      decoded.frameCount === testCase.frames &&
      mismatches.length === 0 &&
      adjacentDuplicates === 0,
  };
}

async function runCase(browser, testCase) {
  const context = await browser.newContext({
    viewport: { width: 1280, height: 900 },
  });
  const page = await context.newPage();
  const pageErrors = [];
  page.on('pageerror', (error) => pageErrors.push(String(error)));

  const query = new URLSearchParams({
    fixture: `${FIXTURE_BASE_URL}/${testCase.fixture}`,
    width: String(testCase.width),
    height: String(testCase.height),
    resolution: testCase.resolution,
    ratio: testCase.ratio,
    durationMs: String((testCase.frames / 30) * 1000),
    caption: testCase.caption === false ? '0' : '1',
  });
  const url = `${BASE_URL}/export-harness.html?${query.toString()}`;
  console.log(`\n▶ [${testCase.id}] ${url}`);
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(
    () => {
      const h = window.__exportHarness;
      return h && (h.state === 'done' || h.state === 'error');
    },
    null,
    { timeout: testCase.timeoutMs ?? 180_000 },
  );
  const harness = await page.evaluate(() => window.__exportHarness);
  await context.close();

  if (!harness || harness.state === 'error') {
    throw new Error(
      `[${testCase.id}] harness 失败：${harness?.error ?? '未知'}\n${(harness?.logs ?? []).join('\n')}\n页面错误：${pageErrors.join('\n')}`,
    );
  }

  const mp4Path = join(outDir, `${testCase.id}.mp4`);
  writeFileSync(mp4Path, Buffer.from(harness.base64, 'base64'));
  const probe = ffprobe(mp4Path);
  const stream = probe.streams?.[0] ?? {};
  const buffer = readFileSync(mp4Path);
  const moovPos = buffer.indexOf(Buffer.from('moov'));
  const mdatPos = buffer.indexOf(Buffer.from('mdat'));

  // R8 / 甲SA G1 C1-G1-2 + PM 裁决（2026-12-26，分层 CI 策略）：
  // yuv420p(limited BT.709) 硬断言只保留在本 verify.mjs 的**系统 Chrome/Edge
  // channel** 产物通道（EXPORT_VERIFY_CHANNEL=chrome）；不塞进 Playwright 内置
  // Chromium 的三个 e2e project——该内置通道在 macOS headless 的 VideoToolbox
  // 路径已知忽略 VideoEncoderConfig.colorSpace 而出 yuvj420p/full-range
  // （环境已知问题，非产品代码缺陷）。C4 新增 ubuntu-latest 系统 chrome +
  // Pillow + ffmpeg 的 export-verify 独立作业，先 workflow_dispatch/夜间
  // 非阻断孵化，稳定后再升必过；仅当 **Windows msedge/真机等产品目标通道**
  // 复现 full-range 才启动编码器 profile/矩阵转换 workaround，不在 C1 预加。
  // 另：正向产物 color_transfer 可能被平台归一为 iec61966-2-1(sRGB transfer)
  // 而非 bt709，归 C4 真机色彩对照跟踪（ADR-0012 R8/N6）。
  const checks = {
    codecH264: stream.codec_name === 'h264',
    pixFmtYuv420p: stream.pix_fmt === 'yuv420p',
    frameRate30: stream.r_frame_rate === '30/1',
    dimensions:
      stream.width === testCase.width && stream.height === testCase.height,
    frameCount:
      Number(stream.nb_frames) >= testCase.frames - 1 &&
      Number(stream.nb_frames) <= testCase.frames + 1,
    moovBeforeMdat: moovPos > 0 && mdatPos > moovPos,
  };

  const r1 = testCase.r1 ? evaluateBarcodeR1(mp4Path, testCase) : null;

  const result = {
    id: testCase.id,
    mp4Path: relativeRepo(mp4Path),
    bytes: harness.bytes,
    harnessFrameCount: harness.frameCount,
    ffprobe: {
      codec_name: stream.codec_name,
      profile: stream.profile,
      width: stream.width,
      height: stream.height,
      pix_fmt: stream.pix_fmt,
      r_frame_rate: stream.r_frame_rate,
      nb_frames: stream.nb_frames,
      formatDuration: probe.format?.duration,
    },
    moovPos,
    mdatPos,
    checks,
    r1,
    pageErrors,
    logs: harness.logs,
  };
  const failedChecks = Object.entries(checks)
    .filter(([, ok]) => !ok)
    .map(([key]) => key);
  if (failedChecks.length > 0) {
    throw new Error(
      `[${testCase.id}] ffprobe/封装断言失败：${failedChecks.join(', ')}\n${JSON.stringify(result.ffprobe, null, 2)}`,
    );
  }
  if (r1 && !r1.pass && process.env.R1_STRICT !== '0') {
    throw new Error(
      `[${testCase.id}] R1 条码帧顺序断言失败：exactOrder=${r1.exactOrder}/${r1.expectedFrames} decoded=${r1.decodedFrames} adjacentDup=${r1.adjacentDuplicates} firstMismatches=${JSON.stringify(r1.firstMismatches)}`,
    );
  }
  console.log(
    `  ✓ ${stream.codec_name} ${stream.profile ?? ''} ${stream.width}x${stream.height} ${stream.pix_fmt} ${stream.r_frame_rate} frames=${stream.nb_frames} moov@${moovPos}<mdat@${mdatPos} ${harness.bytes}B` +
      (r1
        ? ` | R1 barcode ${r1.exactOrder}/${r1.decodedFrames} dup=${r1.adjacentDuplicates}`
        : ''),
  );
  return result;
}

function relativeRepo(file) {
  return file.startsWith(repoRoot) ? file.slice(repoRoot.length + 1) : file;
}

async function main() {
  ensureFixtures();
  ensureBuild();
  const server = startPreview();
  const fixtureServer = await startFixtureServer();
  const evidence = {
    generatedAt: new Date().toISOString(),
    node: process.version,
    platform: process.platform,
    engine: 'playwright-chromium',
    cases: [],
  };
  let browser;
  try {
    await waitForServer();
    // EXPORT_VERIFY_CHANNEL=chrome|msedge：用系统稳定通道（R8 实测：本机
    // Playwright 内置 Chromium 161 headless 的 VideoToolbox 编码忽略
    // colorSpace.range 产出 yuvj420p；系统 Chrome 159 正确产 yuv420p/tv。
    // CI ubuntu/msedge 矩阵由 C4 接入，默认仍用 Playwright chromium）。
    const channel = process.env.EXPORT_VERIFY_CHANNEL;
    browser = await chromium.launch({
      headless: true,
      ...(channel ? { channel } : {}),
    });
    evidence.engine = channel ? `channel:${channel}` : 'playwright-chromium';
    const page0 = await browser.newPage();
    evidence.engineUserAgent = await page0.evaluate(() => navigator.userAgent);
    await page0.close();
    for (const testCase of CASES.filter((c) => !ONLY || c.id === ONLY)) {
      const result = await runCase(browser, testCase);
      evidence.cases.push(result);
    }
  } finally {
    await browser?.close();
    server.kill('SIGTERM');
    await new Promise((resolveClose) =>
      fixtureServer.close(() => resolveClose()),
    );
  }

  const evidencePath = join(outDir, 'evidence.json');
  writeFileSync(evidencePath, JSON.stringify(evidence, null, 2));

  console.log('\n━━━ M1.5-C1 验证汇总 ━━━');
  for (const c of evidence.cases) {
    console.log(
      `${c.id.padEnd(22)} ${c.ffprobe.codec_name}/${c.ffprobe.pix_fmt} ${c.ffprobe.width}x${c.ffprobe.height} frames=${c.ffprobe.nb_frames} moov-front=${c.checks.moovBeforeMdat} R1=${c.r1 ? `${c.r1.exactOrder}/${c.r1.decodedFrames}` : '—'}`,
    );
  }
  console.log(`\n证据：${relativeRepo(evidencePath)}`);
  const allGreen = evidence.cases.every(
    (c) => Object.values(c.checks).every(Boolean) && (!c.r1 || c.r1.pass),
  );
  if (!allGreen) process.exit(1);
  console.log(
    '✓ 全部断言通过（R8 yuv420p / R9 四组合 / R1 帧顺序 / moov 前置）',
  );
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
