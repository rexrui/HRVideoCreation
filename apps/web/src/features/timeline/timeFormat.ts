/**
 * 时间轴展示格式化（DEV2-01；ADR-0004 §2.3）。
 * 毫秒→像素/时间归属等坐标换算一律走 @hrvs/core 选择器/几何函数，
 * 本文件只负责「模型整数毫秒 → 界面文案」的纯展示格式化。
 */

/** 刻度尺短码 MM:SS（FR-08-2）；小时位不进入 P1 刻度尺格式。 */
export function formatRulerLabel(timeMs: number): string {
  const totalSeconds = Math.max(0, Math.floor(timeMs / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

/** 片段时长文案 `x.xs`（FR-08-4；界面秒保留 1 位小数，如 4000ms → `4.0s`）。 */
export function formatClipDuration(durationMs: number): string {
  return `${(Math.max(0, durationMs) / 1000).toFixed(1)}s`;
}
