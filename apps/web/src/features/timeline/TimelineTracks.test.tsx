import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { Clip, ClipId, MediaId, Project } from '@hrvs/core';

import { CLIP_MISSING_HINT_TEXT, ClipLayer } from './ClipLayer';
import { TimelineView } from './Timeline';
import { createTimelineLabels } from './labels';
import type { TimelineLabelDictionary } from './labels';

const C1 = 'clip_aaaaaaaa-0001-4000-8000-000000000001' as ClipId;
const C2 = 'clip_bbbbbbbb-0002-4000-8000-000000000002' as ClipId;
const PID = 'proj_aaaaaaaa-0000-4000-8000-000000000001' as Project['id'];

function makeClip(id: ClipId, overrides: Partial<Clip> = {}): Clip {
  return {
    id,
    kind: 'video',
    name: `${id.slice(5, 9)}.mp4`,
    trim: { sourceStartMs: 0, sourceEndMs: 4000 },
    mediaId: `media_${id.slice(5)}` as Clip['mediaId'],
    aiPrompt: null,
    trimState: 'confirmed',
    trimAdjustedByProbe: false,
    clipVolume: 100,
    clipMuted: false,
    ...overrides,
  };
}

function makeDoc(
  clips: readonly Clip[],
  patch: Partial<Project> = {},
): Project {
  return {
    id: PID,
    name: '测试工程',
    clips,
    musicBlocks: [],
    audioBlocks: [],
    captionBlocks: [],
    ...patch,
  };
}

const LABELS: TimelineLabelDictionary = createTimelineLabels({
  musicTracks: [{ id: 'music-brand-prelude', label: '品牌序章' }],
  fxStyles: [{ id: 'fx-neon-trend', label: '霓虹潮流' }],
});

function clipElements(): HTMLElement[] {
  return screen
    .getAllByTestId('studio-clip')
    .filter((node) => node.hasAttribute('data-clip-id'));
}

describe('TimelineView PR-B：片段块/三轨/播放头（DEV2-01）', () => {
  afterEach(() => {
    cleanup();
  });

  it('TL-09/10：片段块身份/状态/毫秒属性、按时长定宽与文案，选择态用 clipId', () => {
    const doc = makeDoc([
      makeClip(C1, {
        name: 'demo-a.mp4',
        trim: { sourceStartMs: 1000, sourceEndMs: 5000 },
        trimState: 'adjusted',
        trimAdjustedByProbe: true,
      }),
      makeClip(C2, {
        name: 'demo-b.mp4',
        trim: { sourceStartMs: 0, sourceEndMs: 8000 },
      }),
    ]);
    const onSelectClip = vi.fn();
    render(
      <TimelineView
        doc={doc}
        zoom={1}
        selectedClipId={C2}
        onSelectClip={onSelectClip}
      />,
    );

    const clips = clipElements();
    expect(clips).toHaveLength(2);
    const [first, second] = clips as [HTMLElement, HTMLElement];

    expect(first.dataset.clipId).toBe(C1);
    expect(first.dataset.kind).toBe('video');
    expect(first.dataset.selected).toBe('false');
    expect(first.getAttribute('aria-pressed')).toBe('false');
    expect(first.dataset.startMs).toBe('1000');
    expect(first.dataset.endMs).toBe('5000');
    expect(first.dataset.trimState).toBe('adjusted');
    expect(first.dataset.trimAdjusted).toBe('true');
    // 时长 4000ms × 0.056 = 224px。
    expect(first.style.width).toBe('224px');
    expect(first.style.left).toBe('0px');
    expect(
      first.querySelector('[data-testid="studio-clip-name"]')?.textContent,
    ).toBe('demo-a.mp4');
    expect(
      first.querySelector('[data-testid="studio-clip-duration"]')?.textContent,
    ).toBe('4.0s');

    expect(second.dataset.clipId).toBe(C2);
    expect(second.dataset.selected).toBe('true');
    expect(second.getAttribute('aria-pressed')).toBe('true');
    // C2 offset = C1 时长 4000ms → left 224px；宽 8000ms → 448px。
    expect(second.style.left).toBe('224px');
    expect(second.style.width).toBe('448px');
    expect(
      second.querySelector('[data-testid="studio-clip-duration"]')?.textContent,
    ).toBe('8.0s');

    fireEvent.click(first);
    expect(onSelectClip).toHaveBeenCalledTimes(1);
    expect(onSelectClip).toHaveBeenCalledWith(C1);
  });

  it('TL-09：AI 占位片段显示 trim 后 aiPrompt，空 prompt 回退「AI生成示例」', () => {
    const ai = makeClip(C1, {
      kind: 'ai-placeholder',
      mediaId: null,
      aiPrompt: '  夏日大促开场  ',
    });
    const { rerender } = render(<TimelineView doc={makeDoc([ai])} zoom={1} />);
    expect(
      document.querySelector('[data-testid="studio-clip-name"]')?.textContent,
    ).toBe('夏日大促开场');
    expect(
      (
        document.querySelector(
          '[data-testid="studio-clip"]',
        ) as HTMLElement | null
      )?.dataset.kind,
    ).toBe('ai-placeholder');

    const fallback = makeClip(C2, {
      kind: 'ai-placeholder',
      mediaId: null,
      aiPrompt: '   ',
    });
    rerender(<TimelineView doc={makeDoc([fallback])} zoom={1} />);
    expect(
      document.querySelector('[data-testid="studio-clip-name"]')?.textContent,
    ).toBe('AI生成示例');
  });

  it('TL-09：data-probe-state 来自只读探测投影；最小宽度 2px 兜底', () => {
    const shortClip = makeClip(C1, {
      trim: { sourceStartMs: 0, sourceEndMs: 1 },
    });
    const probeStates = new Map([[C1, 'ready' as const]]);
    render(
      <TimelineView
        doc={makeDoc([shortClip])}
        zoom={1}
        probeStates={probeStates}
      />,
    );
    const clip = document.querySelector('[data-testid="studio-clip"]');
    expect(clip?.getAttribute('data-probe-state')).toBe('ready');
    expect((clip as HTMLElement).style.width).toBe('2px');
  });

  it('ADR-0004 §2.4：ClipLayer 按 selectVisibleClips 窗口挂载（相交 + overscan 2）', () => {
    const clips = Array.from({ length: 40 }, (_, index) =>
      makeClip(
        `clip_cccccccc-0000-4000-8000-${String(index).padStart(12, '0')}` as ClipId,
      ),
    );
    render(
      <ClipLayer
        doc={makeDoc(clips)}
        zoom={1}
        scrollLeftMs={0}
        viewportWidthMs={10_000}
        selectedClipId={null}
      />,
    );
    const mounted = clipElements();
    // 视口相交 0..2，两侧 overscan 2 → 挂载 0..4 共 5 个；视口外不建 DOM。
    expect(mounted).toHaveLength(5);
    expect(mounted[0]?.dataset.clipId).toBe(clips[0]?.id);
    expect(mounted[4]?.dataset.clipId).toBe(clips[4]?.id);
  });

  it('TL-08/12/14/16：空态三按钮文案、testid、data-studio-open 与跳转回调', () => {
    const onRequestImport = vi.fn();
    const onOpenTab = vi.fn();
    render(
      <TimelineView
        doc={makeDoc([])}
        zoom={1}
        onRequestImport={onRequestImport}
        onOpenTab={onOpenTab}
      />,
    );

    expect(screen.queryAllByTestId('studio-clip')).toHaveLength(0);
    const drop = screen.getByTestId('studio-drop-hint');
    expect(drop).toHaveTextContent('将视频素材拖拽到这里，开启剪辑');
    fireEvent.click(drop);
    expect(onRequestImport).toHaveBeenCalledTimes(1);

    const musicEmpty = screen.getByTestId('studio-open-music');
    expect(musicEmpty).toHaveTextContent('＋ 添加配乐');
    expect(musicEmpty).toHaveAttribute('data-studio-open', 'music');
    fireEvent.click(musicEmpty);
    expect(onOpenTab).toHaveBeenCalledWith('music');

    const captionEmpty = screen.getByTestId('studio-open-caption');
    expect(captionEmpty).toHaveTextContent('＋ 添加动态字幕');
    expect(captionEmpty).toHaveAttribute('data-studio-open', 'caption');
    fireEvent.click(captionEmpty);
    expect(onOpenTab).toHaveBeenCalledWith('caption');
  });

  it('TL-08：videoDropActive 时视频轨挂 data-drop-active="true"', () => {
    render(<TimelineView doc={makeDoc([])} zoom={1} videoDropActive />);
    expect(screen.getByTestId('studio-video-track')).toHaveAttribute(
      'data-drop-active',
      'true',
    );
  });

  it('TL-17：配乐/字幕摘要文案、data-track-kind、枚举 label 解析与总时长定宽', () => {
    const doc = makeDoc(
      [
        makeClip(C1, { trim: { sourceStartMs: 0, sourceEndMs: 4000 } }),
        makeClip(C2, { trim: { sourceStartMs: 0, sourceEndMs: 8000 } }),
      ],
      {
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
        captionBlocks: [
          {
            id: 'blk_aaaaaaaa-0002-4000-8000-000000000002',
            kind: 'caption',
            text: '夏季大促',
            styleId: 'fx-neon-trend' as never,
            startMs: 0,
            durationMs: 12_000,
            posX: 0.5,
            posY: 0.78,
          },
        ],
      },
    );
    render(<TimelineView doc={doc} zoom={1} labels={LABELS} />);

    // M1.5-A1：真实块节点（studio-block/studio-block-summary）。
    const music = screen
      .getAllByTestId('studio-block')
      .find((node) => node.dataset.blockKind === 'music') as HTMLElement;
    const caption = screen
      .getAllByTestId('studio-block')
      .find((node) => node.dataset.blockKind === 'caption') as HTMLElement;
    expect(within(music).getByTestId('studio-block-summary')).toHaveTextContent(
      '♫ 品牌序章 · 35%',
    );
    expect(music).toHaveAttribute('data-music-id', 'music-brand-prelude');
    expect(music.style.width).toBe('672px'); // 12000ms × 0.056
    expect(music).toHaveAttribute('data-block-kind', 'music');
    expect(screen.getByTestId('studio-music-track')).toHaveAttribute(
      'data-track-kind',
      'music',
    );

    expect(
      within(caption).getByTestId('studio-block-summary'),
    ).toHaveTextContent('夏季大促');
    expect(caption.style.width).toBe('672px');
    // 四轨 testid 齐备。
    expect(screen.getByTestId('studio-audio-track')).toHaveAttribute(
      'data-track-kind',
      'audio',
    );
  });

  it('TL-17：无 labels 注入时恒等显示 id；空字幕块显占位文案而非空态按钮', () => {
    const doc = makeDoc([makeClip(C1)], {
      musicBlocks: [
        {
          id: 'blk_aaaaaaaa-0001-4000-8000-000000000001',
          kind: 'music',
          musicId: 'music-unknown-x' as never,
          startMs: 0,
          durationMs: 4000,
          volume: 35,
        },
      ],
      captionBlocks: [
        {
          id: 'blk_aaaaaaaa-0002-4000-8000-000000000002',
          kind: 'caption',
          text: '   ',
          styleId: 'fx-neon-trend' as never,
          startMs: 0,
          durationMs: 4000,
          posX: 0.5,
          posY: 0.78,
        },
      ],
    });
    render(<TimelineView doc={doc} zoom={1} />);
    const music = screen
      .getAllByTestId('studio-block')
      .find((node) => node.dataset.blockKind === 'music') as HTMLElement;
    expect(within(music).getByTestId('studio-block-summary')).toHaveTextContent(
      '♫ music-unknown-x · 35%',
    );
    // 空字幕块存在 → 轨内是块层（占位文案），不再是空态按钮。
    const caption = screen
      .getAllByTestId('studio-block')
      .find((node) => node.dataset.blockKind === 'caption') as HTMLElement;
    expect(
      within(caption).getByTestId('studio-block-summary'),
    ).toHaveTextContent('双击编辑字幕');
    expect(screen.queryByTestId('studio-open-caption')).toBeNull();
    // 音频轨空态：无按钮的提示文案。
    expect(screen.getByTestId('studio-audio-track')).toHaveTextContent(
      '分离的音频将显示在这里',
    );
  });

  it('TL-07：播放头 data-time-ms 整数投影与 translateX 定位', () => {
    render(<TimelineView doc={makeDoc([])} zoom={1} playheadMs={1234} />);
    const playhead = screen.getByTestId('studio-playhead');
    expect(playhead).toHaveAttribute('data-time-ms', '1234');
    expect(playhead.style.transform).toBe('translateX(69.104px)');
  });
});

describe('TL-11/P1-missing：缺失素材黄标态（Q1-03 v1.1 增补）', () => {
  afterEach(() => {
    cleanup();
  });

  const LOST_MEDIA = 'media_lost_tl_1' as MediaId;

  function clipNode(id: ClipId): HTMLElement {
    const node = document.querySelector(
      `[data-testid="studio-clip"][data-clip-id="${id}"]`,
    );
    if (!(node instanceof HTMLElement)) {
      throw new Error(`missing clip node ${id}`);
    }
    return node;
  }

  it('命中 missingMediaIds：clip 根 missing 属性 + studio-clip-missing/S1 黄标，块内不嵌套按钮', () => {
    const doc = makeDoc([makeClip(C1, { mediaId: LOST_MEDIA }), makeClip(C2)]);
    render(
      <TimelineView
        doc={doc}
        zoom={1}
        missingMediaIds={new Set<MediaId>([LOST_MEDIA])}
      />,
    );

    const lost = clipNode(C1);
    expect(lost).toHaveAttribute('data-asset-state', 'missing');
    expect(lost).toHaveAttribute('data-media-id', LOST_MEDIA);
    const marker = within(lost).getByTestId('studio-clip-missing');
    expect(marker).toBeInTheDocument();
    expect(marker).toHaveAttribute('title', CLIP_MISSING_HINT_TEXT);
    expect(
      within(marker).getByTestId('studio-clip-missing-hint'),
    ).toHaveTextContent(CLIP_MISSING_HINT_TEXT);
    // Q1-03 v1.1 §2.1 嵌套禁令：studio-clip 根本身是 button，黄标块不得含 button。
    expect(marker.querySelector('button')).toBeNull();
    // 正交三态：缺失黄标 ≠ trimAdjustedByProbe 的 adjusted 态。
    expect(lost).toHaveAttribute('data-trim-adjusted', 'false');

    const healthy = clipNode(C2);
    expect(healthy).toHaveAttribute('data-asset-state', 'present');
    expect(within(healthy).queryByTestId('studio-clip-missing')).toBeNull();
  });

  it('missing→恢复：集合移除后黄标/missing 属性消失，时长节点仍在', () => {
    const doc = makeDoc([makeClip(C1, { mediaId: LOST_MEDIA })]);
    const { rerender } = render(
      <TimelineView
        doc={doc}
        zoom={1}
        missingMediaIds={new Set<MediaId>([LOST_MEDIA])}
      />,
    );
    expect(clipNode(C1)).toHaveAttribute('data-asset-state', 'missing');

    rerender(
      <TimelineView doc={doc} zoom={1} missingMediaIds={new Set<MediaId>()} />,
    );
    const recovered = clipNode(C1);
    expect(recovered).toHaveAttribute('data-asset-state', 'present');
    expect(within(recovered).queryByTestId('studio-clip-missing')).toBeNull();
    expect(
      within(recovered).getByTestId('studio-clip-duration'),
    ).toBeInTheDocument();
  });
});
