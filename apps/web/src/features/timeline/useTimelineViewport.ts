/**
 * 时间轴滚动视口感知（DEV2-01；ADR-0004 §2.5 单一合帧器在时间轴内的落点）。
 *
 * scroll 事件与 ResizeObserver 回调只写脏标记并调度一个 requestAnimationFrame，
 * 同一帧内多次事件合并为一次 DOM 度量 + 一次状态更新（投影在渲染期由
 * core selectVisibleTicks/selectVisibleClips 用同一份视口入参完成）。
 *
 * 本 hook 是 ADR-0004 §2.1 允许的第 3 类受控适配点（度量读取）：
 * 只读 scrollLeft/clientWidth，不写任何 DOM 属性；滚动位置本身由浏览器保持，
 * zoom 变化触发的内容宽度变化不在这里强制回写（FR-08-7 缩放保持滚动位置）。
 */
import { useLayoutEffect, useRef, useState } from 'react';
import type { RefObject } from 'react';

export interface TimelineViewportPixels {
  /** 横向滚动左缘（像素，scrollLeft 原值）。 */
  readonly scrollLeftPx: number;
  /** 滚动容器可视宽度（像素，clientWidth 原值）。 */
  readonly viewportWidthPx: number;
}

const ZERO_VIEWPORT: TimelineViewportPixels = {
  scrollLeftPx: 0,
  viewportWidthPx: 0,
};

function sameViewport(
  a: TimelineViewportPixels,
  b: TimelineViewportPixels,
): boolean {
  return (
    a.scrollLeftPx === b.scrollLeftPx && a.viewportWidthPx === b.viewportWidthPx
  );
}

export interface TimelineViewportHandle {
  readonly containerRef: RefObject<HTMLDivElement | null>;
  readonly viewport: TimelineViewportPixels;
}

export function useTimelineViewport(): TimelineViewportHandle {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [viewport, setViewport] =
    useState<TimelineViewportPixels>(ZERO_VIEWPORT);

  useLayoutEffect(() => {
    const element = containerRef.current;
    if (element === null) {
      return undefined;
    }

    let frameId: number | null = null;

    const measure = (): void => {
      frameId = null;
      const next: TimelineViewportPixels = {
        scrollLeftPx: element.scrollLeft,
        viewportWidthPx: element.clientWidth,
      };
      setViewport((prev) => (sameViewport(prev, next) ? prev : next));
    };

    // 脏标记合帧：同帧重复 scroll/resize 只调度一次 rAF。
    const scheduleMeasure = (): void => {
      if (frameId !== null) {
        return;
      }
      frameId =
        element.ownerDocument.defaultView?.requestAnimationFrame(measure) ??
        null;
      // 极端环境无 rAF 时直接同步度量，保证功能不静默失效。
      if (frameId === null) {
        measure();
      }
    };

    // happy-dom 等无布局测试环境可能未提供 ResizeObserver：scroll 度量仍可用。
    const resizeObserver =
      typeof ResizeObserver === 'undefined'
        ? null
        : new ResizeObserver(scheduleMeasure);
    resizeObserver?.observe(element);
    element.addEventListener('scroll', scheduleMeasure, { passive: true });

    // 首帧前先同步度量一次，避免 happy-dom/真实浏览器首绘使用 0 宽视口。
    measure();

    return () => {
      element.removeEventListener('scroll', scheduleMeasure);
      resizeObserver?.disconnect();
      if (frameId !== null) {
        element.ownerDocument.defaultView?.cancelAnimationFrame(frameId);
      }
    };
  }, []);

  return { containerRef, viewport };
}
