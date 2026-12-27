import { describe, expect, it } from 'vitest';
import {
  clampMs,
  compareMs,
  isNonNegativeIntegerMs,
  roundToMs,
  splitFallbackAtMs,
  withinToleranceMs,
} from './time';

describe('time — 整数毫秒与 1ms 唯一容差（契约 §0.1，裁决 1）', () => {
  it('compareMs：差 ≤1ms 视相等，否则按大小', () => {
    expect(compareMs(100, 100)).toBe(0);
    expect(compareMs(100, 101)).toBe(0);
    expect(compareMs(100, 102)).toBe(-1);
    expect(compareMs(103, 100)).toBe(1);
  });

  it('withinToleranceMs 默认 1ms', () => {
    expect(withinToleranceMs(5000, 5001)).toBe(true);
    expect(withinToleranceMs(5000, 5002)).toBe(false);
  });

  it('roundToMs：秒边界四舍五入', () => {
    expect(roundToMs(0.1)).toBe(100);
    expect(roundToMs(8.2)).toBe(8200);
    expect(roundToMs(0.005)).toBe(5);
  });

  it('QA-1 Q2 ε 素材：浮点 duration 秒在探测边界 Math.round 到整数毫秒（契约 §5.4）', () => {
    // Chrome 可能把真实 8000ms 素材报成 7999.7ms：必须落 8000，TC-IMP-007 期望 8000ms
    expect(roundToMs(7.9997)).toBe(8000);
    // 非进位侧：7999.4ms 保持 7999（Math.round，非 floor 截断）
    expect(roundToMs(7.9994)).toBe(7999);
    // 常见浮点噪声不产生误差累积
    expect(roundToMs(12.300000000000002)).toBe(12300);
    expect(Number.isInteger(roundToMs(7.9997))).toBe(true);
  });

  it('clampMs', () => {
    expect(clampMs(-5, 0, 100)).toBe(0);
    expect(clampMs(50, 0, 100)).toBe(50);
    expect(clampMs(101, 0, 100)).toBe(100);
  });

  it('isNonNegativeIntegerMs 拒绝小数/负数/Infinity/NaN', () => {
    expect(isNonNegativeIntegerMs(0)).toBe(true);
    expect(isNonNegativeIntegerMs(12300)).toBe(true);
    expect(isNonNegativeIntegerMs(-1)).toBe(false);
    expect(isNonNegativeIntegerMs(1.5)).toBe(false);
    expect(isNonNegativeIntegerMs(Number.POSITIVE_INFINITY)).toBe(false);
    expect(isNonNegativeIntegerMs(Number.NaN)).toBe(false);
  });
});

describe('splitFallbackAtMs — 中点 floor（契约 §0.1/§5，会签 P1-2）', () => {
  it('偶数长度：左右各半', () => {
    expect(splitFallbackAtMs(0, 2)).toBe(1);
    expect(splitFallbackAtMs(100, 300)).toBe(200);
  });

  it('奇数长度：左 ⌊d/2⌋、右 ⌈d/2⌉，和=d（d=1/2/3ms 全覆盖）', () => {
    const cases: ReadonlyArray<readonly [number, number, number]> = [
      [0, 1, 0], // d=1
      [0, 2, 1], // d=2
      [0, 3, 1], // d=3
      [100, 105, 102], // d=5，左 2 右 3
    ];
    for (const [s, e, mid] of cases) {
      const at = splitFallbackAtMs(s, e);
      expect(at).toBe(mid);
      const leftDur = at - s;
      const rightDur = e - at;
      expect(leftDur + rightDur).toBe(e - s);
      expect(Math.floor((e - s) / 2)).toBe(leftDur);
      expect(Math.ceil((e - s) / 2)).toBe(rightDur);
    }
  });
});
