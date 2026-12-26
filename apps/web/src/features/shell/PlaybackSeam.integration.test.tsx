import { act, fireEvent, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createAddClipsCommand, pxPerMs } from '@hrvs/core';
import type { Clip, ClipId, MediaId } from '@hrvs/core';
import { ObjectUrlRegistry } from '@hrvs/media';

import { createDefaultServices } from '../../bootstrap';
import { renderShell } from '../../test/renderShell';

const C1 = 'clip_cccccccc-0001-4000-8000-000000000001' as ClipId;
const C2 = 'clip_dddddddd-0002-4000-8000-000000000002' as ClipId;
const M1 = 'media_33333333-3333-4333-8333-333333333333' as MediaId;
const M2 = 'media_44444444-4444-4444-8444-444444444444' as MediaId;

const ZERO_RECT = {
  x: 0,
  y: 0,
  top: 0,
  left: 0,
  right: 0,
  bottom: 0,
  width: 0,
  height: 0,
  toJSON: () => ({}),
} as DOMRect;

function videoClip(
  id: ClipId,
  mediaId: MediaId,
  sourceStartMs: number,
  sourceEndMs: number,
): Clip {
  return {
    id,
    kind: 'video',
    name: `${id}.mp4`,
    trim: { sourceStartMs, sourceEndMs },
    mediaId,
    aiPrompt: null,
    trimState: 'confirmed',
    trimAdjustedByProbe: false,
    clipVolume: 100,
    clipMuted: false,
  };
}

function fakeRegistry(): ObjectUrlRegistry {
  return new ObjectUrlRegistry({
    urls: { create: () => 'blob:mock-seam', revoke: vi.fn() },
    unloadTarget: null,
  });
}

/**
 * 两片段：C1 源 [0,4000]（时间轴 [0,4000)）；C2 源 [2000,6000]（时间轴
 * offset=4000，占 [4000,8000)）。C2 全局 6000 → 片段内 2000 → source 4.0s。
 */
function setupShell() {
  const registry = fakeRegistry();
  const services = createDefaultServices({
    attachDebugSurface: false,
    registry,
  });
  act(() => {
    const result = createAddClipsCommand([
      videoClip(C1, M1, 0, 4000),
      videoClip(C2, M2, 2000, 6000),
    ]);
    if (!result.ok) throw new Error(result.reason);
    services.kernel.dispatch(result.command);
    services.kernel.setSelectedClip(C1);
    registry.retain(M1, new File(['a'], 'a.mp4'));
    registry.retain(M2, new File(['b'], 'b.mp4'));
  });
  renderShell({ services });
  return services;
}

function installRulerRectMock(): void {
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(
    function mockRect(this: HTMLElement): DOMRect {
      if (this.getAttribute('data-testid') === 'studio-ruler') {
        return {
          x: 0,
          y: 0,
          top: 0,
          left: 0,
          right: 1000,
          bottom: 30,
          width: 1000,
          height: 30,
          toJSON: () => ({}),
        } as DOMRect;
      }
      return ZERO_RECT;
    },
  );
}

function clickRulerAt(globalMs: number): void {
  // zoom=1：pxPerMs=0.056；ruler rect.left=0（与 TimelineInteract 同一几何夹具）。
  fireEvent.click(screen.getByTestId('studio-ruler'), {
    clientX: globalMs * pxPerMs(1),
  });
}

function flushLoadedMetadata(video: HTMLVideoElement): void {
  act(() => {
    video.dispatchEvent(new Event('loadedmetadata'));
  });
}

describe('TC-PLY-002 组合根 playback seam 共享（EditorShell 集成）', () => {
  beforeEach(installRulerRectMock);
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('同片段暂停态点刻度尺：真实 video.currentTime 与播放头 data-time-ms 一致', async () => {
    setupShell();
    const video = (await screen.findByTestId(
      'studio-player-video',
    )) as HTMLVideoElement;
    flushLoadedMetadata(video);

    clickRulerAt(2000); // C1 sourceStart=0、local=2000 → 2.0s
    flushLoadedMetadata(video);

    expect(video.currentTime).toBeCloseTo(2, 6);
    expect(screen.getByTestId('studio-playhead')).toHaveAttribute(
      'data-time-ms',
      '2000',
    );
  });

  it('跨片段暂停态点刻度尺：选中切到 C2，video 定位 4.0s 且不被选中回声重置', async () => {
    const services = setupShell();
    const video = (await screen.findByTestId(
      'studio-player-video',
    )) as HTMLVideoElement;
    flushLoadedMetadata(video);

    clickRulerAt(6000); // C2：offset 4000 + local 2000；sourceStart 2000 → 4.0s

    expect(services.kernel.getSession().selectedClipId).toBe(C2);
    expect(screen.getByTestId('studio-playhead')).toHaveAttribute(
      'data-time-ms',
      '6000',
    );

    flushLoadedMetadata(video);
    expect(video.currentTime).toBeCloseTo(4, 6);
  });
});
