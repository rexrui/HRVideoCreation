import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createEditorKernel } from '@hrvs/core';
import type { Clip, ClipId, MediaRef, Project } from '@hrvs/core';

import { ClipLayer } from './ClipLayer';
import { CutPanel } from './CutPanel';
import { STUDIO_CLIP_MIME, STUDIO_MATERIAL_MIME } from './dndModel';
import { TimelineKernel } from './TimelineKernel';
import { TimelineView } from './Timeline';
import { VideoTrack } from './TrackRows';

const C1 = 'clip_aaaaaaaa-0001-4000-8000-000000000001' as ClipId;
const C2 = 'clip_bbbbbbbb-0002-4000-8000-000000000002' as ClipId;
const C3 = 'clip_cccccccc-0003-4000-8000-000000000003' as ClipId;
const LEFT = 'clip_11111111-0000-4000-8000-0000000000aa' as ClipId;
const RIGHT = 'clip_22222222-0000-4000-8000-0000000000bb' as ClipId;
const M1 = 'media_11111111-1111-4111-8111-111111111111' as MediaRef['mediaId'];
const PID = 'proj_aaaaaaaa-0000-4000-8000-000000000001' as Project['id'];

function makeClip(
  id: ClipId,
  name: string,
  sourceEndMs: number,
  sourceStartMs = 0,
  mediaId: Clip['mediaId'] = null,
): Clip {
  return {
    id,
    kind: 'video',
    name,
    trim: { sourceStartMs, sourceEndMs },
    mediaId,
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

function threeClips(): Project {
  return makeDoc([
    makeClip(C1, 'a.mp4', 4000),
    makeClip(C2, 'b.mp4', 4000),
    makeClip(C3, 'c.mp4', 4000),
  ]);
}

/** zoom=1 → 0.056px/ms；三段 4000ms 片段水平排布，rect 按 data-clip-id 桩接。 */
const CLIP_RECTS: Record<string, DOMRect> = {
  [C1]: {
    x: 0,
    y: 40,
    top: 40,
    left: 0,
    right: 224,
    bottom: 84,
    width: 224,
    height: 44,
    toJSON: () => ({}),
  } as DOMRect,
  [C2]: {
    x: 224,
    y: 40,
    top: 40,
    left: 224,
    right: 448,
    bottom: 84,
    width: 224,
    height: 44,
    toJSON: () => ({}),
  } as DOMRect,
  [C3]: {
    x: 448,
    y: 40,
    top: 40,
    left: 448,
    right: 672,
    bottom: 84,
    width: 224,
    height: 44,
    toJSON: () => ({}),
  } as DOMRect,
};

const ZERO_RECT = {
  x: 0,
  y: 0,
  top: 0,
  left: 0,
  right: 0,
  bottom: 0,
  width: 0,
  height: 0,
  toJSON: () => ({}),
} as DOMRect;

function installLayoutMocks(): void {
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(
    function mockRect(this: HTMLElement): DOMRect {
      const clipId = this.getAttribute('data-clip-id');
      if (clipId !== null && CLIP_RECTS[clipId] !== undefined) {
        return CLIP_RECTS[clipId] as DOMRect;
      }
      if (this.getAttribute('data-testid') === 'studio-ruler') {
        return {
          x: 0,
          y: 0,
          top: 0,
          left: 0,
          right: 1000,
          bottom: 30,
          width: 1000,
          height: 30,
          toJSON: () => ({}),
        } as DOMRect;
      }
      return ZERO_RECT;
    },
  );
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(
    function mockClientWidth(this: HTMLElement): number {
      return this.getAttribute('data-testid') === 'studio-timeline-body'
        ? 1200
        : 0;
    },
  );
}

async function flushKeyboard(): Promise<void> {
  // dnd-kit KeyboardSensor 拾起后经 setTimeout(0) 挂后续键监听（同 DndProbe 测试）。
  await new Promise((resolve) => setTimeout(resolve, 0));
}

function clipOrder(): string[] {
  return screen
    .getAllByTestId('studio-clip')
    .map((node) => node.getAttribute('data-clip-id') ?? '');
}

describe('DEV2-02 刻度尺点击 seek（FR-08-5/TL-05）', () => {
  beforeEach(installLayoutMocks);
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('点击横坐标 → 全局整数毫秒（zoom=1：56px=1000ms）', () => {
    const onSeek = vi.fn();
    render(<TimelineView doc={threeClips()} zoom={1} onSeek={onSeek} />);

    fireEvent.click(screen.getByTestId('studio-ruler'), { clientX: 56 });
    expect(onSeek).toHaveBeenCalledTimes(1);
    expect(onSeek).toHaveBeenCalledWith(1000);
  });

  it('空工程点击刻度尺无效（FR-08-5 空态守卫）', () => {
    const onSeek = vi.fn();
    render(<TimelineView doc={makeDoc([])} zoom={1} onSeek={onSeek} />);

    fireEvent.click(screen.getByTestId('studio-ruler'), { clientX: 56 });
    expect(onSeek).not.toHaveBeenCalled();
  });

  it('TimelineKernel：seek 经 playback 缝进同一 FSM，并按 clipAtTime 跨片段选中', () => {
    const kernel = createEditorKernel({ doc: threeClips() });
    const seekGlobal = vi.fn();
    render(<TimelineKernel kernel={kernel} playback={{ seekGlobal }} />);

    // 112px → 2000ms，落在 C1 [0,4000)，默认已选 C1。
    fireEvent.click(screen.getByTestId('studio-ruler'), { clientX: 112 });
    expect(seekGlobal).toHaveBeenLastCalledWith(2000);
    expect(kernel.getSession().selectedClipId).toBe(C1);

    // 336px → 6000ms，落在 C2 [4000,8000)：跨片段切换选中。
    fireEvent.click(screen.getByTestId('studio-ruler'), { clientX: 336 });
    expect(seekGlobal).toHaveBeenLastCalledWith(6000);
    expect(kernel.getSession().selectedClipId).toBe(C2);
  });

  it('无 playback 缝时回退 kernel.setPlayhead（KernelPlayhead 订阅移动）', () => {
    const kernel = createEditorKernel({ doc: threeClips() });
    render(<TimelineKernel kernel={kernel} />);

    fireEvent.click(screen.getByTestId('studio-ruler'), { clientX: 56 });
    expect(kernel.getSession().playheadMs).toBe(1000);
    expect(screen.getByTestId('studio-playhead')).toHaveAttribute(
      'data-time-ms',
      '1000',
    );
  });
});

describe('DEV2-02 工具条命令 → kernel dispatch（FR-08-7/8-8；TC-TL-002~005）', () => {
  beforeEach(installLayoutMocks);
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('TC-TL-002：播放头 3000ms 分割 8000ms 片段 → [0,3000]+[3000,8000]，选中左段，一条历史', () => {
    const doc = makeDoc([makeClip(C1, 'a.mp4', 8000, 0, M1)]);
    const kernel = createEditorKernel({ doc });
    let seq = 0;
    render(
      <TimelineKernel
        kernel={kernel}
        createClipId={() => ((seq += 1) === 1 ? LEFT : RIGHT)}
      />,
    );

    act(() => kernel.setPlayhead(3000));
    fireEvent.click(screen.getByTestId('studio-split-button'));

    const clips = kernel.getDocument().clips;
    expect(clips).toHaveLength(2);
    expect(clips[0]?.id).toBe(LEFT);
    expect(clips[0]?.trim).toEqual({ sourceStartMs: 0, sourceEndMs: 3000 });
    expect(clips[1]?.id).toBe(RIGHT);
    expect(clips[1]?.trim).toEqual({ sourceStartMs: 3000, sourceEndMs: 8000 });
    // 两段引用同一素材（FR-08-8）。
    expect(clips[0]?.mediaId).toBe(M1);
    expect(clips[1]?.mediaId).toBe(M1);
    // 分割后选中 leftId（命令 selectionAfter）。
    expect(kernel.getSession().selectedClipId).toBe(LEFT);
    // getHistoryDepth 返回计数（非数组）：一条 splitClip 入栈。
    expect(kernel.getHistoryDepth().past).toBe(1);

    // 一条撤销恢复原片段（FR-16）。
    fireEvent.click(screen.getByTestId('studio-undo-button'));
    expect(kernel.getDocument().clips.map((c) => c.id)).toEqual([C1]);
  });

  it('TC-TL-003：播放头在终点（不在开区间）→ 中点回退 4000ms', () => {
    const doc = makeDoc([makeClip(C1, 'a.mp4', 8000, 0, M1)]);
    const kernel = createEditorKernel({ doc });
    let seq = 0;
    render(
      <TimelineKernel
        kernel={kernel}
        createClipId={() => ((seq += 1) === 1 ? LEFT : RIGHT)}
      />,
    );

    act(() => kernel.setPlayhead(8000)); // 末点：左闭右开不属于开区间
    fireEvent.click(screen.getByTestId('studio-split-button'));

    const clips = kernel.getDocument().clips;
    expect(clips[0]?.trim).toEqual({ sourceStartMs: 0, sourceEndMs: 4000 });
    expect(clips[1]?.trim).toEqual({ sourceStartMs: 4000, sourceEndMs: 8000 });
  });

  it('TC-TL-004：删除选中中段 → 后邻夹紧选中；删空后回到空态', () => {
    const kernel = createEditorKernel({ doc: threeClips() });
    render(<TimelineKernel kernel={kernel} />);

    act(() => kernel.setSelectedClip(C2));
    fireEvent.click(screen.getByTestId('studio-delete-button'));
    expect(kernel.getDocument().clips.map((c) => c.id)).toEqual([C1, C3]);
    // 最小被删下标 1 的后邻 = 原 C3，夹紧后选中 C3。
    expect(kernel.getSession().selectedClipId).toBe(C3);

    act(() => kernel.setSelectedClip(C1));
    fireEvent.click(screen.getByTestId('studio-delete-button'));
    act(() => kernel.setSelectedClip(C3));
    fireEvent.click(screen.getByTestId('studio-delete-button'));
    expect(kernel.getDocument().clips).toHaveLength(0);
    expect(kernel.getSession().selectedClipId).toBeNull();
    expect(screen.getByTestId('studio-drop-hint')).toBeInTheDocument();
  });

  it('TC-TL-005：前移/后移交换且选中随片段走，裁剪点不变', () => {
    const kernel = createEditorKernel({ doc: threeClips() });
    render(<TimelineKernel kernel={kernel} />);
    expect(kernel.getSession().selectedClipId).toBe(C1);

    fireEvent.click(screen.getByTestId('studio-move-next-button'));
    expect(kernel.getDocument().clips.map((c) => c.id)).toEqual([C2, C1, C3]);
    expect(kernel.getSession().selectedClipId).toBe(C1);
    expect(kernel.getDocument().clips.find((c) => c.id === C1)?.trim).toEqual({
      sourceStartMs: 0,
      sourceEndMs: 4000,
    });

    fireEvent.click(screen.getByTestId('studio-move-prev-button'));
    expect(kernel.getDocument().clips.map((c) => c.id)).toEqual([C1, C2, C3]);
    expect(kernel.getSession().selectedClipId).toBe(C1);
  });
});

describe('DEV2-02 dnd-kit 键盘排序与拖拽态（R-P1-008/TC-TL-006）', () => {
  beforeEach(installLayoutMocks);
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('ClipLayer：空格拾起 → 右移 → 空格放下，落点才回调一次 reorder(C1,1)，拖拽中文档顺序不变', async () => {
    const onReorder = vi.fn();
    render(
      <ClipLayer
        doc={threeClips()}
        zoom={1}
        scrollLeftMs={0}
        viewportWidthMs={20000}
        selectedClipId={C1}
        onReorder={onReorder}
      />,
    );

    const first = screen
      .getAllByTestId('studio-clip')
      .find((node) => node.dataset.clipId === C1) as HTMLElement;
    first.focus();

    fireEvent.keyDown(first, { key: ' ', code: 'Space' });
    await flushKeyboard();
    fireEvent.keyDown(first, { key: 'ArrowRight', code: 'ArrowRight' });
    await flushKeyboard();

    // 拖拽中：被拖片段 data-dnd-state=dragging，DOM 顺序（=doc 顺序）未变，零提交。
    expect(
      screen
        .getAllByTestId('studio-clip')
        .find((node) => node.dataset.clipId === C1),
    ).toHaveAttribute('data-dnd-state', 'dragging');
    expect(clipOrder()).toEqual([C1, C2, C3]);
    expect(onReorder).not.toHaveBeenCalled();
    expect(screen.getByTestId('studio-drop-indicator')).toHaveAttribute(
      'data-target-index',
      '1',
    );

    fireEvent.keyDown(first, { key: ' ', code: 'Space' });
    expect(onReorder).toHaveBeenCalledTimes(1);
    expect(onReorder).toHaveBeenCalledWith(C1, 1);
  });

  it('Esc 取消：不提交任何 reorder，拖拽态复位 idle', async () => {
    const onReorder = vi.fn();
    render(
      <ClipLayer
        doc={threeClips()}
        zoom={1}
        scrollLeftMs={0}
        viewportWidthMs={20000}
        selectedClipId={C1}
        onReorder={onReorder}
      />,
    );

    const first = screen
      .getAllByTestId('studio-clip')
      .find((node) => node.dataset.clipId === C1) as HTMLElement;
    first.focus();
    fireEvent.keyDown(first, { key: ' ', code: 'Space' });
    await flushKeyboard();
    fireEvent.keyDown(first, { key: 'ArrowRight', code: 'ArrowRight' });
    await flushKeyboard();
    fireEvent.keyDown(first, { key: 'Escape', code: 'Escape' });
    await flushKeyboard();

    expect(onReorder).not.toHaveBeenCalled();
    expect(
      screen
        .getAllByTestId('studio-clip')
        .find((node) => node.dataset.clipId === C1),
    ).toHaveAttribute('data-dnd-state', 'idle');
    expect(screen.queryByTestId('studio-drop-indicator')).toBeNull();
  });

  it('TimelineKernel 全链路：键盘落点 → 文档重排 + 恰好一条历史；原地放下 no-op 不入栈', async () => {
    const kernel = createEditorKernel({ doc: threeClips() });
    const { unmount } = render(<TimelineKernel kernel={kernel} />);

    const first = screen
      .getAllByTestId('studio-clip')
      .find((node) => node.dataset.clipId === C1) as HTMLElement;
    first.focus();
    fireEvent.keyDown(first, { key: ' ', code: 'Space' });
    await flushKeyboard();
    fireEvent.keyDown(first, { key: 'ArrowRight', code: 'ArrowRight' });
    await flushKeyboard();
    fireEvent.keyDown(first, { key: ' ', code: 'Space' });

    expect(kernel.getDocument().clips.map((c) => c.id)).toEqual([C2, C1, C3]);
    expect(kernel.getHistoryDepth().past).toBe(1);
    unmount();

    // 新内核：拾起 C2 后原地放下（无方向移动）→ from===to no-op，零历史。
    const kernel2 = createEditorKernel({ doc: threeClips() });
    render(<TimelineKernel kernel={kernel2} />);
    const middle = screen
      .getAllByTestId('studio-clip')
      .find((node) => node.dataset.clipId === C2) as HTMLElement;
    middle.focus();
    fireEvent.keyDown(middle, { key: ' ', code: 'Space' });
    await flushKeyboard();
    fireEvent.keyDown(middle, { key: ' ', code: 'Space' });
    await flushKeyboard();

    expect(kernel2.getDocument().clips.map((c) => c.id)).toEqual([C1, C2, C3]);
    expect(kernel2.getHistoryDepth().past).toBe(0);
  });
});

describe('DEV2-02 视频轨三类原生 drop 互斥（FR-08-6/TL-08）', () => {
  beforeEach(installLayoutMocks);
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  function renderTrack(handlers: {
    onDropFiles?: (files: readonly File[]) => void;
    onDropMaterial?: (id: string) => void;
    onReorder?: (id: ClipId, index: number) => void;
  }): HTMLElement {
    render(
      <VideoTrack
        doc={threeClips()}
        zoom={1}
        scrollLeftMs={0}
        viewportWidthMs={20000}
        selectedClipId={C1}
        {...handlers}
      />,
    );
    return screen.getByTestId('studio-video-track');
  }

  it('material MIME：dragover 高亮 → drop 回调 materialId 并清高亮', () => {
    const onDropMaterial = vi.fn();
    const track = renderTrack({ onDropMaterial });
    const dataTransfer = {
      types: [STUDIO_MATERIAL_MIME],
      getData: (mime: string) => (mime === STUDIO_MATERIAL_MIME ? M1 : ''),
      files: [],
    } as unknown as DataTransfer;

    fireEvent.dragEnter(track, { dataTransfer });
    expect(track).toHaveAttribute('data-drop-active', 'true');
    fireEvent.drop(track, { dataTransfer });
    expect(onDropMaterial).toHaveBeenCalledWith(M1);
    expect(track).not.toHaveAttribute('data-drop-active');
  });

  it('系统文件：drop 透传 File 列表给导入链', () => {
    const onDropFiles = vi.fn();
    const track = renderTrack({ onDropFiles });
    const file = new File(['x'], 'a.mp4', { type: 'video/mp4' });
    const dataTransfer = {
      types: ['Files'],
      getData: () => '',
      files: [file],
    } as unknown as DataTransfer;

    fireEvent.drop(track, { dataTransfer });
    expect(onDropFiles).toHaveBeenCalledTimes(1);
    expect(onDropFiles.mock.calls[0]?.[0]?.[0]).toBe(file);
  });

  it('clip MIME：按落点横坐标解析下标并走同一条 reorder', () => {
    const onReorder = vi.fn();
    const track = renderTrack({ onReorder });
    const dataTransfer = {
      types: [STUDIO_CLIP_MIME],
      getData: (mime: string) => (mime === STUDIO_CLIP_MIME ? C2 : ''),
      files: [],
    } as unknown as DataTransfer;

    // clientX=10 在 C1 中点（112）左侧 → 插到下标 0。
    // happy-dom 的 fireEvent.drop 退化为通用 Event 且不透传 clientX，
    // 显式构造带 clientX/dataTransfer 的冒泡事件（真实浏览器由 Playwright 覆盖）。
    const dropEvent = new Event('drop', { bubbles: true, cancelable: true });
    Object.defineProperty(dropEvent, 'clientX', { value: 10 });
    Object.defineProperty(dropEvent, 'dataTransfer', { value: dataTransfer });
    fireEvent(track, dropEvent);
    expect(onReorder).toHaveBeenCalledWith(C2, 0);
  });

  it('无关拖入（text/plain 无文件）不高亮、不回调', () => {
    const onDropMaterial = vi.fn();
    const onDropFiles = vi.fn();
    const track = renderTrack({ onDropMaterial, onDropFiles });
    const dataTransfer = {
      types: ['text/plain'],
      getData: () => 'hello',
      files: [],
    } as unknown as DataTransfer;

    fireEvent.dragEnter(track, { dataTransfer });
    expect(track).not.toHaveAttribute('data-drop-active');
    fireEvent.drop(track, { dataTransfer });
    expect(onDropMaterial).not.toHaveBeenCalled();
    expect(onDropFiles).not.toHaveBeenCalled();
  });
});

describe('DEV2-02 CutPanel（EDIT-01/02/03；TSR-5 §1-5）', () => {
  afterEach(() => cleanup());

  it('渲染 testid/说明；禁用态与点击回调与 TL-19 同一命令入口', () => {
    const onSplit = vi.fn();
    const { rerender } = render(
      <CutPanel canSplit={false} onSplit={onSplit} />,
    );
    expect(screen.getByTestId('studio-edit-panel')).toBeInTheDocument();
    expect(screen.getByTestId('studio-edit-hint')).toBeInTheDocument();
    expect(screen.getByTestId('studio-split-clip-button')).toBeDisabled();

    rerender(<CutPanel canSplit onSplit={onSplit} />);
    const button = screen.getByTestId('studio-split-clip-button');
    expect(button).toBeEnabled();
    fireEvent.click(button);
    expect(onSplit).toHaveBeenCalledTimes(1);
  });
});

describe('B7-6 双击定位（FR-M15-07）', () => {
  beforeEach(installLayoutMocks);
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('双击刻度尺：seek 到该点并播放（onPlayFrom）；单击仍只 seek', () => {
    const onSeek = vi.fn();
    const onPlayFrom = vi.fn();
    render(
      <TimelineView
        doc={threeClips()}
        zoom={1}
        onSeek={onSeek}
        onPlayFrom={onPlayFrom}
      />,
    );

    fireEvent.click(screen.getByTestId('studio-ruler'), { clientX: 56 });
    expect(onSeek).toHaveBeenLastCalledWith(1000);
    expect(onPlayFrom).not.toHaveBeenCalled();

    fireEvent.doubleClick(screen.getByTestId('studio-ruler'), {
      clientX: 112,
    });
    expect(onSeek).toHaveBeenLastCalledWith(2000);
    expect(onPlayFrom).toHaveBeenCalledTimes(1);
    expect(onPlayFrom).toHaveBeenLastCalledWith(2000);
  });

  it('TimelineKernel：双击刻度尺经同一播放缝 seekGlobal + requestPlay', () => {
    const kernel = createEditorKernel({ doc: threeClips() });
    const seekGlobal = vi.fn();
    const requestPlay = vi.fn();
    render(
      <TimelineKernel kernel={kernel} playback={{ seekGlobal, requestPlay }} />,
    );

    fireEvent.doubleClick(screen.getByTestId('studio-ruler'), {
      clientX: 336,
    });
    expect(seekGlobal).toHaveBeenLastCalledWith(6000);
    expect(requestPlay).toHaveBeenCalledTimes(1);
  });

  it('双击视频片段：onActivateClip(clipId, 全局起点)；kernel 选中+seek+播放', () => {
    const onActivateClip = vi.fn();
    render(
      <TimelineView
        doc={threeClips()}
        zoom={1}
        onActivateClip={onActivateClip}
      />,
    );

    const c1 = document.querySelector(
      `[data-testid="studio-clip"][data-clip-id="${C1}"]`,
    ) as HTMLElement;
    fireEvent.doubleClick(c1);
    // 首个片段 C1 全局起点 0
    expect(onActivateClip).toHaveBeenCalledWith(C1, 0);
  });

  it('TimelineKernel：双击 C2 → 选中 C2、seekGlobal(4000)、requestPlay', () => {
    const kernel = createEditorKernel({ doc: threeClips() });
    const seekGlobal = vi.fn();
    const requestPlay = vi.fn();
    render(
      <TimelineKernel kernel={kernel} playback={{ seekGlobal, requestPlay }} />,
    );

    const c2 = document.querySelector(
      `[data-testid="studio-clip"][data-clip-id="${C2}"]`,
    ) as HTMLElement;
    fireEvent.doubleClick(c2);

    expect(kernel.getSession().selectedClipId).toBe(C2);
    expect(seekGlobal).toHaveBeenLastCalledWith(4000);
    expect(requestPlay).toHaveBeenCalledTimes(1);
  });

  it('空工程双击刻度尺不播放（无片段守卫）', () => {
    const onPlayFrom = vi.fn();
    render(<TimelineView doc={makeDoc([])} zoom={1} onPlayFrom={onPlayFrom} />);
    fireEvent.doubleClick(screen.getByTestId('studio-ruler'), { clientX: 56 });
    expect(onPlayFrom).not.toHaveBeenCalled();
  });
});
