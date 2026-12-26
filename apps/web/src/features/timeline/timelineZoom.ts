/**
 * Ctrl/Cmd+滚轮缩放时间轴的纯换算（FR-M15-07/B7-5）。
 *
 * 唯一规则：**指针横坐标下的时间点缩放后不动**。组件层只负责度量
 * （容器 rect/scrollLeft）与回写 scrollLeft，全部数值裁定在本文件，可脱离 DOM 单测。
 *
 * 步长 0.25、范围 [0.5,4] 与工具条滑杆/加减按钮同常量（TimelineToolbar）；
 * 触控板 pinch 在浏览器中同样派发 ctrlKey 滚轮事件，不另做手势识别（B7-5 不做 pinch）。
 */
import { pxPerMs } from '@hrvs/core';

import {
  TIMELINE_ZOOM_MAX,
  TIMELINE_ZOOM_MIN,
  TIMELINE_ZOOM_STEP,
} from './TimelineToolbar';

export interface ZoomAtTimeInput {
  /** 当前 zoom（内核会话态，已在 [0.5,4] 内）。 */
  readonly zoom: number;
  /**
   * WheelEvent.deltaY 原始值：向上滚（<0）放大、向下滚（>0）缩小；
   * 0 或 NaN 视为无效事件，返回 changed:false。
   */
  readonly deltaY: number;
  /** 指针相对滚动容器视口左缘的像素横坐标（clientX − rect.left）。 */
  readonly pointerOffsetPx: number;
  /** 事件发生时的 scrollLeftPx。 */
  readonly scrollLeftPx: number;
}

export interface ZoomAtTimeResult {
  /** 缩放后的 zoom（钳在 [0.5,4]，按 0.25 取整）。 */
  readonly zoom: number;
  /** 为保持锚点不动应回写的 scrollLeftPx（不小于 0）。 */
  readonly scrollLeftPx: number;
  /** 指针下被锚定的全局毫秒点（供测试/调试）。 */
  readonly anchorMs: number;
  /** zoom 是否实际发生变化（边界继续滚动为 false，组件不写会话态）。 */
  readonly changed: boolean;
}

/** zoom 吸附 0.25 栅格并钳在 [TIMELINE_ZOOM_MIN, TIMELINE_ZOOM_MAX]。 */
export function clampTimelineZoom(zoom: number): number {
  const snapped = Math.round(zoom / TIMELINE_ZOOM_STEP) * TIMELINE_ZOOM_STEP;
  // 消除 0.25 浮点尾数（0.55+0.25 类运算）。
  const stepped = Math.round(snapped * 100) / 100;
  return Math.min(TIMELINE_ZOOM_MAX, Math.max(TIMELINE_ZOOM_MIN, stepped));
}

/**
 * 计算以指针横坐标为锚的缩放结果。
 *
 * anchorMs = (scrollLeft + pointerOffset) / pxPerMs(zoom)
 * scrollLeft' = anchorMs × pxPerMs(zoom') − pointerOffset
 */
export function zoomAtTime(input: ZoomAtTimeInput): ZoomAtTimeResult {
  const { zoom, deltaY, pointerOffsetPx, scrollLeftPx } = input;
  if (!Number.isFinite(deltaY) || deltaY === 0) {
    return {
      zoom,
      scrollLeftPx: Math.max(0, scrollLeftPx),
      anchorMs: (scrollLeftPx + pointerOffsetPx) / pxPerMs(zoom),
      changed: false,
    };
  }

  const direction = deltaY < 0 ? 1 : -1;
  const nextZoom = clampTimelineZoom(zoom + direction * TIMELINE_ZOOM_STEP);
  const anchorMs = (scrollLeftPx + pointerOffsetPx) / pxPerMs(zoom);
  const nextScrollLeftPx = Math.max(
    0,
    anchorMs * pxPerMs(nextZoom) - pointerOffsetPx,
  );

  return {
    zoom: nextZoom,
    scrollLeftPx: nextScrollLeftPx,
    anchorMs,
    changed: nextZoom !== zoom,
  };
}
