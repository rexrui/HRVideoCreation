import { act, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { createAddClipsCommand, planCaptionStyleCommands } from '@hrvs/core';
import type { Clip, ClipId, MediaId } from '@hrvs/core';
import { ObjectUrlRegistry } from '@hrvs/media';

import { ToastProvider } from '../../components/ui/Toast';
import { createDefaultServices } from '../../bootstrap';
import { PlayerKernelHost } from './PlayerKernelHost';

const CLIP_ID = 'clip_bbbbbbbb-0002-4000-8000-000000000002' as ClipId;
const MEDIA_ID = 'media_22222222-2222-4222-8222-222222222222' as MediaId;

function fakeRegistry(): ObjectUrlRegistry {
  return new ObjectUrlRegistry({
    urls: { create: () => 'blob:mock-player', revoke: vi.fn() },
    unloadTarget: null,
  });
}

function videoClip(): Clip {
  return {
    id: CLIP_ID,
    kind: 'video',
    name: 'ready.webm',
    trim: { sourceStartMs: 0, sourceEndMs: 5000 },
    mediaId: MEDIA_ID,
    aiPrompt: null,
    trimState: 'confirmed',
    trimAdjustedByProbe: false,
    clipVolume: 100,
    clipMuted: false,
  };
}

describe('PlayerKernelHost（DEV5-04 → DEV3-01 Player 装配）', () => {
  it('空工程：真实 Player 保留 M0 冒烟别名 editor-empty-state 且播放禁用', () => {
    const services = createDefaultServices({
      attachDebugSurface: false,
      registry: fakeRegistry(),
    });
    render(
      <ToastProvider>
        <PlayerKernelHost
          kernel={services.kernel}
          urlRegistry={services.urlRegistry}
          onRequestImport={() => undefined}
        />
      </ToastProvider>,
    );

    expect(screen.getByTestId('studio-player')).toBeInTheDocument();
    expect(screen.getByTestId('editor-empty-state')).toBeInTheDocument();
    expect(
      screen.getByRole('heading', { name: '空项目', level: 1 }),
    ).toBeInTheDocument();
    expect(screen.getByTestId('studio-play-button')).toBeDisabled();
    expect(screen.getByTestId('studio-ratio-select')).toHaveValue('9:16');
  });

  it('有片段且注册表有租约：播放启用、时间码取片段总时长，video 经媒体工厂挂入', () => {
    const registry = fakeRegistry();
    const services = createDefaultServices({
      attachDebugSurface: false,
      registry,
    });
    act(() => {
      const result = createAddClipsCommand([videoClip()]);
      if (!result.ok) throw new Error(result.reason);
      services.kernel.dispatch(result.command);
      registry.retain(MEDIA_ID, new File(['x'], 'ready.webm'));
    });

    render(
      <ToastProvider>
        <PlayerKernelHost
          kernel={services.kernel}
          urlRegistry={registry}
          onRequestImport={() => undefined}
        />
      </ToastProvider>,
    );

    expect(screen.getByTestId('studio-play-button')).toBeEnabled();
    expect(screen.getByTestId('studio-time')).toHaveTextContent(
      '00:00:00 / 00:00:05',
    );
    // 唯一播放 video 由 @hrvs/media DomVideoElementFactory 创建并由控制器挂入。
    const video = document.querySelector('[data-testid="studio-player-video"]');
    expect(video).not.toBeNull();
    expect((video as HTMLVideoElement).src).toContain('blob:mock-player');
  });

  it('G1 门①：唯一 studio-caption-overlay 由 features/overlay 挂入画框；空文本移除、设样式后出现', () => {
    const registry = fakeRegistry();
    const services = createDefaultServices({
      attachDebugSurface: false,
      registry,
    });
    act(() => {
      const result = createAddClipsCommand([videoClip()]);
      if (!result.ok) throw new Error(result.reason);
      services.kernel.dispatch(result.command);
      registry.retain(MEDIA_ID, new File(['x'], 'ready.webm'));
    });

    render(
      <ToastProvider>
        <PlayerKernelHost
          kernel={services.kernel}
          urlRegistry={registry}
          onRequestImport={() => undefined}
        />
      </ToastProvider>,
    );

    // 空字幕：正式件返回 null，全树零 overlay（不是隐藏）。
    expect(screen.queryAllByTestId('studio-caption-overlay')).toHaveLength(0);

    act(() => {
      // 与 CaptionPanel 相同的提交路径：EditSession 物化 setCaptionText。
      const session = services.kernel.beginEdit('setCaptionText');
      services.kernel.changeEdit(session, '夏季大促');
      services.kernel.commitEdit(session);
      // 直接派发花字样式命令（fx-neon-outline = 冻结 fx3）。
      const styleCommands = planCaptionStyleCommands(
        services.kernel.getDocument(),
        services.ids,
        'fx-neon-outline' as never,
      );
      for (const command of styleCommands) services.kernel.dispatch(command);
    });

    // 全 App 唯一挂载点：count=1，且位于播放器画框 .edframe 内。
    const overlays = screen.getAllByTestId('studio-caption-overlay');
    expect(overlays).toHaveLength(1);
    const overlay = overlays[0] as HTMLElement;
    expect(overlay).toHaveTextContent('夏季大促');
    expect(overlay).toHaveAttribute('data-style-id', 'fx-neon-outline');
    expect(overlay.className.split(/\s+/)).toContain('fx3');
    expect(
      overlay.closest('[data-testid="studio-player-frame"]'),
    ).not.toBeNull();
  });
});
