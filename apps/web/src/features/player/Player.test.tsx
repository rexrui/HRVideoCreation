import { StrictMode, useState } from 'react';
import type { ReactElement } from 'react';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { MockInstance } from 'vitest';

import type { Clip, ClipId, MediaId, Project, RatioId } from '@hrvs/core';

import { ToastProvider } from '../../components/ui/Toast';
import { Player } from './Player';
import type {
  PlaybackVideoElement,
  PlaybackVideoFactory,
  RafDriver,
} from './playerSeams';

const C1 = 'clip_11111111-1111-4111-8111-111111111111' as ClipId;
const C2 = 'clip_22222222-2222-4222-8222-222222222222' as ClipId;

function makeClip(
  id: ClipId,
  sourceStartMs: number,
  sourceEndMs: number,
  overrides: Partial<Clip> = {},
): Clip {
  return {
    id,
    kind: 'video',
    name: `${id}.mp4`,
    trim: { sourceStartMs, sourceEndMs },
    mediaId: `media_${id.slice(5)}` as MediaId,
    aiPrompt: null,
    trimState: 'confirmed',
    trimAdjustedByProbe: false,
    clipVolume: 100,
    clipMuted: false,
    ...overrides,
  };
}

function makeProject(clips: readonly Clip[]): Project {
  return {
    id: 'proj_00000000-0000-4000-8000-000000000001',
    name: '组件测试工程',
    clips,
    musicBlocks: [],
    audioBlocks: [],
    captionBlocks: [],
  };
}

interface BuiltVideo {
  seam: PlaybackVideoElement;
  raw: HTMLVideoElement;
  play: MockInstance;
  pause: MockInstance;
}

function createVideo(width = 0, height = 0): BuiltVideo {
  const raw = document.createElement('video');
  Object.defineProperty(raw, 'currentTime', {
    configurable: true,
    writable: true,
    value: 0,
  });
  if (width > 0) {
    Object.defineProperty(raw, 'videoWidth', {
      configurable: true,
      get: () => width,
    });
  }
  if (height > 0) {
    Object.defineProperty(raw, 'videoHeight', {
      configurable: true,
      get: () => height,
    });
  }
  const play = vi.spyOn(raw, 'play').mockResolvedValue(undefined);
  const pause = vi.spyOn(raw, 'pause').mockImplementation(() => {});
  return { seam: raw as unknown as PlaybackVideoElement, raw, play, pause };
}

function createManualRaf(): RafDriver & { step: (ms?: number) => void } {
  let callback: FrameRequestCallback | null = null;
  return {
    request(cb) {
      callback = cb;
      return 1;
    },
    cancel() {
      callback = null;
    },
    step(ms = 16) {
      const cb = callback;
      callback = null;
      cb?.(ms);
    },
  };
}

interface HarnessOptions {
  doc: Project;
  raf?: RafDriver;
  factory: PlaybackVideoFactory;
  initialSelected?: ClipId | null;
  initialRatio?: RatioId;
  resolveSource?: (clip: Clip) => string | null;
  onRequestImport?: () => void;
}

/** 受控外壳：以 React state 模拟 DEV5-04 内核会话回流（selected/ratio）。 */
function Harness(options: HarnessOptions): ReactElement {
  const [selected, setSelected] = useState<ClipId | null>(
    options.initialSelected === undefined
      ? (options.doc.clips[0]?.id ?? null)
      : options.initialSelected,
  );
  const [ratio, setRatio] = useState<RatioId>(options.initialRatio ?? '9:16');
  return (
    <ToastProvider>
      <Player
        doc={options.doc}
        selectedClipId={selected}
        ratio={ratio}
        onRatioChange={setRatio}
        onSelectClip={setSelected}
        onRequestImport={options.onRequestImport ?? (() => undefined)}
        videoFactory={options.factory}
        resolveSource={
          options.resolveSource ?? ((clip) => `blob:${clip.mediaId ?? clip.id}`)
        }
        raf={options.raf}
      />
    </ToastProvider>
  );
}

afterEach(() => {
  while (document.body.firstChild) document.body.firstChild.remove();
  vi.restoreAllMocks();
});

describe('Player 空态与传输条骨架（PLY-01/05/06/08/09/13）', () => {
  it('空工程：双别名空态、导入 CTA、零时间码、播放/上下段禁用、比例四值', () => {
    const onRequestImport = vi.fn();
    const factory: PlaybackVideoFactory = { create: () => createVideo().seam };
    render(
      <Harness
        doc={makeProject([])}
        initialSelected={null}
        factory={factory}
        onRequestImport={onRequestImport}
      />,
    );

    expect(screen.getByTestId('studio-player')).toBeInTheDocument();
    const stage = screen.getByTestId('studio-player-stage');
    expect(stage).toHaveAttribute('data-fullscreen', 'false');

    // PLY-05：studio-player-empty 与 M0 冻结别名 editor-empty-state 同区域共存。
    const empty = screen.getByTestId('studio-player-empty');
    expect(within(empty).getByTestId('editor-empty-state')).toBeInTheDocument();
    expect(
      within(empty).getByRole('heading', { level: 1, name: '空项目' }),
    ).toBeInTheDocument();
    expect(
      within(empty).getByText('点击导入素材，开启剪辑'),
    ).toBeInTheDocument();

    const importButton = screen.getByTestId('studio-preview-import');
    fireEvent.click(importButton);
    expect(onRequestImport).toHaveBeenCalledTimes(1);

    // 空工程不挂载画框与播放 video。
    expect(screen.queryByTestId('studio-player-frame')).toBeNull();
    expect(screen.queryByTestId('studio-player-video')).toBeNull();

    const time = screen.getByTestId('studio-time');
    expect(time).toHaveTextContent('00:00:00 / 00:00:00');
    expect(time).toHaveAttribute('data-current-ms', '0');
    expect(time).toHaveAttribute('data-total-ms', '0');

    expect(screen.getByTestId('studio-play-button')).toBeDisabled();
    expect(screen.getByTestId('studio-prev-button')).toBeDisabled();
    expect(screen.getByTestId('studio-next-button')).toBeDisabled();
    expect(screen.getByTestId('studio-fullscreen-button')).toBeEnabled();

    const select = screen.getByTestId(
      'studio-ratio-select',
    ) as HTMLSelectElement;
    expect(select.value).toBe('9:16');
    expect(
      within(select)
        .getAllByRole('option')
        .map((option) => (option as HTMLOptionElement).value),
    ).toEqual(['9:16', '16:9', '1:1', 'source']);
  });
});

describe('Player FSM 派发与 currentTime 换算的 DOM 行为（F-1）', () => {
  it('播放/暂停按钮与画面点击派发到 FSM，rAF 时间投影到 PLY-09', () => {
    const raf = createManualRaf();
    const videos: BuiltVideo[] = [];
    const factory: PlaybackVideoFactory = {
      create: () => {
        const video = createVideo();
        videos.push(video);
        return video.seam;
      },
    };
    render(
      <Harness
        doc={makeProject([makeClip(C1, 0, 5000)])}
        raf={raf}
        factory={factory}
      />,
    );

    const playButton = screen.getByTestId('studio-play-button');
    expect(playButton).toHaveAttribute('data-play-state', 'paused');
    const video = videos[0]!;
    expect(video.raw).not.toHaveAttribute('controls');
    expect(video.raw).toHaveAttribute('data-testid', 'studio-player-video');

    fireEvent.click(playButton);
    expect(playButton).toHaveAttribute('data-play-state', 'playing');
    expect(video.play).toHaveBeenCalledTimes(1);

    // rAF 一帧：currentTime=2.5s → global/local 2500ms（sourceStart=0）。
    act(() => {
      video.raw.currentTime = 2.5;
      raf.step();
    });
    const time = screen.getByTestId('studio-time');
    expect(time).toHaveAttribute('data-current-ms', '2500');
    expect(time).toHaveTextContent('00:00:02 / 00:00:05');

    // 点击画面（stage）等价暂停。
    fireEvent.click(screen.getByTestId('studio-player-stage'));
    expect(playButton).toHaveAttribute('data-play-state', 'paused');
    expect(video.pause).toHaveBeenCalled();
  });

  it('到片段终点：data-play-state=ended 且不连播', () => {
    const raf = createManualRaf();
    const videos: BuiltVideo[] = [];
    const factory: PlaybackVideoFactory = {
      create: () => {
        const video = createVideo();
        videos.push(video);
        return video.seam;
      },
    };
    render(
      <Harness
        doc={makeProject([makeClip(C1, 0, 5000)])}
        raf={raf}
        factory={factory}
      />,
    );

    const playButton = screen.getByTestId('studio-play-button');
    fireEvent.click(playButton);
    act(() => {
      videos[0]!.raw.currentTime = 5;
      raf.step();
    });
    expect(playButton).toHaveAttribute('data-play-state', 'ended');
    expect(screen.getByTestId('studio-time')).toHaveAttribute(
      'data-current-ms',
      '5000',
    );
  });

  it('跨片段下一段：选中回流后定位 sourceStart，首末按钮禁用正确', () => {
    const raf = createManualRaf();
    const videos: BuiltVideo[] = [];
    const factory: PlaybackVideoFactory = {
      create: () => {
        const video = createVideo();
        videos.push(video);
        return video.seam;
      },
    };
    render(
      <Harness
        doc={makeProject([makeClip(C1, 0, 5000), makeClip(C2, 2000, 4000)])}
        raf={raf}
        factory={factory}
      />,
    );

    expect(screen.getByTestId('studio-prev-button')).toBeDisabled();
    const next = screen.getByTestId('studio-next-button');
    expect(next).toBeEnabled();

    fireEvent.click(next); // Harness setSelected(C2) → effect selectClip
    expect(screen.getByTestId('studio-prev-button')).toBeEnabled();
    expect(screen.getByTestId('studio-next-button')).toBeDisabled();

    act(() => {
      videos[0]!.raw.dispatchEvent(new Event('loadedmetadata'));
    });
    // C2 sourceStart=2000ms → currentTime 2.0s（FR-09-4）。
    expect(videos[0]!.raw.currentTime).toBeCloseTo(2, 6);
    expect(screen.getByTestId('studio-player-frame')).toHaveAttribute(
      'data-ratio',
      '9:16',
    );
  });
});

describe('Player 比例四档（PLY-03/13，FR-05-2）', () => {
  it('切换回显 data-ratio；source 未就绪回退 9:16，metadata 后挂真实尺寸', () => {
    const factory: PlaybackVideoFactory = {
      create: () => createVideo(1280, 720).seam,
    };
    render(
      <Harness doc={makeProject([makeClip(C1, 0, 5000)])} factory={factory} />,
    );

    const select = screen.getByTestId('studio-ratio-select');
    const frame = screen.getByTestId('studio-player-frame');
    expect(frame).toHaveAttribute('data-ratio', '9:16');
    expect(frame.style.getPropertyValue('--player-ratio')).toBe(String(9 / 16));

    fireEvent.change(select, { target: { value: '16:9' } });
    expect(select).toHaveValue('16:9');
    expect(frame).toHaveAttribute('data-ratio', '16:9');
    expect(frame.style.getPropertyValue('--player-ratio')).toBe(String(16 / 9));

    fireEvent.change(select, { target: { value: 'source' } });
    expect(frame).toHaveAttribute('data-ratio', 'source');
    expect(frame).toHaveAttribute('data-effective-ratio', '9:16');

    act(() => {
      document
        .querySelector('[data-testid="studio-player-video"]')
        ?.dispatchEvent(new Event('loadedmetadata'));
    });
    expect(frame).toHaveAttribute('data-effective-ratio', '1280:720');
  });
});

describe('Player Fullscreen（PLY-02/12，FR-05-3）', () => {
  it('请求/退出全屏并同步 data-fullscreen', () => {
    const factory: PlaybackVideoFactory = { create: () => createVideo().seam };
    render(
      <Harness doc={makeProject([makeClip(C1, 0, 5000)])} factory={factory} />,
    );

    const stage = screen.getByTestId('studio-player-stage');
    const requestFullscreen = vi
      .fn()
      .mockResolvedValue(undefined) as unknown as (
      options?: FullscreenOptions,
    ) => Promise<void>;
    Object.defineProperty(stage, 'requestFullscreen', {
      configurable: true,
      writable: true,
      value: requestFullscreen,
    });
    const exitFullscreen = vi
      .fn()
      .mockResolvedValue(undefined) as unknown as () => Promise<void>;
    Object.defineProperty(document, 'exitFullscreen', {
      configurable: true,
      writable: true,
      value: exitFullscreen,
    });
    let fsElement: Element | null = null;
    Object.defineProperty(document, 'fullscreenElement', {
      configurable: true,
      get: () => fsElement,
    });

    fireEvent.click(screen.getByTestId('studio-fullscreen-button'));
    expect(requestFullscreen).toHaveBeenCalledTimes(1);

    act(() => {
      fsElement = stage;
      document.dispatchEvent(new Event('fullscreenchange'));
    });
    expect(stage).toHaveAttribute('data-fullscreen', 'true');

    fireEvent.click(screen.getByTestId('studio-fullscreen-button'));
    expect(exitFullscreen).toHaveBeenCalledTimes(1);
    act(() => {
      fsElement = null;
      document.dispatchEvent(new Event('fullscreenchange'));
    });
    expect(stage).toHaveAttribute('data-fullscreen', 'false');
  });

  it('requestFullscreen 被拒绝时静默降级，无 Toast/异常', async () => {
    const factory: PlaybackVideoFactory = { create: () => createVideo().seam };
    render(
      <Harness doc={makeProject([makeClip(C1, 0, 5000)])} factory={factory} />,
    );

    const stage = screen.getByTestId('studio-player-stage');
    Object.defineProperty(stage, 'requestFullscreen', {
      configurable: true,
      writable: true,
      value: vi.fn().mockRejectedValue(new Error('denied')),
    });

    expect(() =>
      fireEvent.click(screen.getByTestId('studio-fullscreen-button')),
    ).not.toThrow();
    expect(stage).toHaveAttribute('data-fullscreen', 'false');
    // 静默：不产生任何 Toast。
    expect(screen.queryByTestId('studio-toast-item')).toBeNull();
  });
});

describe('Player AI 占位片段（FR-05-5/FR-12-3）', () => {
  it('无播放源片段点击播放出冻结 Toast，不调 video.play', async () => {
    const aiClip = makeClip(C1, 0, 5000, {
      kind: 'ai-placeholder',
      mediaId: null,
      aiPrompt: '商品旋转',
    });
    const videos: BuiltVideo[] = [];
    const factory: PlaybackVideoFactory = {
      create: () => {
        const video = createVideo();
        videos.push(video);
        return video.seam;
      },
    };
    render(
      <Harness
        doc={makeProject([aiClip])}
        factory={factory}
        resolveSource={() => null}
      />,
    );

    fireEvent.click(screen.getByTestId('studio-play-button'));
    const toast = await screen.findByTestId('studio-toast-item');
    expect(toast).toHaveAttribute('data-tone', 'warning');
    expect(toast).toHaveTextContent('示例片段无实际视频，无法播放。');
    expect(videos[0]!.play).not.toHaveBeenCalled();
  });
});

describe('Player StrictMode 唯一 video 生命周期（FR-09-6/R-1）', () => {
  it('双挂载 settle 后文档恰有一个播放 video，rAF 播放投影正常', () => {
    const raf = createManualRaf();
    const factory: PlaybackVideoFactory = {
      create: () => createVideo().seam,
    };
    render(
      <StrictMode>
        <Harness
          doc={makeProject([makeClip(C1, 0, 5000)])}
          raf={raf}
          factory={factory}
        />
      </StrictMode>,
    );

    const videos = document.querySelectorAll(
      'video[data-testid="studio-player-video"]',
    );
    expect(videos).toHaveLength(1);

    fireEvent.click(screen.getByTestId('studio-play-button'));
    expect(screen.getByTestId('studio-play-button')).toHaveAttribute(
      'data-play-state',
      'playing',
    );
    act(() => {
      const video = document.querySelector(
        'video[data-testid="studio-player-video"]',
      ) as HTMLVideoElement;
      video.currentTime = 2.5;
      raf.step();
    });
    expect(screen.getByTestId('studio-time')).toHaveAttribute(
      'data-current-ms',
      '2500',
    );
    // active-clip-id 为当前片段只读投影。
    expect(
      document
        .querySelector('video[data-testid="studio-player-video"]')
        ?.getAttribute('data-active-clip-id'),
    ).toBe(C1);
  });
});
