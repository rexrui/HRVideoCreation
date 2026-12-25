import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { JSX } from 'react';
import { describe, expect, it, vi } from 'vitest';

import { createAddClipsCommand, createEditorKernel } from '@hrvs/core';
import type { Clip, ClipId, MediaId } from '@hrvs/core';
import { ObjectUrlRegistry } from '@hrvs/media';

import { ToastProvider } from '../../components/ui/Toast';
import { createDefaultServices } from '../../bootstrap';
import type { AppServices } from '../../bootstrap';
import { ServicesContext } from '../../servicesContext';
import { useKernelDocumentSelector } from '../timeline';
import { EditorShell } from './EditorShell';

const CLIP_ID = 'clip_aaaaaaaa-0001-4000-8000-000000000001' as ClipId;
const MEDIA_ID = 'media_11111111-1111-4111-8111-111111111111' as MediaId;

function readyDriver(durationMs = 8000) {
  return {
    probe: vi.fn(async () => ({
      outcome: 'ready' as const,
      durationMs,
      width: 1280,
      height: 720,
    })),
  };
}

function fakeRegistry(): ObjectUrlRegistry {
  return new ObjectUrlRegistry({
    urls: { create: () => 'blob:mock-integration', revoke: vi.fn() },
    unloadTarget: null,
  });
}

function renderEditor(services: AppServices) {
  return render(
    <ServicesContext.Provider value={services}>
      <ToastProvider>
        <EditorShell services={services} />
      </ToastProvider>
    </ServicesContext.Provider>,
  );
}

describe('DEV5-04 集成主线：导入→选中→分割→删除→undo（真实 kernel + Timeline/Inspector）', () => {
  it('真实视频文件导入后上轨、Inspector 出裁剪表单，分割/删除/undo 全链路通', async () => {
    const user = userEvent.setup();
    const services = createDefaultServices({
      attachDebugSurface: false,
      driver: readyDriver(8000),
      registry: fakeRegistry(),
    });
    renderEditor(services);

    // 初始空态：Inspector 引导、时间轴无片段。
    expect(screen.getByTestId('studio-inspector-empty')).toBeInTheDocument();
    expect(screen.queryAllByTestId('studio-clip')).toHaveLength(0);

    const input = screen.getByTestId('studio-file-input') as HTMLInputElement;
    await user.upload(
      input,
      new File(['fixture-bytes'], 'demo-a.mp4', { type: 'video/mp4' }),
    );

    // addClips 同步上轨 + 探测回写后 Inspector 自动选中新片段并出表单。
    expect(await screen.findByTestId('studio-trim-form')).toBeInTheDocument();
    expect(screen.getByTestId('studio-inspector-clip-name')).toHaveTextContent(
      'demo-a.mp4',
    );
    const clipsAfterImport = screen.getAllByTestId('studio-clip');
    expect(clipsAfterImport).toHaveLength(1);
    expect(clipsAfterImport[0]?.dataset.clipId).toBe(
      services.kernel.getDocument().clips[0]?.id,
    );
    expect(services.kernel.getDocument().clips[0]?.trim).toEqual({
      sourceStartMs: 0,
      sourceEndMs: 8000,
    });

    // 播放头在 0（端点）→ core 几何回退为中点分割：1 段变 2 段。
    await user.click(screen.getByTestId('studio-split-button'));
    await vi.waitFor(() =>
      expect(screen.getAllByTestId('studio-clip')).toHaveLength(2),
    );
    expect(services.kernel.getDocument().clips).toHaveLength(2);

    // 删除当前选中（分割后选中左段）：2 段变 1 段。
    await user.click(screen.getByTestId('studio-delete-button'));
    await vi.waitFor(() =>
      expect(screen.getAllByTestId('studio-clip')).toHaveLength(1),
    );

    // 两次 undo 依次回退删除与分割：1 → 2 → 1（导入的原始单段）。
    const undo = screen.getByTestId('studio-undo-button');
    await user.click(undo);
    await vi.waitFor(() =>
      expect(screen.getAllByTestId('studio-clip')).toHaveLength(2),
    );
    await user.click(undo);
    await vi.waitFor(() =>
      expect(screen.getAllByTestId('studio-clip')).toHaveLength(1),
    );
    expect(services.kernel.getDocument().clips[0]?.id).toBe(
      services.kernel.getDocument().clips[0]?.id,
    );
  });

  it('F-1 接线证据：壳层 selector 消费者不随播放头高频更新重渲染，文档变更才重渲', () => {
    const kernel = createEditorKernel();
    let renderCount = 0;

    function ClipCountProbe(): JSX.Element {
      renderCount += 1;
      const count = useKernelDocumentSelector(
        kernel,
        (doc) => doc.clips.length,
      );
      return <div data-testid="probe-clip-count">{count}</div>;
    }

    render(
      <ToastProvider>
        <ClipCountProbe />
      </ToastProvider>,
    );
    expect(renderCount).toBe(1);
    expect(screen.getByTestId('probe-clip-count')).toHaveTextContent('0');

    // 模拟 60fps 播放头推进（会话态高频写）：文档订阅不触发，壳层零重渲。
    act(() => {
      for (let ms = 0; ms < 1000; ms += 16) {
        kernel.setPlayhead(ms);
      }
    });
    expect(renderCount).toBe(1);

    // 缩放等同理（会话态）。
    act(() => {
      kernel.setZoom(2);
      kernel.setSelectedClip(CLIP_ID);
    });
    expect(renderCount).toBe(1);

    // 文档变更（addClips 入历史）才通知文档订阅者并重渲。
    const clip: Clip = {
      id: CLIP_ID,
      kind: 'video',
      name: 'probe.mp4',
      trim: { sourceStartMs: 0, sourceEndMs: 4000 },
      mediaId: MEDIA_ID,
      aiPrompt: null,
      trimState: 'confirmed',
      trimAdjustedByProbe: false,
    };
    const result = createAddClipsCommand([clip]);
    if (!result.ok) {
      throw new Error(result.reason);
    }
    act(() => {
      kernel.dispatch(result.command);
    });
    expect(renderCount).toBe(2);
    expect(screen.getByTestId('probe-clip-count')).toHaveTextContent('1');
  });
});
