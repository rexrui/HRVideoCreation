/**
 * M1.5-A1 CaptionOverlay 组件测试（schema v2：播放头命中的全部非空字幕块）。
 *
 * 真实 createEditorKernel + v2 块命令工厂驱动；fx0..fx14 类名经
 * @hrvs/constants FX_STYLES 解析。花字 CSS 声明经源码文本核对
 * （computed-style/golden 由 QA-1 锁版）。
 */
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { act, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import {
  activeCaptionBlocks,
  createAddCaptionBlockCommand,
  createAddClipsCommand,
  createEditorKernel,
  createSetCaptionBlockStyleCommand,
  createSetCaptionBlockTextCommand,
} from '@hrvs/core';
import type { CaptionBlock, Clip, KernelInstance } from '@hrvs/core';

import {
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
    posX: 0.5,
    posY: 0.78,
  };
  const add = createAddCaptionBlockCommand(kernel.getDocument(), block);
  if (add.ok) kernel.dispatch(add.command);
}

function renderOverlay(kernel: KernelInstance) {
  return render(<KernelCaptionOverlay kernel={kernel} fxStyles={FX_FIXTURE} />);
}

/** overlay 容器内当前命中的块节点（按 data-block-id）。 */
function blockNode(container: HTMLElement, blockId: string): HTMLElement {
  return container.querySelector(`[data-block-id="${blockId}"]`) as HTMLElement;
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
    expect(blockNode(overlay, BLOCK_ID)).not.toBeNull();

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
    renderOverlay(kernel);
    const overlay = screen.getByTestId(CAPTION_OVERLAY_TESTID);
    expect(overlay).toHaveAttribute('data-block-count', '2');
    expect(overlay.textContent).toContain('第一句');
    expect(overlay.textContent).toContain('第二句');
    const order = Array.from(overlay.querySelectorAll('[data-block-id]')).map(
      (node) => node.getAttribute('data-block-id'),
    );
    expect(order).toEqual([
      'blk_10000000-0000-4000-8000-000000000001',
      'blk_20000000-0000-4000-8000-000000000002',
    ]);
    // 只读：pointer-events 全层 none（可拖留 B1）。
    for (const node of overlay.querySelectorAll('[data-block-id]')) {
      expect(node).toHaveAttribute('data-selected', 'false');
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

      const overlay = screen.getByTestId(CAPTION_OVERLAY_TESTID);
      const node = blockNode(overlay, BLOCK_ID);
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
    const node = blockNode(
      screen.getByTestId(CAPTION_OVERLAY_TESTID),
      BLOCK_ID,
    );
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
    const node = blockNode(
      screen.getByTestId(CAPTION_OVERLAY_TESTID),
      BLOCK_ID,
    );
    expect(node.classList.contains('fx3')).toBe(true);
  });
});

describe('M1.5-A1 CaptionOverlay — PLY-07 结构定位（CSS 源码锚点）', () => {
  it('块节点类承载 absolute/bottom22%/left+right5%/居中/pointer-events:none', () => {
    expect(CSS_FLAT).toContain('position:absolute');
    expect(CSS_FLAT).toContain('bottom:22%');
    expect(CSS_FLAT).toContain('left:5%');
    expect(CSS_FLAT).toContain('right:5%');
    expect(CSS_FLAT).toContain('text-align:center');
    expect(CSS_FLAT).toContain('pointer-events:none');
    const kernel = createEditorKernel();
    seedCaption(kernel, '定位', 0);
    renderOverlay(kernel);
    const node = blockNode(
      screen.getByTestId(CAPTION_OVERLAY_TESTID),
      BLOCK_ID,
    );
    expect(node.classList.contains(styles.overlay as string)).toBe(true);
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

  it('frameScale 经 --caption-scale 驱动 calc 字号/内边距，CSS 含 calc 缩放', () => {
    const kernel = createEditorKernel();
    seedCaption(kernel, '缩放', 0);
    render(<CaptionOverlay kernel={kernel} frameScale={2} />);
    const overlay = screen.getByTestId(CAPTION_OVERLAY_TESTID);
    expect(overlay.style.getPropertyValue('--caption-scale')).toBe('2');
    expect(CSS_FLAT).toContain('font-size:calc(20px*var(--caption-scale,1))');
    expect(CSS_FLAT).toContain('padding:calc(9px*var(--caption-scale,1))');
  });
});

describe('M1.5-A1 CaptionOverlay — 工厂与边界', () => {
  it('createCaptionOverlay 返回可挂载元素并正常订阅内核', () => {
    const kernel = createEditorKernel();
    seedCaption(kernel, '工厂挂载', 14);
    render(createCaptionOverlay(kernel, FX_FIXTURE));
    const node = blockNode(
      screen.getByTestId(CAPTION_OVERLAY_TESTID),
      BLOCK_ID,
    );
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
