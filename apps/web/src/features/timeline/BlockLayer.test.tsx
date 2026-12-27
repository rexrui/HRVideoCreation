/**
 * M1.5-A1 BlockLayer 组件测试（PRD §B2.5/§B2.6）：
 * 块渲染/选中态/摘要/单击选中+seek/键盘步进/6px 拖拽阈值/Esc 取消/
 * 左右缘 8px resize/删除/静音按钮/空字幕占位。
 */
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_CLIP_VOLUME } from '@hrvs/constants';
import type {
  AudioBlock,
  CaptionBlock,
  Clip,
  MusicBlock,
  Project,
} from '@hrvs/core';

import { BlockLayer } from './BlockLayer';
import type {
  BlockLayerProps,
  BlockMoveRequest,
  BlockResizeRequest,
} from './BlockLayer';
import type { BlockSelection } from './blockSelection';
import type { TimelineLabelDictionary } from './labels';

afterEach(() => {
  cleanup();
});

const SCALE = 0.056; // zoom=1 pxPerMs

function clip(id = 'clip-1'): Clip {
  return {
    id: id as Clip['id'],
    kind: 'video',
    name: `${id}.mp4`,
    trim: { sourceStartMs: 0, sourceEndMs: 10_000 },
    mediaId: 'media-1' as Clip['mediaId'],
    aiPrompt: null,
    trimState: 'confirmed',
    trimAdjustedByProbe: false,
    clipVolume: DEFAULT_CLIP_VOLUME,
    clipMuted: false,
  };
}

function musicBlock(over: Partial<MusicBlock> = {}): MusicBlock {
  return {
    id: 'blk_m1',
    kind: 'music',
    musicId: 'music-upbeat-commerce' as MusicBlock['musicId'],
    startMs: 1000,
    durationMs: 2000,
    volume: 35,
    ...over,
  };
}

function captionBlock(over: Partial<CaptionBlock> = {}): CaptionBlock {
  return {
    id: 'blk_c1',
    kind: 'caption',
    text: '夏季大促',
    styleId: null,
    startMs: 0,
    durationMs: 3000,
    posX: 0.5,
    posY: 0.78,
    ...over,
  };
}

function audioBlock(over: Partial<AudioBlock> = {}): AudioBlock {
  return {
    id: 'blk_a1',
    kind: 'audio',
    mediaId: 'media-1' as AudioBlock['mediaId'],
    linkedClipId: null,
    sourceStartMs: 0,
    sourceEndMs: 5000,
    startMs: 0,
    durationMs: 5000,
    volume: DEFAULT_CLIP_VOLUME,
    muted: false,
    ...over,
  };
}

function doc(over: Partial<Project> = {}): Project {
  return {
    id: 'p-1' as Project['id'],
    name: '块手势测试',
    clips: [clip()],
    musicBlocks: [],
    audioBlocks: [],
    captionBlocks: [],
    ...over,
  };
}

function setup(
  props: Partial<BlockLayerProps> & { kind: BlockLayerProps['kind'] },
) {
  const onSelect = vi.fn();
  const onSeek = vi.fn();
  const onMove = vi.fn();
  const onResize = vi.fn();
  const onDelete = vi.fn();
  const onToggleMute = vi.fn();
  const utils = render(
    <BlockLayer
      doc={doc()}
      scale={SCALE}
      getPlayheadMs={() => 0}
      selection={null}
      labels={LABELS}
      onSelect={onSelect}
      onSeek={onSeek}
      onMove={onMove}
      onResize={onResize}
      onDelete={onDelete}
      onToggleMute={onToggleMute}
      {...props}
    />,
  );
  return {
    onSelect,
    onSeek,
    onMove,
    onResize,
    onDelete,
    onToggleMute,
    ...utils,
  };
}

// 最小曲目字典：冻结 id → 中文名。
const LABELS: TimelineLabelDictionary = {
  musicLabel: (id: string) =>
    id === 'music-upbeat-commerce' ? '活力开场' : id,
  fxLabel: (id: string) => id,
};

function blockNode(id: string): HTMLElement {
  const node = document.querySelector(
    `[data-testid="studio-block"][data-block-id="${id}"]`,
  );
  if (!(node instanceof HTMLElement)) throw new Error(`missing block ${id}`);
  return node;
}

describe('BlockLayer 渲染与摘要（PRD §B2.5/§B2.6 testid 表）', () => {
  it('music：data-block-id/kind/selected、♫ 曲名 · n%、data-music-id、删除/静音按钮', () => {
    const selection: BlockSelection = { kind: 'music', id: 'blk_m1' };
    setup({
      kind: 'music',
      doc: doc({ musicBlocks: [musicBlock()] }),
      selection,
    });
    const node = blockNode('blk_m1');
    expect(node).toHaveAttribute('data-block-kind', 'music');
    expect(node).toHaveAttribute('data-selected', 'true');
    expect(node).toHaveAttribute('data-music-id', 'music-upbeat-commerce');
    expect(within(node).getByTestId('studio-block-summary')).toHaveTextContent(
      '♫ 活力开场 · 35%',
    );
    expect(
      within(node).getByTestId('studio-block-delete-button'),
    ).toBeInTheDocument();
    expect(
      within(node).getByTestId('studio-block-mute-button'),
    ).toBeInTheDocument();
  });

  it('caption 空文本显占位「双击编辑字幕」；非空显文本', () => {
    setup({
      kind: 'caption',
      doc: doc({ captionBlocks: [captionBlock({ text: '' })] }),
    });
    expect(
      within(blockNode('blk_c1')).getByTestId('studio-block-summary'),
    ).toHaveTextContent('双击编辑字幕');
    cleanup();

    setup({
      kind: 'caption',
      doc: doc({ captionBlocks: [captionBlock({ text: '新品上市' })] }),
    });
    expect(
      within(blockNode('blk_c1')).getByTestId('studio-block-summary'),
    ).toHaveTextContent('新品上市');
  });

  it('audio：🔊 文件名 · n%（描述符缺失回退「分离音频」）', () => {
    setup({
      kind: 'audio',
      doc: doc({ audioBlocks: [audioBlock({ volume: 80 })] }),
      mediaName: () => null,
    });
    expect(
      within(blockNode('blk_a1')).getByTestId('studio-block-summary'),
    ).toHaveTextContent('🔊 分离音频 · 80%');
    cleanup();

    setup({
      kind: 'audio',
      doc: doc({ audioBlocks: [audioBlock({ volume: 80 })] }),
      mediaName: () => '采访原声.wav',
    });
    expect(
      within(blockNode('blk_a1')).getByTestId('studio-block-summary'),
    ).toHaveTextContent('🔊 采访原声.wav · 80%');
  });
});

describe('BlockLayer 单击/键盘（PRD §B2.6）', () => {
  it('单击块：选中 + seek 到块起点（不自动播放由播放缝保证）', () => {
    const { onSelect, onSeek } = setup({
      kind: 'music',
      doc: doc({ musicBlocks: [musicBlock()] }),
    });
    fireEvent.click(blockNode('blk_m1'));
    expect(onSelect).toHaveBeenCalledWith({ kind: 'music', id: 'blk_m1' });
    expect(onSeek).toHaveBeenCalledWith(1000);
  });

  it('聚焦块 ←/→ 移 100ms、Shift+←/→ 移 10ms，每键一条 move，阻止冒泡', () => {
    const { onMove } = setup({
      kind: 'music',
      doc: doc({ musicBlocks: [musicBlock()] }),
    });
    const node = blockNode('blk_m1');
    fireEvent.keyDown(node, { key: 'ArrowRight' });
    fireEvent.keyDown(node, { key: 'ArrowLeft' });
    fireEvent.keyDown(node, { key: 'ArrowRight', shiftKey: true });

    expect(onMove).toHaveBeenCalledTimes(3);
    const calls = onMove.mock.calls.map(
      (call) => call[0],
    ) as BlockMoveRequest[];
    expect(calls[0]?.desiredStartMs).toBe(1100);
    expect(calls[1]?.desiredStartMs).toBe(900);
    expect(calls[2]?.desiredStartMs).toBe(1010);
    expect(new Set(calls.map((c) => c.gestureId)).size).toBe(3);
  });

  it('G1 N3：linked 块在边界按方向键（钳后起点不变）不派发，不产生只解链不移位历史', () => {
    const { onMove } = setup({
      kind: 'audio',
      doc: doc({
        audioBlocks: [
          audioBlock({
            linkedClipId: 'clip-1' as AudioBlock['linkedClipId'],
            startMs: 0,
            durationMs: 5000,
          }),
        ],
      }),
    });
    const node = blockNode('blk_a1');
    // 起点 0 再按 ←：clampBlockMove 回 0 → 不派发（无 detach-only 历史）。
    fireEvent.keyDown(node, { key: 'ArrowLeft' });
    expect(onMove).not.toHaveBeenCalled();

    // → 100ms：真实位移，携带 detachLinked（移动即解链）。
    fireEvent.keyDown(node, { key: 'ArrowRight' });
    expect(onMove).toHaveBeenCalledTimes(1);
    const call = onMove.mock.calls[0]?.[0] as BlockMoveRequest;
    expect(call.desiredStartMs).toBe(100);
    expect(call.detachLinked).toBe(true);
  });
});

describe('BlockLayer 指针拖拽（6px 阈值/Esc/缘 resize/按钮）', () => {
  it('移动：未过 6px 不激活不派命令；过阈值拖拽松手一条 move；Esc 取消零命令', () => {
    const { onMove } = setup({
      kind: 'music',
      doc: doc({ musicBlocks: [musicBlock()] }),
    });
    const node = blockNode('blk_m1');

    // 5px：不激活。
    fireEvent.pointerDown(node, { pointerId: 1, clientX: 100, button: 0 });
    fireEvent.pointerMove(node, { pointerId: 1, clientX: 105 });
    fireEvent.pointerUp(node, { pointerId: 1, clientX: 105 });
    expect(onMove).not.toHaveBeenCalled();

    // 过阈值：30px ≈ 536ms；松手提交一次。
    fireEvent.pointerDown(node, { pointerId: 2, clientX: 100, button: 0 });
    fireEvent.pointerMove(node, { pointerId: 2, clientX: 130 });
    expect(node).toHaveAttribute('data-gesture', 'move');
    fireEvent.pointerUp(node, { pointerId: 2, clientX: 130 });
    expect(onMove).toHaveBeenCalledTimes(1);
    const call = onMove.mock.calls[0]?.[0] as BlockMoveRequest;
    expect(call.desiredStartMs).toBe(1536);
    expect(node).toHaveAttribute('data-gesture', 'idle');

    // Esc：拖拽中取消，无命令。
    fireEvent.pointerDown(node, { pointerId: 3, clientX: 100, button: 0 });
    fireEvent.pointerMove(node, { pointerId: 3, clientX: 140 });
    fireEvent.keyDown(window, { key: 'Escape' });
    fireEvent.pointerUp(node, { pointerId: 3, clientX: 140 });
    expect(onMove).toHaveBeenCalledTimes(1);
  });

  it('右缘 8px 热区拖拽 → 一条 resize(edge=end)；左缘 edge=start', () => {
    const { onResize } = setup({
      kind: 'caption',
      doc: doc({ captionBlocks: [captionBlock()] }),
    });
    const node = blockNode('blk_c1');
    const endEdge = node.querySelector(
      '[data-testid="studio-block-resize"][data-edge="end"]',
    ) as HTMLElement;
    const startEdge = node.querySelector(
      '[data-testid="studio-block-resize"][data-edge="start"]',
    ) as HTMLElement;

    fireEvent.pointerDown(endEdge, { pointerId: 1, clientX: 100, button: 0 });
    fireEvent.pointerMove(endEdge, { pointerId: 1, clientX: 130 });
    expect(node).toHaveAttribute('data-gesture', 'resize-end');
    fireEvent.pointerUp(endEdge, { pointerId: 1, clientX: 130 });
    const endCall = onResize.mock.calls[0]?.[0] as BlockResizeRequest;
    expect(endCall.edge).toBe('end');
    expect(endCall.desiredEdgeMs).toBe(3536);

    fireEvent.pointerDown(startEdge, {
      pointerId: 2,
      clientX: 100,
      button: 0,
    });
    fireEvent.pointerMove(startEdge, { pointerId: 2, clientX: 120 });
    fireEvent.pointerUp(startEdge, { pointerId: 2, clientX: 120 });
    const startCall = onResize.mock.calls[1]?.[0] as BlockResizeRequest;
    expect(startCall.edge).toBe('start');
    expect(startCall.desiredEdgeMs).toBe(357); // +20px ≈ 357ms
  });

  it('拖拽中显示磁吸参考线与时间气泡', () => {
    const { container } = setup({
      kind: 'music',
      doc: doc({ musicBlocks: [musicBlock({ startMs: 0, durationMs: 2000 })] }),
      getPlayheadMs: () => 0,
    });
    const node = blockNode('blk_m1');
    // 从起点拖到 0ms 附近（-6px≈-107ms，在 8px 阈值内吸附播放头 0）。
    fireEvent.pointerDown(node, { pointerId: 1, clientX: 100, button: 0 });
    fireEvent.pointerMove(node, { pointerId: 1, clientX: 94 });
    expect(
      container.querySelector('[data-testid="studio-snap-indicator"]'),
    ).not.toBeNull();
    expect(screen.getByTestId('studio-block-bubble').textContent).toContain(
      '开始 00:00.0',
    );
    fireEvent.pointerUp(node, { pointerId: 1, clientX: 94 });
  });

  it('删除/静音按钮 click 不触发块选中；linked audio 不渲染缘热区', () => {
    const { onDelete, onToggleMute, onSelect } = setup({
      kind: 'audio',
      doc: doc({
        audioBlocks: [
          audioBlock({ linkedClipId: 'clip-1' as AudioBlock['linkedClipId'] }),
        ],
      }),
    });
    const node = blockNode('blk_a1');
    expect(within(node).queryAllByTestId('studio-block-resize')).toHaveLength(
      0,
    );

    fireEvent.click(within(node).getByTestId('studio-block-delete-button'));
    expect(onDelete).toHaveBeenCalledWith('audio', 'blk_a1');
    fireEvent.click(within(node).getByTestId('studio-block-mute-button'));
    expect(onToggleMute).toHaveBeenCalledWith('audio', 'blk_a1', undefined);
    expect(onSelect).not.toHaveBeenCalled();
  });
});

describe('BlockLayer B7 双击与方向键让位（FR-M15-07）', () => {
  it('B7-6：双击 music 块=onActivate（选中+起点播放），不触发 caption 激活', () => {
    const onActivate = vi.fn();
    const onCaptionActivate = vi.fn();
    setup({
      kind: 'music',
      doc: doc({ musicBlocks: [musicBlock({ startMs: 1000 })] }),
      onActivate,
      onCaptionActivate,
    });
    fireEvent.doubleClick(blockNode('blk_m1'));
    expect(onActivate).toHaveBeenCalledWith(
      { kind: 'music', id: 'blk_m1' },
      1000,
    );
    expect(onCaptionActivate).not.toHaveBeenCalled();
  });

  it('B7-6：双击 audio 块同样 onActivate 到块起点', () => {
    const onActivate = vi.fn();
    setup({
      kind: 'audio',
      doc: doc({ audioBlocks: [audioBlock({ startMs: 2500 })] }),
      onActivate,
    });
    fireEvent.doubleClick(blockNode('blk_a1'));
    expect(onActivate).toHaveBeenCalledWith(
      { kind: 'audio', id: 'blk_a1' },
      2500,
    );
  });

  it('B7-6：双击 caption 块沿用 A1 编辑语义（onCaptionActivate），不派发 onActivate', () => {
    const onActivate = vi.fn();
    const onCaptionActivate = vi.fn();
    setup({
      kind: 'caption',
      doc: doc({ captionBlocks: [captionBlock()] }),
      onActivate,
      onCaptionActivate,
    });
    fireEvent.doubleClick(blockNode('blk_c1'));
    expect(onCaptionActivate).toHaveBeenCalledTimes(1);
    expect(onActivate).not.toHaveBeenCalled();
  });

  it('B7-4：焦点在块上时 ↑/↓ 拦截不冒泡（全局上一段/下一段让位），不派 move 命令', () => {
    const { onMove } = setup({
      kind: 'music',
      doc: doc({ musicBlocks: [musicBlock()] }),
    });
    const node = blockNode('blk_m1');
    const upEvent = new KeyboardEvent('keydown', {
      key: 'ArrowUp',
      bubbles: true,
      cancelable: true,
    });
    node.dispatchEvent(upEvent);
    expect(upEvent.defaultPrevented).toBe(true);
    const downEvent = new KeyboardEvent('keydown', {
      key: 'ArrowDown',
      bubbles: true,
      cancelable: true,
    });
    node.dispatchEvent(downEvent);
    expect(downEvent.defaultPrevented).toBe(true);
    expect(onMove).not.toHaveBeenCalled();
  });
});
