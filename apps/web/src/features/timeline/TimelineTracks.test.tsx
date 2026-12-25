import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { Clip, ClipId, Project } from '@hrvs/core';

import { ClipLayer } from './ClipLayer';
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
    music: { musicId: null, volume: 35 },
    caption: { text: '', styleId: null },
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
        music: { musicId: 'music-brand-prelude', volume: 35 },
        caption: { text: '夏季大促', styleId: 'fx-neon-trend' },
      },
    );
    render(<TimelineView doc={doc} zoom={1} labels={LABELS} />);

    const summaries = screen.getAllByTestId('studio-track-summary');
    expect(summaries).toHaveLength(2);
    const music = summaries.find((node) => node.dataset.trackKind === 'music');
    const caption = summaries.find(
      (node) => node.dataset.trackKind === 'caption',
    );
    expect(music).toHaveTextContent('♫ 品牌序章 · 35%');
    expect(music).toHaveAttribute('data-music-id', 'music-brand-prelude');
    expect(music?.style.width).toBe('672px'); // total 12000ms × 0.056
    expect(screen.getByTestId('studio-music-track')).toHaveAttribute(
      'data-music-id',
      'music-brand-prelude',
    );

    expect(caption).toHaveTextContent('夏季大促 · 霓虹潮流');
    expect(caption?.style.width).toBe('672px');
  });

  it('TL-17：无 labels 注入时恒等显示 id，不崩；空字幕即使有 styleId 仍显空按钮', () => {
    const doc = makeDoc([], {
      music: {
        musicId: 'music-unknown-x' as Project['music']['musicId'],
        volume: 35,
      },
      caption: { text: '   ', styleId: 'fx-neon-trend' },
    });
    render(<TimelineView doc={doc} zoom={1} />);
    expect(screen.getByTestId('studio-track-summary')).toHaveTextContent(
      '♫ music-unknown-x · 35%',
    );
    expect(screen.getByTestId('studio-open-caption')).toBeInTheDocument();
  });

  it('TL-07：播放头 data-time-ms 整数投影与 translateX 定位', () => {
    render(<TimelineView doc={makeDoc([])} zoom={1} playheadMs={1234} />);
    const playhead = screen.getByTestId('studio-playhead');
    expect(playhead).toHaveAttribute('data-time-ms', '1234');
    expect(playhead.style.transform).toBe('translateX(69.104px)');
  });
});
