import { describe, expect, it } from 'vitest';

import { pxPerMs } from '@hrvs/core';

import { TIMELINE_ZOOM_MAX, TIMELINE_ZOOM_MIN } from './TimelineToolbar';
import { clampTimelineZoom, zoomAtTime } from './timelineZoom';

describe('zoomAtTime（B7-5 Ctrl/Cmd+滚轮以指针为锚缩放）', () => {
  it('滚轮向上放大 0.25、向下缩小 0.25', () => {
    const up = zoomAtTime({
      zoom: 1,
      deltaY: -100,
      pointerOffsetPx: 200,
      scrollLeftPx: 0,
    });
    expect(up.zoom).toBe(1.25);
    expect(up.changed).toBe(true);

    const down = zoomAtTime({
      zoom: 1,
      deltaY: 100,
      pointerOffsetPx: 200,
      scrollLeftPx: 0,
    });
    expect(down.zoom).toBe(0.75);
  });

  it('锚点不变：指针下时间点缩放后横坐标一致', () => {
    for (const zoom of [0.5, 1, 2, 3.75]) {
      const scrollLeftPx = 1234;
      const pointerOffsetPx = 420;
      const before = zoomAtTime({
        zoom,
        deltaY: -100,
        pointerOffsetPx,
        scrollLeftPx,
      });
      const scaleBefore = pxPerMs(zoom);
      const scaleAfter = pxPerMs(before.zoom);
      // 锚点时间点不变
      const anchorMs = (scrollLeftPx + pointerOffsetPx) / scaleBefore;
      expect(before.anchorMs).toBeCloseTo(anchorMs, 6);
      // 回写 scrollLeft 后，锚点仍落在同一指针横坐标
      const afterOffsetPx = anchorMs * scaleAfter - before.scrollLeftPx;
      expect(afterOffsetPx).toBeCloseTo(pointerOffsetPx, 5);
    }
  });

  it('边界钳制 [0.5,4]：继续滚动 changed=false 且 zoom 不越界', () => {
    const atMax = zoomAtTime({
      zoom: TIMELINE_ZOOM_MAX,
      deltaY: -100,
      pointerOffsetPx: 100,
      scrollLeftPx: 500,
    });
    expect(atMax.zoom).toBe(4);
    expect(atMax.changed).toBe(false);

    const atMin = zoomAtTime({
      zoom: TIMELINE_ZOOM_MIN,
      deltaY: 100,
      pointerOffsetPx: 100,
      scrollLeftPx: 500,
    });
    expect(atMin.zoom).toBe(0.5);
    expect(atMin.changed).toBe(false);
  });

  it('scrollLeftPx 不为负（缩小到锚点在内容左缘之前）', () => {
    const result = zoomAtTime({
      zoom: 4,
      deltaY: 1000,
      pointerOffsetPx: 0,
      scrollLeftPx: 0,
    });
    expect(result.scrollLeftPx).toBe(0);
  });

  it('deltaY=0/非有限为无效事件，zoom 不变', () => {
    const result = zoomAtTime({
      zoom: 1.5,
      deltaY: 0,
      pointerOffsetPx: 100,
      scrollLeftPx: 300,
    });
    expect(result.changed).toBe(false);
    expect(result.zoom).toBe(1.5);
  });

  it('clampTimelineZoom 按 0.25 取整并钳范围', () => {
    expect(clampTimelineZoom(0.1)).toBe(TIMELINE_ZOOM_MIN);
    expect(clampTimelineZoom(9)).toBe(TIMELINE_ZOOM_MAX);
    expect(clampTimelineZoom(1.004)).toBe(1);
    expect(clampTimelineZoom(1.3)).toBe(1.25);
  });
});
