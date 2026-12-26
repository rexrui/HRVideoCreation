/**
 * DEV3-04(2/2) AiPanel + AI 占位片段工厂组件测试
 * （FR-12；Q1-03 AI-01～04；TC-AI-001；FR-16-1①）。
 *
 * 端口以 fake 注入验证调用/命令；另含一例走 ServicesContext 默认的
 * LocalAiGeneration（apps/web 已落地的确定性占位实现）验证缺省装配。
 */
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { createEditorKernel } from '@hrvs/core';
import type { AiGenerationPort, ClipId, KernelInstance } from '@hrvs/core';

import { ToastProvider } from '../../../components/ui';
import { AiPanel } from './AiPanel';
import {
  AI_DEFAULT_CLIP_NAME,
  AI_PLACEHOLDER_DURATION_MS,
  createAiPlaceholderClip,
  createBrowserClipId,
} from './createAiPlaceholderClip';

const FIXED_ID = 'clip_cccccccc-0000-4000-8000-000000000001' as ClipId;

function createFakeAi(): {
  readonly ai: AiGenerationPort;
  readonly generatePlaceholder: ReturnType<typeof vi.fn>;
} {
  const generatePlaceholder = vi.fn(async () => ({
    kind: 'ai-placeholder' as const,
    // 故意给不同的旧默认名：面板必须以 Q1 AI-03 冻结口径命名。
    name: 'AI 示例片段',
    prompt: '',
    durationMs: 5000 as const,
  }));
  return { ai: { generatePlaceholder }, generatePlaceholder };
}

function setup(options?: {
  kernel?: KernelInstance;
  ai?: AiGenerationPort | undefined;
  createClipId?: (() => ClipId) | undefined;
}) {
  const kernel = options?.kernel ?? createEditorKernel();
  const utils = render(
    <ToastProvider>
      <AiPanel
        kernel={kernel}
        ai={options?.ai}
        createClipId={options?.createClipId ?? (() => FIXED_ID)}
      />
    </ToastProvider>,
  );
  return { kernel, ...utils };
}

describe('AiPanel 结构契约（AI-01/02/04，FR-12-1/4）', () => {
  it('根/标题/多行描述框 placeholder/插入按钮/未接入模型标识', () => {
    setup();
    expect(screen.getByTestId('studio-ai-panel')).toBeInTheDocument();
    expect(screen.getByTestId('studio-panel-title')).toHaveTextContent(
      'AI视频素材生成',
    );
    const textarea = screen.getByTestId(
      'studio-ai-prompt-input',
    ) as HTMLTextAreaElement;
    expect(textarea.tagName).toBe('TEXTAREA');
    expect(textarea.placeholder).toBe('例如：商品旋转展示');
    expect(screen.getByTestId('studio-ai-insert-button')).toHaveTextContent(
      '插入AI示例片段',
    );
    expect(screen.getByTestId('studio-ai-unconnected-badge')).toHaveTextContent(
      '未接入生成模型',
    );
  });
});

describe('AiPanel 插入 AI 占位片段（AI-03，FR-12-2，TC-AI-001/FR-16-1①）', () => {
  it('空描述：经端口后插入 5000ms ai-placeholder（默认名/无 mediaId/选中/1 条历史）', async () => {
    const fake = createFakeAi();
    const { kernel } = setup({ ai: fake.ai });

    fireEvent.click(screen.getByTestId('studio-ai-insert-button'));

    await waitFor(() => expect(kernel.getDocument().clips).toHaveLength(1));
    expect(fake.generatePlaceholder).toHaveBeenCalledWith({ prompt: '' });

    const clip = kernel.getDocument().clips[0];
    expect(clip).toMatchObject({
      id: FIXED_ID,
      kind: 'ai-placeholder',
      name: AI_DEFAULT_CLIP_NAME,
      mediaId: null,
      aiPrompt: '',
      trimState: 'untrimmed',
      trimAdjustedByProbe: false,
      clipVolume: 100,
      clipMuted: false,
    });
    expect(clip?.trim).toEqual({ sourceStartMs: 0, sourceEndMs: 5000 });
    expect(kernel.getSession().selectedClipId).toBe(FIXED_ID);
    expect(kernel.getHistoryDepth().past).toBe(1);

    // undo 移除占位片段（FR-16-1① 可撤销）。
    act(() => kernel.undo());
    expect(kernel.getDocument().clips).toHaveLength(0);
    act(() => kernel.redo());
    expect(kernel.getDocument().clips).toHaveLength(1);
  });

  it('非空描述（含空白）：片段名与 aiPrompt 取 trim 后文本，端口收到原文', async () => {
    const fake = createFakeAi();
    const { kernel } = setup({ ai: fake.ai });
    const textarea = screen.getByTestId(
      'studio-ai-prompt-input',
    ) as HTMLTextAreaElement;

    fireEvent.change(textarea, { target: { value: '  商品旋转展示  ' } });
    fireEvent.click(screen.getByTestId('studio-ai-insert-button'));

    await waitFor(() => expect(kernel.getDocument().clips).toHaveLength(1));
    expect(fake.generatePlaceholder).toHaveBeenCalledWith({
      prompt: '  商品旋转展示  ',
    });
    expect(kernel.getDocument().clips[0]).toMatchObject({
      name: '商品旋转展示',
      aiPrompt: '商品旋转展示',
    });
  });

  it('缺省走 ServicesContext 的 LocalAiGeneration 也能完成插入（无 fake 装配）', async () => {
    const { kernel } = setup({ ai: undefined });
    fireEvent.click(screen.getByTestId('studio-ai-insert-button'));
    await waitFor(() => expect(kernel.getDocument().clips).toHaveLength(1));
    expect(kernel.getDocument().clips[0]?.name).toBe(AI_DEFAULT_CLIP_NAME);
    expect(kernel.getDocument().clips[0]?.kind).toBe('ai-placeholder');
  });
});

describe('createAiPlaceholderClip / createBrowserClipId 纯工厂', () => {
  it('名称派生与固定时长；显式 name 优先', () => {
    const empty = createAiPlaceholderClip({ id: FIXED_ID, prompt: '   ' });
    expect(empty.name).toBe(AI_DEFAULT_CLIP_NAME);
    expect(empty.trim.sourceEndMs).toBe(AI_PLACEHOLDER_DURATION_MS);

    const named = createAiPlaceholderClip({
      id: FIXED_ID,
      prompt: ' 工厂实拍 ',
    });
    expect(named.name).toBe('工厂实拍');
    expect(named.aiPrompt).toBe('工厂实拍');

    const overridden = createAiPlaceholderClip({
      id: FIXED_ID,
      prompt: 'x',
      name: '自定义名',
      durationMs: 7000,
    });
    expect(overridden.name).toBe('自定义名');
    expect(overridden.trim.sourceEndMs).toBe(7000);
  });

  it('createBrowserClipId 产出 clip_ 前缀 + RFC4122 uuid 形状', () => {
    const id = createBrowserClipId();
    expect(id).toMatch(
      /^clip_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
    );
  });
});
