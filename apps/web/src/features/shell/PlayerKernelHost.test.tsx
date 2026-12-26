import { act, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import {
  createAddCaptionBlockCommand,
  createAddClipsCommand,
  createSetCaptionBlockStyleCommand,
  createSetCaptionBlockTextCommand,
} from '@hrvs/core';
import type { BlockId, Clip, ClipId, MediaId } from '@hrvs/core';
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

  it('G1 门①：唯一 studio-caption-overlay 由 features/overlay 挂入画框；空文本不出 DOM、设样式后出现', () => {
    const registry = fakeRegistry();
    const services = createDefaultServices({
      attachDebugSurface: false,
      registry,
    });
    const BLOCK_ID = 'blk_bbbbbbbb-0002-4000-8000-000000000002' as BlockId;
    act(() => {
      const result = createAddClipsCommand([videoClip()]);
      if (!result.ok) throw new Error(result.reason);
      services.kernel.dispatch(result.command);
      registry.retain(MEDIA_ID, new File(['x'], 'ready.webm'));
      const addBlock = createAddCaptionBlockCommand(
        services.kernel.getDocument(),
        {
          id: BLOCK_ID,
          kind: 'caption',
          text: '',
          styleId: null,
          startMs: 0,
          durationMs: 3000,
          posX: 0.5,
          posY: 0.78,
        },
      );
      if (addBlock.ok) services.kernel.dispatch(addBlock.command);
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

    // 空文本块：overlay 容器隐藏（无文本子节点）。
    expect(screen.queryAllByTestId('studio-caption-overlay')).toHaveLength(0);

    act(() => {
      // M1.5-A1：块命令直接作用目标块（fx-neon-outline = 冻结 fx3）。
      const text = createSetCaptionBlockTextCommand(
        services.kernel.getDocument(),
        { blockId: BLOCK_ID, prev: '', next: '夏季大促' },
      );
      if (text.ok) services.kernel.dispatch(text.command);
      const style = createSetCaptionBlockStyleCommand(
        services.kernel.getDocument(),
        {
          blockId: BLOCK_ID,
          prev: null,
          next: 'fx-neon-outline' as never,
        },
      );
      if (style.ok) services.kernel.dispatch(style.command);
    });

    // 全 App 唯一挂载点：容器 1 个，位于播放器画框 .edframe 内。
    const overlays = screen.getAllByTestId('studio-caption-overlay');
    expect(overlays).toHaveLength(1);
    const overlay = overlays[0] as HTMLElement;
    expect(overlay).toHaveTextContent('夏季大促');
    const blockNode = overlay.querySelector('[data-block-id]') as HTMLElement;
    expect(blockNode).not.toBeNull();
    expect(blockNode.className.split(/\s+/)).toContain('fx3');
    expect(
      overlay.closest('[data-testid="studio-player-frame"]'),
    ).not.toBeNull();
  });
});
