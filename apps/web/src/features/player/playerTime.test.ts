import { describe, expect, it } from 'vitest';

import {
  formatTimecode,
  localMsToSourceSeconds,
  resolveAspectRatio,
  sourceSecondsToLocalMs,
} from './playerTime';

// F-1 单向换算边界：0 / duration / 跨片段 sourceStart 偏移。
describe('playerTime F-1 currentTime 换算', () => {
  it('localMsToSourceSeconds：sourceStart=0 的 0 与 duration 边界', () => {
    expect(localMsToSourceSeconds(0, 0)).toBe(0);
    expect(localMsToSourceSeconds(0, 5000)).toBe(5);
    expect(localMsToSourceSeconds(0, 4000)).toBe(4);
  });

  it('localMsToSourceSeconds：跨片段 sourceStart 偏移（source 域）', () => {
    // 片段裁剪区间 [1000, 6000]：local=0 → 1.0s；local=5000（duration）→ 6.0s。
    expect(localMsToSourceSeconds(1000, 0)).toBe(1);
    expect(localMsToSourceSeconds(1000, 2500)).toBe(3.5);
    expect(localMsToSourceSeconds(1000, 5000)).toBe(6);
    // 非整秒 sourceStart（7001ms 种子，TC-EXT-003 口径）保留浮点。
    expect(localMsToSourceSeconds(7001, 0)).toBeCloseTo(7.001, 6);
  });

  it('sourceSecondsToLocalMs：rAF 采样反向换算回片段内毫秒', () => {
    expect(sourceSecondsToLocalMs(0, 0)).toBe(0);
    expect(sourceSecondsToLocalMs(0, 2.5)).toBe(2500);
    // sourceStart=2000：currentTime=3.0s → local 1000ms。
    expect(sourceSecondsToLocalMs(2000, 3)).toBe(1000);
    // 越界值不在本函数钳制（FSM tick 负责），保留原始线性结果。
    expect(sourceSecondsToLocalMs(2000, 1.5)).toBe(-500);
    expect(sourceSecondsToLocalMs(2000, 9)).toBe(7000);
  });

  it('往返换算在整数毫秒上保持毫秒级精度（浮点秒允许 1e-6 误差）', () => {
    for (const sourceStartMs of [0, 1000, 7001]) {
      for (const localMs of [0, 1, 999, 2500, 5000]) {
        const seconds = localMsToSourceSeconds(sourceStartMs, localMs);
        expect(sourceSecondsToLocalMs(sourceStartMs, seconds)).toBeCloseTo(
          localMs,
          6,
        );
      }
    }
  });
});

describe('formatTimecode（B7-8 MM:SS.s，1 位小数）', () => {
  it('零值与整数秒', () => {
    expect(formatTimecode(0)).toBe('00:00.0');
    expect(formatTimecode(8000)).toBe('00:08.0');
    expect(formatTimecode(12_300)).toBe('00:12.3');
  });

  it('分钟进位与十分位向下取整', () => {
    expect(formatTimecode(65_000)).toBe('01:05.0');
    // 分钟不封顶小时：3661.999s → 61:01.9（短工程口径）。
    expect(formatTimecode(3_661_000)).toBe('61:01.0');
    expect(formatTimecode(3_661_999)).toBe('61:01.9');
  });

  it('非法/负值归零，不输出 NaN', () => {
    expect(formatTimecode(Number.NaN)).toBe('00:00.0');
    expect(formatTimecode(Number.POSITIVE_INFINITY)).toBe('00:00.0');
    expect(formatTimecode(-500)).toBe('00:00.0');
  });
});

describe('resolveAspectRatio（FR-05-2 四档 + 原画回退）', () => {
  it('三个固定档', () => {
    expect(resolveAspectRatio('9:16')).toBeCloseTo(9 / 16, 10);
    expect(resolveAspectRatio('16:9')).toBeCloseTo(16 / 9, 10);
    expect(resolveAspectRatio('1:1')).toBe(1);
  });

  it('source 取视频真实尺寸；metadata 未就绪回退 9:16', () => {
    expect(resolveAspectRatio('source', 1280, 720)).toBeCloseTo(16 / 9, 10);
    expect(resolveAspectRatio('source', 720, 1280)).toBeCloseTo(9 / 16, 10);
    expect(resolveAspectRatio('source', 0, 0)).toBeCloseTo(9 / 16, 10);
    expect(resolveAspectRatio('source', 0, 720)).toBeCloseTo(9 / 16, 10);
  });
});
