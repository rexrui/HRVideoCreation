/**
 * M1.5-A1 CaptionPanel 组件测试（FR-11；PRD §B2.5「添加块」语义；
 * CAP-01～04、TC-AUD-010/011/012/014、TC-M15-018/025）。
 *
 * 真实 createEditorKernel + 块命令/EditSession；每用例自带 5000ms 片段与
 * 独立 BlockSelectionStore；配对挂载正式件 features/overlay。
 */
import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createAddClipsCommand, createEditorKernel } from '@hrvs/core';
import type {
  BlockId,
  CaptionBlock,
  Clip,
  KernelInstance,
  Project,
  ProjectId,
} from '@hrvs/core';

import { ToastProvider } from '../../../components/ui';
import { BlockSelectionProvider, BlockSelectionStore } from '../../timeline';
import { CaptionPanel, EMPTY_PROJECT_TOAST } from './CaptionPanel';
import type { FxStyleView } from './CaptionPanel';
import { KernelCaptionOverlay } from '../../overlay';

const FX_IDS = [
  'fx-explosive-pop',
  'fx-bouncy-variety',
  'fx-golden-headline',
  'fx-neon-outline',
  'fx-bubble-tip',
  'fx-handwritten-accent',
  'fx-bluewhite-tech',
  'fx-red-impact',
  'fx-duotone-clash',
  'fx-cute-candy',
  'fx-hot-bestseller',
  'fx-flowing-gilt',
  'fx-minimal-business',
  'fx-energetic-bounce',
  'fx-neon-trend',
] as const;

const FX_FIXTURE: readonly FxStyleView[] = FX_IDS.map((id, index) => ({
  id,
  label: `样式 ${index + 1}`,
  color: '#ffffff',
  fxClassName: `fx${index}`,
}));

const BLOCK_ID = 'blk_bbbbbbbb-0001-4000-8000-000000000001' as BlockId;
const PROJECT_ID = 'proj_bbbbbbbb-0002-4000-8000-000000000002' as ProjectId;
const CLIP_ID = 'clip_bbbbbbbb-0001-4000-8000-000000000001' as Clip['id'];
const MEDIA_ID =
  'media_bbbbbbbb-0001-4222-8222-000000000001' as Clip['mediaId'];

function emptyDoc(): Project {
  return {
    id: PROJECT_ID,
    name: '字幕测试工程',
    clips: [],
    musicBlocks: [],
    audioBlocks: [],
    captionBlocks: [],
  };
}

function kernelWithClip(): KernelInstance {
  const kernel = createEditorKernel({ doc: emptyDoc() });
  const clip: Clip = {
    id: CLIP_ID,
    kind: 'video',
    name: 'a.mp4',
    trim: { sourceStartMs: 0, sourceEndMs: 5000 },
    mediaId: MEDIA_ID,
    aiPrompt: null,
    trimState: 'confirmed',
    trimAdjustedByProbe: false,
    clipVolume: 100,
    clipMuted: false,
  };
  const result = createAddClipsCommand([clip]);
  if (result.ok) kernel.dispatch(result.command);
  return kernel;
}

function docWithCaptionBlock(text: string): Project {
  const block: CaptionBlock = {
    id: BLOCK_ID,
    kind: 'caption',
    text,
    styleId: null,
    startMs: 0,
    durationMs: 3000,
    posX: 0.5,
    posY: 0.78,
  };
  const kernel = kernelWithClip();
  return { ...kernel.getDocument(), captionBlocks: [block] };
}

function setup(kernel: KernelInstance = kernelWithClip()) {
  const store = new BlockSelectionStore();
  const utils = render(
    <ToastProvider>
      <BlockSelectionProvider store={store}>
        <CaptionPanel kernel={kernel} fxStyles={FX_FIXTURE} />
        <KernelCaptionOverlay kernel={kernel} fxStyles={FX_FIXTURE} />
      </BlockSelectionProvider>
    </ToastProvider>,
  );
  return { kernel, store, ...utils };
}

function input(): HTMLInputElement {
  return screen.getByTestId('studio-caption-input') as HTMLInputElement;
}
function fxButtons(): HTMLElement[] {
  return screen.getAllByTestId('studio-fx-button');
}

describe('CaptionPanel 结构契约（CAP-01/03，TC-AUD-010/014）', () => {
  it('添加按钮/标题/输入框（未选块 disabled+提示）/15 个 disabled 样式按钮', () => {
    setup();
    expect(screen.getByTestId('studio-caption-panel')).toBeInTheDocument();
    expect(screen.getByTestId('studio-caption-add-button')).toHaveTextContent(
      '＋ 添加字幕',
    );
    expect(input()).toBeDisabled();
    expect(screen.getByTestId('studio-caption-select-hint')).toHaveTextContent(
      '请在时间轴选择字幕块',
    );
    const buttons = fxButtons();
    expect(buttons).toHaveLength(15);
    buttons.forEach((button, index) => {
      expect(button).toHaveAttribute('data-style-id', FX_IDS[index]);
      expect(button).toHaveAttribute('data-fx-index', String(index));
      expect(button.className.split(/\s+/)).toContain(`fx${index}`);
      expect(button).toBeDisabled();
      expect(button).toHaveAttribute('aria-pressed', 'false');
    });
  });
});

describe('添加字幕块（PRD §B2.5，TC-M15-018/025）', () => {
  it('点添加：播放头插 3000ms 空块、选中并聚焦输入；空工程 Toast 拦截', () => {
    const { kernel } = setup();
    fireEvent.click(screen.getByTestId('studio-caption-add-button'));

    const block = kernel.getDocument().captionBlocks[0];
    expect(block).toMatchObject({
      text: '',
      styleId: null,
      durationMs: 3000,
      posX: 0.5,
      posY: 0.78,
    });
    expect(kernel.getHistoryDepth().past).toBe(2); // 建片段 + 加块
    expect(input()).toBeEnabled();
    expect(input()).toHaveFocus();
    expect(fxButtons()[0]).toBeEnabled();

    // 空工程。
    const empty = createEditorKernel({ doc: emptyDoc() });
    const store = new BlockSelectionStore();
    render(
      <ToastProvider>
        <BlockSelectionProvider store={store}>
          <CaptionPanel kernel={empty} fxStyles={FX_FIXTURE} />
        </BlockSelectionProvider>
      </ToastProvider>,
    );
    fireEvent.click(screen.getAllByTestId('studio-caption-add-button')[1]!);
    expect(screen.getByTestId('studio-toast-item')).toHaveTextContent(
      EMPTY_PROJECT_TOAST,
    );
    expect(empty.getDocument().captionBlocks).toEqual([]);
  });
});

describe('CaptionPanel 输入提交与实时预览（CAP-02/PLY-07，TC-AUD-011/TC-UND-008）', () => {
  it('键入经 EditSession 实时更新叠加层零历史；Enter 提交 1 条；undo 文本回空', () => {
    const { kernel } = setup();
    fireEvent.click(screen.getByTestId('studio-caption-add-button'));

    fireEvent.change(input(), { target: { value: '夏季大促' } });
    expect(screen.getByTestId('studio-caption-overlay')).toHaveTextContent(
      '夏季大促',
    );
    expect(kernel.getHistoryDepth().past).toBe(2); // 建片段 + 仅 add

    fireEvent.keyDown(input(), { key: 'Enter' });
    expect(kernel.getHistoryDepth().past).toBe(3);
    expect(kernel.getDocument().captionBlocks[0]?.text).toBe('夏季大促');

    act(() => kernel.undo());
    expect(kernel.getDocument().captionBlocks[0]?.text).toBe('');
  });

  it('Esc 取消未提交编辑：文本回到会话起点且不入历史', () => {
    const kernel = createEditorKernel({
      doc: docWithCaptionBlock('已提交文案'),
    });
    const { store } = setup(kernel);
    act(() => store.select({ kind: 'caption', id: BLOCK_ID }));
    expect(input().value).toBe('已提交文案');

    fireEvent.focus(input());
    fireEvent.change(input(), { target: { value: '临时改动' } });
    fireEvent.keyDown(input(), { key: 'Escape' });

    expect(input().value).toBe('已提交文案');
    expect(kernel.getHistoryDepth().past).toBe(0);
  });
});

describe('CaptionPanel 样式选择与空文本默认（CAP-04，FR-11-4，TC-AUD-012）', () => {
  let scrollSpy: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    scrollSpy = vi
      .spyOn(HTMLElement.prototype, 'scrollIntoView')
      .mockImplementation(() => undefined);
  });
  afterEach(() => {
    scrollSpy.mockRestore();
  });

  it('空文本点样式：默认文案 + 样式恰 2 条历史；aria-pressed 唯一', () => {
    const { kernel } = setup();
    fireEvent.click(screen.getByTestId('studio-caption-add-button'));
    const fourth = fxButtons()[3] as HTMLElement;
    fireEvent.click(fourth);

    const block = kernel.getDocument().captionBlocks[0];
    expect(block?.text).toBe('好生意 · 看得见');
    expect(block?.styleId).toBe('fx-neon-outline');
    expect(kernel.getHistoryDepth().past).toBe(4); // 建片段 + add + text + style
    expect(input().value).toBe('好生意 · 看得见');
    const overlayNode = screen
      .getByTestId('studio-caption-overlay')
      .querySelector('[data-block-id]') as HTMLElement;
    expect(overlayNode.className.split(/\s+/)).toContain('fx3');
    expect(fourth).toHaveAttribute('aria-pressed', 'true');
    expect(scrollSpy).toHaveBeenCalledWith({ block: 'nearest' });
  });

  it('非空文本点样式仅 1 条；连点两次 undo/redo 逐档往返', () => {
    const kernel = createEditorKernel({
      doc: docWithCaptionBlock('夏季大促'),
    });
    const { store } = setup(kernel);
    act(() => store.select({ kind: 'caption', id: BLOCK_ID }));

    fireEvent.click(fxButtons()[3] as HTMLElement);
    expect(kernel.getHistoryDepth().past).toBe(1);
    fireEvent.click(fxButtons()[10] as HTMLElement);
    expect(kernel.getHistoryDepth().past).toBe(2);
    expect(kernel.getDocument().captionBlocks[0]?.styleId).toBe(
      'fx-hot-bestseller',
    );
    act(() => kernel.undo());
    expect(kernel.getDocument().captionBlocks[0]?.styleId).toBe(
      'fx-neon-outline',
    );
    act(() => kernel.undo());
    expect(kernel.getDocument().captionBlocks[0]?.styleId).toBeNull();
    act(() => kernel.redo());
    expect(kernel.getDocument().captionBlocks[0]?.styleId).toBe(
      'fx-neon-outline',
    );
  });
});
