/**
 * M1.5-C3 导出作业状态机单测：进度单调/钳制、取消转换、错误分类文案、
 * 单槽守卫、开始守卫与时长格式化（任务书「纯 reducer」门禁）。
 */
import { describe, expect, it } from 'vitest';

import {
  buildErrorView,
  clampPercent,
  createInitialExportState,
  deriveFrameProgress,
  exportJobReducer,
  formatDurationClock,
  isJobActive,
  isStartAllowed,
} from './exportJobState';
import type { ExportJobState } from './exportJobState';
import type { ExportCapabilities } from './capabilities';

const webcodecsCaps: ExportCapabilities = {
  route: 'webcodecs-mp4',
  levels: ['720', '1080'],
  configs: {
    '720': {
      codec: 'avc1.640028',
      width: 720,
      height: 1280,
      bitrate: 4_000_000,
      framerate: 30,
      avcFormat: 'avc',
    },
    '1080': {
      codec: 'avc1.640028',
      width: 1080,
      height: 1920,
      bitrate: 8_000_000,
      framerate: 30,
      avcFormat: 'avc',
    },
  },
  aac: {
    codec: 'mp4a.40.2',
    sampleRate: 48000,
    numberOfChannels: 2,
    bitrate: 128_000,
  },
};

function readyState(overrides: Partial<ExportJobState> = {}): ExportJobState {
  const initial = createInitialExportState('job-test');
  const ready = exportJobReducer(
    { ...initial, resolution: '720' },
    {
      type: 'cap-ready',
      capabilities: webcodecsCaps,
      issues: [],
      totalMs: 3000,
      frameCount: 90,
      ratioLabel: '9:16',
    },
  );
  return { ...ready, ...overrides };
}

describe('formatDurationClock', () => {
  it('毫米 → MM:SS；超过 1 小时为 HH:MM:SS 且四舍五入到秒', () => {
    expect(formatDurationClock(0)).toBe('00:00');
    expect(formatDurationClock(3_000)).toBe('00:03');
    expect(formatDurationClock(65_400)).toBe('01:05');
    expect(formatDurationClock(3_723_000)).toBe('01:02:03');
  });
});

describe('clampPercent / deriveFrameProgress', () => {
  it('clampPercent 钳 [0,99] 向下取整（100 只由 done 置位）', () => {
    expect(clampPercent(-5)).toBe(0);
    expect(clampPercent(0)).toBe(0);
    expect(clampPercent(49.9)).toBe(49);
    expect(clampPercent(100)).toBe(99);
    expect(clampPercent(Number.NaN)).toBe(0);
  });

  it('帧进度单调递增且 renderedMs ≤ totalMs+1', () => {
    let prevPercent = 0;
    let prevMs = 0;
    for (let i = 1; i <= 90; i += 1) {
      const derived = deriveFrameProgress({
        frameIndex: i,
        totalFrames: 90,
        totalMs: 3000,
        previousPercent: prevPercent,
        previousRenderedMs: prevMs,
      });
      expect(derived.percent).toBeGreaterThanOrEqual(prevPercent);
      expect(derived.renderedMs).toBeGreaterThanOrEqual(prevMs);
      expect(derived.renderedMs).toBeLessThanOrEqual(3001);
      prevPercent = derived.percent;
      prevMs = derived.renderedMs;
    }
    // 末帧：ratio=1 → percent 被 clamp 到 99，renderedMs=3000。
    expect(prevPercent).toBe(99);
    expect(prevMs).toBe(3000);
  });

  it('乱序/回退帧不产生递减（reducer 层单调保护）', () => {
    const first = deriveFrameProgress({
      frameIndex: 50,
      totalFrames: 100,
      totalMs: 10_000,
      previousPercent: 10,
      previousRenderedMs: 1000,
    });
    const back = deriveFrameProgress({
      frameIndex: 10,
      totalFrames: 100,
      totalMs: 10_000,
      previousPercent: first.percent,
      previousRenderedMs: first.renderedMs,
    });
    expect(back.percent).toBe(first.percent);
    expect(back.renderedMs).toBe(first.renderedMs);
  });
});

describe('exportJobReducer 五态转换', () => {
  it('cap-loading → cap-ready → start → progress → done 主路径', () => {
    let state = createInitialExportState('j1');
    expect(state.stage).toBe('settings');
    state = exportJobReducer(state, { type: 'cap-loading', jobId: 'j1' });
    expect(state.capabilitiesStatus).toBe('loading');

    state = exportJobReducer(state, {
      type: 'cap-ready',
      capabilities: webcodecsCaps,
      issues: [],
      totalMs: 3000,
      frameCount: 90,
      ratioLabel: '9:16',
    });
    expect(state.capabilitiesStatus).toBe('ready');
    expect(state.summary?.blocked).toBe(false);
    expect(isStartAllowed(state)).toBe(true);

    state = exportJobReducer(state, {
      type: 'start',
      mode: 'webcodecs',
      totalFrames: 90,
      totalMs: 3000,
    });
    expect(state.stage).toBe('running');
    expect(isJobActive(state)).toBe(true);

    state = exportJobReducer(state, {
      type: 'progress',
      frameIndex: 45,
      totalFrames: 90,
      totalMs: 3000,
    });
    expect(state.percent).toBe(50);
    expect(state.renderedMs).toBe(1500);
    expect(state.phase).toBe('rendering-video');

    state = exportJobReducer(state, { type: 'phase', phase: 'muxing' });
    expect(state.phase).toBe('muxing');

    state = exportJobReducer(state, {
      type: 'done',
      output: {
        filename: '测试作品_720p.mp4',
        bytes: 1234,
        savedToDisk: false,
        mimeType: 'video/mp4',
      },
    });
    expect(state.stage).toBe('done');
    expect(state.percent).toBe(100);
    expect(isJobActive(state)).toBe(false);
  });

  it('取消：cancel-requested 置忙 → cancelled 终态；取消后可重新开始', () => {
    let state = readyState();
    state = exportJobReducer(state, {
      type: 'start',
      mode: 'webcodecs',
      totalFrames: 90,
      totalMs: 3000,
    });
    state = exportJobReducer(state, { type: 'cancel-requested' });
    expect(state.cancelBusy).toBe(true);
    // 活跃时重复 cancel-requested 保持忙态（不报错）。
    state = exportJobReducer(state, { type: 'cancel-requested' });
    expect(state.cancelBusy).toBe(true);

    state = exportJobReducer(state, { type: 'cancelled' });
    expect(state.stage).toBe('cancelled');
    expect(state.cancelBusy).toBe(false);
    expect(isJobActive(state)).toBe(false);

    state = exportJobReducer(state, {
      type: 'start',
      mode: 'webcodecs',
      totalFrames: 90,
      totalMs: 3000,
    });
    expect(state.stage).toBe('running');
  });

  it('失败 → S5 携带分类与兼容重试标志；back-to-settings 回 S1', () => {
    let state = readyState();
    state = exportJobReducer(state, {
      type: 'start',
      mode: 'webcodecs',
      totalFrames: 90,
      totalMs: 3000,
    });
    state = exportJobReducer(state, {
      type: 'fail',
      kind: 'encoder',
      message: buildErrorView({ kind: 'encoder', message: 'x' }).message,
      detail: 'boom',
      compatAvailable: true,
    });
    expect(state.stage).toBe('error');
    expect(state.errorKind).toBe('encoder');
    expect(state.compatAvailable).toBe(true);
    expect(state.errorMessage).toContain('视频封装失败');

    state = exportJobReducer(state, { type: 'back-to-settings' });
    expect(state.stage).toBe('settings');
    expect(state.errorKind).toBeNull();
    // 能力门与预检保留，仍可开始。
    expect(isStartAllowed(state)).toBe(true);
  });

  it('reset-for-another 清终态回 S1 但保留能力/预检', () => {
    let state = readyState();
    state = exportJobReducer(state, {
      type: 'done',
      output: {
        filename: 'a_720p.mp4',
        bytes: 1,
        savedToDisk: true,
        mimeType: 'video/mp4',
      },
    });
    state = exportJobReducer(state, { type: 'reset-for-another' });
    expect(state.stage).toBe('settings');
    expect(state.output).toBeNull();
    expect(state.capabilities?.route).toBe('webcodecs-mp4');
  });
});

describe('isStartAllowed 单槽/预检守卫', () => {
  it('block 级问题（empty/unsupported）禁止开始；pending 软拦截禁止', () => {
    const empty = exportJobReducer(createInitialExportState('j'), {
      type: 'cap-ready',
      capabilities: webcodecsCaps,
      issues: [
        {
          code: 'empty-timeline',
          severity: 'block',
          message: '空',
          actionHint: '',
        },
      ],
      totalMs: 0,
      frameCount: 0,
      ratioLabel: '9:16',
    });
    expect(isStartAllowed(empty)).toBe(false);

    const pending = exportJobReducer(createInitialExportState('j'), {
      type: 'cap-ready',
      capabilities: webcodecsCaps,
      issues: [
        {
          code: 'media-pending',
          severity: 'warn',
          message: '读取中',
          actionHint: '',
        },
      ],
      totalMs: 3000,
      frameCount: 90,
      ratioLabel: '9:16',
    });
    expect(pending.summary?.pending).toBe(true);
    expect(isStartAllowed(pending)).toBe(false);
  });

  it('不支持的分辨率档禁止开始（1080 未过探测）', () => {
    const caps720Only: ExportCapabilities = {
      ...webcodecsCaps,
      levels: ['720'],
    };
    let state = exportJobReducer(createInitialExportState('j'), {
      type: 'cap-ready',
      capabilities: caps720Only,
      issues: [],
      totalMs: 3000,
      frameCount: 90,
      ratioLabel: '9:16',
    });
    state = exportJobReducer(state, {
      type: 'set-resolution',
      resolution: '1080',
    });
    expect(isStartAllowed(state)).toBe(false);
    state = exportJobReducer(state, {
      type: 'set-resolution',
      resolution: '480',
    });
    // 480 随 720 裁决（参数轻于已探测档）。
    expect(isStartAllowed(state)).toBe(true);
  });

  it('运行态单槽：settings 之外 start 守卫拒绝（按钮层 + 状态层）', () => {
    const running = exportJobReducer(readyState(), {
      type: 'start',
      mode: 'webcodecs',
      totalFrames: 90,
      totalMs: 3000,
    });
    expect(isStartAllowed(running)).toBe(false);
    expect(isJobActive(running)).toBe(true);
  });
});

describe('buildErrorView PRD §B1.4 分类文案', () => {
  it('九类错误均有中文分类文案，decode 带片段名/时间点', () => {
    expect(buildErrorView({ kind: 'unsupported-codec' }).message).toContain(
      'Chrome/Edge',
    );
    const decode = buildErrorView({
      kind: 'seek-timeout',
      details: { clipName: '商品A', globalMs: 12_000 },
    } as never);
    expect(decode.message).toContain('00:12');
    expect(decode.message).toContain('商品A');
    expect(buildErrorView({ kind: 'memory' }).message).toContain('内存不足');
    expect(buildErrorView({ kind: 'encoder' }).message).toContain(
      '视频封装失败',
    );
    expect(buildErrorView({ kind: 'unknown' }).message).toContain('渲染未完成');
    // B-4：write-quota 独立分类 + PRD B1.4 冻结文案（逐字）。
    expect(buildErrorView({ kind: 'write-quota' }).message).toBe(
      '视频文件写入失败，请检查磁盘空间后重试。',
    );
    // 非 ExportError 输入归一 unknown，不抛。
    expect(buildErrorView(new Error('boom')).kind).toBe('unknown');
    expect(buildErrorView('字符串错误').kind).toBe('unknown');
  });
});
