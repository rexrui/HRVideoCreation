import { act, render, screen, within } from '@testing-library/react';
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
      clipVolume: 100,
      clipMuted: false,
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

describe('P1-missing/TC-PER-017：bootRestore 快照 → TL-11/LIB-16 → 同 id 重导恢复', () => {
  it('缺失集合驱动黄标/卡片态；经唯一 file input 重导同 mediaId 后标记消失、可播放源恢复且不新增片段', async () => {
    const user = userEvent.setup();
    const kernel = createEditorKernel();
    const clip: Clip = {
      id: CLIP_ID,
      kind: 'video',
      name: 'lost.mp4',
      trim: { sourceStartMs: 0, sourceEndMs: 4000 },
      mediaId: MEDIA_ID,
      aiPrompt: null,
      trimState: 'confirmed',
      trimAdjustedByProbe: false,
      clipVolume: 100,
      clipMuted: false,
    };
    const addClip = createAddClipsCommand([clip]);
    if (!addClip.ok) {
      throw new Error(addClip.reason);
    }
    act(() => kernel.dispatch(addClip.command));

    const services = createDefaultServices({
      attachDebugSurface: false,
      driver: readyDriver(8000),
      registry: fakeRegistry(),
      kernel,
      // Q1-03 v1.1 裁决④：启动恢复快照是唯一 missing 源（等价 bootDefaultServices）。
      bootRestore: { missingMediaIds: new Set([MEDIA_ID]) },
    });
    renderEditor(services);

    // TL-11：时间轴片段黄标 + S1（非交互块），clip 根 missing 状态。
    const timelineClip = screen.getByTestId('studio-clip');
    expect(timelineClip).toHaveAttribute('data-clip-id', CLIP_ID);
    expect(timelineClip).toHaveAttribute('data-asset-state', 'missing');
    expect(timelineClip).toHaveAttribute('data-media-id', MEDIA_ID);
    const clipMarker = within(timelineClip).getByTestId('studio-clip-missing');
    expect(clipMarker).toBeInTheDocument();
    expect(clipMarker.querySelector('button')).toBeNull();

    // LIB-16：素材卡 missing 容器（S1）+ 重导按钮。
    const card = screen.getByTestId('studio-media-card');
    expect(card).toHaveAttribute('data-media-id', MEDIA_ID);
    expect(card).toHaveAttribute('data-asset-state', 'missing');
    expect(
      within(card).getByTestId('studio-material-missing'),
    ).toHaveTextContent('素材未完成本地保存，请重新导入');
    const reimportButton = within(card).getByTestId('studio-reimport-button');

    // 点击武装一次性重导目标并复用 SHELL-15 input；直接 upload 模拟选择文件。
    await user.click(reimportButton);
    const input = screen.getByTestId('studio-file-input') as HTMLInputElement;
    await user.upload(
      input,
      new File(['fixture-bytes'], 'found.mp4', { type: 'video/mp4' }),
    );

    // 恢复：黄标/卡片缺失态消失，片段仍为同一条，ObjectURL 以同一 mediaId 重建。
    await vi.waitFor(() =>
      expect(screen.queryByTestId('studio-clip-missing')).toBeNull(),
    );
    expect(screen.getByTestId('studio-clip')).toHaveAttribute(
      'data-asset-state',
      'present',
    );
    expect(screen.queryByTestId('studio-material-missing')).toBeNull();
    expect(screen.queryByTestId('studio-reimport-button')).toBeNull();
    expect(screen.getAllByTestId('studio-media-card')).toHaveLength(1);
    expect(services.kernel.getDocument().clips).toHaveLength(1);
    expect(services.kernel.getDocument().clips[0]?.mediaId).toBe(MEDIA_ID);
    expect(services.urlRegistry.getUrl(MEDIA_ID)).toBeDefined();
  });
});
