/**
 * M1.5-A1 AudioPanel 组件测试（FR-10；PRD §B2.5「添加块」语义；
 * Q1-03 AUD-01～07、TC-M15-017/025）。
 *
 * 真实 createEditorKernel + 块命令工厂；AudioPreviewPort 用注入 fake
 * （真实 AudioContext spy 在 E2E 经 WebAudioPreview 装配验证）。
 * 每个用例自带 clips（5000ms 工程）与独立 BlockSelectionStore。
 */
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { createAddClipsCommand, createEditorKernel, totalMs } from '@hrvs/core';
import type {
  AudioPreviewPort,
  AudioPreviewState,
  Clip,
  KernelInstance,
} from '@hrvs/core';

import { ToastProvider } from '../../../components/ui';
import { BlockSelectionProvider, BlockSelectionStore } from '../../timeline';
import {
  AudioPanel,
  AUDIO_UNAVAILABLE_TOAST,
  EMPTY_PROJECT_TOAST,
} from './AudioPanel';
import type { AudioTrackView } from './AudioPanel';

const FROZEN_MUSIC_IDS = [
  'music-upbeat-commerce',
  'music-industrial-beat',
  'music-soft-ambient',
  'music-vibrant-newarrival',
  'music-brand-prelude',
  'music-tech-pulse',
  'music-chic-texture',
  'music-sourcing-march',
  'music-future-manufacturing',
  'music-warm-daily',
  'music-lively-newproduct',
  'music-global-business',
  'music-trendy-beat',
  'music-smart-factory',
  'music-shining-moment',
] as const;

const FIXTURE_TRACKS: readonly AudioTrackView[] = FROZEN_MUSIC_IDS.map(
  (id, index) => ({ id, label: `曲目 ${index + 1}` }),
);

interface FakeAudio {
  readonly port: AudioPreviewPort;
  readonly play: ReturnType<typeof vi.fn>;
  readonly stop: ReturnType<typeof vi.fn>;
  readonly setVolume: ReturnType<typeof vi.fn>;
  emit(state: AudioPreviewState): void;
}

function createFakeAudio(): FakeAudio {
  const listeners = new Set<(state: AudioPreviewState) => void>();
  const play = vi.fn();
  const stop = vi.fn();
  const setVolume = vi.fn();
  return {
    play,
    stop,
    setVolume,
    port: {
      play: play as AudioPreviewPort['play'],
      stop,
      setVolume,
      onState(cb) {
        listeners.add(cb);
        return () => {
          listeners.delete(cb);
        };
      },
    },
    emit(state) {
      for (const cb of listeners) cb(state);
    },
  };
}

function kernelWithClip(): KernelInstance {
  const kernel = createEditorKernel();
  const clip: Clip = {
    id: 'clip_aaaaaaaa-0001-4000-8000-aaaaaaaaaaaa' as Clip['id'],
    kind: 'video',
    name: 'a.mp4',
    trim: { sourceStartMs: 0, sourceEndMs: 5000 },
    mediaId: 'media_aaaaaaaa-0001-4111-8111-111111111111' as Clip['mediaId'],
    aiPrompt: null,
    trimState: 'confirmed',
    trimAdjustedByProbe: false,
    clipVolume: 100,
    clipMuted: false,
  };
  const result = createAddClipsCommand([clip]);
  if (result.ok) kernel.dispatch(result.command);
  return kernel;
}

function setup(options?: {
  kernel?: KernelInstance;
  audio?: AudioPreviewPort | null;
  tracks?: readonly AudioTrackView[];
  active?: boolean;
  emptyProject?: boolean;
}) {
  const kernel =
    options?.kernel ??
    (options?.emptyProject ? createEditorKernel() : kernelWithClip());
  const audio = options?.audio === undefined ? null : options.audio;
  const tracks = options?.tracks ?? FIXTURE_TRACKS;
  const active = options?.active ?? true;
  const store = new BlockSelectionStore();
  const utils = render(
    <ToastProvider>
      <BlockSelectionProvider store={store}>
        <AudioPanel
          kernel={kernel}
          audio={audio}
          tracks={tracks}
          active={active}
        />
      </BlockSelectionProvider>
    </ToastProvider>,
  );
  return { kernel, store, ...utils };
}

function rows(): HTMLElement[] {
  return screen.getAllByTestId('studio-music-row');
}

function previewButtonOf(row: HTMLElement): HTMLButtonElement {
  return within(row).getByTestId(
    'studio-music-preview-button',
  ) as HTMLButtonElement;
}

describe('AudioPanel 结构契约（AUD-01/06/07，TC-AUD-001）', () => {
  it('根/标题/恰 15 行；未选块滑杆 disabled+提示；无 #duck/降噪', () => {
    const { container } = setup();

    expect(screen.getByTestId('studio-audio-panel')).toBeInTheDocument();
    expect(screen.getByTestId('studio-panel-title')).toHaveTextContent(
      '广告配乐 · 15首',
    );
    expect(rows()).toHaveLength(15);
    for (const [index, row] of rows().entries()) {
      expect(row).toHaveAttribute('data-music-id', FROZEN_MUSIC_IDS[index]);
      expect(row).toHaveAttribute('data-selected', 'false');
    }

    const slider = screen.getByTestId('studio-volume-slider');
    expect(slider).toBeDisabled();
    expect(screen.getByTestId('studio-music-select-hint')).toHaveTextContent(
      '选择配乐块后调整其音量',
    );
    expect(screen.getByTestId('studio-audio-disclaimer')).toHaveTextContent(
      '点击 ＋ 在播放头位置添加配乐块',
    );

    expect(container.querySelector('#duck')).toBeNull();
    expect(screen.queryByText(/降噪/)).not.toBeInTheDocument();
    expect(container.innerHTML).not.toContain('denoise');
  });
});

describe('添加配乐块 / 换曲（PRD §B2.5，TC-M15-017）', () => {
  it('未选块点行/＋ 在播放头添加块（铺到片尾、volume 35）、选中并高亮；再点他曲=换曲', () => {
    const fake = createFakeAudio();
    const { kernel, store } = setup({ audio: fake.port });

    fireEvent.click(rows()[4] as HTMLElement);

    const block = kernel.getDocument().musicBlocks[0];
    expect(block).toMatchObject({
      musicId: 'music-brand-prelude',
      startMs: 0,
      durationMs: totalMs(kernel.getDocument()),
      volume: 35,
    });
    expect(store.getSelection()).toEqual({ kind: 'music', id: block?.id });
    expect(rows()[4]).toHaveAttribute('data-selected', 'true');
    expect(rows()[4]?.className.split(/\s+/)).toContain('on');
    // setup 的建片段 1 条 + 添加块 1 条。
    expect(kernel.getHistoryDepth().past).toBe(2);
    expect(fake.play).not.toHaveBeenCalled();

    // ＋ 按钮与点行等价（已选块 → 换曲）。
    fireEvent.click(
      within(rows()[1] as HTMLElement).getByTestId('studio-music-add-button'),
    );
    expect(kernel.getDocument().musicBlocks[0]?.musicId).toBe(
      'music-industrial-beat',
    );
    expect(kernel.getHistoryDepth().past).toBe(3);
  });

  it('再点当前曲目 no-op；undo 回退换曲/添加后高亮消失', () => {
    const { kernel } = setup();
    fireEvent.click(rows()[0] as HTMLElement);
    expect(kernel.getHistoryDepth().past).toBe(2);
    fireEvent.click(rows()[0] as HTMLElement);
    expect(kernel.getHistoryDepth().past).toBe(2);

    act(() => kernel.undo());
    expect(kernel.getDocument().musicBlocks).toEqual([]);
    expect(rows()[0]).toHaveAttribute('data-selected', 'false');
  });

  it('空工程（total<200）点行 Toast「请先导入视频」且不产块（TC-M15-025）', () => {
    setup({ emptyProject: true });
    fireEvent.click(rows()[0] as HTMLElement);
    expect(screen.getByTestId('studio-toast-item')).toHaveTextContent(
      EMPTY_PROJECT_TOAST,
    );
  });

  it('试听按钮不添加/换曲；增益为滑杆现值（未选=35）', () => {
    const fake = createFakeAudio();
    const { kernel } = setup({ audio: fake.port });
    fireEvent.click(previewButtonOf(rows()[2] as HTMLElement));
    expect(kernel.getDocument().musicBlocks).toEqual([]);
    expect(fake.play).toHaveBeenCalledWith('music-soft-ambient', {
      volume: 35,
    });
  });
});

describe('AudioPanel 试听 toggle / 自停复位（AUD-03，TC-AUD-002/003）', () => {
  it('未播→播放（Ⅱ）；同曲再点→stop；他曲→新 id play', () => {
    const fake = createFakeAudio();
    setup({ audio: fake.port });

    const firstButton = previewButtonOf(rows()[0] as HTMLElement);
    fireEvent.click(firstButton);
    expect(fake.play).toHaveBeenLastCalledWith(FROZEN_MUSIC_IDS[0], {
      volume: 35,
    });
    act(() => fake.emit({ phase: 'playing', trackId: FROZEN_MUSIC_IDS[0] }));
    expect(firstButton).toHaveTextContent('Ⅱ');

    fireEvent.click(firstButton);
    expect(fake.stop).toHaveBeenCalledTimes(1);
    act(() => fake.emit({ phase: 'idle' }));
    expect(firstButton).toHaveTextContent('▶');

    fireEvent.click(previewButtonOf(rows()[7] as HTMLElement));
    expect(fake.play).toHaveBeenLastCalledWith(FROZEN_MUSIC_IDS[7], {
      volume: 35,
    });
  });

  it('16 拍自然结束后 idle，按钮复位', () => {
    const fake = createFakeAudio();
    setup({ audio: fake.port });
    const button = previewButtonOf(rows()[10] as HTMLElement);
    fireEvent.click(button);
    act(() => fake.emit({ phase: 'playing', trackId: FROZEN_MUSIC_IDS[10] }));
    expect(button).toHaveTextContent('Ⅱ');
    act(() => fake.emit({ phase: 'idle' }));
    expect(button).toHaveTextContent('▶');
  });
});

describe('AudioPanel 选中块音量（AUD-04/05，FR-10-5，TC-UND-007）', () => {
  it('一次拖动 35→0→80 合并 1 条块音量历史，实时 setVolume，undo 回 35', () => {
    const fake = createFakeAudio();
    const { kernel } = setup({ audio: fake.port });
    fireEvent.click(rows()[0] as HTMLElement);
    const slider = screen.getByTestId('studio-volume-slider');
    expect(slider).toBeEnabled();

    fireEvent.pointerDown(slider, { pointerId: 1 });
    fireEvent.change(slider, { target: { value: '0' } });
    fireEvent.change(slider, { target: { value: '80' } });
    fireEvent.pointerUp(slider, { pointerId: 1 });

    expect(fake.setVolume).toHaveBeenLastCalledWith(80);
    expect((slider as HTMLInputElement).value).toBe('80');
    // 建片段 1 + 添加块 1 + 合并音量 1。
    expect(kernel.getHistoryDepth().past).toBe(3);
    expect(kernel.getDocument().musicBlocks[0]?.volume).toBe(80);

    act(() => kernel.undo());
    expect(kernel.getDocument().musicBlocks[0]?.volume).toBe(35);
    expect((slider as HTMLInputElement).value).toBe('35');
    act(() => kernel.redo());
    expect(kernel.getDocument().musicBlocks[0]?.volume).toBe(80);
  });

  it('键盘步进每次独立成历史；越界归一 0–100', () => {
    const { kernel } = setup();
    fireEvent.click(rows()[0] as HTMLElement);
    const slider = screen.getByTestId('studio-volume-slider');
    fireEvent.change(slider, { target: { value: '40' } });
    fireEvent.change(slider, { target: { value: '45' } });
    expect(kernel.getHistoryDepth().past).toBe(4);

    fireEvent.pointerDown(slider, { pointerId: 2 });
    fireEvent.change(slider, { target: { value: '130' } });
    fireEvent.pointerUp(slider, { pointerId: 2 });
    expect(kernel.getDocument().musicBlocks[0]?.volume).toBe(100);
  });
});

describe('AudioPanel 离开即停（TC-AUD-006）与降级（TC-AUD-005）', () => {
  it('卸载（切工程重挂载）调用 audio.stop()', () => {
    const fake = createFakeAudio();
    const { unmount } = setup({ audio: fake.port });
    expect(fake.stop).not.toHaveBeenCalled();
    unmount();
    expect(fake.stop).toHaveBeenCalledTimes(1);
  });

  it('active 切为 false（切走 Tab 保活）立即 stop', () => {
    const fake = createFakeAudio();
    const { kernel, rerender } = setup({ audio: fake.port, active: true });
    rerender(
      <ToastProvider>
        <BlockSelectionProvider>
          <AudioPanel
            kernel={kernel}
            audio={fake.port}
            tracks={FIXTURE_TRACKS}
            active={false}
          />
        </BlockSelectionProvider>
      </ToastProvider>,
    );
    expect(fake.stop).toHaveBeenCalledTimes(1);
  });

  it('audio=null 点试听出冻结 Toast', () => {
    setup({ audio: null });
    fireEvent.click(previewButtonOf(rows()[0] as HTMLElement));
    expect(screen.getByTestId('studio-toast-item')).toHaveTextContent(
      AUDIO_UNAVAILABLE_TOAST,
    );
  });
});
