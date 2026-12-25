import { describe, expect, it } from 'vitest';

import {
  inputSecondsToGridMs,
  mapTrimRejection,
  msToInputSeconds,
  PROVISIONAL_END_BOUND_MS,
  resolveEndUpperBoundMs,
  TRIM_STEP_SECONDS,
} from './trimDraft';
import type { MediaRef } from '@hrvs/core';

function asset(partial: Partial<MediaRef>): MediaRef {
  return {
    mediaId:
      'media_11111111-1111-4111-8111-111111111111' as MediaRef['mediaId'],
    name: 'a.mp4',
    mime: 'video/mp4',
    size: 1,
    ext: 'mp4',
    probeState: 'ready',
    durationMs: 3000,
    width: null,
    height: null,
    createdAt: 1,
    ...partial,
  };
}

describe('trimDraft UI 秒/毫秒边界（FR-07-2，契约 §0.1-1）', () => {
  it('步长冻结为 0.1s（100ms），占位上限为 5000ms', () => {
    expect(TRIM_STEP_SECONDS).toBe(0.1);
    expect(PROVISIONAL_END_BOUND_MS).toBe(5000);
  });

  it('msToInputSeconds 保留任意整数毫秒（含 7001 奇数种子）', () => {
    expect(msToInputSeconds(0)).toBe(0);
    expect(msToInputSeconds(3500)).toBe(3.5);
    expect(msToInputSeconds(7001)).toBe(7.001);
  });

  it('inputSecondsToGridMs 四舍五入并吸附 100ms 栅格', () => {
    expect(inputSecondsToGridMs(0.5)).toBe(500);
    expect(inputSecondsToGridMs(3)).toBe(3000);
    expect(inputSecondsToGridMs(1.23)).toBe(1200);
    expect(inputSecondsToGridMs(1.26)).toBe(1300);
    expect(inputSecondsToGridMs(7.001)).toBe(7000);
  });

  it('非有限输入防御为 0', () => {
    expect(inputSecondsToGridMs(Number.NaN)).toBe(0);
    expect(inputSecondsToGridMs(Number.POSITIVE_INFINITY)).toBe(0);
  });
});

describe('resolveEndUpperBoundMs（Q1-03 INSP-08 / FR-03-4 c）', () => {
  it('ready 资产取真实 durationMs（UI 不加 +1ms 容差）', () => {
    expect(
      resolveEndUpperBoundMs(asset({ probeState: 'ready', durationMs: 8000 })),
    ).toBe(8000);
  });

  it.each(['pending', 'unknown-duration', 'failed'] as const)(
    '%s 与 null（AI 片段）回退 5000ms 占位上限',
    (probeState) => {
      expect(
        resolveEndUpperBoundMs(asset({ probeState, durationMs: null })),
      ).toBe(5000);
    },
  );

  it('null 描述符（AI 片段/未注册）回退 5000ms', () => {
    expect(resolveEndUpperBoundMs(null)).toBe(5000);
  });
});

describe('mapTrimRejection（INSP-10 data-field 映射）', () => {
  it('内核 reason 映射到 start/end/form 字段', () => {
    expect(mapTrimRejection('negative-start').field).toBe('start');
    expect(mapTrimRejection('end-exceeds-duration').field).toBe('end');
    expect(mapTrimRejection('empty-range').field).toBe('form');
    expect(mapTrimRejection('non-integer').field).toBe('form');
  });

  it('未知/防御 reason 归为 form 且不泄露内部 id', () => {
    const mapped = mapTrimRejection('trimClip-clip-not-found:clip_secret');
    expect(mapped.field).toBe('form');
    expect(mapped.message).not.toContain('clip_secret');
  });
});
