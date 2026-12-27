import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { Clip, ClipId, Project } from '@hrvs/core';

import { TimelineView } from './Timeline';

const C1 = 'clip_aaaaaaaa-0001-4000-8000-000000000001' as ClipId;
const C2 = 'clip_bbbbbbbb-0002-4000-8000-000000000002' as ClipId;
const PID = 'proj_aaaaaaaa-0000-4000-8000-000000000001' as Project['id'];

function makeClip(
  id: ClipId,
  name: string,
  sourceEndMs: number,
  sourceStartMs = 0,
): Clip {
  return {
    id,
    kind: 'video',
    name,
    trim: { sourceStartMs, sourceEndMs },
    mediaId: `media_${id.slice(5)}` as Clip['mediaId'],
    aiPrompt: null,
    trimState: 'confirmed',
    trimAdjustedByProbe: false,
    clipVolume: 100,
    clipMuted: false,
  };
}

function makeDoc(clips: readonly Clip[]): Project {
  return {
    id: PID,
    name: '测试工程',
    clips,
    musicBlocks: [],
    audioBlocks: [],
    captionBlocks: [],
  };
}

function tickTimes(): number[] {
  return Array.from(
    document.querySelectorAll('[data-testid="studio-ruler-tick"]'),
  ).map((node) => Number((node as HTMLElement).dataset.timeMs));
}

describe('TimelineView PR-A：结构/刻度尺/工具条（DEV2-01）', () => {
  let clientWidthPx = 1000;
  let scrollLeftPx = 0;
  let frameSeq = 0;
  let frames = new Map<number, FrameRequestCallback>();

  beforeEach(() => {
    clientWidthPx = 1000;
    scrollLeftPx = 0;
    frameSeq = 0;
    frames = new Map();

    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(
      () => clientWidthPx,
    );
    vi.spyOn(HTMLElement.prototype, 'scrollLeft', 'get').mockImplementation(
      function mockScrollLeft(this: HTMLElement) {
        return this.getAttribute('data-testid') === 'studio-timeline-body'
          ? scrollLeftPx
          : 0;
      },
    );
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation(
      (cb: FrameRequestCallback): number => {
        const id = (frameSeq += 1);
        frames.set(id, cb);
        return id;
      },
    );
    vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(
      (id: number): void => {
        frames.delete(id);
      },
    );
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  async function flushFrames(): Promise<void> {
    const pending = Array.from(frames.values());
    frames.clear();
    await act(async () => {
      pending.forEach((cb) => cb(performance.now()));
      await Promise.resolve();
    });
  }

  it('FR-08-1/11：根/工具条/滚动主体/68px 标签列/说明条与逐字文案', () => {
    render(<TimelineView doc={makeDoc([])} zoom={1} />);

    expect(screen.getByTestId('studio-timeline').tagName).toBe('SECTION');
    expect(screen.getByTestId('studio-timeline-bar')).toBeInTheDocument();
    expect(screen.getByTestId('studio-timeline-body')).toBeInTheDocument();
    expect(screen.getByTestId('studio-timeline-note')).toHaveTextContent(
      '支持片段裁剪、拼接、音乐试听及字幕效果预览；导出为编辑方案 JSON，非渲染成片。',
    );
    const labels = document.querySelector(
      '[data-testid="studio-timeline-body"] > div > div:first-child',
    );
    expect(labels?.textContent).toContain('轨道');
    expect(labels?.textContent).toContain('视频');
    expect(labels?.textContent).toContain('配乐');
    expect(labels?.textContent).toContain('字幕');
  });

  it('TL-05/06：zoom=1 时刻度间距 2000ms，major 刻度输出 MM:SS 标签', () => {
    render(<TimelineView doc={makeDoc([])} zoom={1} />);

    const times = tickTimes();
    expect(times.length).toBeGreaterThan(1);
    for (let i = 1; i < times.length; i += 1) {
      expect((times[i] ?? 0) - (times[i - 1] ?? 0)).toBe(2000);
    }
    // major 每 5 格 → 10s 整数标签。
    expect(screen.getByText('00:10')).toBeInTheDocument();
    expect(screen.getByTestId('studio-ruler')).toBeInTheDocument();
  });

  it('TL-06 三档密度：zoom<0.75→4000ms，zoom>2→1000ms', () => {
    const { rerender } = render(<TimelineView doc={makeDoc([])} zoom={0.5} />);
    let times = tickTimes();
    expect((times[1] ?? 0) - (times[0] ?? 0)).toBe(4000);

    rerender(<TimelineView doc={makeDoc([])} zoom={3} />);
    times = tickTimes();
    expect((times[1] ?? 0) - (times[0] ?? 0)).toBe(1000);
  });

  it('TL-06/NFR：任意异常大视窗下挂载刻度节点绝不超过 3000 硬上限', () => {
    clientWidthPx = 10_000_000;
    render(<TimelineView doc={makeDoc([])} zoom={0.5} />);
    expect(tickTimes().length).toBeLessThanOrEqual(3000);
    expect(tickTimes().length).toBe(3000);
  });

  it('ADR-0004 §2.5：scroll 事件经 rAF 合帧，同帧多次滚动只调度一次投影', async () => {
    render(<TimelineView doc={makeDoc([])} zoom={1} />);
    const body = screen.getByTestId('studio-timeline-body');

    scrollLeftPx = 5000;
    fireEvent.scroll(body);
    fireEvent.scroll(body);
    expect(frames.size).toBe(1);

    await flushFrames();
    const times = tickTimes();
    // 滚动到 ~89s 处后，视窗首刻度不再是 0（虚拟化窗口随滚动推进）。
    expect(times[0]).toBeGreaterThan(0);
  });

  it('TL-22/23：缩放按钮步进 0.25 并在 0.5/4 边界禁用，滑杆受控回调', () => {
    const onZoomChange = vi.fn();
    const { rerender } = render(
      <TimelineView doc={makeDoc([])} zoom={1} onZoomChange={onZoomChange} />,
    );

    fireEvent.click(screen.getByTestId('studio-zoom-in-button'));
    expect(onZoomChange).toHaveBeenLastCalledWith(1.25);
    fireEvent.click(screen.getByTestId('studio-zoom-out-button'));
    expect(onZoomChange).toHaveBeenLastCalledWith(0.75);

    const slider = screen.getByTestId('studio-zoom-slider');
    expect(slider).toHaveAttribute('min', '0.5');
    expect(slider).toHaveAttribute('max', '4');
    expect(slider).toHaveAttribute('step', '0.25');
    expect(slider).toHaveAttribute('aria-label', '时间轴缩放');
    fireEvent.change(slider, { target: { value: '2' } });
    expect(onZoomChange).toHaveBeenLastCalledWith(2);

    rerender(
      <TimelineView doc={makeDoc([])} zoom={0.5} onZoomChange={onZoomChange} />,
    );
    expect(screen.getByTestId('studio-zoom-out-button')).toBeDisabled();
    expect(screen.getByTestId('studio-zoom-in-button')).toBeEnabled();

    rerender(
      <TimelineView doc={makeDoc([])} zoom={4} onZoomChange={onZoomChange} />,
    );
    expect(screen.getByTestId('studio-zoom-in-button')).toBeDisabled();
  });

  it('TL-18：添加按钮触发文件选择入口', () => {
    const onRequestImport = vi.fn();
    render(
      <TimelineView
        doc={makeDoc([])}
        zoom={1}
        onRequestImport={onRequestImport}
      />,
    );
    fireEvent.click(screen.getByTestId('studio-add-button'));
    expect(onRequestImport).toHaveBeenCalledTimes(1);
  });

  it('TL-19/20/21：分割/删除/前后移禁用态由选中与边界选择器派生', () => {
    const onDelete = vi.fn();
    const onSplit = vi.fn();
    const onMovePrev = vi.fn();
    const onMoveNext = vi.fn();
    const doc = makeDoc([makeClip(C1, 'a.mp4', 4000)]);
    const { rerender } = render(
      <TimelineView
        doc={doc}
        zoom={1}
        selectedClipId={null}
        onDelete={onDelete}
        onSplit={onSplit}
      />,
    );

    expect(screen.getByTestId('studio-split-button')).toBeDisabled();
    expect(screen.getByTestId('studio-delete-button')).toBeDisabled();
    expect(screen.getByTestId('studio-move-prev-button')).toBeDisabled();
    expect(screen.getByTestId('studio-move-next-button')).toBeDisabled();

    rerender(
      <TimelineView
        doc={doc}
        zoom={1}
        selectedClipId={C1}
        onDelete={onDelete}
        onSplit={onSplit}
        onMovePrev={onMovePrev}
        onMoveNext={onMoveNext}
      />,
    );
    expect(screen.getByTestId('studio-split-button')).toBeEnabled();
    expect(screen.getByTestId('studio-delete-button')).toBeEnabled();
    // 唯一片段同时是首/末 → 两个移动按钮都禁用。
    expect(screen.getByTestId('studio-move-prev-button')).toBeDisabled();
    expect(screen.getByTestId('studio-move-next-button')).toBeDisabled();

    fireEvent.click(screen.getByTestId('studio-delete-button'));
    expect(onDelete).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByTestId('studio-split-button'));
    expect(onSplit).toHaveBeenCalledTimes(1);

    const two = makeDoc([
      makeClip(C1, 'a.mp4', 4000),
      makeClip(C2, 'b.mp4', 8000),
    ]);
    rerender(
      <TimelineView
        doc={two}
        zoom={1}
        selectedClipId={C2}
        onMovePrev={onMovePrev}
        onMoveNext={onMoveNext}
      />,
    );
    expect(screen.getByTestId('studio-move-prev-button')).toBeEnabled();
    expect(screen.getByTestId('studio-move-next-button')).toBeDisabled();
    fireEvent.click(screen.getByTestId('studio-move-prev-button'));
    expect(onMovePrev).toHaveBeenCalledTimes(1);
  });

  it('SHELL-16：撤销/重做禁用态与回调（全树单一实例由集成保证）', () => {
    const onUndo = vi.fn();
    const onRedo = vi.fn();
    const { rerender } = render(
      <TimelineView
        doc={makeDoc([])}
        zoom={1}
        canUndo={false}
        canRedo={false}
      />,
    );
    expect(screen.getByTestId('studio-undo-button')).toBeDisabled();
    expect(screen.getByTestId('studio-redo-button')).toBeDisabled();

    rerender(
      <TimelineView
        doc={makeDoc([])}
        zoom={1}
        canUndo
        canRedo
        onUndo={onUndo}
        onRedo={onRedo}
      />,
    );
    fireEvent.click(screen.getByTestId('studio-undo-button'));
    fireEvent.click(screen.getByTestId('studio-redo-button'));
    expect(onUndo).toHaveBeenCalledTimes(1);
    expect(onRedo).toHaveBeenCalledTimes(1);
  });
});

describe('TimelineView B7-5 Ctrl/Cmd+滚轮锚点缩放', () => {
  let clientWidthPx = 1000;
  let scrollLeftBacking = 0;

  beforeEach(() => {
    clientWidthPx = 1000;
    scrollLeftBacking = 0;
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(
      function mockClientWidth(this: HTMLElement): number {
        return this.getAttribute('data-testid') === 'studio-timeline-body'
          ? clientWidthPx
          : 0;
      },
    );
    vi.spyOn(HTMLElement.prototype, 'scrollLeft', 'get').mockImplementation(
      function mockScrollLeft(this: HTMLElement): number {
        return this.getAttribute('data-testid') === 'studio-timeline-body'
          ? scrollLeftBacking
          : 0;
      },
    );
    vi.spyOn(HTMLElement.prototype, 'scrollLeft', 'set').mockImplementation(
      function mockScrollLeftSet(this: HTMLElement, value: number): void {
        if (this.getAttribute('data-testid') === 'studio-timeline-body') {
          scrollLeftBacking = value;
        }
      },
    );
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
      x: 0,
      y: 0,
      top: 0,
      left: 0,
      right: 1000,
      bottom: 0,
      width: 1000,
      height: 0,
      toJSON: () => ({}),
    } as DOMRect);
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  function wheel(init: WheelEventInit): WheelEvent {
    const event = new WheelEvent('wheel', {
      deltaY: 0,
      bubbles: true,
      cancelable: true,
      ...init,
    });
    // happy-dom 的 WheelEvent 构造不透传 MouseEventInit（clientX/ctrlKey/metaKey
    // 均丢失）；逐一定义属性模拟真实事件，浏览器/E2E 无此问题。
    if (init.ctrlKey !== undefined) {
      Object.defineProperty(event, 'ctrlKey', { value: init.ctrlKey });
    }
    if (init.metaKey !== undefined) {
      Object.defineProperty(event, 'metaKey', { value: init.metaKey });
    }
    if (init.clientX !== undefined) {
      Object.defineProperty(event, 'clientX', { value: init.clientX });
    }
    screen.getByTestId('studio-timeline-body').dispatchEvent(event);
    return event;
  }

  it('ctrl+wheel 上滚放大 0.25；preventDefault 阻止浏览器缩放；下滚缩小', () => {
    const onZoomChange = vi.fn();
    render(
      <TimelineView doc={makeDoc([])} zoom={1} onZoomChange={onZoomChange} />,
    );

    const up = wheel({ deltaY: -100, ctrlKey: true, clientX: 280 });
    expect(up.defaultPrevented).toBe(true);
    expect(onZoomChange).toHaveBeenLastCalledWith(1.25);

    wheel({ deltaY: 100, ctrlKey: true, clientX: 280 });
    expect(onZoomChange).toHaveBeenLastCalledWith(0.75);

    // Cmd 键同效
    wheel({ deltaY: -100, metaKey: true, clientX: 280 });
    expect(onZoomChange).toHaveBeenLastCalledWith(1.25);
  });

  it('普通滚轮（无修饰键）不缩放、不 preventDefault', () => {
    const onZoomChange = vi.fn();
    render(
      <TimelineView doc={makeDoc([])} zoom={1} onZoomChange={onZoomChange} />,
    );

    const event = wheel({ deltaY: -100, clientX: 280 });
    expect(event.defaultPrevented).toBe(false);
    expect(onZoomChange).not.toHaveBeenCalled();
  });

  it('边界 [0.5,4] 继续滚动不产生 zoom 变化', () => {
    const onZoomChange = vi.fn();
    render(
      <TimelineView doc={makeDoc([])} zoom={4} onZoomChange={onZoomChange} />,
    );
    wheel({ deltaY: -100, ctrlKey: true, clientX: 280 });
    expect(onZoomChange).not.toHaveBeenCalled();
  });

  it('zoom 应用帧按锚点回写 scrollLeft（指针下时间点不动）', async () => {
    const onZoomChange = vi.fn();
    const { rerender } = render(
      <TimelineView doc={makeDoc([])} zoom={1} onZoomChange={onZoomChange} />,
    );
    // scrollLeft=1000、指针 x=280 → 锚点 (1000+280)/0.056 ≈ 22857ms
    scrollLeftBacking = 1000;
    wheel({ deltaY: -100, ctrlKey: true, clientX: 280 });
    const nextZoom = onZoomChange.mock.calls[0]?.[0] as number;

    await act(async () => {
      rerender(
        <TimelineView
          doc={makeDoc([])}
          zoom={nextZoom}
          onZoomChange={onZoomChange}
        />,
      );
      await Promise.resolve();
    });

    // scrollLeft' = anchorMs×pxPerMs(1.25) − 280
    const pxPerMsBefore = 0.056;
    const anchorMs = (1000 + 280) / pxPerMsBefore;
    const expected = anchorMs * 0.056 * 1.25 - 280;
    expect(scrollLeftBacking).toBeCloseTo(expected, 5);
  });
});
