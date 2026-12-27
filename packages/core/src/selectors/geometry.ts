/**
 * 时间轴几何纯函数（ADR-0004 §2.2/§2.3；数据契约 §8）。
 * 坐标换算全部在内核，UI 不得私算。zoom ∈ [0.5, 4]。
 */
import { TICK_HARD_LIMIT } from '@hrvs/constants';
import { splitFallbackAtMs } from '../model/time';
import type { Trim } from '../model/project';

/** 56px/秒 → 毫秒域：pxPerMs = 0.056 × zoom。 */
export function pxPerMs(zoom: number): number {
  return 0.056 * zoom;
}

export function msToPx(deltaMs: number, zoom: number): number {
  return deltaMs * pxPerMs(zoom);
}

export function pxToMs(deltaPx: number, zoom: number): number {
  return deltaPx / pxPerMs(zoom);
}

/** contentWidthMs = max(16000, 总时长, 视口宽)（FR-08-2）。 */
export function computeContentWidthMs(
  totalDurationMs: number,
  viewportWidthMs: number,
): number {
  return Math.max(16_000, totalDurationMs, viewportWidthMs);
}

/** 刻度密度三档：zoom<0.75→4000；zoom>2→1000；否则 2000。 */
export function tickSpacingMs(zoom: number): 4000 | 2000 | 1000 {
  if (zoom < 0.75) return 4000;
  if (zoom > 2) return 1000;
  return 2000;
}

/**
 * 分割点解析：请求点在裁剪开区间 (s,e) 内取整数值；
 * 恰在端点/越界 → floor 中点（左 ⌊d/2⌋ 右 ⌈d/2⌉）。
 */
export function resolveSplitAtMs(trim: Trim, requestedMs: number): number {
  const s = trim.sourceStartMs;
  const e = trim.sourceEndMs;
  if (requestedMs > s && requestedMs < e) {
    return Math.round(requestedMs);
  }
  return splitFallbackAtMs(s, e);
}

export { TICK_HARD_LIMIT };
