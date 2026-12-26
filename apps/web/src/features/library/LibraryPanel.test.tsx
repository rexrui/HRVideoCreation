/**
 * DEV4-02 LibraryPanel/LibraryView 组件测试（Q1-03 §2.3 LIB-01～16；
 * FR-03/FR-04；TC-IMP-001/002/003/009/010/011/012）。
 *
 * - 真实 createEditorKernel + 真实 core 命令；探测/URL 为确定性 fake
 *   （生产由 DEV5-04 注入 @hrvs/media ProbeMediaDriver/ObjectUrlRegistry）；
 * - 拖放用合成 DataTransfer + 原生 DragEvent（Q1-03 §1.2 允许的测试输入），
 *   覆盖 OS 文件 / application/x-studio-material / x-studio-clip 三类互斥；
 * - 不依赖 bootstrap，不渲染真实媒体解码。
 */
import {
  act,
  createEvent,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { createEditorKernel } from '@hrvs/core';
import type {
  Clip,
  ClipId,
  KernelInstance,
  MediaId,
  MediaProbeDriver,
  ProbeResult,
  ProbeState,
  Project,
  SessionState,
} from '@hrvs/core';

import { ToastProvider } from '../../components/ui';
import { MATERIAL_MISSING_TEXT } from './LibraryCard';
import { LibraryPanel } from './LibraryPanel';
import {
  STUDIO_CLIP_MIME,
  STUDIO_MATERIAL_MIME,
  useNativeDropTarget,
} from './dropPayload';
import type { StudioDropPayload } from './dropPayload';
import type { LibraryServices, LibraryUrlRegistry } from './libraryController';

const UUID_HEAD = '00000000-0000-4000-8000-';
function sequentialIds(start = 0): LibraryServices['ids'] {
  let n = start;
  return { next: () => `${UUID_HEAD}${String(++n).padStart(12, '0')}` };
}

class FakeUrlRegistry implements LibraryUrlRegistry {
  readonly active = new Map<MediaId, string>();
  retain(mediaId: MediaId, blob?: Blob): string {
    const existing = this.active.get(mediaId);
    if (existing) return existing;
    if (!blob) throw new TypeError('need blob');
    const url = `blob:fake/${mediaId}`;
    this.active.set(mediaId, url);
    return url;
  }
  release(mediaId: MediaId): void {
    this.active.delete(mediaId);
  }
  getUrl(mediaId: MediaId): string | undefined {
    return this.active.get(mediaId);
  }
}

const READY_8000: ProbeResult = {
  outcome: 'ready',
  durationMs: 8000,
  width: 1280,
  height: 720,
};

class ImmediateProbe implements MediaProbeDriver {
  constructor(private readonly result: ProbeResult = READY_8000) {}
  async probe(): Promise<ProbeResult> {
    return this.result;
  }
}

function mp4(name: string, type = 'video/mp4'): File {
  return new File([`bytes:${name}`], name, {
    type,
    lastModified: 1700000000000,
  });
}

function fakeDataTransfer(init: {
  types?: string[];
  data?: Record<string, string>;
  files?: File[];
}): DataTransfer {
  const store = new Map(Object.entries(init.data ?? {}));
  const dt = {
    types: init.types ?? (init.files && init.files.length > 0 ? ['Files'] : []),
    files: init.files ?? [],
    getData: (type: string) => store.get(type) ?? '',
    setData: (type: string, value: string) => {
      store.set(type, value);
    },
    effectAllowed: '',
    dropEffect: '',
  };
  return dt as unknown as DataTransfer;
}

function dispatchDrag(
  kind: 'drop' | 'dragEnter' | 'dragOver' | 'dragLeave' | 'dragStart',
  element: Element,
  dataTransfer: DataTransfer,
): void {
  const factory = createEvent[kind] as (target: Element) => Event;
  const event = factory(element);
  Object.defineProperty(event, 'dataTransfer', {
    value: dataTransfer,
    configurable: true,
  });
  fireEvent(element, event);
}

function makeDoc(clips: readonly Clip[]): Project {
  return {
    id: 'proj_aaaaaaaa-0000-4000-8000-000000000001',
    name: 'Library 测试工程',
    clips,
    musicBlocks: [],
    audioBlocks: [],
    captionBlocks: [],
  };
}

function makeClip(mediaId: MediaId, index: number): Clip {
  return {
    id: `clip_card_${index}` as ClipId,
    kind: 'video',
    name: `${mediaId}.mp4`,
    trim: { sourceStartMs: 0, sourceEndMs: 5000 },
    mediaId,
    aiPrompt: null,
    trimState: 'untrimmed',
    trimAdjustedByProbe: false,
    clipVolume: 100,
    clipMuted: false,
  };
}

interface RenderOptions {
  readonly kernel?: KernelInstance;
  readonly services?: LibraryServices;
  readonly urls?: LibraryUrlRegistry;
  readonly activeTab?: string | null;
  readonly onRequestImport?: () => void;
  readonly missingMediaIds?: ReadonlySet<MediaId>;
}

function renderLibrary(options: RenderOptions = {}) {
  const kernel = options.kernel ?? createEditorKernel();
  const urls = options.urls ?? new FakeUrlRegistry();
  const services: LibraryServices =
    options.services ??
    ({
      probe: new ImmediateProbe(),
      urls,
      ids: sequentialIds(),
      clock: { now: () => 1 },
    } satisfies LibraryServices);
  const onRequestImport = options.onRequestImport ?? vi.fn();
  const utils = render(
    <ToastProvider>
      <LibraryPanel
        kernel={kernel}
        services={services}
        activeTab={options.activeTab ?? null}
        onRequestImport={onRequestImport}
        {...(options.missingMediaIds !== undefined
          ? { missingMediaIds: options.missingMediaIds }
          : {})}
      />
    </ToastProvider>,
  );
  return { ...utils, kernel, urls, services, onRequestImport };
}

interface SeedCard {
  readonly mediaId: MediaId;
  readonly state: ProbeState;
  readonly durationMs?: number | null;
  readonly selected?: boolean;
  readonly name?: string;
}

function renderSeeded(cards: readonly SeedCard[], activeTab = 'materials') {
  const clips = cards.map((card, index) => makeClip(card.mediaId, index));
  const selectedIndex = cards.findIndex((c) => c.selected);
  const session: Partial<SessionState> = {
    selectedClipId:
      selectedIndex >= 0
        ? (clips[selectedIndex]?.id ?? null)
        : (clips[0]?.id ?? null),
  };
  const kernel = createEditorKernel({ doc: makeDoc(clips), session });
  const urls = new FakeUrlRegistry();
  for (const card of cards) {
    urls.retain(card.mediaId, new File(['x'], `${card.mediaId}.mp4`));
    act(() => {
      kernel.dispatchTransient({
        type: 'descriptor-updated',
        media: {
          mediaId: card.mediaId,
          name: card.name ?? `${card.state}-name.mp4`,
          mime: 'video/mp4',
          size: 10,
          ext: 'mp4',
          probeState: card.state,
          durationMs: card.state === 'ready' ? (card.durationMs ?? 8000) : null,
          width: null,
          height: null,
          createdAt: 1,
        },
      });
    });
  }
  const utils = renderLibrary({ kernel, activeTab, urls });
  return { ...utils, kernel, urls };
}

function cardByMedia(mediaId: string): HTMLElement {
  const card = document.querySelector<HTMLElement>(
    `[data-testid="studio-media-card"][data-media-id="${mediaId}"]`,
  );
  if (!card) throw new Error(`missing card ${mediaId}`);
  return card;
}

describe('LIB-01～07 面板骨架 / 空态 / 标题（FR-04-1，TC-IMP-009）', () => {
  it('空工程：section/title/import 按钮/grid/空池冻结文案齐备，无卡片', () => {
    renderLibrary();
    expect(screen.getByTestId('studio-library')).toBeInTheDocument();
    expect(screen.getByTestId('studio-library-title')).toHaveTextContent(
      '我的素材',
    );
    expect(screen.getByTestId('studio-material-view')).toBeInTheDocument();
    expect(screen.getByTestId('studio-material-grid')).toBeInTheDocument();
    const empty = screen.getByTestId('studio-library-empty');
    expect(empty).toHaveTextContent('导入视频后，可预览、剪辑或拼接素材');
    expect(screen.queryAllByTestId('studio-media-card')).toHaveLength(0);

    const button = screen.getByTestId('studio-import-button');
    expect(button).toHaveTextContent('导入');
    expect(button).toHaveTextContent('视频，支持拖动导入');
    expect(screen.getByTestId('studio-import-zone')).toBeInTheDocument();
  });

  it('LIB-03 标题随 activeTab 切换（六 Tab 冻结映射）', () => {
    const { rerender } = renderLibrary({ activeTab: 'materials' });
    const title = () => screen.getByTestId('studio-library-title');
    expect(title()).toHaveTextContent('我的素材');

    for (const [tab, text] of [
      ['join', '我的素材'],
      ['cut', '视频剪辑'],
      ['ai', 'AI视频素材生成'],
      ['music', '音频'],
      ['caption', '动态字幕'],
      ['materials', '我的素材'],
    ] as const) {
      rerender(
        <ToastProvider>
          <LibraryPanel
            kernel={createEditorKernel()}
            services={{
              probe: new ImmediateProbe(),
              urls: new FakeUrlRegistry(),
              ids: sequentialIds(),
            }}
            activeTab={tab}
          />
        </ToastProvider>,
      );
      expect(title()).toHaveTextContent(text);
      // 功能型 Tab 渲染 studio-panel-<id> 挂载点且不渲染素材网格
      if (tab === 'materials' || tab === 'join') {
        expect(screen.getByTestId('studio-material-view')).toBeInTheDocument();
      } else {
        expect(screen.getByTestId(`studio-panel-${tab}`)).toBeInTheDocument();
        expect(
          screen.queryByTestId('studio-material-grid'),
        ).not.toBeInTheDocument();
      }
    }
  });

  it('LIB-04 点击导入按钮调用 onRequestImport（打开 SHELL-15 全局 input）', () => {
    const onRequestImport = vi.fn();
    renderLibrary({ onRequestImport });
    fireEvent.click(screen.getByTestId('studio-import-button'));
    expect(onRequestImport).toHaveBeenCalledOnce();
  });
});

describe('LIB-08～15 卡片四态 / 缩略图 / 时长 / 名称（FR-04-2，TC-IMP-009）', () => {
  const CARDS: readonly SeedCard[] = [
    { mediaId: 'media_pending_1', state: 'pending' },
    {
      mediaId: 'media_ready_1',
      state: 'ready',
      durationMs: 8000,
      selected: true,
    },
    { mediaId: 'media_unknown_1', state: 'unknown-duration' },
    { mediaId: 'media_failed_1', state: 'failed' },
  ];

  it('四张卡：data-media-id + data-probe-state 四态 + data-selected 双值', () => {
    renderSeeded(CARDS);
    const cards = screen.getAllByTestId('studio-media-card');
    expect(cards).toHaveLength(4);
    for (const seed of CARDS) {
      const card = cardByMedia(seed.mediaId);
      expect(card).toHaveAttribute('data-probe-state', seed.state);
      expect(card).toHaveAttribute(
        'data-selected',
        seed.selected ? 'true' : 'false',
      );
      expect(card).toHaveAttribute(
        'aria-pressed',
        seed.selected ? 'true' : 'false',
      );
    }
  });

  it('pending：「读取中」标记且无伪造时长（LIB-13/LIB-10）', () => {
    renderSeeded(CARDS);
    const card = cardByMedia('media_pending_1');
    expect(
      within(card).getByTestId('studio-media-state-pending'),
    ).toHaveTextContent('读取中');
    expect(within(card).queryByTestId('studio-media-duration')).toBeNull();
    expect(within(card).queryByTestId('studio-media-state-unknown')).toBeNull();
    expect(within(card).queryByTestId('studio-media-state-failed')).toBeNull();
  });

  it('ready：LIB-10 MM:SS=00:08，无状态标记；缩略图 video 契约属性齐备', () => {
    renderSeeded(CARDS);
    const card = cardByMedia('media_ready_1');
    expect(within(card).getByTestId('studio-media-duration')).toHaveTextContent(
      '00:08',
    );
    expect(
      within(card).queryByTestId('studio-media-state-pending'),
    ).not.toBeInTheDocument();
    expect(
      within(card).queryByTestId('studio-media-state-failed'),
    ).not.toBeInTheDocument();

    const thumb = within(card).getByTestId('studio-media-thumb');
    const video = thumb.querySelector('video');
    expect(video).not.toBeNull();
    expect(video?.tagName).toBe('VIDEO');
    expect(video?.preload).toBe('metadata');
    expect(video?.muted).toBe(true);
    expect(video?.hasAttribute('playsinline')).toBe(true);
    expect(video?.getAttribute('src')).toContain('blob:fake/media_ready_1');
  });

  it('unknown-duration：「时长未知」标记、无时长节点（LIB-14/TC-IMP-005）', () => {
    renderSeeded(CARDS);
    const card = cardByMedia('media_unknown_1');
    expect(
      within(card).getByTestId('studio-media-state-unknown'),
    ).toHaveTextContent('时长未知');
    expect(within(card).queryByTestId('studio-media-duration')).toBeNull();
  });

  it('failed：红色「无法预览」标记、无时长节点（LIB-15/TC-IMP-006）', () => {
    renderSeeded(CARDS);
    const card = cardByMedia('media_failed_1');
    const marker = within(card).getByTestId('studio-media-state-failed');
    expect(marker).toHaveTextContent('无法预览');
    expect(within(card).queryByTestId('studio-media-duration')).toBeNull();
  });

  it('LIB-11 文件名节点文本与 title 完整名（超长省略由 CSS 负责）', () => {
    renderSeeded([
      {
        mediaId: 'media_long_1',
        state: 'ready',
        name: 'very-long-video-name-for-ellipsis-check.mp4',
      },
    ]);
    const name = within(cardByMedia('media_long_1')).getByTestId(
      'studio-media-name',
    );
    expect(name).toHaveTextContent(
      'very-long-video-name-for-ellipsis-check.mp4',
    );
    expect(name).toHaveAttribute(
      'title',
      'very-long-video-name-for-ellipsis-check.mp4',
    );
  });
});

describe('LIB-12/FR-04-4 卡片 + 按钮与点击选中（TC-IMP-003/010）', () => {
  it('点击 +：一条 addClips 追加同源片段，素材池仍 1 卡，新片段选中', () => {
    const { kernel } = renderSeeded([
      {
        mediaId: 'media_a_1',
        state: 'ready',
        durationMs: 8000,
        selected: true,
      },
    ]);
    expect(kernel.getDocument().clips).toHaveLength(1);

    const card = cardByMedia('media_a_1');
    fireEvent.click(within(card).getByTestId('studio-media-add-button'));

    const clips = kernel.getDocument().clips;
    expect(clips).toHaveLength(2);
    expect(clips.every((c) => c.mediaId === 'media_a_1')).toBe(true);
    expect(kernel.getSession().selectedClipId).toBe(clips[1]?.id);
    expect(kernel.getHistoryDepth().past).toBe(1);
    // 素材池派生去重：仍只有一张卡
    expect(screen.getAllByTestId('studio-media-card')).toHaveLength(1);

    // 连续再点一次：三片段共享 mediaId
    fireEvent.click(
      within(cardByMedia('media_a_1')).getByTestId('studio-media-add-button'),
    );
    expect(kernel.getDocument().clips).toHaveLength(3);
    expect(screen.getAllByTestId('studio-media-card')).toHaveLength(1);
    expect(kernel.getHistoryDepth().past).toBe(2);
  });

  it('点击卡片本体：选中时间轴第一条同源片段（TC-IMP-010）', () => {
    const mediaId = 'media_a_1' as MediaId;
    const clips: Clip[] = [
      makeClip(mediaId, 0),
      { ...makeClip(mediaId, 1), id: 'clip_card_1' as ClipId },
    ];
    const kernel = createEditorKernel({
      doc: makeDoc(clips),
      session: { selectedClipId: 'clip_card_1' as ClipId },
    });
    const urls = new FakeUrlRegistry();
    urls.retain(mediaId, mp4('a.mp4'));
    renderLibrary({ kernel, urls });

    const card = cardByMedia(mediaId);
    // 选中片段与卡片同源：卡片 data-selected=true（LIB-08），点击改选第一条片段
    expect(card).toHaveAttribute('data-selected', 'true');
    expect(kernel.getSession().selectedClipId).toBe('clip_card_1');
    fireEvent.click(card);
    expect(kernel.getSession().selectedClipId).toBe('clip_card_0');
  });

  it('LIB-16/Q1-03 v1.1：缺失容器 S1+studio-reimport-button，点击回调；恢复后消失', () => {
    const onReimport = vi.fn();
    renderSeeded([{ mediaId: 'media_missing_1', state: 'failed' }]);
    // 探测失败（红）不等于资产缺失（黄）：failed 卡不挂缺失容器/重导按钮。
    const failedCard = cardByMedia('media_missing_1');
    expect(failedCard).toHaveAttribute('data-asset-state', 'present');
    expect(
      within(failedCard).queryByTestId('studio-material-missing'),
    ).toBeNull();
    expect(
      within(failedCard).queryByTestId('studio-reimport-button'),
    ).toBeNull();

    const mediaId = 'media_lost_1' as MediaId;
    const kernel = createEditorKernel({
      doc: makeDoc([makeClip(mediaId, 0)]),
    });
    const urls = new FakeUrlRegistry();
    const view = render(
      <ToastProvider>
        <LibraryPanel
          kernel={kernel}
          services={{ probe: new ImmediateProbe(), urls, ids: sequentialIds() }}
          activeTab="materials"
          missingMediaIds={new Set([mediaId])}
          onReimportMedia={onReimport}
        />
      </ToastProvider>,
    );
    const lostCard = cardByMedia(mediaId);
    expect(lostCard).toHaveAttribute('data-asset-state', 'missing');
    // v1.1 §2.2：studio-material-missing 是含 S1 冻结句的可见容器。
    const missingBlock = within(lostCard).getByTestId(
      'studio-material-missing',
    );
    expect(missingBlock).toBeVisible();
    expect(missingBlock).toHaveTextContent(MATERIAL_MISSING_TEXT);
    // v1.1 §2.3：按钮更名 studio-reimport-button（旧名不长期双挂）。
    const reimportButton = within(lostCard).getByTestId(
      'studio-reimport-button',
    );
    expect(reimportButton).toBeVisible();
    expect(reimportButton).toHaveTextContent('重新导入');
    expect(reimportButton).toHaveAttribute('data-media-id', mediaId);
    expect(
      within(lostCard).queryByTestId('studio-media-reimport-button'),
    ).toBeNull();

    fireEvent.click(reimportButton);
    expect(onReimport).toHaveBeenCalledWith(mediaId);

    // missing → 恢复：shell 重导成功后以移除该 id 的集合重渲染，黄态/容器/按钮消失。
    view.rerender(
      <ToastProvider>
        <LibraryPanel
          kernel={kernel}
          services={{ probe: new ImmediateProbe(), urls, ids: sequentialIds() }}
          activeTab="materials"
          missingMediaIds={new Set<MediaId>()}
          onReimportMedia={onReimport}
        />
      </ToastProvider>,
    );
    const recoveredCard = cardByMedia(mediaId);
    expect(recoveredCard).toHaveAttribute('data-asset-state', 'present');
    expect(
      within(recoveredCard).queryByTestId('studio-material-missing'),
    ).toBeNull();
    expect(
      within(recoveredCard).queryByTestId('studio-reimport-button'),
    ).toBeNull();
  });
});

describe('拖放：卡片 dragstart 载荷 + 导入区 OS 文件/互斥（TC-IMP-002/011）', () => {
  it('卡片 dragstart 写入 application/x-studio-material=<mediaId>', () => {
    renderSeeded([{ mediaId: 'media_drag_1', state: 'ready' }]);
    const setData = vi.fn();
    const dt = fakeDataTransfer({
      types: [STUDIO_MATERIAL_MIME],
      data: { [STUDIO_MATERIAL_MIME]: 'media_drag_1' },
    });
    // 用 spy 包裹 setData 断言组件实际写入
    dt.setData = setData;
    dispatchDrag('dragStart', cardByMedia('media_drag_1'), dt);
    expect(setData).toHaveBeenCalledWith(STUDIO_MATERIAL_MIME, 'media_drag_1');
  });

  it('LIB-05：OS 文件 dragEnter 高亮 data-drop-active，dragLeave 移除', () => {
    renderLibrary();
    const zone = screen.getByTestId('studio-import-zone');
    const dt = fakeDataTransfer({ files: [mp4('a.mp4')] });

    expect(zone).not.toHaveAttribute('data-drop-active');
    dispatchDrag('dragEnter', zone, dt);
    expect(zone).toHaveAttribute('data-drop-active', 'true');
    // LIB-05 允许以导入按钮为高亮根：镜像属性同时存在
    expect(screen.getByTestId('studio-import-button')).toHaveAttribute(
      'data-drop-active',
      'true',
    );
    dispatchDrag('dragLeave', zone, dt);
    expect(zone).not.toHaveAttribute('data-drop-active');
  });

  it('drop 多个 OS 文件：一条 addClips 命令、多卡入池；非视频出跳过 Toast（TC-IMP-001/002）', async () => {
    const { kernel } = renderLibrary();
    const zone = screen.getByTestId('studio-import-zone');

    dispatchDrag(
      'drop',
      zone,
      fakeDataTransfer({
        files: [mp4('f-a.mp4'), mp4('f-b.mp4'), mp4('f-c.mp4')],
      }),
    );

    const cards = await screen.findAllByTestId('studio-media-card');
    expect(cards).toHaveLength(3);
    expect(kernel.getDocument().clips).toHaveLength(3);
    // 多选拖入同样合并为一条历史
    expect(kernel.getHistoryDepth().past).toBe(1);
    expect(kernel.getSession().selectedClipId).toBe(
      kernel.getDocument().clips[2]?.id,
    );
  });

  it('drop 视频 + 非视频：跳过 Toast 精确文案，仅视频入池', async () => {
    renderLibrary();
    const zone = screen.getByTestId('studio-import-zone');
    dispatchDrag(
      'drop',
      zone,
      fakeDataTransfer({
        files: [
          mp4('f-a.mp4'),
          new File(['x'], 'f-d.txt', { type: 'text/plain' }),
        ],
      }),
    );
    expect(
      await screen.findByText('已跳过 1 个非视频文件'),
    ).toBeInTheDocument();
    const cards = await screen.findAllByTestId('studio-media-card');
    expect(cards).toHaveLength(1);
  });

  it('互斥：导入区 drop material 载荷被忽略（不导入、无高亮残留）', () => {
    const { kernel } = renderSeeded([{ mediaId: 'media_a_1', state: 'ready' }]);
    const zone = screen.getByTestId('studio-import-zone');
    dispatchDrag(
      'drop',
      zone,
      fakeDataTransfer({
        types: [STUDIO_MATERIAL_MIME],
        data: { [STUDIO_MATERIAL_MIME]: 'media_a_1' },
      }),
    );
    expect(kernel.getDocument().clips).toHaveLength(1);
    expect(kernel.getHistoryDepth().past).toBe(0);
    expect(zone).not.toHaveAttribute('data-drop-active');
  });
});

describe('视频轨放置 Hook（TL-08 三类载荷互斥的工厂交付，DEV2-02/DEV5-04 接线）', () => {
  function TrackHarness({
    onPayload,
  }: {
    readonly onPayload: (payload: StudioDropPayload) => void;
  }) {
    const { dropActive, dragHandlers } = useNativeDropTarget({
      accept: 'all',
      onDropPayload: onPayload,
    });
    return (
      <div
        data-testid="harness-video-track"
        {...(dropActive ? { 'data-drop-active': 'true' } : {})}
        {...dragHandlers}
      >
        track
      </div>
    );
  }

  it('OS 文件 / material / clip 三类 drop 分别裁决回调，dragover 高亮', () => {
    const onPayload = vi.fn();
    render(<TrackHarness onPayload={onPayload} />);
    const track = screen.getByTestId('harness-video-track');

    dispatchDrag(
      'dragEnter',
      track,
      fakeDataTransfer({ files: [mp4('a.mp4')] }),
    );
    expect(track).toHaveAttribute('data-drop-active', 'true');
    dispatchDrag(
      'drop',
      track,
      fakeDataTransfer({ files: [mp4('a.mp4'), mp4('b.mp4')] }),
    );
    // Hook 回调签名为 (payload, event)，断言首参即可
    expect(onPayload.mock.calls[0]?.[0]).toEqual(
      expect.objectContaining({ kind: 'os-files' }),
    );
    expect(track).not.toHaveAttribute('data-drop-active');

    dispatchDrag(
      'drop',
      track,
      fakeDataTransfer({
        types: [STUDIO_MATERIAL_MIME],
        data: { [STUDIO_MATERIAL_MIME]: 'media_x' },
      }),
    );
    expect(onPayload.mock.calls[1]?.[0]).toEqual({
      kind: 'material',
      mediaId: 'media_x',
    });

    dispatchDrag(
      'drop',
      track,
      fakeDataTransfer({
        types: [STUDIO_CLIP_MIME],
        data: { [STUDIO_CLIP_MIME]: 'clip_x' },
      }),
    );
    expect(onPayload.mock.calls[2]?.[0]).toEqual({
      kind: 'clip',
      clipId: 'clip_x',
    });
    expect(onPayload).toHaveBeenCalledTimes(3);
  });
});
