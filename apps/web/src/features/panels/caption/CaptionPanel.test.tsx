/**
 * DEV3-04(2/2) CaptionPanel + KernelCaptionOverlay 组件测试
 * （FR-11；Q1-03 CAP-01～04、PLY-07；TC-AUD-010/011/012/014、TC-UND-008/009）。
 *
 * 真实 createEditorKernel + EditSession + planCaptionStyleCommands；
 * 15 样式用冻结 id/fx 类夹具（FX_STYLES 内容/顺序由 constants 包单测冻结）。
 */
import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createEditorKernel } from '@hrvs/core';
import type { KernelInstance, Project, ProjectId } from '@hrvs/core';

import { CaptionPanel } from './CaptionPanel';
import type { FxStyleView } from './CaptionPanel';
// G1 P1 门①：临时 panels/caption/CaptionOverlay 已删除，预览叠加层唯一正式件
// 为 features/overlay（PR#41）；本测试的配对挂载改用正式件。
import { KernelCaptionOverlay } from '../../overlay';
import { getLegacyCaption } from '@hrvs/core';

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

const PROJECT_ID = 'proj_bbbbbbbb-0000-4000-8000-000000000002' as ProjectId;

function makeDoc(): Project {
  return {
    id: PROJECT_ID,
    name: '字幕测试工程',
    clips: [],
    musicBlocks: [],
    audioBlocks: [],
    captionBlocks: [],
  };
}

function renderPair(kernel: KernelInstance) {
  return render(
    <>
      <CaptionPanel kernel={kernel} fxStyles={FX_FIXTURE} />
      <KernelCaptionOverlay kernel={kernel} fxStyles={FX_FIXTURE} />
    </>,
  );
}

function input(): HTMLInputElement {
  return screen.getByTestId('studio-caption-input') as HTMLInputElement;
}

function fxButtons(): HTMLElement[] {
  return screen.getAllByTestId('studio-fx-button');
}

describe('CaptionPanel 结构契约（CAP-01/03/04，TC-AUD-010/014）', () => {
  it('根/标题/输入 placeholder/2 列网格/恰 15 按钮（id、data-fx-index、fx 类、aria-pressed）', () => {
    renderPair(createEditorKernel());

    expect(screen.getByTestId('studio-caption-panel')).toBeInTheDocument();
    expect(screen.getByTestId('studio-panel-title')).toHaveTextContent(
      '综艺动态花字 · 15组',
    );
    expect(input().placeholder).toBe('输入字幕');
    expect(screen.getByTestId('studio-fx-grid')).toBeInTheDocument();

    const buttons = fxButtons();
    expect(buttons).toHaveLength(15);
    buttons.forEach((button, index) => {
      expect(button).toHaveAttribute('data-style-id', FX_IDS[index]);
      expect(button).toHaveAttribute('data-fx-index', String(index));
      expect(button.className.split(/\s+/)).toContain(`fx${index}`);
      expect(button).toHaveAttribute('aria-pressed', 'false');
    });
  });
});

describe('CaptionPanel 输入提交与实时预览（CAP-02/PLY-07，TC-AUD-011/TC-UND-008）', () => {
  it('键入经 EditSession 实时更新叠加层但零历史；Enter 提交 1 条；undo 后叠加层移除', () => {
    const kernel = createEditorKernel();
    renderPair(kernel);

    fireEvent.focus(input());
    fireEvent.change(input(), { target: { value: '夏季大促' } });

    // 实时预览：叠加层立即出现文本。
    const overlay = screen.getByTestId('studio-caption-overlay');
    expect(overlay).toHaveTextContent('夏季大促');
    // 会话态 provisional 不入 undo 栈。
    expect(kernel.getHistoryDepth().past).toBe(0);

    fireEvent.keyDown(input(), { key: 'Enter' });
    expect(kernel.getHistoryDepth().past).toBe(1);
    expect(getLegacyCaption(kernel.getDocument()).text).toBe('夏季大促');

    act(() => kernel.undo());
    expect(getLegacyCaption(kernel.getDocument()).text).toBe('');
    expect(
      screen.queryByTestId('studio-caption-overlay'),
    ).not.toBeInTheDocument();
  });

  it('失焦提交同样物化 1 条历史；清空提交后叠加层从 DOM 移除', () => {
    const kernel = createEditorKernel();
    renderPair(kernel);

    fireEvent.focus(input());
    fireEvent.change(input(), { target: { value: '限时特惠' } });
    fireEvent.blur(input());
    expect(kernel.getHistoryDepth().past).toBe(1);

    fireEvent.focus(input());
    fireEvent.change(input(), { target: { value: '' } });
    fireEvent.blur(input());
    expect(kernel.getHistoryDepth().past).toBe(2);
    expect(
      screen.queryByTestId('studio-caption-overlay'),
    ).not.toBeInTheDocument();
  });

  it('Esc 取消未提交编辑：文本回退到会话起点且不入历史', () => {
    const kernel = createEditorKernel({
      doc: {
        ...makeDoc(),
        captionBlocks: [
          {
            id: 'blk_bbbbbbbb-0001-4000-8000-000000000001',
            kind: 'caption',
            text: '已提交文案',
            styleId: null,
            startMs: 0,
            durationMs: 3000,
            posX: 0.5,
            posY: 0.78,
          },
        ],
      },
    });
    renderPair(kernel);
    expect(input().value).toBe('已提交文案');

    fireEvent.focus(input());
    fireEvent.change(input(), { target: { value: '临时改动' } });
    expect(input().value).toBe('临时改动');
    fireEvent.keyDown(input(), { key: 'Escape' });

    expect(input().value).toBe('已提交文案');
    expect(kernel.getHistoryDepth().past).toBe(0);
  });
});

describe('CaptionPanel 样式选择与空文本默认（CAP-04，FR-11-4，TC-AUD-012/014/TC-UND-009）', () => {
  let scrollSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    scrollSpy = vi
      .spyOn(HTMLElement.prototype, 'scrollIntoView')
      .mockImplementation(() => undefined);
  });
  afterEach(() => {
    scrollSpy.mockRestore();
  });

  it('空文本点样式：补填「好生意 · 看得见」+ 选样式，恰 2 条历史，滚动到可见', () => {
    const kernel = createEditorKernel();
    renderPair(kernel);

    const fourth = fxButtons()[3] as HTMLElement;
    fireEvent.click(fourth);

    expect(getLegacyCaption(kernel.getDocument()).text).toBe('好生意 · 看得见');
    expect(getLegacyCaption(kernel.getDocument()).styleId).toBe(
      'fx-neon-outline',
    );
    expect(kernel.getHistoryDepth().past).toBe(2);

    // 输入框与叠加层同步回显默认文案。
    expect(input().value).toBe('好生意 · 看得见');
    const overlay = screen.getByTestId('studio-caption-overlay');
    expect(overlay).toHaveTextContent('好生意 · 看得见');
    expect(overlay).toHaveAttribute('data-style-id', 'fx-neon-outline');
    expect(overlay.className.split(/\s+/)).toContain('fx3');

    // 选中态唯一（aria-pressed）。
    expect(fourth).toHaveAttribute('aria-pressed', 'true');
    for (const [index, button] of fxButtons().entries()) {
      if (index === 3) continue;
      expect(button).toHaveAttribute('aria-pressed', 'false');
    }

    // CAP-04：scrollIntoView({ block: 'nearest' })。
    expect(scrollSpy).toHaveBeenCalledWith({ block: 'nearest' });
  });

  it('非空文本点样式：仅 1 条 setCaptionStyle，文本不变；连点两次 undo/redo 逐档往返', () => {
    const kernel = createEditorKernel({
      doc: {
        ...makeDoc(),
        captionBlocks: [
          {
            id: 'blk_bbbbbbbb-0001-4000-8000-000000000001',
            kind: 'caption',
            text: '夏季大促',
            styleId: null,
            startMs: 0,
            durationMs: 3000,
            posX: 0.5,
            posY: 0.78,
          },
        ],
      },
    });
    renderPair(kernel);

    fireEvent.click(fxButtons()[3] as HTMLElement);
    expect(kernel.getHistoryDepth().past).toBe(1);
    expect(getLegacyCaption(kernel.getDocument()).text).toBe('夏季大促');
    expect(getLegacyCaption(kernel.getDocument()).styleId).toBe(
      'fx-neon-outline',
    );

    fireEvent.click(fxButtons()[10] as HTMLElement);
    expect(kernel.getHistoryDepth().past).toBe(2);
    expect(getLegacyCaption(kernel.getDocument()).styleId).toBe(
      'fx-hot-bestseller',
    );
    expect(fxButtons()[10]).toHaveAttribute('aria-pressed', 'true');
    expect(fxButtons()[3]).toHaveAttribute('aria-pressed', 'false');

    act(() => kernel.undo());
    expect(getLegacyCaption(kernel.getDocument()).styleId).toBe(
      'fx-neon-outline',
    );
    act(() => kernel.undo());
    expect(getLegacyCaption(kernel.getDocument()).styleId).toBeNull();
    act(() => kernel.redo());
    expect(getLegacyCaption(kernel.getDocument()).styleId).toBe(
      'fx-neon-outline',
    );
  });
});

// 注：CaptionOverlay 纯组件（空文本移除/data-style-id/fx 类/缩放）的断言统一在
// features/overlay/CaptionOverlay.test.tsx（PR#41 正式件），此处不再重复。
