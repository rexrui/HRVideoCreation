/**
 * M1.5-A2 ClipAudioSection + AudioBlockInspector 组件测试
 * （TC-M15-029/032/035/038；PRD §B4/§B6）。
 *
 * 覆盖：clipVolume/clipMuted 命令与手势合并粒度、AI 灰显、分离按钮可用态矩阵
 * （ready/unknown-duration/pending/failed/missing/已分离）、separateAudio
 * composite 一条历史与产物字段、音频块 Inspector 上下文只作用于块。
 * 真实 createEditorKernel + 真实命令工厂；不渲染 <video>。
 */
import { act, fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { createEditorKernel } from '@hrvs/core';
import type {
  AudioBlock,
  Clip,
  ClipId,
  KernelInstance,
  MediaId,
  MediaRef,
  ProbeState,
  Project,
  ProjectId,
} from '@hrvs/core';

import { ToastProvider } from '../../components/ui';
import { BlockSelectionProvider } from '../timeline/BlockSelectionContext';
import { BlockSelectionStore } from '../timeline/blockSelection';
import { ClipInspector } from './ClipInspector';

const PROJECT_ID = 'proj_bbbbbbbb-0000-4000-8000-000000000001' as ProjectId;
const M1 = 'media_22222222-2222-4222-8222-222222222222' as MediaId;
const C1 = 'clip_bbbbbbbb-0001-4000-8000-000000000001' as ClipId;
const A1 = 'blk_bbbbbbbb-0001-4000-8000-000000000001' as AudioBlock['id'];

function clip(overrides: Partial<Clip> = {}): Clip {
  return {
    id: C1,
    kind: 'video',
    name: 'A.mp4',
    trim: { sourceStartMs: 0, sourceEndMs: 5000 },
    mediaId: M1,
    aiPrompt: null,
    trimState: 'confirmed',
    trimAdjustedByProbe: false,
    clipVolume: 100,
    clipMuted: false,
    ...overrides,
  };
}

function audioBlock(overrides: Partial<AudioBlock> = {}): AudioBlock {
  return {
    id: A1,
    kind: 'audio',
    mediaId: M1,
    linkedClipId: C1,
    sourceStartMs: 0,
    sourceEndMs: 5000,
    startMs: 0,
    durationMs: 5000,
    volume: 100,
    muted: false,
    ...overrides,
  };
}

function makeDoc(
  clips: readonly Clip[],
  audioBlocks: readonly AudioBlock[] = [],
): Project {
  return {
    id: PROJECT_ID,
    name: 'A2 测试工程',
    clips: [...clips],
    musicBlocks: [],
    audioBlocks: [...audioBlocks],
    captionBlocks: [],
  };
}

function asset(state: ProbeState): MediaRef {
  return {
    mediaId: M1,
    name: 'A.mp4',
    mime: 'video/mp4',
    size: 100,
    ext: 'mp4',
    probeState: state,
    durationMs: state === 'ready' ? 5000 : null,
    width: null,
    height: null,
    createdAt: 1,
  };
}

interface RenderOptions {
  readonly kernel: KernelInstance;
  readonly store?: BlockSelectionStore;
  readonly missingMediaIds?: ReadonlySet<MediaId>;
}

function renderInspector({ kernel, store, missingMediaIds }: RenderOptions) {
  const ui = (
    <ToastProvider>
      <BlockSelectionProvider {...(store === undefined ? {} : { store })}>
        <ClipInspector kernel={kernel} missingMediaIds={missingMediaIds} />
      </BlockSelectionProvider>
    </ToastProvider>
  );
  return render(ui);
}

function kernelWith(
  doc: Project,
  probeState: ProbeState | null = 'ready',
): KernelInstance {
  const kernel = createEditorKernel({
    doc,
    session: { selectedClipId: C1 },
  });
  if (probeState !== null) {
    kernel.dispatchTransient({
      type: 'descriptor-updated',
      media: asset(probeState),
    });
  }
  return kernel;
}

function volumeSlider(): HTMLInputElement {
  return screen.getByTestId('studio-clip-volume-slider') as HTMLInputElement;
}
function mutedCheckbox(): HTMLInputElement {
  return screen.getByTestId('studio-clip-muted-checkbox') as HTMLInputElement;
}
function detachButton(): HTMLButtonElement {
  return screen.getByTestId('studio-detach-audio-button') as HTMLButtonElement;
}

describe('ClipInspector 原声音量/静音（TC-M15-029；FR-M15-04①）', () => {
  it('默认 clipVolume=100：滑杆 role=slider 带 aria-valuenow/data-value，数值 100，静音未勾', () => {
    const kernel = kernelWith(makeDoc([clip()]));
    renderInspector({ kernel });

    const slider = volumeSlider();
    // 原生 input[type=range] 的隐式 ARIA role=slider（Playwright getByRole 可见）。
    expect(slider.type).toBe('range');
    expect(screen.getByRole('slider', { name: '原声音量' })).toBe(slider);
    expect(slider).toHaveValue('100');
    expect(slider.getAttribute('aria-valuenow')).toBe('100');
    expect(slider.getAttribute('data-value')).toBe('100');
    expect(screen.getByText('100')).toBeInTheDocument();
    expect(mutedCheckbox()).not.toBeChecked();
  });

  it('一次拖动手势 100→40→30 合并为 1 条 clipvol 历史，undo 回 100', () => {
    const kernel = kernelWith(makeDoc([clip()]));
    renderInspector({ kernel });

    fireEvent.pointerDown(volumeSlider(), { pointerId: 1 });
    fireEvent.change(volumeSlider(), { target: { value: '40' } });
    fireEvent.change(volumeSlider(), { target: { value: '30' } });
    fireEvent.pointerUp(volumeSlider(), { pointerId: 1 });

    expect(kernel.getDocument().clips[0]?.clipVolume).toBe(30);
    expect(kernel.getHistoryDepth().past).toBe(1);
    act(() => kernel.undo());
    expect(kernel.getDocument().clips[0]?.clipVolume).toBe(100);
  });

  it('无手势的键盘步进每次独立一条历史；勾选静音一条 setClipMuted', () => {
    const kernel = kernelWith(makeDoc([clip()]));
    renderInspector({ kernel });

    fireEvent.change(volumeSlider(), { target: { value: '40' } });
    fireEvent.change(volumeSlider(), { target: { value: '45' } });
    expect(kernel.getHistoryDepth().past).toBe(2);

    fireEvent.click(mutedCheckbox());
    expect(kernel.getDocument().clips[0]?.clipMuted).toBe(true);
    expect(kernel.getHistoryDepth().past).toBe(3);
    act(() => kernel.undo());
    expect(kernel.getDocument().clips[0]?.clipMuted).toBe(false);
  });
});

describe('ClipInspector 分离按钮可用态矩阵（TC-M15-038；PRD §B6.1）', () => {
  it('AI 占位片段：音量区灰显，滑杆/勾选/分离全部禁用且 title 说明', () => {
    const ai = clip({
      kind: 'ai-placeholder',
      mediaId: null,
      aiPrompt: '展示商品',
    });
    const kernel = kernelWith(makeDoc([ai]), null);
    renderInspector({ kernel });

    expect(screen.getByTestId('studio-clip-audio-section')).toHaveAttribute(
      'data-disabled',
      'true',
    );
    expect(volumeSlider()).toBeDisabled();
    expect(mutedCheckbox()).toBeDisabled();
    expect(detachButton()).toBeDisabled();
    expect(detachButton().title).toBe('AI 示例片段无音频');
  });

  it('missing：无媒体描述符 → 禁用 + 「素材缺失，不能分离」', () => {
    const kernel = kernelWith(makeDoc([clip()]), null);
    renderInspector({ kernel });
    expect(detachButton()).toBeDisabled();
    expect(detachButton().title).toBe('素材缺失，不能分离');
  });

  it('missingMediaIds 集合命中：即使描述符 ready 也按缺失禁用', () => {
    const kernel = kernelWith(makeDoc([clip()]), 'ready');
    renderInspector({
      kernel,
      missingMediaIds: new Set<MediaId>([M1]),
    });
    expect(detachButton()).toBeDisabled();
    expect(detachButton().title).toBe('素材缺失，不能分离');
  });

  it('failed：禁用 + 「素材无法解码，不能分离」', () => {
    const kernel = kernelWith(makeDoc([clip()]), 'failed');
    renderInspector({ kernel });
    expect(detachButton()).toBeDisabled();
    expect(detachButton().title).toBe('素材无法解码，不能分离');
  });

  it('pending：置忙（aria-busy）禁用 + 解析中文案', () => {
    const kernel = kernelWith(makeDoc([clip()]), 'pending');
    renderInspector({ kernel });
    expect(detachButton()).toBeDisabled();
    expect(detachButton()).toHaveAttribute('aria-busy', 'true');
    expect(detachButton().title).toBe('素材解析中，请稍候');
  });

  it('unknown-duration：可用（无音轨素材不拦截）', () => {
    const kernel = kernelWith(makeDoc([clip()]), 'unknown-duration');
    renderInspector({ kernel });
    expect(detachButton()).toBeEnabled();
  });

  it('ready 点击分离：composite 一条历史，产物字段正确、片段静音、按钮转已分离', () => {
    const kernel = kernelWith(
      makeDoc([clip({ trim: { sourceStartMs: 1000, sourceEndMs: 4000 } })]),
      'ready',
    );
    renderInspector({ kernel });

    expect(kernel.getHistoryDepth().past).toBe(0);
    fireEvent.click(detachButton());

    const doc = kernel.getDocument();
    expect(kernel.getHistoryDepth().past).toBe(1); // composite 一条
    expect(doc.audioBlocks).toHaveLength(1);
    const block = doc.audioBlocks[0]!;
    expect(block).toMatchObject({
      kind: 'audio',
      mediaId: M1,
      linkedClipId: C1,
      sourceStartMs: 1000,
      sourceEndMs: 4000,
      startMs: 0, // C1 是首片段，全局起点 0
      durationMs: 3000,
      volume: 100,
      muted: false,
    });
    expect(doc.clips[0]?.clipMuted).toBe(true);

    // 标记 + 按钮禁用态。
    const badges = screen.getAllByTestId('studio-clip-detached-badge');
    expect(badges.length).toBeGreaterThan(0);
    expect(detachButton()).toBeDisabled();
    expect(detachButton().title).toBe('已分离（见音频轨）');

    // undo 原子回滚：块消失、片段恢复非静音、历史清空。
    act(() => kernel.undo());
    const restored = kernel.getDocument();
    expect(restored.audioBlocks).toHaveLength(0);
    expect(restored.clips[0]?.clipMuted).toBe(false);
  });

  it('已存在 linked 块：禁用「已分离（见音频轨）」+ 角标', () => {
    const kernel = kernelWith(makeDoc([clip()], [audioBlock()]), 'ready');
    renderInspector({ kernel });
    expect(detachButton()).toBeDisabled();
    expect(detachButton().title).toBe('已分离（见音频轨）');
    expect(
      screen.getAllByTestId('studio-clip-detached-badge').length,
    ).toBeGreaterThan(0);
  });
});

describe('AudioBlockInspector 音频块上下文（TC-M15-032；FR-M15-04③）', () => {
  it('选中音频块：标题「音频块音量」、默认 100；滑杆/静音只作用于块，不改 clipVolume', () => {
    const kernel = kernelWith(
      makeDoc([clip({ clipVolume: 77 })], [audioBlock({ volume: 100 })]),
      'ready',
    );
    const store = new BlockSelectionStore();
    store.select({ kind: 'audio', id: A1 });
    renderInspector({ kernel, store });

    expect(
      screen.getByTestId('studio-audio-inspector-title'),
    ).toHaveTextContent('音频块音量');
    const slider = screen.getByTestId(
      'studio-audio-block-volume-slider',
    ) as HTMLInputElement;
    expect(slider).toHaveValue('100');
    const checkbox = screen.getByTestId(
      'studio-audio-block-muted-checkbox',
    ) as HTMLInputElement;
    expect(checkbox).not.toBeChecked();

    fireEvent.pointerDown(slider, { pointerId: 9 });
    fireEvent.change(slider, { target: { value: '42' } });
    fireEvent.pointerUp(slider, { pointerId: 9 });
    expect(kernel.getDocument().audioBlocks[0]?.volume).toBe(42);
    expect(kernel.getHistoryDepth().past).toBe(1);

    fireEvent.click(checkbox);
    expect(kernel.getDocument().audioBlocks[0]?.muted).toBe(true);
    // 来源片段音量/静音不被波及。
    expect(kernel.getDocument().clips[0]?.clipVolume).toBe(77);
    expect(kernel.getDocument().clips[0]?.clipMuted).toBe(false);
  });
});
