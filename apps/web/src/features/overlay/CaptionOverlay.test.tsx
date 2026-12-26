/**
 * M1.5-A1 CaptionOverlay 组件测试（schema v2：播放头命中的全部非空字幕块）。
 *
 * 真实 createEditorKernel + v2 块命令工厂驱动；fx0..fx14 类名经
 * @hrvs/constants FX_STYLES 解析。花字 CSS 声明经源码文本核对
 * （computed-style/golden 由 QA-1 锁版）。
 */
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  activeCaptionBlocks,
  createAddCaptionBlockCommand,
  createAddClipsCommand,
  createEditorKernel,
  createSetCaptionBlockStyleCommand,
  createSetCaptionBlockTextCommand,
} from '@hrvs/core';
import type { CaptionBlock, Clip, KernelInstance } from '@hrvs/core';

import { BlockSelectionProvider } from '../timeline/BlockSelectionContext';
import { BlockSelectionStore } from '../timeline/blockSelection';
import {
  CAPTION_GUIDE_TESTID,
  CAPTION_OVERLAY_TESTID,
  CaptionOverlay,
  KernelCaptionOverlay,
  computeFrameScale,
  createCaptionOverlay,
  resolveFxStyle,
  selectActiveCaptionBlocks,
  useActiveCaptionBlocks,
} from './index';
import type { FxStyleView } from './index';
import {
  formatPos,
  nudgeCaptionPosition,
  resolveCaptionDrag,
} from './captionGeometry';
import styles from './Overlay.module.css';

type CaptionStyleId = NonNullable<CaptionBlock['styleId']>;
const BLOCK_ID = 'blk_aaaaaaaa-0001-4000-8000-000000000001';
const CLIP_ID = 'clip_aaaaaaaa-0001-4000-8000-000000000001';
const MEDIA_ID = 'media_aaaaaaaa-0001-4111-8111-111111111111';

/** [id, label, color, fxIndex]，逐字镜像 @hrvs/constants FX_STYLES。 */
const FX_ROWS = [
  ['fx-explosive-pop', '爆炸重点', '#ffe34d', 0],
  ['fx-bouncy-variety', '弹跳综艺', '#ffffff', 1],
  ['fx-golden-headline', '金色大字', '#f6c96c', 2],
  ['fx-neon-outline', '霓虹描边', '#63f6ff', 3],
  ['fx-bubble-tip', '气泡提示', '#ffffff', 4],
  ['fx-handwritten-accent', '手写强调', '#fff8dc', 5],
  ['fx-bluewhite-tech', '蓝白科技', '#80baff', 6],
  ['fx-red-impact', '红色冲击', '#ff6969', 7],
  ['fx-duotone-clash', '双色撞色', '#ffce59', 8],
  ['fx-cute-candy', '可爱糖果', '#ffb1dd', 9],
  ['fx-hot-bestseller', '爆款热卖', '#ff4e47', 10],
  ['fx-flowing-gilt', '流光鎏金', '#f6c96c', 11],
  ['fx-minimal-business', '极简商务', '#f4f4f6', 12],
  ['fx-energetic-bounce', '活力弹跳', '#ff7b2c', 13],
  ['fx-neon-trend', '霓虹潮流', '#b465ff', 14],
] as const;

const FX_FIXTURE: readonly FxStyleView[] = FX_ROWS.map(
  ([id, label, color, index]) => ({
    id,
    label,
    color,
    fxClassName: `fx${index}`,
  }),
);

function ensureClip(kernel: KernelInstance): void {
  if (kernel.getDocument().clips.length > 0) return;
  const clip: Clip = {
    id: CLIP_ID as Clip['id'],
    kind: 'video',
    name: '10s.mp4',
    trim: { sourceStartMs: 0, sourceEndMs: 10_000 },
    mediaId: MEDIA_ID as Clip['mediaId'],
    aiPrompt: null,
    trimState: 'confirmed',
    trimAdjustedByProbe: false,
    clipVolume: 100,
    clipMuted: false,
  };
  const result = createAddClipsCommand([clip]);
  if (result.ok) kernel.dispatch(result.command);
}

/** 在 0..8200 构造字幕块（播放头默认 0 必然命中）。 */
function seedCaption(
  kernel: KernelInstance,
  text: string,
  styleIndex: number | null,
  blockId: string = BLOCK_ID,
  pos: { readonly posX: number; readonly posY: number } = {
    posX: 0.5,
    posY: 0.78,
  },
): void {
  ensureClip(kernel);
  const block: CaptionBlock = {
    id: blockId as CaptionBlock['id'],
    kind: 'caption',
    text,
    styleId:
      styleIndex === null
        ? null
        : (FX_FIXTURE[styleIndex]?.id as CaptionStyleId),
    startMs: 0,
    durationMs: 8200,
    posX: pos.posX,
    posY: pos.posY,
  };
  const add = createAddCaptionBlockCommand(kernel.getDocument(), block);
  if (add.ok) kernel.dispatch(add.command);
}

function renderOverlay(kernel: KernelInstance, store?: BlockSelectionStore) {
  const ui = <KernelCaptionOverlay kernel={kernel} fxStyles={FX_FIXTURE} />;
  if (store === undefined) return render(ui);
  return render(
    <BlockSelectionProvider store={store}>{ui}</BlockSelectionProvider>,
  );
}

/**
 * 当前文档中指定 id 的 overlay 块节点（M1.5-B1 v2：studio-caption-overlay
 * testid 挂在每块上，允许多实例）。
 */
function blockNode(blockId: string = BLOCK_ID): HTMLElement {
  const node = document.querySelector(
    `[data-testid="${CAPTION_OVERLAY_TESTID}"][data-block-id="${blockId}"]`,
  );
  if (!(node instanceof HTMLElement)) {
    throw new Error(`caption block ${blockId} 未渲染`);
  }
  return node;
}

/** 画框几何 mock：400×800 画框，块测量盒固定 120×44（offset* 不受 popfx scale 影响）。 */
function installFrameGeometryMock(
  frame: DOMRectInit = {
    x: 0,
    y: 0,
    width: 400,
    height: 800,
  },
): {
  rectSpy: ReturnType<typeof vi.spyOn>;
  offsetWidthSpy: ReturnType<typeof vi.spyOn>;
  offsetHeightSpy: ReturnType<typeof vi.spyOn>;
} {
  const frameRect = {
    x: frame.x ?? 0,
    y: frame.y ?? 0,
    left: frame.x ?? 0,
    top: frame.y ?? 0,
    width: frame.width ?? 400,
    height: frame.height ?? 800,
    right: (frame.x ?? 0) + (frame.width ?? 400),
    bottom: (frame.y ?? 0) + (frame.height ?? 800),
    toJSON: () => ({}),
  } as DOMRect;
  const rectSpy = vi
    .spyOn(HTMLElement.prototype, 'getBoundingClientRect')
    .mockImplementation(function mockRect(this: HTMLElement): DOMRect {
      if (this.dataset.frame === '1') return frameRect;
      if (this.hasAttribute('data-block-id')) {
        const width = 120;
        const height = 44;
        const cx = Number(this.dataset.posX ?? 0.5) * frameRect.width;
        const cy = Number(this.dataset.posY ?? 0.78) * frameRect.height;
        return {
          x: cx - width / 2,
          y: cy - height / 2,
          left: cx - width / 2,
          top: cy - height / 2,
          width,
          height,
          right: cx + width / 2,
          bottom: cy + height / 2,
          toJSON: () => ({}),
        } as DOMRect;
      }
      return {
        x: 0,
        y: 0,
        left: 0,
        top: 0,
        width: 0,
        height: 0,
        right: 0,
        bottom: 0,
        toJSON: () => ({}),
      } as DOMRect;
    });
  const offsetWidthSpy = vi
    .spyOn(HTMLElement.prototype, 'offsetWidth', 'get')
    .mockImplementation(function mockWidth(this: HTMLElement): number {
      return this.hasAttribute('data-block-id') ? 120 : 0;
    });
  const offsetHeightSpy = vi
    .spyOn(HTMLElement.prototype, 'offsetHeight', 'get')
    .mockImplementation(function mockHeight(this: HTMLElement): number {
      return this.hasAttribute('data-block-id') ? 44 : 0;
    });
  return { rectSpy, offsetWidthSpy, offsetHeightSpy };
}

/** 兼容两种运行目录：apps/web 内直跑 vitest 与仓库根 workspace 跑。 */
function readFeatureFile(fileName: string): string {
  const candidates = [
    resolve(process.cwd(), 'src/features/overlay', fileName),
    resolve(process.cwd(), 'apps/web/src/features/overlay', fileName),
  ];
  const path = candidates.find((candidate) => existsSync(candidate));
  if (path === undefined)
    throw new Error(`找不到 ${fileName}（cwd=${process.cwd()}）`);
  return readFileSync(path, 'utf8');
}

const CSS_SOURCE = readFeatureFile('Overlay.module.css');
const CSS_FLAT = CSS_SOURCE.replace(/\/\*[\s\S]*?\*\//g, '')
  .replace(/\s+/g, '')
  .replace(/;}/g, '}')
  .replace(/0\./g, '.');

function hexToRgb(hex: string): string {
  const value = Number.parseInt(hex.slice(1), 16);
  return `rgb(${(value >> 16) & 255}, ${(value >> 8) & 255}, ${value & 255})`;
}

function expectInlineColor(element: HTMLElement, hex: string): void {
  const color = getComputedStyle(element)
    .color.replace(/\s+/g, '')
    .toLowerCase();
  expect([hex.toLowerCase(), hexToRgb(hex).replace(/\s+/g, '')]).toContain(
    color,
  );
}

describe('M1.5-A1 CaptionOverlay — 空文本/无命中不出块（FR-06-4 / TC-AUD-011）', () => {
  it('初始空工程不挂容器；块文本出现后挂载；清空后节点移出 DOM', () => {
    const kernel = createEditorKernel();
    renderOverlay(kernel);
    expect(screen.queryByTestId(CAPTION_OVERLAY_TESTID)).toBeNull();

    act(() => seedCaption(kernel, '夏季大促', 0));
    const overlay = screen.getByTestId(CAPTION_OVERLAY_TESTID);
    expect(overlay.textContent).toBe('夏季大促');
    expect(blockNode(BLOCK_ID)).not.toBeNull();

    act(() => {
      const clear = createSetCaptionBlockTextCommand(kernel.getDocument(), {
        blockId: BLOCK_ID as CaptionBlock['id'],
        prev: '夏季大促',
        next: '',
      });
      if (clear.ok) kernel.dispatch(clear.command);
    });
    // 空文本块不挂容器（隐藏占位仅供 ResizeObserver 挂 ref）。
    expect(screen.queryByTestId(CAPTION_OVERLAY_TESTID)).toBeNull();
  });

  it('播放头不在块区间时容器隐藏（命中规则左闭右开）', () => {
    const kernel = createEditorKernel();
    seedCaption(kernel, '全宽字幕', null);
    act(() => kernel.setPlayhead(0));
    renderOverlay(kernel);
    expect(screen.getByTestId(CAPTION_OVERLAY_TESTID)).toBeInTheDocument();

    act(() => kernel.setPlayhead(9000));
    expect(screen.queryByTestId(CAPTION_OVERLAY_TESTID)).toBeNull();
  });

  it('多块重叠：命中的全部非空块按数组 z 序渲染', () => {
    const kernel = createEditorKernel();
    seedCaption(
      kernel,
      '第一句',
      0,
      'blk_10000000-0000-4000-8000-000000000001',
    );
    seedCaption(
      kernel,
      '第二句',
      3,
      'blk_20000000-0000-4000-8000-000000000002',
    );
    // 空文本块不渲染。
    seedCaption(kernel, '', null, 'blk_30000000-0000-4000-8000-000000000003');
    const { container } = renderOverlay(kernel);
    // data-block-count 在容器（无 testid）；每块各挂 studio-caption-overlay。
    const root = container.querySelector('[data-block-count="2"]');
    expect(root).not.toBeNull();
    const overlays = screen.getAllByTestId(CAPTION_OVERLAY_TESTID);
    expect(overlays).toHaveLength(2);
    expect(root?.textContent).toContain('第一句');
    expect(root?.textContent).toContain('第二句');
    const order = Array.from(
      root?.querySelectorAll('[data-block-id]') ?? [],
    ).map((node) => node.getAttribute('data-block-id'));
    expect(order).toEqual([
      'blk_10000000-0000-4000-8000-000000000001',
      'blk_20000000-0000-4000-8000-000000000002',
    ]);
    // 未选中：全部 data-draggable=false / data-selected=false（pointer-events:none 穿透）。
    for (const node of overlays) {
      expect(node).toHaveAttribute('data-selected', 'false');
      expect(node).toHaveAttribute('data-draggable', 'false');
      expect(node).toHaveAttribute('tabindex', '-1');
    }
  });
});

describe('M1.5-A1 CaptionOverlay — 15 样式 class/色值映射（FR-11-5 / TC-AUD-010）', () => {
  it.each(FX_ROWS)(
    'fx%# %s：字面量 fx 类 + CSS Module 哈希类 + 枚举色',
    (id, _label, color, index) => {
      const kernel = createEditorKernel();
      seedCaption(kernel, '好生意 · 看得见', index);
      renderOverlay(kernel);

      const node = blockNode(BLOCK_ID);
      const fxClassName = `fx${index}`;
      expect(node.classList.contains(fxClassName)).toBe(true);
      const hashed = styles[fxClassName];
      expect(hashed).toBeTruthy();
      expect(node.classList.contains(hashed as string)).toBe(true);
      expectInlineColor(node, color);
      expect(node.textContent).toBe('好生意 · 看得见');
      expect(node).not.toHaveAttribute('data-style-id', id);
    },
  );

  it('styleId=null：块节点不挂 fx 类', () => {
    const kernel = createEditorKernel();
    seedCaption(kernel, '先输入后选样式', null);
    render(<CaptionOverlay kernel={kernel} frameScale={1} />);
    const node = blockNode(BLOCK_ID);
    expect(
      Array.from(node.classList).some((name) => /^fx\d{1,2}$/.test(name)),
    ).toBe(false);
  });

  it('未知 styleId 经 resolveFxStyle 安全降级首项（FR-13-4）', () => {
    expect(resolveFxStyle(FX_FIXTURE, null)).toBeNull();
    expect(resolveFxStyle(FX_FIXTURE, 'fx-neon-outline')?.id).toBe(
      'fx-neon-outline',
    );
    expect(resolveFxStyle(FX_FIXTURE, 'fx-removed-in-future')?.id).toBe(
      FX_FIXTURE[0]?.id,
    );
  });
});

describe('M1.5-A1 CaptionOverlay — 选择器与实时预览（FR-11-3）', () => {
  it('selectActiveCaptionBlocks：播放点命中全部非空块；空块/越界为空数组', () => {
    const kernel = createEditorKernel();
    seedCaption(kernel, '', null);
    expect(selectActiveCaptionBlocks(kernel.getDocument(), 0)).toHaveLength(0);
    act(() => {
      const set = createSetCaptionBlockTextCommand(kernel.getDocument(), {
        blockId: BLOCK_ID as CaptionBlock['id'],
        prev: '',
        next: '夏季大促',
      });
      if (set.ok) kernel.dispatch(set.command);
    });
    expect(selectActiveCaptionBlocks(kernel.getDocument(), 0)[0]?.text).toBe(
      '夏季大促',
    );
    expect(activeCaptionBlocks(kernel.getDocument(), 9999)).toHaveLength(0);
  });

  it('useActiveCaptionBlocks 随播放头/文档切换命中块', () => {
    const kernel = createEditorKernel();
    seedCaption(kernel, '第一段', 0);
    function Probe() {
      const blocks = useActiveCaptionBlocks(kernel);
      return (
        <div data-testid="probe">
          {blocks.map((block) => block.text).join('|')}
        </div>
      );
    }
    render(<Probe />);
    expect(screen.getByTestId('probe').textContent).toBe('第一段');
    act(() => kernel.setPlayhead(9000));
    expect(screen.getByTestId('probe').textContent).toBe('');
  });

  it('EditSession provisional 键入实时刷新（无需 commit），commit 后保持', () => {
    const kernel = createEditorKernel();
    seedCaption(kernel, '', null);
    renderOverlay(kernel);

    const session = kernel.beginEdit('setCaptionBlockText', {
      blockId: BLOCK_ID as CaptionBlock['id'],
    });
    act(() => kernel.changeEdit(session, '实时文案'));
    expect(screen.getByTestId(CAPTION_OVERLAY_TESTID).textContent).toBe(
      '实时文案',
    );
    act(() => kernel.commitEdit(session));
    expect(screen.getByTestId(CAPTION_OVERLAY_TESTID).textContent).toBe(
      '实时文案',
    );
  });

  it('setCaptionBlockStyle 后 fx 类同步', () => {
    const kernel = createEditorKernel();
    seedCaption(kernel, '夏季大促', null);
    renderOverlay(kernel);
    act(() => {
      const style = createSetCaptionBlockStyleCommand(kernel.getDocument(), {
        blockId: BLOCK_ID as CaptionBlock['id'],
        prev: null,
        next: 'fx-neon-outline',
      });
      if (style.ok) kernel.dispatch(style.command);
    });
    const node = blockNode(BLOCK_ID);
    expect(node.classList.contains('fx3')).toBe(true);
  });
});

describe('M1.5-B1 CaptionOverlay — B3.2 中心锚点定位（TC-AUD-013 v2 变更）', () => {
  it('CSS：absolute + left/top 中心锚点 + translate(-50%,-50%)；基础穿透、可拖 auto', () => {
    expect(CSS_FLAT).toContain('position:absolute');
    expect(CSS_FLAT).toContain('left:50%');
    expect(CSS_FLAT).toContain('top:78%');
    expect(CSS_FLAT).toContain('translate:-50%-50%');
    expect(CSS_FLAT).toContain('text-align:center');
    // 基础态穿透；.overlayDraggable（选中命中）才接管指针。
    expect(CSS_FLAT).toContain('pointer-events:none');
    expect(CSS_FLAT).toContain(
      '.overlayDraggable{pointer-events:auto;cursor:grab',
    );
    expect(CSS_FLAT).toContain('.overlayDragging{cursor:grabbing}');
    // 旧 bottom:22%/left+right:5% 冻结口径已被 B3.2 正式替换。
    expect(CSS_FLAT).not.toContain('bottom:22%');
    expect(CSS_FLAT).not.toContain('left:5%');
    expect(CSS_FLAT).not.toContain('right:5%');
    const kernel = createEditorKernel();
    seedCaption(kernel, '定位', 0);
    renderOverlay(kernel);
    const node = blockNode(BLOCK_ID);
    expect(node.classList.contains(styles.overlay as string)).toBe(true);
    // 内联 left/top 由 posX/posY 投影，data-pos-* 三位小数。
    expect(node.style.left).toBe('50%');
    expect(node.style.top).toBe('78%');
    expect(node).toHaveAttribute('data-pos-x', '0.500');
    expect(node).toHaveAttribute('data-pos-y', '0.780');
  });

  it('popfx 关键帧 0/100% scale(.95)、50% scale(1.08)，默认 1.5s infinite', () => {
    expect(CSS_FLAT).toContain('@keyframespopfx');
    expect(CSS_FLAT).toContain('0%,100%{transform:scale(.95)}');
    expect(CSS_FLAT).toContain('50%{transform:scale(1.08)}');
    expect(CSS_FLAT).toContain('animation:popfx1.5sinfinite');
  });

  it('15 个 fxN 类锚点齐备（fx0–fx14，D-5 fx10–14 不漏）', () => {
    for (let index = 0; index < 15; index += 1) {
      expect(new RegExp(`\\.fx${index}\\b`).test(CSS_SOURCE)).toBe(true);
    }
  });

  it('fx1/4/9 为 1.4s；fx3/6 青色发光；fx2/7 斜体；fx5 serif；fx8 粉描边', () => {
    expect(CSS_FLAT).toContain('.fx1,.fx4,.fx9{animation-duration:1.4s}');
    expect(CSS_FLAT).toContain('.fx2,.fx7{font-style:italic}');
    expect(CSS_FLAT).toContain('.fx3,.fx6{text-shadow:008pxcyan}');
    expect(CSS_FLAT).toContain('.fx5{font-family:serif}');
    expect(CSS_FLAT).toContain('.fx8{border:2pxsolid#fc88c0}');
  });

  it('fx10–fx14 后置样式逐字对齐原型 L1818–1819/FR-11-5', () => {
    expect(CSS_FLAT).toContain('-webkit-text-stroke:.5px#ffd856');
    expect(CSS_FLAT).toContain('text-shadow:2px2px0#b51d22,0012px#ffae42');
    expect(CSS_FLAT).toContain('font-weight:900;letter-spacing:1px');
    expect(CSS_FLAT).toContain('text-shadow:01px2px#8a5a16,0010px#f6c96c');
    expect(CSS_FLAT).toContain('text-shadow:02px5px#25233b');
    expect(CSS_FLAT).toContain('animation:popfx1.4sinfinite');
    expect(CSS_FLAT).toContain('font-style:italic');
    expect(CSS_FLAT).toContain('text-shadow:006px#b465ff,0014px#7751ff');
  });
});

describe('M1.5-A1 CaptionOverlay — 画框缩放（随 .edframe）', () => {
  it('computeFrameScale：190px=1，等比放大，非法/0 宽回 1', () => {
    expect(computeFrameScale(190)).toBe(1);
    expect(computeFrameScale(380)).toBe(2);
    expect(computeFrameScale(0)).toBe(1);
    expect(computeFrameScale(Number.NaN)).toBe(1);
  });

  it('frameScale 经容器 --caption-scale 继承驱动 calc 字号/内边距，CSS 含 calc 缩放', () => {
    const kernel = createEditorKernel();
    seedCaption(kernel, '缩放', 0);
    const { container } = render(
      <CaptionOverlay kernel={kernel} frameScale={2} />,
    );
    const root = container.querySelector('[data-block-count]') as HTMLElement;
    expect(root.style.getPropertyValue('--caption-scale')).toBe('2');
    expect(CSS_FLAT).toContain('font-size:calc(20px*var(--caption-scale,1))');
    expect(CSS_FLAT).toContain('padding:calc(9px*var(--caption-scale,1))');
  });
});

describe('M1.5-A1 CaptionOverlay — 工厂与边界', () => {
  it('createCaptionOverlay 返回可挂载元素并正常订阅内核', () => {
    const kernel = createEditorKernel();
    seedCaption(kernel, '工厂挂载', 14);
    render(createCaptionOverlay(kernel, FX_FIXTURE));
    const node = blockNode(BLOCK_ID);
    expect(node.classList.contains('fx14')).toBe(true);
  });

  it('边界：组件源码只订阅内核，不 dispatch 命令、不碰 video', () => {
    const source = readFeatureFile('CaptionOverlay.tsx');
    expect(source).toContain('subscribeDocument');
    const code = source
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/\/\/[^\n]*/g, '');
    expect(code).not.toMatch(/\.dispatch\s*\(/);
    expect(code).not.toContain('createSetCaption');
    expect(code).not.toContain('<video');
  });
});

// ── M1.5-B1 画布花字拖动（PRD §B3；TC-M15-026/027/028 组件层）──────────────

const FRAME_INIT = { left: 0, top: 0, width: 400, height: 800 } as const;
const HALF_SIZE = { halfW: 120 / 2 / 400, halfH: 44 / 2 / 800 };

function renderInteractive(
  kernel: KernelInstance,
  store: BlockSelectionStore = new BlockSelectionStore(),
): {
  store: BlockSelectionStore;
  stageSpy: ReturnType<typeof vi.fn>;
  frame: HTMLElement;
} {
  const stageSpy = vi.fn();
  const utils = render(
    <BlockSelectionProvider store={store}>
      <div data-testid="studio-player-stage" onClick={stageSpy}>
        <div data-frame="1" data-testid="studio-player-frame">
          <KernelCaptionOverlay kernel={kernel} fxStyles={FX_FIXTURE} />
        </div>
      </div>
    </BlockSelectionProvider>,
  );
  return {
    store,
    stageSpy,
    frame: utils.getByTestId('studio-player-frame'),
  };
}

describe('M1.5-B1 CaptionOverlay — B3.1 可拖三态（未选中/选中命中/未命中）', () => {
  beforeEach(() => {
    installFrameGeometryMock();
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('未选中命中块：data-draggable=false/tabindex=-1/无 draggable 类（pointer-events:none）', () => {
    const kernel = createEditorKernel();
    seedCaption(kernel, '点选我', null);
    renderInteractive(kernel);
    const node = blockNode(BLOCK_ID);
    expect(node).toHaveAttribute('data-selected', 'false');
    expect(node).toHaveAttribute('data-draggable', 'false');
    expect(node).toHaveAttribute('tabindex', '-1');
    expect(node.classList.contains(styles.overlayDraggable as string)).toBe(
      false,
    );
  });

  it('选中且播放头命中：data-draggable=true/tabindex=0/挂 draggable 类', () => {
    const kernel = createEditorKernel();
    seedCaption(kernel, '拖我', null);
    const { store } = renderInteractive(kernel);
    act(() =>
      store.select({ kind: 'caption', id: BLOCK_ID as CaptionBlock['id'] }),
    );
    const node = blockNode(BLOCK_ID);
    expect(node).toHaveAttribute('data-selected', 'true');
    expect(node).toHaveAttribute('data-draggable', 'true');
    expect(node).toHaveAttribute('tabindex', '0');
    expect(node.classList.contains(styles.overlayDraggable as string)).toBe(
      true,
    );
  });

  it('播放头离开区间：块移出 DOM（选中态也不渲染）', () => {
    const kernel = createEditorKernel();
    seedCaption(kernel, '拖我', null);
    const { store } = renderInteractive(kernel);
    act(() =>
      store.select({ kind: 'caption', id: BLOCK_ID as CaptionBlock['id'] }),
    );
    expect(blockNode(BLOCK_ID)).toBeInTheDocument();
    act(() => kernel.setPlayhead(9000));
    expect(
      screen.queryByTestId(CAPTION_OVERLAY_TESTID),
    ).not.toBeInTheDocument();
  });
});

describe('M1.5-B1 CaptionOverlay — TC-M15-028 首次点文字仅选中（不播放、不移动）', () => {
  beforeEach(() => {
    installFrameGeometryMock();
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('首击未选中文字：仅选中+聚焦+拦截舞台 click；再点空白画面穿透播放', () => {
    const kernel = createEditorKernel();
    seedCaption(kernel, '夏季大促', null);
    const { store, stageSpy, frame } = renderInteractive(kernel);
    const node = blockNode(BLOCK_ID);

    // 首击坐标=块中心（默认 0.5/0.78 → 200,624）。
    fireEvent.click(node, { clientX: 200, clientY: 624, button: 0 });

    expect(store.getSelection()).toEqual({ kind: 'caption', id: BLOCK_ID });
    expect(node).toHaveAttribute('data-selected', 'true');
    expect(node).toHaveAttribute('data-draggable', 'true');
    expect(document.activeElement).toBe(node);
    // 位置不变、文档零命令（点选不入历史）。
    expect(node).toHaveAttribute('data-pos-x', '0.500');
    expect(node).toHaveAttribute('data-pos-y', '0.780');
    expect(kernel.getDocument().captionBlocks[0]?.posX).toBe(0.5);
    expect(stageSpy).not.toHaveBeenCalled();

    // 再点画面空白（块矩形外，y=100）：不命中任何文字 → 穿透到舞台播放/暂停。
    fireEvent.click(frame, { clientX: 200, clientY: 100, button: 0 });
    expect(stageSpy).toHaveBeenCalledTimes(1);
  });
});

describe('M1.5-B1 CaptionOverlay — TC-M15-026 拖拽/钳制/吸附/一条命令/undo', () => {
  beforeEach(() => {
    installFrameGeometryMock();
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  function setupSelected(): {
    kernel: KernelInstance;
    store: BlockSelectionStore;
  } {
    const kernel = createEditorKernel();
    seedCaption(kernel, '拖动我', null);
    const { store } = renderInteractive(kernel);
    act(() =>
      store.select({ kind: 'caption', id: BLOCK_ID as CaptionBlock['id'] }),
    );
    return { kernel, store };
  }

  it('拖拽中只改视觉态（文档不动）；右上角落点被 4% 安全边+外接矩形钳制', () => {
    const { kernel } = setupSelected();
    const node = blockNode(BLOCK_ID);
    const depthBefore = kernel.getHistoryDepth().past;

    fireEvent.pointerDown(node, {
      pointerId: 1,
      clientX: 200,
      clientY: 624,
      button: 0,
    });
    fireEvent.pointerMove(node, { pointerId: 1, clientX: 390, clientY: 10 });

    // 视觉态已变（钳制口径与纯函数同源：中心位移=指针位移后钳制/取整）。
    const expected = resolveCaptionDrag(
      {
        posX: 0.5 + (390 - 200) / FRAME_INIT.width,
        posY: 0.78 + (10 - 624) / FRAME_INIT.height,
      },
      HALF_SIZE,
      FRAME_INIT,
    );
    expect(node).toHaveAttribute('data-pos-x', formatPos(expected.posX));
    expect(node).toHaveAttribute('data-pos-y', formatPos(expected.posY));
    expect(node.classList.contains(styles.overlayDragging as string)).toBe(
      true,
    );
    // 拖拽中文档仍是原位（不落文档）。
    expect(kernel.getDocument().captionBlocks[0]?.posX).toBe(0.5);
    expect(kernel.getHistoryDepth().past).toBe(depthBefore);

    fireEvent.pointerUp(node, { pointerId: 1, clientX: 390, clientY: 10 });

    // 松手一条命令：文档=data 属性，历史恰 +1。
    expect(kernel.getDocument().captionBlocks[0]?.posX).toBe(expected.posX);
    expect(kernel.getDocument().captionBlocks[0]?.posY).toBe(expected.posY);
    expect(kernel.getHistoryDepth().past).toBe(depthBefore + 1);

    // undo 回原位（0.5/0.78）。
    act(() => kernel.undo());
    expect(kernel.getDocument().captionBlocks[0]?.posX).toBe(0.5);
    expect(kernel.getDocument().captionBlocks[0]?.posY).toBe(0.78);
    expect(blockNode(BLOCK_ID)).toHaveAttribute('data-pos-x', '0.500');
    expect(blockNode(BLOCK_ID)).toHaveAttribute('data-pos-y', '0.780');
  });

  it('距中线 3px 吸附 0.5：出现 studio-caption-guide(x)，松手提交吸附值', () => {
    const { kernel } = setupSelected();
    const node = blockNode(BLOCK_ID);

    fireEvent.pointerDown(node, {
      pointerId: 2,
      clientX: 200,
      clientY: 624,
      button: 0,
    });
    fireEvent.pointerMove(node, { pointerId: 2, clientX: 203, clientY: 384 });

    const guide = screen.getByTestId(CAPTION_GUIDE_TESTID);
    expect(guide).toHaveAttribute('data-axis', 'x');
    expect(guide).toHaveAttribute('data-ratio', '0.5');
    expect(node).toHaveAttribute('data-pos-x', '0.500');
    // y=0.48 距任一水平线 >6px：无 y 参考线。
    expect(
      document.querySelector(
        '[data-testid="studio-caption-guide"][data-axis="y"]',
      ),
    ).toBeNull();

    fireEvent.pointerUp(node, { pointerId: 2, clientX: 203, clientY: 384 });
    expect(kernel.getDocument().captionBlocks[0]?.posX).toBe(0.5);
    expect(screen.queryByTestId(CAPTION_GUIDE_TESTID)).toBeNull();
  });
});

describe('M1.5-B1 CaptionOverlay — TC-M15-027 Esc/双击重置/键盘微调', () => {
  beforeEach(() => {
    installFrameGeometryMock();
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  function setupSelected(): KernelInstance {
    const kernel = createEditorKernel();
    seedCaption(kernel, '操作我', null);
    const { store } = renderInteractive(kernel);
    act(() =>
      store.select({ kind: 'caption', id: BLOCK_ID as CaptionBlock['id'] }),
    );
    return kernel;
  }

  it('拖拽中 Esc：视觉回原位且不提交（历史不增），随后 pointerup 也不提交', () => {
    const kernel = setupSelected();
    const node = blockNode(BLOCK_ID);
    const depthBefore = kernel.getHistoryDepth().past;

    fireEvent.pointerDown(node, {
      pointerId: 3,
      clientX: 200,
      clientY: 624,
      button: 0,
    });
    fireEvent.pointerMove(node, { pointerId: 3, clientX: 300, clientY: 500 });
    expect(node.getAttribute('data-pos-x')).not.toBe('0.500');

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(node).toHaveAttribute('data-pos-x', '0.500');
    expect(node).toHaveAttribute('data-pos-y', '0.780');

    fireEvent.pointerUp(node, { pointerId: 3, clientX: 300, clientY: 500 });
    expect(kernel.getHistoryDepth().past).toBe(depthBefore);
    expect(kernel.getDocument().captionBlocks[0]?.posX).toBe(0.5);
  });

  it('双击重置 (0.5,0.78) 为一条命令；undo 回到重置前位置', () => {
    const kernel = setupSelected();
    const node = blockNode(BLOCK_ID);

    // 先拖到一个非默认位置并提交。
    fireEvent.pointerDown(node, {
      pointerId: 4,
      clientX: 200,
      clientY: 624,
      button: 0,
    });
    fireEvent.pointerMove(node, { pointerId: 4, clientX: 260, clientY: 544 });
    fireEvent.pointerUp(node, { pointerId: 4, clientX: 260, clientY: 544 });
    const movedX = kernel.getDocument().captionBlocks[0]?.posX ?? 0.5;
    const movedY = kernel.getDocument().captionBlocks[0]?.posY ?? 0.78;
    expect([movedX, movedY]).not.toEqual([0.5, 0.78]);

    fireEvent.doubleClick(node);
    expect(kernel.getDocument().captionBlocks[0]?.posX).toBe(0.5);
    expect(kernel.getDocument().captionBlocks[0]?.posY).toBe(0.78);
    expect(node).toHaveAttribute('data-pos-x', '0.500');

    act(() => kernel.undo());
    expect(kernel.getDocument().captionBlocks[0]?.posX).toBe(movedX);
    expect(kernel.getDocument().captionBlocks[0]?.posY).toBe(movedY);
  });

  it('方向键 1px / Shift+方向 10px：每键一条命令；事件被取消+阻止冒泡（B7 不双吃）', () => {
    const kernel = setupSelected();
    const node = blockNode(BLOCK_ID);
    const depthBefore = kernel.getHistoryDepth().past;

    // fireEvent 返回 dispatchEvent 结果：preventDefault 后为 false。
    const notCanceled = fireEvent.keyDown(node, { key: 'ArrowRight' });
    expect(notCanceled).toBe(false);
    const afterOne = kernel.getDocument().captionBlocks[0] as CaptionBlock;
    const expectOne = nudgeCaptionPosition(
      { posX: 0.5, posY: 0.78 },
      'right',
      false,
      FRAME_INIT,
      HALF_SIZE,
    );
    expect(afterOne.posX).toBe(expectOne?.posX);
    expect(node).toHaveAttribute('data-pos-x', formatPos(expectOne?.posX ?? 0));
    expect(kernel.getHistoryDepth().past).toBe(depthBefore + 1);

    fireEvent.keyDown(node, { key: 'ArrowRight', shiftKey: true });
    const afterTen = kernel.getDocument().captionBlocks[0] as CaptionBlock;
    const expectTen = nudgeCaptionPosition(
      { posX: afterOne.posX, posY: afterOne.posY },
      'right',
      true,
      FRAME_INIT,
      HALF_SIZE,
    );
    expect(afterTen.posX).toBe(expectTen?.posX);
    expect(kernel.getHistoryDepth().past).toBe(depthBefore + 2);

    // 每键一条：undo 两次回默认。
    act(() => kernel.undo());
    act(() => kernel.undo());
    expect(kernel.getDocument().captionBlocks[0]?.posX).toBe(0.5);
  });

  it('边界按键被钳回且位置不变时不派命令', () => {
    const kernel = createEditorKernel();
    // halfW=.15 → 左钳 0.19；从 0.19 按 ← 无变化。
    seedCaption(kernel, '贴边', null, BLOCK_ID, { posX: 0.19, posY: 0.5 });
    const { store } = renderInteractive(kernel);
    act(() =>
      store.select({ kind: 'caption', id: BLOCK_ID as CaptionBlock['id'] }),
    );
    const node = blockNode(BLOCK_ID);
    const depthBefore = kernel.getHistoryDepth().past;
    fireEvent.keyDown(node, { key: 'ArrowLeft' });
    expect(kernel.getHistoryDepth().past).toBe(depthBefore);
    expect(node).toHaveAttribute('data-pos-x', '0.190');
  });
});

describe('M1.5-B1 CaptionOverlay — 全屏/resize 几何经 ResizeObserver 刷新', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('画框宽度 400→720（全屏）：RO 回调后键盘 1px 增量按新宽度折算', () => {
    let notify: (() => void) | null = null;
    class MockResizeObserver {
      constructor(callback: () => void) {
        notify = callback;
      }
      observe(): void {}
      unobserve(): void {}
      disconnect(): void {}
    }
    vi.stubGlobal('ResizeObserver', MockResizeObserver);

    const size = { width: 400, height: 800 };
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(
      function mockRect(this: HTMLElement): DOMRect {
        if (this.dataset.frame === '1') {
          return {
            x: 0,
            y: 0,
            left: 0,
            top: 0,
            width: size.width,
            height: size.height,
            right: size.width,
            bottom: size.height,
            toJSON: () => ({}),
          } as DOMRect;
        }
        return {
          x: 0,
          y: 0,
          left: 0,
          top: 0,
          width: 0,
          height: 0,
          right: 0,
          bottom: 0,
          toJSON: () => ({}),
        } as DOMRect;
      },
    );
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(120);
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(44);

    const kernel = createEditorKernel();
    seedCaption(kernel, '全屏', null);
    const { store } = renderInteractive(kernel);
    act(() =>
      store.select({ kind: 'caption', id: BLOCK_ID as CaptionBlock['id'] }),
    );
    const node = blockNode(BLOCK_ID);

    fireEvent.keyDown(node, { key: 'ArrowRight' });
    const first = kernel.getDocument().captionBlocks[0] as CaptionBlock;
    expect(first.posX).toBe(roundTo3(0.5 + 1 / 400));

    // 进入全屏：画框变 720×1280，RO 通知。
    size.width = 720;
    size.height = 1280;
    act(() => notify?.());

    fireEvent.keyDown(node, { key: 'ArrowRight' });
    const second = kernel.getDocument().captionBlocks[0] as CaptionBlock;
    expect(second.posX).toBe(roundTo3(first.posX + 1 / 720));
  });
});

function roundTo3(value: number): number {
  return Math.round(value * 1000) / 1000;
}
