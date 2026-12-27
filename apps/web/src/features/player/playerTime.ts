/**
 * 播放器 UI 边界换算与格式化（DEV3-01；F-1/R-P1-001 单源约束）。
 *
 * 毫秒域模型（core PlaybackState.localMs 为片段内相对偏移、trim.sourceStartMs
 * 为源域起点）与 `<video>.currentTime`（秒、source 源域）之间的**唯一**换算点：
 *
 * ```
 *   video.currentTime = (sourceStartMs + localMs) / 1000   // 模型 → DOM（单向写入）
 *   localMs           = video.currentTime * 1000 - sourceStartMs  // rAF 采样 → FSM tick
 * ```
 *
 * 本文件只放无状态纯函数；播放/暂停/seek 的状态转移一律走 core
 * `playbackTransition`，禁止任何组件从 video 事件回写第二套播放状态。
 */
import type { RatioId } from '@hrvs/core';

export const MS_PER_SECOND = 1000;

/**
 * 模型 → `<video>.currentTime`（秒，source 域）。
 * 边界：sourceStartMs=0/localMs=0 → 0；localMs=duration 时落到 sourceEndMs/1000。
 * 不做取整：currentTime 是浮点秒，整数毫秒的精度在 FSM 侧（1ms 容差）处理。
 */
export function localMsToSourceSeconds(
  sourceStartMs: number,
  localMs: number,
): number {
  return (sourceStartMs + localMs) / MS_PER_SECOND;
}

/**
 * `<video>.currentTime` 采样 → 片段内 localMs（毫秒，相对 sourceStartMs）。
 * 不在此处钳制：越界（0 以下/越过片段终点）统一交给 FSM `tick` 钳制与到点暂停，
 * 保证全应用只有 core 一处 clamp/容差语义。
 */
export function sourceSecondsToLocalMs(
  sourceStartMs: number,
  currentTimeSeconds: number,
): number {
  return currentTimeSeconds * MS_PER_SECOND - sourceStartMs;
}

/**
 * 整数毫秒 → `MM:SS.s`（FR-M15-07/B7-8：M1.5 升 1 位小数；Q1-03 PLY-09 的
 * data-current-ms/data-total-ms 毫秒属性不变，仅文本格式升级）。
 * 非有限/负值归零；亚秒按十分之一秒向下取整（8000ms → `00:08.0`，
 * 12300ms → `00:12.3`，3661999ms → `61:01.9`，分钟不封顶小时）。
 */
export function formatTimecode(timeMs: number): string {
  const safeMs = Number.isFinite(timeMs) ? Math.max(0, timeMs) : 0;
  const tenths = Math.floor(safeMs / 100);
  const totalWholeSeconds = Math.floor(tenths / 10);
  const minutes = Math.floor(totalWholeSeconds / 60);
  const seconds = totalWholeSeconds % 60;
  const decimal = tenths % 10;
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}.${decimal}`;
}

/** 原画比例在 metadata 未就绪/尺寸非法时的冻结回退（FR-05-2；Q1-03 PLY-03）。 */
export const SOURCE_RATIO_FALLBACK = 9 / 16;

/**
 * 比例四档 → 数值宽高比（供画框 `aspect-ratio` 与 cq 尺寸计算）。
 * `source` 取当前视频 videoWidth/videoHeight；metadata 未就绪（0）时回退 9:16。
 */
export function resolveAspectRatio(
  ratio: RatioId,
  videoWidth = 0,
  videoHeight = 0,
): number {
  switch (ratio) {
    case '9:16':
      return 9 / 16;
    case '16:9':
      return 16 / 9;
    case '1:1':
      return 1;
    case 'source':
      return videoWidth > 0 && videoHeight > 0
        ? videoWidth / videoHeight
        : SOURCE_RATIO_FALLBACK;
  }
}
