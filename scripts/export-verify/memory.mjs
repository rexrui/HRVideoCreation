#!/usr/bin/env node
/* global window */
/**
 * M1.5-C4 §3 长片/大 Blob 内存实测（ADR-0012 §5.3/R4；任务 C4-3）。
 *
 * 口径（固定 CDP precise-memory）：
 *  - 系统 Chrome/Chromium 启动参数 `--enable-precise-memory-info`，页面轮询
 *    `performance.memory.usedJSHeapSize`（同时记录 totalJSHeapSize /
 *    jsHeapSizeLimit），默认 1s 采样；
 *  - 两个参数化场景（素材由 ffmpeg lavfi testsrc2 生成，落 .fixtures-cache，
 *    不入库）：
 *      short = 12s / 1080×1920 小工程（360 帧）
 *      long  = ≥10min（600s）/ 720×1280 生成素材（18000 帧，大 Blob 缓存）
 *  - 阈值：usedJSHeapSize 峰值 < 1.5GB（--threshold-mb 可覆盖），标签页不 crash；
 *  - 证据 JSON 写 .fixtures-cache/export-verify/memory/（时间戳归档 + latest）。
 *
 * 已知口径限制（必须随证据读取）：当前唯一可驱动 renderVideo 的入口是 C1
 * export-harness，它在渲染后把整个 MP4 Blob 转 base64 经 CDP 回传（测试桥，
 * 非产品下载路径），末段会产生一次性大字符串/数组副本，因此本脚本的 all 峰值
 * 对产品真实 Blob/StreamTarget 路径是**偏保守的上界**；报告同时分 phase 记录
 * rendering（纯渲染编码）与 finalizing-base64（测试桥回传）峰值。C3 导出对话框
 * 合入后应按同一口径对真实下载路径补测（见 docs/qa/M1.5-C4-真机走查包.md 附录）。
 *
 * 用法：
 *   node scripts/export-verify/memory.mjs --scenario=short [--channel=chrome]
 *   node scripts/export-verify/memory.mjs --scenario=long --channel=chrome
 *   node scripts/export-verify/memory.mjs --all            # 顺序跑两场景
 *
 * CI：.github/workflows/export-verify.yml 每日定时只跑 short（非阻断孵化），
 * long 仅 workflow_dispatch 手动勾选。
 */
import { existsSync, mkdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { chromium } from '@playwright/test';

import {
  CHANNEL,
  FIXTURE_PORT,
  cacheDir,
  ensureBuild,
  run,
  startFixtureServer,
  startPreview,
  waitForServer,
} from './verify.mjs';

const memoryDir = join(cacheDir, 'memory');
mkdirSync(memoryDir, { recursive: true });

const SCENARIOS = {
  short: {
    id: 'mem-short-12s-1080p',
    file: 'mem-12s-1080p.mp4',
    sourceWidth: 1080,
    sourceHeight: 1920,
    width: 1080,
    height: 1920,
    resolution: '1080',
    ratio: '9:16',
    durationSec: 12,
    durationMs: 12_000,
    timeoutMs: 900_000,
  },
  long: {
    id: 'mem-long-600s-720p',
    file: 'mem-600s-720p.mp4',
    sourceWidth: 720,
    sourceHeight: 1280,
    width: 720,
    height: 1280,
    resolution: '720',
    ratio: '9:16',
    durationSec: 600,
    durationMs: 600_000,
    timeoutMs: 5_400_000,
  },
};

function parseArgs(argv) {
  const opts = {
    scenarios: [],
    thresholdMb: 1536,
    intervalMs: 1000,
    strict: true,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--all') opts.scenarios.push('short', 'long');
    else if (arg === '--no-strict') opts.strict = false;
    else if (arg.startsWith('--scenario='))
      opts.scenarios.push(arg.slice('--scenario='.length));
    else if (arg === '--scenario') opts.scenarios.push(argv[(i += 1)]);
    else if (arg.startsWith('--threshold-mb='))
      opts.thresholdMb = Number(arg.slice('--threshold-mb='.length));
    else if (arg === '--threshold-mb')
      opts.thresholdMb = Number(argv[(i += 1)]);
    else if (arg.startsWith('--interval-ms='))
      opts.intervalMs = Number(arg.slice('--interval-ms='.length));
    else if (arg === '--interval-ms') opts.intervalMs = Number(argv[(i += 1)]);
  }
  if (opts.scenarios.length === 0) opts.scenarios = ['short'];
  return opts;
}

/** 用 ffmpeg lavfi testsrc2 生成指定时长/尺寸的无声源素材（无 Pillow 成本）。 */
function ensureMemoryFixture(scenario) {
  const path = join(cacheDir, scenario.file);
  if (existsSync(path) && statSync(path).size > 0) return path;
  console.log(
    `生成内存场景素材 ${scenario.file}（testsrc2 ${scenario.durationSec}s）…`,
  );
  run('ffmpeg', [
    '-y',
    '-hide_banner',
    '-loglevel',
    'error',
    '-f',
    'lavfi',
    '-i',
    `testsrc2=size=${scenario.sourceWidth}x${scenario.sourceHeight}:rate=30:duration=${scenario.durationSec}`,
    '-c:v',
    'libx264',
    '-preset',
    'veryfast',
    '-crf',
    '23',
    '-pix_fmt',
    'yuv420p',
    '-g',
    '60',
    '-an',
    path,
  ]);
  return path;
}

function summarize(samples, pick) {
  const values = samples.map(pick).filter((v) => typeof v === 'number');
  if (values.length === 0) return null;
  const peak = Math.max(...values);
  const mean = values.reduce((a, b) => a + b, 0) / values.length;
  return {
    peakMb: Number((peak / 1024 / 1024).toFixed(2)),
    meanMb: Number((mean / 1024 / 1024).toFixed(2)),
    sampleCount: values.length,
  };
}

async function runScenario(browser, scenario, opts, fixtureServerPort) {
  const fixturePath = ensureMemoryFixture(scenario);
  const fixtureBytes = statSync(fixturePath).size;
  const context = await browser.newContext({
    viewport: { width: 1280, height: 900 },
  });
  const page = await context.newPage();
  const pageErrors = [];
  page.on('pageerror', (error) => pageErrors.push(String(error)));
  let crashed = false;
  page.on('crash', () => {
    crashed = true;
  });

  const query = new URLSearchParams({
    fixture: `http://127.0.0.1:${fixtureServerPort}/${scenario.file}`,
    width: String(scenario.width),
    height: String(scenario.height),
    resolution: scenario.resolution,
    ratio: scenario.ratio,
    durationMs: String(scenario.durationMs),
    caption: '1',
  });
  const url = `http://127.0.0.1:${process.env.EXPORT_VERIFY_PORT ?? 4317}/export-harness.html?${query.toString()}`;
  console.log(`\n▶ [${scenario.id}] ${url}`);

  const startedAt = Date.now();
  const samples = [];
  let harness = null;
  const readSnapshot = () =>
    page.evaluate(() => {
      const memory = window.performance?.memory;
      const h = window.__exportHarness;
      return {
        memory: memory
          ? {
              usedJSHeapSize: memory.usedJSHeapSize,
              totalJSHeapSize: memory.totalJSHeapSize,
              jsHeapSizeLimit: memory.jsHeapSizeLimit,
            }
          : null,
        state: h?.state ?? 'missing',
        frameIndex: h?.progress?.frameIndex ?? null,
        totalFrames: h?.progress?.totalFrames ?? null,
        bytes: h?.bytes ?? null,
        frameCount: h?.frameCount ?? null,
        error: h?.error ?? null,
      };
    });
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  const deadline = startedAt + scenario.timeoutMs;
  while (Date.now() < deadline) {
    if (crashed) break;
    const snapshot = await readSnapshot();
    samples.push({ elapsedMs: Date.now() - startedAt, ...snapshot });
    harness = snapshot;
    if (snapshot.state === 'done' || snapshot.state === 'error') {
      // 完成后再采 3 个点，覆盖 base64 回传后的峰值。
      for (let i = 0; i < 3; i += 1) {
        await new Promise((r) => setTimeout(r, opts.intervalMs));
        const tail = await readSnapshot();
        samples.push({ elapsedMs: Date.now() - startedAt, ...tail });
        harness = tail;
      }
      break;
    }
    await new Promise((r) => setTimeout(r, opts.intervalMs));
  }
  await context.close();

  const usedSummary = summarize(samples, (s) => s.memory?.usedJSHeapSize);
  const totalSummary = summarize(samples, (s) => s.memory?.totalJSHeapSize);
  const limitMb = samples
    .map((s) => s.memory?.jsHeapSizeLimit)
    .filter((v) => typeof v === 'number')
    .sort((a, b) => b - a)[0];
  const peakSample = samples.reduce(
    (max, s) =>
      (s.memory?.usedJSHeapSize ?? 0) > (max?.memory?.usedJSHeapSize ?? 0)
        ? s
        : max,
    null,
  );
  // rendering 阶段：进度帧未达 totalFrames（或拿不到进度且仍 running）；
  // finalizing 阶段：frameIndex>=totalFrames 之后（base64 转换/回传）。
  const renderingSamples = samples.filter(
    (s) =>
      s.memory &&
      !(s.totalFrames && s.frameIndex != null && s.frameIndex >= s.totalFrames),
  );
  const finalizingSamples = samples.filter(
    (s) =>
      s.memory &&
      s.totalFrames &&
      s.frameIndex != null &&
      s.frameIndex >= s.totalFrames,
  );
  const renderingPeak = summarize(
    renderingSamples,
    (s) => s.memory?.usedJSHeapSize,
  );
  const finalizingPeak = summarize(
    finalizingSamples,
    (s) => s.memory?.usedJSHeapSize,
  );

  const completed = harness?.state === 'done';
  const thresholdPass =
    usedSummary && usedSummary.peakMb <= opts.thresholdMb && !crashed;
  const report = {
    schema: 'm15-c4-memory-evidence/v1',
    generatedAt: new Date().toISOString(),
    scenario: scenario.id,
    scenarioSpec: {
      durationSec: scenario.durationSec,
      outputWidth: scenario.width,
      outputHeight: scenario.height,
      resolution: scenario.resolution,
      ratio: scenario.ratio,
    },
    channel: CHANNEL ? `channel:${CHANNEL}` : 'playwright-chromium',
    browserFlags: ['--enable-precise-memory-info'],
    thresholdMb: opts.thresholdMb,
    intervalMs: opts.intervalMs,
    sourceFixture: {
      path: `.fixtures-cache/export-verify/${scenario.file}`,
      bytes: fixtureBytes,
      generator: 'ffmpeg lavfi testsrc2 (memory.mjs ensureMemoryFixture)',
    },
    output: completed
      ? { bytes: harness.bytes, frameCount: harness.frameCount }
      : null,
    completed,
    crashed,
    pageErrors,
    timedOut: harness?.state !== 'done' && !crashed,
    sampleCount: samples.length,
    sampledDurationSec: Number(((Date.now() - startedAt) / 1000).toFixed(1)),
    heapUsedMb: usedSummary,
    heapTotalMb: totalSummary,
    jsHeapSizeLimitMb: limitMb
      ? Number((limitMb / 1024 / 1024).toFixed(1))
      : null,
    peakAtElapsedMs: peakSample?.elapsedMs ?? null,
    peakPhase:
      peakSample?.totalFrames &&
      peakSample.frameIndex != null &&
      peakSample.frameIndex >= peakSample.totalFrames
        ? 'finalizing-base64-bridge'
        : 'rendering',
    phases: {
      rendering: renderingPeak,
      finalizingBase64Bridge: finalizingPeak,
    },
    thresholdPass: Boolean(thresholdPass),
    notes: [
      'harness 渲染后将完整 MP4 转 base64 经 CDP 回传，finalizing 峰值为测试桥开销，产品 Blob/StreamTarget 路径预期更低；C3 对话框合入后需对真实下载路径补测。',
      'performance.memory 为 Chromium 专有口径（Blink GC 堆），不含 GPU/进程 RSS；阈值 1.5GB 对应 ADR-0012 R4 标签页不崩口径。',
    ],
  };

  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const archived = join(memoryDir, `${scenario.id}-${stamp}.json`);
  const latest = join(memoryDir, `${scenario.id}-latest.json`);
  writeFileSync(archived, JSON.stringify(report, null, 2));
  writeFileSync(latest, JSON.stringify(report, null, 2));
  console.log(
    `[${scenario.id}] done=${completed} crashed=${crashed} peakUsed=${usedSummary?.peakMb}MB ` +
      `mean=${usedSummary?.meanMb}MB peakPhase=${report.peakPhase} threshold=${opts.thresholdMb}MB ` +
      `pass=${report.thresholdPass}`,
  );
  console.log(`证据：${archived}`);
  return report;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  ensureBuild();
  const server = startPreview();
  const fixtureServer = await startFixtureServer();
  let browser;
  const reports = [];
  try {
    await waitForServer();
    browser = await chromium.launch({
      headless: true,
      args: ['--enable-precise-memory-info'],
      ...(CHANNEL ? { channel: CHANNEL } : {}),
    });
    for (const name of opts.scenarios) {
      const scenario = SCENARIOS[name];
      if (!scenario)
        throw new Error(`未知 --scenario=${name}（可选 short|long）`);
      reports.push(await runScenario(browser, scenario, opts, FIXTURE_PORT));
    }
  } finally {
    await browser?.close();
    server.kill('SIGTERM');
    await new Promise((resolveClose) =>
      fixtureServer.close(() => resolveClose()),
    );
  }
  const failed = reports.filter((r) => !r.thresholdPass || !r.completed);
  if (opts.strict && failed.length > 0) {
    console.error(
      `✗ 内存场景未通过：${failed.map((r) => `${r.scenario}(completed=${r.completed},crashed=${r.crashed},peak=${r.heapUsedMb?.peakMb}MB)`).join('; ')}`,
    );
    process.exit(1);
  }
  console.log(
    '✓ 内存实测完成（证据 JSON 已写 .fixtures-cache/export-verify/memory/）',
  );
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
