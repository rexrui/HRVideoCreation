/**
 * DEV3-04(1/2) AudioPanel 组件测试（FR-10；Q1-03 AUD-01～07、TC-AUD-002/005/006/007/009、
 * TC-UND-006/007）。
 *
 * 全部走真实 createEditorKernel + core 命令工厂（setMusic/setVolume coalesce），
 * AudioPreviewPort 用注入 fake（TSR-6 的真实 AudioContext spy 在 E2E 经
 * DEV5-04 装配的 WebAudioPreview 验证；组件层不碰任何 AudioContext）。
 */
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { createEditorKernel, getLegacyMusicSelection } from '@hrvs/core';
import type {
  AudioPreviewPort,
  AudioPreviewState,
  KernelInstance,
} from '@hrvs/core';

import { ToastProvider } from '../../../components/ui';
import { AudioPanel, AUDIO_UNAVAILABLE_TOAST } from './AudioPanel';
import type { AudioTrackView } from './AudioPanel';

/** 15 个冻结枚举 id（FR-10-2 / Q1-03 AUD-02；顺序冻结由 constants 包单测兜底）。 */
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
  // 调用参数由用例以 toHaveBeenCalledWith 断言；fake 本身不需要实现播放行为。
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

function setup(options?: {
  kernel?: KernelInstance;
  audio?: AudioPreviewPort | null;
  tracks?: readonly AudioTrackView[];
  active?: boolean;
}) {
  const kernel = options?.kernel ?? createEditorKernel();
  // 未显式传 audio 时默认 null（降级路径）；需要断言试听调用的用例自行注入 fake。
  const audio = options?.audio === undefined ? null : options.audio;
  const tracks = options?.tracks ?? FIXTURE_TRACKS;
  const active = options?.active ?? true;
  const utils = render(
    <ToastProvider>
      <AudioPanel
        kernel={kernel}
        audio={audio}
        tracks={tracks}
        active={active}
      />
    </ToastProvider>,
  );
  return { kernel, ...utils };
}

function rows(): HTMLElement[] {
  return screen.getAllByTestId('studio-music-row');
}

function previewButtonOf(row: HTMLElement): HTMLButtonElement {
  return within(row).getByTestId(
    'studio-music-preview-button',
  ) as HTMLButtonElement;
}

describe('AudioPanel 结构契约（AUD-01/06/07，TC-AUD-001/008/009）', () => {
  it('根/标题/恰 15 行/音量默认 35/说明文案全部就位，且无 #duck 与降噪控件', () => {
    const { container } = setup();

    expect(screen.getByTestId('studio-audio-panel')).toBeInTheDocument();
    expect(screen.getByTestId('studio-panel-title')).toHaveTextContent(
      '广告配乐 · 15首',
    );

    const musicRows = rows();
    expect(musicRows).toHaveLength(15);
    for (const [index, row] of musicRows.entries()) {
      expect(row).toHaveAttribute('data-music-id', FROZEN_MUSIC_IDS[index]);
      expect(row).toHaveAttribute('data-selected', 'false');
      expect(previewButtonOf(row)).toHaveAttribute('data-playing', 'false');
    }

    const slider = screen.getByTestId('studio-volume-slider');
    expect(slider.tagName).toBe('INPUT');
    expect(slider).toHaveAttribute('type', 'range');
    expect(slider).toHaveAttribute('min', '0');
    expect(slider).toHaveAttribute('max', '100');
    expect((slider as HTMLInputElement).value).toBe('35');
    expect(screen.getByTestId('studio-volume-value')).toHaveTextContent(
      '音量 35%',
    );
    expect(screen.getByTestId('studio-audio-disclaimer')).toHaveTextContent(
      '合成试听示例，非正式商用曲库',
    );

    // FR-10-7 负向契约（TC-AUD-009）：旧工具页 duck/降噪控件不得复活。
    expect(container.querySelector('#duck')).toBeNull();
    expect(screen.queryByText(/降噪/)).not.toBeInTheDocument();
    expect(container.innerHTML).not.toContain('denoise');
  });
});

describe('AudioPanel 选中曲目（AUD-02，TC-AUD-007/TC-UND-006）', () => {
  it('点行主体派发 setMusic：data-selected/on 类/文档态/历史各一，且不触发试听', () => {
    const fake = createFakeAudio();
    const { kernel } = setup({ audio: fake.port });

    const fifthRow = rows()[4] as HTMLElement;
    fireEvent.click(fifthRow);

    expect(getLegacyMusicSelection(kernel.getDocument()).musicId).toBe(
      'music-brand-prelude',
    );
    expect(fifthRow).toHaveAttribute('data-selected', 'true');
    expect(fifthRow.className.split(/\s+/)).toContain('on');
    expect(fifthRow).toHaveAttribute('aria-pressed', 'true');
    expect(kernel.getHistoryDepth().past).toBe(1);
    expect(fake.play).not.toHaveBeenCalled();

    // 其余 14 行保持未选中。
    for (const [index, row] of rows().entries()) {
      if (index === 4) continue;
      expect(row).toHaveAttribute('data-selected', 'false');
    }
  });

  it('试听按钮点击不改变 musicId（试听与选中路径分离，TC-AUD-002 vs TC-AUD-007）', () => {
    const fake = createFakeAudio();
    const { kernel } = setup({ audio: fake.port });

    fireEvent.click(previewButtonOf(rows()[2] as HTMLElement));
    expect(getLegacyMusicSelection(kernel.getDocument()).musicId).toBeNull();
    expect(fake.play).toHaveBeenCalledWith('music-soft-ambient', {
      volume: 35,
    });
  });

  it('选中后 undo/redo：musicId 在 null ↔ 枚举 id 间往返（TC-UND-006）', () => {
    const { kernel } = setup();
    fireEvent.click(rows()[4] as HTMLElement);
    expect(getLegacyMusicSelection(kernel.getDocument()).musicId).toBe(
      'music-brand-prelude',
    );

    act(() => kernel.undo());
    expect(getLegacyMusicSelection(kernel.getDocument()).musicId).toBeNull();
    expect(rows()[4]).toHaveAttribute('data-selected', 'false');

    act(() => kernel.redo());
    expect(getLegacyMusicSelection(kernel.getDocument()).musicId).toBe(
      'music-brand-prelude',
    );
    expect(rows()[4]).toHaveAttribute('data-selected', 'true');
  });

  it('再次点击已选行是 no-op：不新增历史条目', () => {
    const { kernel } = setup();
    fireEvent.click(rows()[0] as HTMLElement);
    expect(kernel.getHistoryDepth().past).toBe(1);
    fireEvent.click(rows()[0] as HTMLElement);
    expect(kernel.getHistoryDepth().past).toBe(1);
  });
});

describe('AudioPanel 试听 toggle / 切换 / 自停复位（AUD-03，TC-AUD-002/003）', () => {
  it('未播→播放（按钮 Ⅱ/data-playing）；同曲再点→stop 复位 ▶；他曲→以新 id play', () => {
    const fake = createFakeAudio();
    setup({ audio: fake.port });

    const firstButton = previewButtonOf(rows()[0] as HTMLElement);
    expect(firstButton).toHaveTextContent('▶');

    fireEvent.click(firstButton);
    expect(fake.play).toHaveBeenCalledTimes(1);
    expect(fake.play).toHaveBeenLastCalledWith(FROZEN_MUSIC_IDS[0], {
      volume: 35,
    });

    act(() => fake.emit({ phase: 'playing', trackId: FROZEN_MUSIC_IDS[0] }));
    expect(firstButton).toHaveAttribute('data-playing', 'true');
    expect(firstButton).toHaveTextContent('Ⅱ');

    // 同曲再点 → 停止复位（toggle；#17 引擎 play 是启动/重启语义，toggle 在面板）。
    fireEvent.click(firstButton);
    expect(fake.stop).toHaveBeenCalledTimes(1);
    act(() => fake.emit({ phase: 'idle' }));
    expect(firstButton).toHaveAttribute('data-playing', 'false');
    expect(firstButton).toHaveTextContent('▶');

    // 他曲 → 直接以新 trackId 调 play（引擎内部先拆旧会话）。
    const eighthButton = previewButtonOf(rows()[7] as HTMLElement);
    fireEvent.click(eighthButton);
    expect(fake.play).toHaveBeenLastCalledWith(FROZEN_MUSIC_IDS[7], {
      volume: 35,
    });
  });

  it('16 拍自然结束后端口发 idle，按钮自动复位（TC-AUD-003 面板侧断言）', () => {
    const fake = createFakeAudio();
    setup({ audio: fake.port });
    const button = previewButtonOf(rows()[10] as HTMLElement);

    fireEvent.click(button);
    act(() => fake.emit({ phase: 'playing', trackId: FROZEN_MUSIC_IDS[10] }));
    expect(button).toHaveTextContent('Ⅱ');

    act(() => fake.emit({ phase: 'idle' }));
    expect(button).toHaveTextContent('▶');
    expect(button).toHaveAttribute('data-playing', 'false');
  });
});

describe('AudioPanel 音量（AUD-04/05，FR-10-5，TC-UND-007）', () => {
  it('一次拖动会话 35→0→80 只产生 1 条 coalesce 历史，实时 setVolume，undo 回 35', () => {
    const fake = createFakeAudio();
    const { kernel } = setup({ audio: fake.port });
    const slider = screen.getByTestId('studio-volume-slider');

    // M1.5：选曲先建配乐块，音量作用首个块（现 AudioPanel 选曲必在音量前）。
    fireEvent.click(rows()[0] as HTMLElement);

    fireEvent.pointerDown(slider, { pointerId: 1 });
    fireEvent.change(slider, { target: { value: '0' } });
    fireEvent.change(slider, { target: { value: '80' } });
    fireEvent.pointerUp(slider, { pointerId: 1 });

    expect(fake.setVolume).toHaveBeenCalledWith(0);
    expect(fake.setVolume).toHaveBeenLastCalledWith(80);
    expect(screen.getByTestId('studio-volume-value')).toHaveTextContent(
      '音量 80%',
    );
    expect((slider as HTMLInputElement).value).toBe('80');
    // 选曲 1 条 + 合并后音量 1 条。
    expect(kernel.getHistoryDepth().past).toBe(2);
    expect(getLegacyMusicSelection(kernel.getDocument()).volume).toBe(80);

    act(() => kernel.undo());
    expect(getLegacyMusicSelection(kernel.getDocument()).volume).toBe(35);
    expect((slider as HTMLInputElement).value).toBe('35');
    act(() => kernel.redo());
    expect(getLegacyMusicSelection(kernel.getDocument()).volume).toBe(80);
  });

  it('无 pointer 会话的键盘步进每次独立成历史（不与拖动手势合并）', () => {
    const { kernel } = setup();
    const slider = screen.getByTestId('studio-volume-slider');

    fireEvent.click(rows()[0] as HTMLElement);
    fireEvent.change(slider, { target: { value: '40' } });
    fireEvent.change(slider, { target: { value: '45' } });

    // 选曲 1 条 + 两次键盘步进 2 条。
    expect(kernel.getHistoryDepth().past).toBe(3);
    act(() => kernel.undo());
    expect(getLegacyMusicSelection(kernel.getDocument()).volume).toBe(40);
  });

  it('音量越界/非整数被归一到 0–100 整数（工厂拒绝非法值不入栈）', () => {
    const { kernel } = setup();
    const slider = screen.getByTestId('studio-volume-slider');

    fireEvent.click(rows()[0] as HTMLElement);
    fireEvent.pointerDown(slider, { pointerId: 2 });
    fireEvent.change(slider, { target: { value: '130' } });
    fireEvent.pointerUp(slider, { pointerId: 2 });
    expect(getLegacyMusicSelection(kernel.getDocument()).volume).toBe(100);
  });
});

describe('AudioPanel 离开即停（TC-AUD-006）与降级（TC-AUD-005）', () => {
  it('卸载（离开编辑器/切工程重挂载）调用 audio.stop()', () => {
    const fake = createFakeAudio();
    const { unmount } = setup({ audio: fake.port });
    expect(fake.stop).not.toHaveBeenCalled();
    unmount();
    expect(fake.stop).toHaveBeenCalledTimes(1);
  });

  it('active 切为 false（切到其他 Tab 且宿主保活）立即 stop；切回不额外 stop', () => {
    const fake = createFakeAudio();
    const { kernel, rerender } = setup({ audio: fake.port, active: true });
    expect(fake.stop).not.toHaveBeenCalled();

    rerender(
      <ToastProvider>
        <AudioPanel
          kernel={kernel}
          audio={fake.port}
          tracks={FIXTURE_TRACKS}
          active={false}
        />
      </ToastProvider>,
    );
    expect(fake.stop).toHaveBeenCalledTimes(1);
  });

  it('audio=null（组合根未接线/无 AudioContext 降级）点试听出冻结 Toast，不抛异常', () => {
    setup({ audio: null });
    fireEvent.click(previewButtonOf(rows()[0] as HTMLElement));

    const toast = screen.getByTestId('studio-toast-item');
    expect(toast).toHaveTextContent(AUDIO_UNAVAILABLE_TOAST);
  });
});
