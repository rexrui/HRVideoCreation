import { describe, expect, it } from 'vitest';
import {
  PROVISIONAL_DURATION_MS,
  snapToTrimGrid,
  TRIM_GRID_STEP_MS,
  validateTrim,
} from './trim';
import type { MediaRef } from '../model/media';

function readyAsset(durationMs: number): MediaRef {
  return {
    mediaId: 'media_11111111-1111-4111-8111-111111111111',
    name: 'a.mp4',
    mime: 'video/mp4',
    size: 1,
    ext: 'mp4',
    probeState: 'ready',
    durationMs,
    width: null,
    height: null,
    createdAt: 1,
  };
}

describe('validateTrim（契约 §1.2 不变量 / FR-07-3）', () => {
  it('合法区间通过并原样返回整数 trim', () => {
    const result = validateTrim(
      { sourceStartMs: 100, sourceEndMs: 4000 },
      readyAsset(12000),
    );
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.trim).toEqual({ sourceStartMs: 100, sourceEndMs: 4000 });
    }
  });

  it('ready 资产：end ≤ duration+1ms 容差放行；超出拒绝', () => {
    expect(
      validateTrim({ sourceStartMs: 0, sourceEndMs: 3001 }, readyAsset(3000))
        .ok,
    ).toBe(true);
    const tooLong = validateTrim(
      { sourceStartMs: 0, sourceEndMs: 3002 },
      readyAsset(3000),
    );
    expect(tooLong.ok).toBe(false);
    if (!tooLong.ok) expect(tooLong.error.code).toBe('end-exceeds-duration');
  });

  it('非整数（小数/NaN/Infinity）→ non-integer', () => {
    for (const trim of [
      { sourceStartMs: 0.5, sourceEndMs: 100 },
      { sourceStartMs: Number.NaN, sourceEndMs: 100 },
      { sourceStartMs: 0, sourceEndMs: Number.POSITIVE_INFINITY },
    ]) {
      const result = validateTrim(trim, readyAsset(12000));
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.error.code).toBe('non-integer');
    }
  });

  it('负起点 → negative-start', () => {
    const result = validateTrim(
      { sourceStartMs: -1, sourceEndMs: 100 },
      readyAsset(12000),
    );
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe('negative-start');
  });

  it('空/倒置区间（end≤start）→ empty-range', () => {
    for (const trim of [
      { sourceStartMs: 100, sourceEndMs: 100 },
      { sourceStartMs: 200, sourceEndMs: 100 },
    ]) {
      const result = validateTrim(trim, readyAsset(12000));
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.error.code).toBe('empty-range');
    }
  });

  it('pending/unknown/failed 或 asset=null：上限为 5000 占位（契约 §1.2-2）', () => {
    expect(validateTrim({ sourceStartMs: 0, sourceEndMs: 5000 }, null).ok).toBe(
      true,
    );
    const over = validateTrim({ sourceStartMs: 0, sourceEndMs: 5001 }, null);
    expect(over.ok).toBe(false);
    if (!over.ok) expect(over.error.code).toBe('end-exceeds-duration');

    const unknownAsset: MediaRef = {
      ...readyAsset(0),
      probeState: 'unknown-duration',
      durationMs: null,
    };
    expect(
      validateTrim(
        { sourceStartMs: 0, sourceEndMs: PROVISIONAL_DURATION_MS },
        unknownAsset,
      ).ok,
    ).toBe(true);
  });
});

describe('snapToTrimGrid（UI 0.1s=100ms 栅格；内核不强制命令对齐）', () => {
  it('四舍五入到 100ms', () => {
    expect(TRIM_GRID_STEP_MS).toBe(100);
    expect(snapToTrimGrid(0)).toBe(0);
    expect(snapToTrimGrid(149)).toBe(100);
    expect(snapToTrimGrid(150)).toBe(200);
    expect(snapToTrimGrid(4040)).toBe(4000);
    expect(snapToTrimGrid(4060)).toBe(4100);
  });

  it('非有限输入归 0（UI 边界防御）', () => {
    expect(snapToTrimGrid(Number.NaN)).toBe(0);
    expect(snapToTrimGrid(Number.POSITIVE_INFINITY)).toBe(0);
  });
});
