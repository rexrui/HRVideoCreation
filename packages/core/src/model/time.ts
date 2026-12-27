/**
 * 整数毫秒模型（裁决 1 / 数据契约 §0.1）。
 * 全内核唯一时间比较入口，禁止散落魔数；1ms 是唯一容差。
 */
import { TIME_TOLERANCE_MS } from '@hrvs/constants';

/** 毫秒整数品牌（文档用，不引入运行时包装）。 */
export type Ms = number;

/** 比较两毫秒值：|a-b| ≤ tol（默认 1ms）视为相等。 */
export function compareMs(
  a: number,
  b: number,
  tol: number = TIME_TOLERANCE_MS,
): -1 | 0 | 1 {
  if (Math.abs(a - b) <= tol) return 0;
  return a < b ? -1 : 1;
}

export function withinToleranceMs(
  a: number,
  b: number,
  tol: number = TIME_TOLERANCE_MS,
): boolean {
  return compareMs(a, b, tol) === 0;
}

/** 秒（UI/探测边界）→ 整数毫秒，四舍五入。 */
export function roundToMs(seconds: number): number {
  return Math.round(seconds * 1000);
}

export function clampMs(value: number, lo: number, hi: number): number {
  if (hi < lo) return lo;
  return Math.min(hi, Math.max(lo, value));
}

export function isNonNegativeIntegerMs(value: number): boolean {
  return Number.isInteger(value) && value >= 0;
}

/**
 * 分割中点 floor（契约 §0.1/§5、会签 P1-2）：
 * startMs + floor((endMs - startMs)/2) —— 左段 ⌊d/2⌋、右段 ⌈d/2⌉，和=d。
 */
export function splitFallbackAtMs(startMs: number, endMs: number): number {
  return startMs + Math.floor((endMs - startMs) / 2);
}
