#!/usr/bin/env node
/**
 * M1.5-C4 烧录节拍音画同步断言（ADR-0012 §8.1(b)：音画 PTS 偏差 ≤80ms）。
 *
 * 输入：带音轨的 MP4（节拍由 make_fixtures.py --beats 生成：画面每秒帧号 +
 * 时间码，音轨每 500ms 一个 1kHz/50ms 短拍，拍点 t=k×0.5s 恰为 30fps 的
 * 第 15k 帧时刻）。
 *
 * 方法（无第三方依赖，仅 ffmpeg/ffprobe）：
 *  1. ffprobe 确认音轨规格（期望 aac / 48kHz / 2 声道，规格不符只记录不判失败，
 *     因为本脚本也用于分析非标准产物）；
 *  2. ffmpeg 解码为 48kHz 单声道 s16le PCM，按 10ms 窗算 RMS，自适应阈值找
 *     能量突起（拍首），合并 ≤20ms 的断裂窗、过滤 <300ms 间隔的碎片；
 *  3. 每个期望拍点（k×0.5s）与最近检出拍首做一对一贪心匹配，分别报告相对
 *     名义拍点与最近视频帧时间戳（round(t×fps)/fps）的偏差；
 *  4. 全部期望拍点命中、无多余突起且最大偏差 ≤ --tolerance-ms（默认 80）才 pass。
 *
 * 用法：
 *   node scripts/export-verify/beat_sync.mjs \
 *     --input .fixtures-cache/export-verify/beatburn-720x1280-3s.mp4 \
 *     [--label fixture-self-3s] [--period=0.5] [--fps=30] [--tolerance-ms=80] \
 *     [--evidence-dir=.fixtures-cache/export-verify/beat-evidence] [--no-strict]
 *
 * 也被 verify.mjs 在产物含音轨时 import 调用（C3 音频总装合入后自动覆盖
 * 导出产物；当前 C1 harness 为 video-only，verify 结果中记 skipped）。
 *
 * 证据 JSON 写 <evidence-dir>/beat-<slug(label)>.json（.fixtures-cache 已 gitignore）。
 */
import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const defaultEvidenceDir = join(
  repoRoot,
  '.fixtures-cache',
  'export-verify',
  'beat-evidence',
);

function run(cmd, cmdArgs, options = {}) {
  const result = spawnSync(cmd, cmdArgs, {
    cwd: repoRoot,
    encoding: 'utf8',
    maxBuffer: 256 * 1024 * 1024,
    ...options,
  });
  if (result.status !== 0 && !options.allowFailure) {
    throw new Error(
      `${cmd} ${cmdArgs.join(' ')} failed (${result.status}):\n${result.stderr ?? result.stdout}`,
    );
  }
  return result;
}

/** 读取音轨规格与容器时长；无音轨返回 null。 */
export function ffprobeAudio(file) {
  const result = run(
    'ffprobe',
    [
      '-v',
      'error',
      '-select_streams',
      'a:0',
      '-show_entries',
      'stream=codec_name,sample_rate,channels,duration',
      '-show_entries',
      'format=duration',
      '-of',
      'json',
      file,
    ],
    { allowFailure: true },
  );
  if (result.status !== 0) {
    throw new Error(`ffprobe(audio) 失败：${result.stderr}`);
  }
  const probe = JSON.parse(result.stdout);
  const stream = probe.streams?.[0];
  if (!stream) return null;
  return {
    codecName: stream.codec_name,
    sampleRate: Number(stream.sample_rate),
    channels: Number(stream.channels),
    streamDurationSec: stream.duration ? Number(stream.duration) : null,
    formatDurationSec: probe.format?.duration
      ? Number(probe.format.duration)
      : null,
  };
}

/** 解码为 48kHz 单声道 Int16 PCM。 */
function decodeMonoPcm(file, sampleRate = 48_000) {
  const result = run(
    'ffmpeg',
    [
      '-hide_banner',
      '-loglevel',
      'error',
      '-i',
      file,
      '-ac',
      '1',
      '-ar',
      String(sampleRate),
      '-f',
      's16le',
      '-',
    ],
    { encoding: null, maxBuffer: 512 * 1024 * 1024 },
  );
  return { pcm: result.stdout, sampleRate };
}

/**
 * 能量突起检测。10ms 窗 RMS；阈值取 max(400, peakRms×0.18)（1kHz/0.22
 * 幅度短拍的窗 RMS 约 5000+，AAC 底噪远低于此），连续活跃窗成组，
 * 组内允许 ≤20ms 断裂，组间最小 300ms。
 */
export function detectOnsets(pcm, sampleRate) {
  const windowSamples = Math.floor(sampleRate / 100); // 10ms
  const windowCount = Math.floor(pcm.length / 2 / windowSamples);
  const rms = new Float64Array(windowCount);
  let peak = 0;
  for (let w = 0; w < windowCount; w += 1) {
    let sumSq = 0;
    const base = w * windowSamples * 2;
    for (let i = 0; i < windowSamples; i += 1) {
      const sample = pcm.readInt16LE(base + i * 2);
      sumSq += sample * sample;
    }
    const value = Math.sqrt(sumSq / windowSamples);
    rms[w] = value;
    if (value > peak) peak = value;
  }
  const threshold = Math.max(400, peak * 0.18);
  const gapBridgeWindows = 2; // 20ms
  const minEventWindows = 2; // 20ms
  const minGapSec = 0.3;

  const groups = [];
  let start = -1;
  let lastActive = -1;
  const flush = (endWindow) => {
    if (start < 0) return;
    const length = endWindow - start + 1;
    if (length >= minEventWindows) {
      groups.push({ startWindow: start, endWindow, startSec: start / 100 });
    }
    start = -1;
    lastActive = -1;
  };
  for (let w = 0; w < windowCount; w += 1) {
    if (rms[w] > threshold) {
      if (start < 0) {
        start = w;
        lastActive = w;
      } else if (w - lastActive <= gapBridgeWindows + 1) {
        lastActive = w;
      } else {
        flush(lastActive);
        start = w;
        lastActive = w;
      }
    } else if (start >= 0 && w - lastActive > gapBridgeWindows) {
      flush(lastActive);
    }
  }
  flush(lastActive);

  // 合并间距 <300ms 的碎片（同一拍的瞬态分裂），起点取较早者。
  const merged = [];
  for (const group of groups) {
    const previous = merged[merged.length - 1];
    if (previous && group.startSec - previous.startSec < minGapSec) {
      previous.endWindow = group.endWindow;
    } else {
      merged.push({ ...group });
    }
  }
  return {
    onsetsSec: merged.map((g) => g.startSec),
    threshold,
    peakRms: peak,
    windowCount,
  };
}

/**
 * 对一个带音轨 MP4 执行节拍同步分析。返回结构化报告（不抛断言失败，
 * 由调用方/CLI 决定退出码）。
 */
export function analyzeBeatSync(file, options = {}) {
  const periodSec = options.periodSec ?? 0.5;
  const fps = options.fps ?? 30;
  const toleranceMs = options.toleranceMs ?? 80;
  const label = options.label ?? file.split('/').pop() ?? 'artifact';

  const audio = ffprobeAudio(file);
  if (!audio) {
    return {
      status: 'skipped',
      label,
      input: file,
      reason: 'no-audio-track',
      note: 'C1 harness 产物为 video-only；C3 音频总装合入后此检查自动生效。',
    };
  }
  const durationSec =
    options.expectedDurationSec ??
    audio.formatDurationSec ??
    audio.streamDurationSec ??
    null;
  if (durationSec == null) {
    return {
      status: 'error',
      label,
      input: file,
      audio,
      reason: 'duration-unavailable',
    };
  }

  const { pcm, sampleRate } = decodeMonoPcm(file);
  const detection = detectOnsets(pcm, sampleRate);
  const expectedCount = Math.max(
    0,
    Math.floor((durationSec + 1e-6 - 0.05) / periodSec) + 1,
  );
  const expected = Array.from(
    { length: expectedCount },
    (_, k) => k * periodSec,
  );

  // 一对一贪心匹配：期望拍点与尚未消费检出点按顺序最近匹配。
  const used = new Set();
  const matches = [];
  const missed = [];
  let cursor = 0;
  for (const expectedSec of expected) {
    let bestIndex = -1;
    let bestAbs = Infinity;
    for (let i = cursor; i < detection.onsetsSec.length; i += 1) {
      if (used.has(i)) continue;
      const delta = Math.abs(detection.onsetsSec[i] - expectedSec);
      if (delta < bestAbs) {
        bestAbs = delta;
        bestIndex = i;
      }
      // 检出点已明显晚于期望 +容差，后面只会更远。
      if (detection.onsetsSec[i] > expectedSec + toleranceMs / 1000) break;
    }
    if (bestIndex >= 0 && bestAbs <= toleranceMs / 1000) {
      used.add(bestIndex);
      cursor = bestIndex + 1;
      const detectedSec = detection.onsetsSec[bestIndex];
      const frameIndex = Math.round(expectedSec * fps);
      const frameTimeSec = frameIndex / fps;
      matches.push({
        expectedSec: Number(expectedSec.toFixed(4)),
        detectedSec: Number(detectedSec.toFixed(4)),
        deltaMs: Number(((detectedSec - expectedSec) * 1000).toFixed(2)),
        frameIndex,
        frameTimeSec: Number(frameTimeSec.toFixed(4)),
        frameDeltaMs: Number(((detectedSec - frameTimeSec) * 1000).toFixed(2)),
      });
    } else {
      missed.push(Number(expectedSec.toFixed(4)));
    }
  }
  const extra = detection.onsetsSec
    .map((sec, index) => ({ sec: Number(sec.toFixed(4)), index }))
    .filter((entry) => !used.has(entry.index))
    .map((entry) => entry.sec);

  const maxAbsDeltaMs = matches.reduce(
    (max, m) => Math.max(max, Math.abs(m.frameDeltaMs)),
    0,
  );
  const pass =
    missed.length === 0 && extra.length === 0 && maxAbsDeltaMs <= toleranceMs;

  // F1 节拍轨标记（甲 SA G1 PR#68 F1）：把「节拍源产物」与「恰好含音轨的
  // 普通混音/全程无声的静音 AAC 床」区分开。仅当 ≥3 个检出点与 period 网格
  // 匹配、覆盖率 ≥80% 且最大偏差在容差内时才认定为节拍轨；静音床/RMS 无突起
  // 时 matches=0 → false。调用方（verify.mjs）只对标记命中或显式要求
  // （--require-beat / case.requireBeat / expectBeats）的产物把 beat fail
  // 计入退出码，避免 C3 强制静音 AAC 立体声床后四规格片被误判红。
  const coverage = expectedCount > 0 ? matches.length / expectedCount : 0;
  const beatTrackDetected =
    options.expectBeats === true ||
    (matches.length >= 3 && coverage >= 0.8 && maxAbsDeltaMs <= toleranceMs);

  return {
    status: pass ? 'pass' : 'fail',
    label,
    input: file,
    toleranceMs,
    periodSec,
    fps,
    durationSec: Number(durationSec.toFixed(4)),
    expectedBeatCount: expectedCount,
    detectedOnsetCount: detection.onsetsSec.length,
    detectionThresholdRms: Number(detection.threshold.toFixed(1)),
    peakRms: Number(detection.peakRms.toFixed(1)),
    beatTrack: {
      detected: beatTrackDetected,
      forced: options.expectBeats === true,
      gridAlignedBeats: matches.length,
      coverage: Number(coverage.toFixed(3)),
      rule: 'expectBeats===true OR (gridMatches>=3 AND coverage>=0.8 AND maxDelta<=tolerance)',
    },
    audio,
    matches,
    missed,
    extraOnsetsSec: extra,
    maxAbsFrameDeltaMs: Number(maxAbsDeltaMs.toFixed(2)),
    pass,
  };
}

function parseArgs(argv) {
  const opts = { strict: true, evidenceDir: defaultEvidenceDir };
  const valueFlags = {
    '--input': (v) => {
      opts.input = v;
    },
    '--label': (v) => {
      opts.label = v;
    },
    '--period': (v) => {
      opts.periodSec = Number(v);
    },
    '--fps': (v) => {
      opts.fps = Number(v);
    },
    '--tolerance-ms': (v) => {
      opts.toleranceMs = Number(v);
    },
    '--evidence-dir': (v) => {
      opts.evidenceDir = v;
    },
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--no-strict') {
      opts.strict = false;
    } else if (arg.startsWith('--') && arg.includes('=')) {
      const [name, value] = arg.split('=', 2);
      valueFlags[name]?.(value);
    } else if (valueFlags[arg]) {
      valueFlags[arg](argv[(i += 1)]);
    } else if (!arg.startsWith('--')) {
      opts.input = arg;
    }
  }
  return opts;
}

function slugify(value) {
  return (
    String(value)
      .replace(/[^a-zA-Z0-9._-]+/g, '-')
      .slice(0, 80) || 'artifact'
  );
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (!opts.input) {
    console.error(
      '用法：node scripts/export-verify/beat_sync.mjs --input <file.mp4> [--label=...] [--tolerance-ms=80]',
    );
    process.exit(2);
  }
  const report = analyzeBeatSync(resolve(opts.input), opts);
  mkdirSync(opts.evidenceDir, { recursive: true });
  const evidencePath = join(
    opts.evidenceDir,
    `beat-${slugify(report.label)}.json`,
  );
  writeFileSync(evidencePath, JSON.stringify(report, null, 2));

  if (report.status === 'skipped') {
    console.log(`○ [${report.label}] ${report.reason}：${report.note ?? ''}`);
    console.log(`证据：${evidencePath}`);
    return;
  }
  if (report.status === 'error') {
    console.error(`✗ [${report.label}] 分析失败：${report.reason}`);
    console.log(JSON.stringify(report, null, 2));
    if (opts.strict) process.exit(1);
    return;
  }
  console.log(
    `[${report.label}] beats ${report.matches.length}/${report.expectedBeatCount} matched, ` +
      `detected=${report.detectedOnsetCount} missed=${report.missed.length} extra=${report.extraOnsetsSec.length} ` +
      `max|Δframe|=${report.maxAbsFrameDeltaMs}ms (≤${report.toleranceMs}ms) ` +
      `audio=${report.audio.codecName}/${report.audio.sampleRate}Hz/${report.audio.channels}ch`,
  );
  if (report.missed.length || report.extraOnsetsSec.length) {
    console.log('missed=', report.missed, 'extra=', report.extraOnsetsSec);
  }
  for (const m of report.matches.slice(0, 24)) {
    console.log(
      `  k=${String(m.frameIndex / report.fps / report.periodSec).padStart(2, ' ')} ` +
        `expected=${m.expectedSec.toFixed(3)} detected=${m.detectedSec.toFixed(3)} ` +
        `Δ=${m.deltaMs.toFixed(1)}ms frame#${m.frameIndex} Δframe=${m.frameDeltaMs.toFixed(1)}ms`,
    );
  }
  console.log(`证据：${evidencePath}`);
  if (opts.strict && !report.pass) process.exit(1);
  console.log(
    report.pass ? '✓ 节拍音画同步断言通过（≤80ms）' : '✗ 节拍音画同步断言失败',
  );
}

// 仅在作为入口直接执行时跑 CLI；被 verify.mjs import 时不触发。
if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  main();
}
