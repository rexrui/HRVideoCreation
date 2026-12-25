/**
 * 探测结果边界归类（数据契约 §5.4「QA-1 Q2」唯一取整规则；PRD v1.5 FR-03-4）。
 *
 * 浏览器 `video.duration`（浮点秒）在探测驱动读出后、写入 MediaRef.durationMs 之前，
 * 一律经本模块：`durationMs = roundToMs(seconds) = Math.round(seconds * 1000)`。
 * 全仓不存在第二个取整点（与 core/model/time.ts 同一函数）。
 *
 * 四态归类（§5.1/§5.4-2）：
 * - `+Infinity`（部分流式 WebM，可解码但时长未知）→ `unknown-duration`（不写 Infinity）；
 * - `NaN` / `-Infinity` / 有限但 `seconds <= 0` → `failed('invalid-duration')`；
 * - 极小正时长取整为 0（0.0004s → Math.round(0.4)=0）→ `failed('invalid-duration')`，
 *   不得写 durationMs=0 充当 ready；
 * - 其余有限正秒 → `ready`，durationMs 为非零正整数。
 *
 * 本模块为纯函数、零 DOM，便于 ε 边界单测；真实驱动与五档 fake 都经此归类，
 * 保证「驱动边界取整」只有一处。
 */
import { roundToMs } from '@hrvs/core';
import type { ProbeResult } from '@hrvs/core';

/** 驱动从媒体元素读到的原始元数据（duration 仍为未取整浮点秒）。 */
export interface RawProbeMetadata {
  /** HTMLMediaElement.duration 原始值（秒，可能为 NaN / +Infinity / 0 / 负值）。 */
  readonly durationSeconds: number;
  readonly width?: number | null;
  readonly height?: number | null;
}

/**
 * 归一化视频尺寸：HTMLVideoElement.videoWidth/Height 在 metadata 未就绪/无视频轨时为 0。
 * 非有限、≤0 一律归 null（MediaRef.width/height 为 `number | null`）；正整数原样返回。
 */
export function normalizeDimension(
  value: number | null | undefined,
): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    return null;
  }
  return Math.round(value);
}

/**
 * 把驱动读到的浮点秒/尺寸归类为冻结的 core `ProbeResult`。
 * 见文件头规则；该函数是 DEV4-01 探测边界唯一取整点（§5.4-1/4）。
 */
export function classifyProbeMetadata(raw: RawProbeMetadata): ProbeResult {
  const { durationSeconds: seconds } = raw;
  const width = normalizeDimension(raw.width);
  const height = normalizeDimension(raw.height);

  // +Infinity 必须先于 Number.isFinite 判定：它「非有限」但语义是时长未知而非解码失败。
  if (seconds === Number.POSITIVE_INFINITY) {
    return { outcome: 'unknown-duration', width, height };
  }

  // NaN、-Infinity、0、负值：invalid-duration（NaN/≤0 归失败，契约 §5.4-2）。
  if (!Number.isFinite(seconds) || seconds <= 0) {
    return { outcome: 'failed', reason: 'invalid-duration' };
  }

  const durationMs = roundToMs(seconds);
  // 极小正时长取整为 0（如 0.0004s → 0）：不得作为 ready 写入 0ms。
  if (!Number.isInteger(durationMs) || durationMs <= 0) {
    return { outcome: 'failed', reason: 'invalid-duration' };
  }

  return { outcome: 'ready', durationMs, width, height };
}
