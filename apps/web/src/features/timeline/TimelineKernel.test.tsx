import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { act } from 'react';
import type { JSX } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { createEditorKernel, createSetProjectNameCommand } from '@hrvs/core';
import type { Clip, ClipId, MediaRef, Project } from '@hrvs/core';

import { TimelineKernel, useKernelSessionSelector } from './TimelineKernel';
import type { TimelineLabelDictionary } from './labels';

const C1 = 'clip_aaaaaaaa-0001-4000-8000-000000000001' as ClipId;
const C2 = 'clip_bbbbbbbb-0002-4000-8000-000000000002' as ClipId;
const M1 = 'media_11111111-1111-4111-8111-111111111111' as MediaRef['mediaId'];
const PID = 'proj_aaaaaaaa-0000-4000-8000-000000000001' as Project['id'];

function clip(id: ClipId, name: string, endMs: number): Clip {
  return {
    id,
    kind: 'video',
    name,
    trim: { sourceStartMs: 0, sourceEndMs: endMs },
    mediaId: id === C1 ? M1 : null,
    aiPrompt: null,
    trimState: 'confirmed',
    trimAdjustedByProbe: false,
    clipVolume: 100,
    clipMuted: false,
  };
}

function doc(): Project {
  return {
    id: PID,
    name: '测试工程',
    clips: [clip(C1, 'a.mp4', 4000), clip(C2, 'b.mp4', 8000)],
    musicBlocks: [
      {
        id: 'blk_aaaaaaaa-0001-4000-8000-000000000001',
        kind: 'music',
        musicId: 'music-brand-prelude' as never,
        startMs: 0,
        durationMs: 12_000,
        volume: 35,
      },
    ],
    audioBlocks: [],
    captionBlocks: [],
  };
}

const LABELS: TimelineLabelDictionary = {
  musicLabel: (id) => (id === 'music-brand-prelude' ? '品牌序章' : id),
  fxLabel: (id) => id,
};

describe('TimelineKernel 工厂：内核接线与 F-1 细粒度订阅（DEV2-01）', () => {
  afterEach(() => {
    cleanup();
  });

  it('选择片段/缩放/撤销重做经内核会话与历史通道，testid 状态随内核投影', () => {
    const kernel = createEditorKernel({ doc: doc() });
    render(<TimelineKernel kernel={kernel} labels={LABELS} />);

    // 内核初始选中首片段（kernel 默认 selectedClipId = clips[0].id）。
    const first = screen
      .getAllByTestId('studio-clip')
      .find((node) => node.dataset.clipId === C1);
    expect(first?.dataset.selected).toBe('true');

    const second = screen
      .getAllByTestId('studio-clip')
      .find((node) => node.dataset.clipId === C2);
    fireEvent.click(second as HTMLElement);
    expect(kernel.getSession().selectedClipId).toBe(C2);
    expect(second?.dataset.selected).toBe('true');
    expect(first?.dataset.selected).toBe('false');

    // 缩放滑杆 → kernel.setZoom（夹紧在 [0.5,4]）。
    fireEvent.change(screen.getByTestId('studio-zoom-slider'), {
      target: { value: '2' },
    });
    expect(kernel.getSession().zoom).toBe(2);
    expect(screen.getByTestId('studio-zoom-in-button')).toBeEnabled();

    // 撤销/重做：派发一条 setProjectName 历史命令后按钮启用并可撤销。
    const result = createSetProjectNameCommand({
      next: '改名后的工程',
      prev: '测试工程',
    });
    if (!result.ok) {
      throw new Error(`测试夹具命令构造失败：${result.reason}`);
    }
    act(() => {
      kernel.dispatch(result.command);
    });
    expect(kernel.getDocument().name).toBe('改名后的工程');
    const undo = screen.getByTestId('studio-undo-button');
    expect(undo).toBeEnabled();
    fireEvent.click(undo);
    expect(kernel.getDocument().name).toBe('测试工程');
    expect(screen.getByTestId('studio-undo-button')).toBeDisabled();
  });

  it('F-1：播放头高频更新只重渲染播放头层，片段/摘要层不随播放头重渲染', () => {
    const kernel = createEditorKernel({ doc: doc() });
    const musicLabel = vi.fn(LABELS.musicLabel);
    render(
      <TimelineKernel
        kernel={kernel}
        labels={{ musicLabel, fxLabel: LABELS.fxLabel }}
      />,
    );
    expect(musicLabel).toHaveBeenCalledTimes(1);

    const clipNodeBefore = screen
      .getAllByTestId('studio-clip')
      .find((node) => node.dataset.clipId === C2);

    // 60fps 播放头推进：会话通知，但 zoom/selectedClipId 快照未变，
    // TimelineKernel/TimelineView/MusicTrack 均不应重渲染。
    act(() => {
      kernel.setPlayhead(1000);
    });
    act(() => {
      kernel.setPlayhead(2000);
    });
    expect(musicLabel).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('studio-playhead')).toHaveAttribute(
      'data-time-ms',
      '2000',
    );
    const clipNodeAfter = screen
      .getAllByTestId('studio-clip')
      .find((node) => node.dataset.clipId === C2);
    expect(clipNodeAfter).toBe(clipNodeBefore);

    // zoom 变化才驱动整层重投影（摘要 label 再解析一次）。
    act(() => {
      kernel.setZoom(1.5);
    });
    expect(musicLabel).toHaveBeenCalledTimes(2);
  });

  it('F-1 selector+equals：原始值 selector 仅在切片变化时触发重渲染', () => {
    const kernel = createEditorKernel({ doc: doc() });
    let zoomRenders = 0;
    let headRenders = 0;

    function ZoomProbe(): JSX.Element {
      const zoom = useKernelSessionSelector(kernel, (s) => s.zoom);
      zoomRenders += 1;
      return <div data-testid="zoom-probe">{zoom}</div>;
    }
    function HeadProbe(): JSX.Element {
      const head = useKernelSessionSelector(kernel, (s) => s.playheadMs);
      headRenders += 1;
      return <div data-testid="head-probe">{head}</div>;
    }

    render(
      <>
        <ZoomProbe />
        <HeadProbe />
      </>,
    );
    expect(zoomRenders).toBe(1);
    expect(headRenders).toBe(1);

    // 同值写入：内核 patchSession 直接跳过，无任何通知/渲染。
    act(() => kernel.setPlayhead(0));
    expect(zoomRenders).toBe(1);
    expect(headRenders).toBe(1);

    // 播放头变化：只有 HeadProbe 重渲染，ZoomProbe 快照 Object.is 相等跳过。
    act(() => kernel.setPlayhead(500));
    expect(headRenders).toBe(2);
    expect(zoomRenders).toBe(1);

    // zoom 变化：ZoomProbe 重渲染；HeadProbe 快照不变跳过。
    act(() => kernel.setZoom(2));
    expect(zoomRenders).toBe(2);
    expect(headRenders).toBe(2);
  });

  it('探测描述符经 media 订阅通道投影到片段 data-probe-state', () => {
    const kernel = createEditorKernel({ doc: doc() });
    render(<TimelineKernel kernel={kernel} labels={LABELS} />);

    const media: MediaRef = {
      mediaId: M1,
      name: 'a.mp4',
      mime: 'video/mp4',
      size: 1024,
      ext: 'mp4',
      probeState: 'ready',
      durationMs: 4000,
      width: 1920,
      height: 1080,
      createdAt: 0,
    };
    act(() => {
      kernel.dispatchTransient({ type: 'descriptor-updated', media });
    });

    const clip = document.querySelector(`[data-clip-id="${C1}"]`);
    expect(clip?.getAttribute('data-probe-state')).toBe('ready');
  });
});
