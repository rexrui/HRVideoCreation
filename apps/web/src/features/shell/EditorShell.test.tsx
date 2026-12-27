import { act, fireEvent, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { createAddClipsCommand } from '@hrvs/core';
import type { Clip, ClipId, MediaId } from '@hrvs/core';

import { createDefaultServices } from '../../bootstrap';
import { renderShell } from '../../test/renderShell';

const SEEDED_CLIP_ID = 'clip_aaaaaaaa-0001-4000-8000-000000000001' as ClipId;

function seededClip(): Clip {
  return {
    id: SEEDED_CLIP_ID,
    kind: 'video',
    name: 'clip-a.mp4',
    trim: { sourceStartMs: 0, sourceEndMs: 8000 },
    mediaId: 'media_11111111-1111-4111-8111-111111111111' as MediaId,
    aiPrompt: null,
    trimState: 'confirmed',
    trimAdjustedByProbe: false,
    clipVolume: 100,
    clipMuted: false,
  };
}

/** 构造已含一个片段的真实 services（DEV5-04：clipCount 改由内核文档订阅）。 */
function servicesWithClips(): ReturnType<typeof createDefaultServices> {
  const services = createDefaultServices({ attachDebugSurface: false });
  const result = createAddClipsCommand([seededClip()]);
  if (!result.ok) {
    throw new Error(`测试夹具命令失败：${result.reason}`);
  }
  act(() => {
    services.kernel.dispatch(result.command);
  });
  return services;
}

afterEach(() => {
  vi.restoreAllMocks();
});

// TC-SHL-006 / PRD §4：布局关键元素与栅格骨架齐备。
describe('EditorShell 布局骨架', () => {
  it('渲染顶栏、三列栅格与右侧 2×2 工作区关键元素', () => {
    renderShell();

    expect(screen.getByTestId('studio-editor')).toBeInTheDocument();
    expect(screen.getByTestId('studio-topbar')).toBeInTheDocument();
    expect(screen.getByTestId('studio-tool-rail')).toBeInTheDocument();
    expect(screen.getByTestId('studio-library')).toBeInTheDocument();
    expect(screen.getByTestId('studio-player')).toBeInTheDocument();
    expect(screen.getByTestId('studio-inspector')).toBeInTheDocument();
    expect(screen.getByTestId('studio-timeline')).toBeInTheDocument();
    expect(screen.getByTestId('studio-timeline-bar')).toBeInTheDocument();

    // 顶栏自左至右：返回 / 作品名 / 商家上下文 / 三动作
    expect(screen.getByTestId('studio-back-button')).toBeInTheDocument();
    expect(screen.getByTestId('studio-project-name')).toHaveTextContent(
      '新建视频',
    );
    expect(screen.getByTestId('studio-merchant-context')).toHaveTextContent(
      '视频编辑 · 演示商家',
    );
    for (const testid of [
      'studio-batch-button',
      'studio-save-button',
      'studio-export-button',
    ]) {
      expect(screen.getByTestId(testid)).toBeInTheDocument();
    }

    // 播放器传输条初始零时间码（B7-8：MM:SS.s）
    expect(screen.getByTestId('studio-time')).toHaveTextContent(
      '00:00.0 / 00:00.0',
    );
  });

  it('保留 M0 冒烟契约：#editor 空态 testid 与 h1「空项目」', () => {
    renderShell();

    const empty = screen.getByTestId('editor-empty-state');
    expect(empty).toBeInTheDocument();
    expect(
      within(empty).getByRole('heading', { level: 1, name: '空项目' }),
    ).toBeInTheDocument();
  });

  it('返回工作台为禁用按钮，带 OQ-1 固定 tooltip 与可聚焦包裹', () => {
    renderShell();

    const back = screen.getByTestId('studio-back-button');
    expect(back).toBeDisabled();
    expect(back).toHaveAttribute('aria-disabled', 'true');

    const tooltip = screen.getByRole('tooltip');
    expect(tooltip).toHaveTextContent('工作台将在后续阶段开放');
    expect(back).toHaveAttribute('aria-describedby', tooltip.id);
    // disabled 按钮不接收焦点：包裹层接管 Tab 焦点以呈现 tooltip
    expect(back.parentElement).toHaveAttribute('tabindex', '0');
  });
});

// TC-SHL-001 v2 / TC-M15-033：FR-M15-05 后 5 Tab 顺序/激活态/标题/面板切换。
// M15-T2 退役锚点：studio-panel-join 与 data-edtool=1 不复存在、值不重用。
describe('EditorShell 工具轨 Tab 切换', () => {
  const EXPECTED_TABS = [
    {
      id: 'materials',
      label: '素材',
      title: '我的素材',
      grid: true,
      edTool: null,
    },
    {
      id: 'cut',
      label: '视频剪辑',
      title: '视频剪辑',
      grid: false,
      edTool: '0',
    },
    {
      id: 'ai',
      label: 'AI素材',
      title: 'AI视频素材生成',
      grid: false,
      edTool: '3',
    },
    { id: 'music', label: '音频', title: '音频', grid: false, edTool: '4' },
    {
      id: 'caption',
      label: '动态字幕',
      title: '动态字幕',
      grid: false,
      edTool: '5',
    },
  ] as const;

  it('5 个 Tab 顺序、文案、data-studio-tab/data-edtool 与默认素材激活态正确（join 退役）', () => {
    renderShell();

    const rail = screen.getByTestId('studio-tool-rail');
    const buttons = within(rail).getAllByRole('button');
    expect(buttons).toHaveLength(5);
    EXPECTED_TABS.forEach((expected, index) => {
      const button = buttons[index];
      expect(button).toHaveTextContent(expected.label);
      expect(button).toHaveAttribute('data-studio-tab', expected.id);
      if (expected.edTool === null) {
        expect(button).not.toHaveAttribute('data-edtool');
      } else {
        expect(button).toHaveAttribute('data-edtool', expected.edTool);
      }
    });
    // M15-T2：data-edtool=1 退役不重用，任何现存按钮都不得携带该值。
    expect(rail.querySelector('[data-edtool="1"]')).toBeNull();
    expect(rail.querySelector('[data-studio-tab="join"]')).toBeNull();

    expect(buttons[0]).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('studio-library-title')).toHaveTextContent(
      '我的素材',
    );
    expect(screen.getByTestId('studio-material-view')).toBeInTheDocument();
  });

  it.each(EXPECTED_TABS.filter((tab) => !tab.grid))(
    '切换到 $label 显示功能面板与标题「$title」，隐藏素材网格',
    async (tab) => {
      const user = userEvent.setup();
      renderShell();

      await user.click(
        within(screen.getByTestId('studio-tool-rail')).getByRole('button', {
          name: new RegExp(tab.label),
        }),
      );

      expect(screen.getByTestId('studio-library-title')).toHaveTextContent(
        tab.title,
      );
      expect(screen.getByTestId(`studio-panel-${tab.id}`)).toBeInTheDocument();
      expect(screen.queryByTestId('studio-material-view')).toBeNull();

      const activeButton = within(
        screen.getByTestId('studio-tool-rail'),
      ).getByRole('button', { name: new RegExp(tab.label) });
      expect(activeButton).toHaveAttribute('aria-pressed', 'true');
    },
  );

  it('切到功能 Tab 隐藏素材网格；切回素材恢复网格', async () => {
    const user = userEvent.setup();
    renderShell();

    await user.click(
      within(screen.getByTestId('studio-tool-rail')).getByRole('button', {
        name: /视频剪辑/,
      }),
    );
    expect(screen.queryByTestId('studio-material-view')).toBeNull();

    await user.click(
      within(screen.getByTestId('studio-tool-rail')).getByRole('button', {
        name: /^素材/,
      }),
    );
    expect(screen.getByTestId('studio-material-view')).toBeInTheDocument();
  });

  it('FR-M15-05：切 Tab 无副作用（不再存在拼接 Tab，切视频剪辑不打开文件选择器）', async () => {
    const user = userEvent.setup();
    const clickSpy = vi
      .spyOn(HTMLInputElement.prototype, 'click')
      .mockImplementation(() => {});
    renderShell();

    await user.click(
      within(screen.getByTestId('studio-tool-rail')).getByRole('button', {
        name: /视频剪辑/,
      }),
    );

    expect(clickSpy).not.toHaveBeenCalled();
    expect(screen.getByTestId('studio-panel-cut')).toBeInTheDocument();
    expect(
      within(screen.getByTestId('studio-tool-rail')).getByRole('button', {
        name: /视频剪辑/,
      }),
    ).toHaveAttribute('aria-pressed', 'true');
  });
});

// FR-02-4：时间轴空配乐/字幕轨跳转对应 Tab。
describe('EditorShell 空轨道跳转', () => {
  it('点「＋ 添加配乐」跳到音频 Tab', async () => {
    const user = userEvent.setup();
    renderShell();

    await user.click(screen.getByTestId('studio-open-music'));

    expect(screen.getByTestId('studio-panel-music')).toBeInTheDocument();
    expect(screen.getByTestId('studio-library-title')).toHaveTextContent(
      '音频',
    );
  });

  it('点「＋ 添加动态字幕」跳到动态字幕 Tab', async () => {
    const user = userEvent.setup();
    renderShell();

    await user.click(screen.getByTestId('studio-open-caption'));

    expect(screen.getByTestId('studio-panel-caption')).toBeInTheDocument();
    expect(screen.getByTestId('studio-library-title')).toHaveTextContent(
      '动态字幕',
    );
  });
});

// FR-01-6：空工程动作的 Toast 等价提示（D-1 替代 alert）。
describe('EditorShell 顶栏动作占位与空工程提示', () => {
  it('空工程点保存/批量给出 Toast 阻止提示，导出保持可点', async () => {
    const user = userEvent.setup();
    renderShell();

    await user.click(screen.getByTestId('studio-save-button'));
    expect(await screen.findByText('请先添加视频')).toBeInTheDocument();

    await user.click(screen.getByTestId('studio-batch-button'));
    expect(
      await screen.findByText('请先添加并编辑视频，再使用批量操作。'),
    ).toBeInTheDocument();

    const exportButton = screen.getByTestId('studio-export-button');
    expect(exportButton).toBeEnabled();
    await user.click(exportButton);
    expect(
      await screen.findByText(/导出编辑方案将在 DEV4-03 接入/),
    ).toBeInTheDocument();

    const region = screen.getByTestId('studio-toast-region');
    expect(region).toHaveAttribute('aria-live', 'polite');
  });

  it('非空工程（内核 clips>0）保存/批量进入后续任务占位提示', async () => {
    const user = userEvent.setup();
    renderShell({ services: servicesWithClips() });

    await user.click(screen.getByTestId('studio-save-button'));
    expect(await screen.findByText(/保存作品将在 DEV4-03/)).toBeInTheDocument();

    await user.click(screen.getByTestId('studio-batch-button'));
    expect(
      await screen.findByText(/批量操作（FR-15）将在 M1.1/),
    ).toBeInTheDocument();
  });
});

describe('EditorShell 文件选择与缩放', () => {
  it('未注入 onImportFiles 时文件交组合根 importFiles 编排并汇总 Toast', async () => {
    const user = userEvent.setup();
    const services = createDefaultServices({ attachDebugSurface: false });
    const importSpy = vi.spyOn(services, 'importFiles').mockResolvedValue({
      accepted: 1,
      skippedCount: 0,
      failedCount: 0,
      clipIds: [SEEDED_CLIP_ID],
      adjustedMessages: [],
    });
    renderShell({ services });
    const input = screen.getByTestId('studio-file-input') as HTMLInputElement;

    await user.upload(
      input,
      new File(['x'], 'clip-a.mp4', { type: 'video/mp4' }),
    );

    await vi.waitFor(() => expect(importSpy).toHaveBeenCalledTimes(1));
    expect(importSpy.mock.calls[0]?.[0]).toHaveLength(1);
    expect(importSpy.mock.calls[0]?.[0]?.[0]?.name).toBe('clip-a.mp4');
    expect(await screen.findByText(/已导入 1 个视频/)).toBeInTheDocument();
  });

  it('导入 0 个视频（全部被类型过滤）给出警告 Toast', async () => {
    const services = createDefaultServices({ attachDebugSurface: false });
    vi.spyOn(services, 'importFiles').mockResolvedValue({
      accepted: 0,
      skippedCount: 1,
      failedCount: 0,
      clipIds: [],
      adjustedMessages: [],
    });
    renderShell({ services });
    const input = screen.getByTestId('studio-file-input') as HTMLInputElement;

    // 直接派发 change 携带 txt（绕过文件选择器 accept 过滤，等价未来拖放入口；
    // 类型收窄的单测在 bootstrap/importMedia.test.ts）。
    fireEvent.change(input, {
      target: { files: [new File(['x'], 'notes.txt', { type: 'text/plain' })] },
    });

    expect(
      await screen.findByText(/未识别到可导入的视频文件/),
    ).toBeInTheDocument();
  });

  it('注入 onImportFiles 后文件交由外部处理', async () => {
    const user = userEvent.setup();
    const onImportFiles = vi.fn();
    renderShell({ onImportFiles });
    const input = screen.getByTestId('studio-file-input') as HTMLInputElement;
    const file = new File(['x'], 'clip-a.mp4', { type: 'video/mp4' });

    await user.upload(input, file);

    expect(onImportFiles).toHaveBeenCalledTimes(1);
    expect(onImportFiles.mock.calls[0]?.[0]).toHaveLength(1);
  });

  it('时间轴缩放滑杆受控更新（0.5–4/0.25）', () => {
    renderShell();
    const slider = screen.getByTestId('studio-zoom-slider') as HTMLInputElement;
    expect(slider.value).toBe('1');

    fireEvent.change(slider, { target: { value: '2' } });
    expect(slider.value).toBe('2');
    expect(slider).toHaveAttribute('min', '0.5');
    expect(slider).toHaveAttribute('max', '4');
    expect(slider).toHaveAttribute('step', '0.25');
  });
});
