import { describe, expect, it } from 'vitest';
import {
  computeContentWidthMs,
  msToPx,
  pxPerMs,
  pxToMs,
  resolveSplitAtMs,
  tickSpacingMs,
} from './geometry';

describe('时间轴几何纯函数（契约 §8；ADR-0004 §2.2/2.3）', () => {
  it('pxPerMs = 0.056 × zoom（56px/秒）', () => {
    expect(pxPerMs(1)).toBeCloseTo(0.056, 10);
    expect(pxPerMs(0.5)).toBeCloseTo(0.028, 10);
    expect(pxPerMs(4)).toBeCloseTo(0.224, 10);
    expect(msToPx(1000, 1)).toBeCloseTo(56, 10);
    expect(pxToMs(56, 1)).toBeCloseTo(1000, 6);
  });

  it('contentWidthMs = max(16000, totalMs, viewportWidthMs)', () => {
    expect(computeContentWidthMs(8000, 12000)).toBe(16000);
    expect(computeContentWidthMs(1_800_000, 12000)).toBe(1_800_000);
    expect(computeContentWidthMs(1000, 20000)).toBe(20000);
  });

  it('刻度密度三档：<0.75→4000；>2→1000；否则 2000（边界确定）', () => {
    expect(tickSpacingMs(0.5)).toBe(4000);
    expect(tickSpacingMs(0.7499)).toBe(4000);
    expect(tickSpacingMs(0.75)).toBe(2000);
    expect(tickSpacingMs(1)).toBe(2000);
    expect(tickSpacingMs(2)).toBe(2000);
    expect(tickSpacingMs(2.0001)).toBe(1000);
    expect(tickSpacingMs(4)).toBe(1000);
  });

  it('resolveSplitAtMs：开区间内取请求点；恰在端点/越界回退 floor 中点', () => {
    const trim = { sourceStartMs: 100, sourceEndMs: 105 };
    expect(resolveSplitAtMs(trim, 103)).toBe(103);
    expect(resolveSplitAtMs(trim, 100)).toBe(102); // 恰在起点 → 中点 floor
    expect(resolveSplitAtMs(trim, 105)).toBe(102); // 恰在终点
    expect(resolveSplitAtMs(trim, 50)).toBe(102); // 越界
    expect(resolveSplitAtMs(trim, 999)).toBe(102);
  });
});
