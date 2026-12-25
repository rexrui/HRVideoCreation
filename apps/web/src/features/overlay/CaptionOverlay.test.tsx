/**
 * DEV3-02 CaptionOverlay 组件测试（FR-06 / FR-11-5；Q1-03 PLY-07；
 * TC-AUD-010/011/013；TSR-11 供版前的组件层锁定）。
 *
 * 真实 createEditorKernel + core 命令工厂驱动；15 行冻结样式以注入 fixture 给出
 * （与 panels/caption 同先例：@hrvs/constants 由 DEV5-04 组合根注入，本任务不改
 * package.json；常量顺序/值由 constants 包单测冻结，此处逐字镜像用于映射断言）。
 * 花字 CSS 声明经源码文本核对（vitest 默认不把 CSS Module 注入 computed style；
 * 真实 computed-style/golden 由 QA-1 在固定 chromium + DEV5-04 接线后锁版）。
 */
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { act, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import {
  createEditorKernel,
  createSetCaptionStyleCommand,
  createSetCaptionTextCommand,
  createSetMusicCommand,
} from '@hrvs/core';
import type { KernelInstance, Project } from '@hrvs/core';

import {
  CAPTION_OVERLAY_TESTID,
  CaptionOverlay,
  KernelCaptionOverlay,
  computeFrameScale,
  createCaptionOverlay,
  resolveFxStyle,
  selectCaptionSnapshot,
  useCaptionSnapshot,
} from './index';
import type { FxStyleView } from './index';
import styles from './Overlay.module.css';

type CaptionStyleId = NonNullable<Project['caption']['styleId']>;
type MusicIdValue = NonNullable<Project['music']['musicId']>;

/** [id, label, color, fxIndex, durationMs]，逐字镜像 @hrvs/constants FX_STYLES。 */
const FX_ROWS = [
  ['fx-explosive-pop', '爆炸重点', '#ffe34d', 0, 1500],
  ['fx-bouncy-variety', '弹跳综艺', '#ffffff', 1, 1400],
  ['fx-golden-headline', '金色大字', '#f6c96c', 2, 1500],
  ['fx-neon-outline', '霓虹描边', '#63f6ff', 3, 1500],
  ['fx-bubble-tip', '气泡提示', '#ffffff', 4, 1400],
  ['fx-handwritten-accent', '手写强调', '#fff8dc', 5, 1500],
  ['fx-bluewhite-tech', '蓝白科技', '#80baff', 6, 1500],
  ['fx-red-impact', '红色冲击', '#ff6969', 7, 1500],
  ['fx-duotone-clash', '双色撞色', '#ffce59', 8, 1500],
  ['fx-cute-candy', '可爱糖果', '#ffb1dd', 9, 1400],
  ['fx-hot-bestseller', '爆款热卖', '#ff4e47', 10, 1500],
  ['fx-flowing-gilt', '流光鎏金', '#f6c96c', 11, 1500],
  ['fx-minimal-business', '极简商务', '#f4f4f6', 12, 1500],
  ['fx-energetic-bounce', '活力弹跳', '#ff7b2c', 13, 1400],
  ['fx-neon-trend', '霓虹潮流', '#b465ff', 14, 1500],
] as const;

const FX_FIXTURE: readonly FxStyleView[] = FX_ROWS.map(
  ([id, label, color, index]) => ({
    id,
    label,
    color,
    fxClassName: `fx${index}`,
  }),
);

/** 兼容两种运行目录：apps/web 内直跑 vitest（cwd=apps/web）与仓库根 workspace 跑。 */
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
// 压成无空白单行：去注释/空白、块尾分号、小数前导 0（prettier 可能改写 .95↔0.95）。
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

function seedCaption(
  kernel: KernelInstance,
  text: string,
  styleIndex: number | null,
): void {
  if (text !== '') {
    const textCommand = createSetCaptionTextCommand({ next: text, prev: '' });
    if (textCommand.ok) kernel.dispatch(textCommand.command);
  }
  if (styleIndex !== null) {
    const style = FX_FIXTURE[styleIndex];
    if (style === undefined) throw new Error(`bad fixture index ${styleIndex}`);
    const styleCommand = createSetCaptionStyleCommand({
      next: style.id as CaptionStyleId,
      prev: null,
    });
    if (styleCommand.ok) kernel.dispatch(styleCommand.command);
  }
}

describe('DEV3-02 CaptionOverlay — 空文本移除（FR-06-4 / TC-AUD-011）', () => {
  it('纯组件：空串返回 null（非隐藏），空白串保留（FR-11-6 仅空串=无字幕）', () => {
    const { rerender } = render(
      <CaptionOverlay text="" style={FX_FIXTURE[0]} />,
    );
    expect(screen.queryByTestId(CAPTION_OVERLAY_TESTID)).toBeNull();

    rerender(<CaptionOverlay text="   " style={FX_FIXTURE[0]} />);
    expect(screen.getByTestId(CAPTION_OVERLAY_TESTID).textContent).toBe('   ');
  });

  it('内核版：初始空工程不挂载；输入后出现；清空命令后节点移出 DOM', () => {
    const kernel = createEditorKernel();
    const { rerender } = render(
      <KernelCaptionOverlay kernel={kernel} fxStyles={FX_FIXTURE} />,
    );
    expect(screen.queryByTestId(CAPTION_OVERLAY_TESTID)).toBeNull();

    act(() => seedCaption(kernel, '夏季大促', 0));
    expect(screen.getByTestId(CAPTION_OVERLAY_TESTID).textContent).toBe(
      '夏季大促',
    );

    act(() => {
      const clear = createSetCaptionTextCommand({ next: '', prev: '夏季大促' });
      if (clear.ok) kernel.dispatch(clear.command);
    });
    rerender(<KernelCaptionOverlay kernel={kernel} fxStyles={FX_FIXTURE} />);
    expect(screen.queryByTestId(CAPTION_OVERLAY_TESTID)).toBeNull();
  });
});

describe('DEV3-02 CaptionOverlay — 15 样式 class/色值映射（FR-11-5 / TC-AUD-010）', () => {
  it.each(FX_ROWS)(
    'fx%# %s：data-style-id + 字面量 fx 类 + CSS Module 哈希类 + 枚举色',
    (id, _label, color, index) => {
      const kernel = createEditorKernel();
      seedCaption(kernel, '好生意 · 看得见', index);
      render(<KernelCaptionOverlay kernel={kernel} fxStyles={FX_FIXTURE} />);

      const overlay = screen.getByTestId(CAPTION_OVERLAY_TESTID);
      const fxClassName = `fx${index}`;
      expect(overlay).toHaveAttribute('data-style-id', id);
      // Q1-03：字面量 fx0–fx14 类是被断言对象。
      expect(overlay.classList.contains(fxClassName)).toBe(true);
      // CSS Modules 真实样式类同挂（styles.fxN 为哈希名）。
      const hashed = styles[fxClassName];
      expect(hashed).toBeTruthy();
      expect(overlay.classList.contains(hashed as string)).toBe(true);
      expectInlineColor(overlay, color);
      expect(overlay.textContent).toBe('好生意 · 看得见');
    },
  );

  it('FX_FIXTURE 自身满足 15 项、id 唯一且 fxClassName 顺序为 fx0–fx14', () => {
    expect(FX_FIXTURE).toHaveLength(15);
    expect(new Set(FX_FIXTURE.map((item) => item.id)).size).toBe(15);
    FX_FIXTURE.forEach((item, index) => {
      expect(item.fxClassName).toBe(`fx${index}`);
      expect(item.id).toMatch(/^[a-z0-9-]+$/);
    });
  });

  it('styleId=null（未选样式）：渲染基础层但不挂 data-style-id/fx 类', () => {
    render(<CaptionOverlay text="先输入后选样式" />);
    const overlay = screen.getByTestId(CAPTION_OVERLAY_TESTID);
    expect(overlay.getAttribute('data-style-id')).toBeNull();
    expect(
      Array.from(overlay.classList).some((name) => /^fx\d{1,2}$/.test(name)),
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

describe('DEV3-02 CaptionOverlay — 细粒度订阅与实时预览（FR-11-3）', () => {
  it('selectCaptionSnapshot 返回同一 caption 引用；无关 music 变更不重渲染', () => {
    const kernel = createEditorKernel();
    const doc = kernel.getDocument();
    expect(selectCaptionSnapshot(doc)).toBe(doc.caption);

    let renders = 0;
    function Probe() {
      renders += 1;
      const caption = useCaptionSnapshot(kernel);
      return (
        <div data-testid="probe">
          {caption.text}|{caption.styleId ?? 'null'}
        </div>
      );
    }
    render(<Probe />);
    expect(renders).toBe(1);
    const captionBefore = kernel.getDocument().caption;

    act(() => {
      const music = createSetMusicCommand({
        next: 'music-upbeat-commerce' as MusicIdValue,
        prev: null,
      });
      if (music.ok) kernel.dispatch(music.command);
    });
    // 无关文档变更：caption 引用不变 → useSyncExternalStore 跳过重渲染。
    expect(kernel.getDocument().caption).toBe(captionBefore);
    expect(renders).toBe(1);

    act(() => {
      const text = createSetCaptionTextCommand({ next: '夏季大促', prev: '' });
      if (text.ok) kernel.dispatch(text.command);
    });
    expect(renders).toBe(2);
    expect(screen.getByTestId('probe').textContent).toBe('夏季大促|null');
  });

  it('EditSession provisional 键入实时刷新（无需 commit），commit 后保持', () => {
    const kernel = createEditorKernel();
    seedCaption(kernel, '', 3);
    render(<KernelCaptionOverlay kernel={kernel} fxStyles={FX_FIXTURE} />);

    const session = kernel.beginEdit('setCaptionText');
    act(() => kernel.changeEdit(session, '实时文案'));
    expect(screen.getByTestId(CAPTION_OVERLAY_TESTID).textContent).toBe(
      '实时文案',
    );
    act(() => kernel.commitEdit(session));
    expect(screen.getByTestId(CAPTION_OVERLAY_TESTID).textContent).toBe(
      '实时文案',
    );
  });
});

describe('DEV3-02 CaptionOverlay — PLY-07 结构定位（computed-style 锁定项的源码锚点）', () => {
  it('根节点类承载 absolute/bottom22%/left+right5%/居中/pointer-events:none', () => {
    expect(CSS_FLAT).toContain('position:absolute');
    expect(CSS_FLAT).toContain('bottom:22%');
    expect(CSS_FLAT).toContain('left:5%');
    expect(CSS_FLAT).toContain('right:5%');
    expect(CSS_FLAT).toContain('text-align:center');
    expect(CSS_FLAT).toContain('pointer-events:none');
    // 组件实际挂了 Module 根类（真实浏览器中上述声明生效）。
    render(<CaptionOverlay text="定位" style={FX_FIXTURE[0]} />);
    const overlay = screen.getByTestId(CAPTION_OVERLAY_TESTID);
    expect(overlay.classList.contains(styles.overlay as string)).toBe(true);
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
    expect(CSS_FLAT).toContain('text-shadow:02px0#bf3d18');
    expect(CSS_FLAT).toContain('font-style:italic');
    expect(CSS_FLAT).toContain('text-shadow:006px#b465ff,0014px#7751ff');
  });
});

describe('DEV3-02 CaptionOverlay — 画框缩放（随 .edframe，不随原画比例）', () => {
  it('computeFrameScale：190px=1，等比放大，非法/0 宽回退 1', () => {
    expect(computeFrameScale(190)).toBe(1);
    expect(computeFrameScale(380)).toBe(2);
    expect(computeFrameScale(0)).toBe(1);
    expect(computeFrameScale(Number.NaN)).toBe(1);
  });

  it('frameScale 经 --caption-scale 驱动 calc 字号/内边距，CSS 含 calc 缩放', () => {
    render(<CaptionOverlay text="缩放" style={FX_FIXTURE[0]} frameScale={2} />);
    const overlay = screen.getByTestId(CAPTION_OVERLAY_TESTID);
    expect(overlay.style.getPropertyValue('--caption-scale')).toBe('2');
    expect(CSS_FLAT).toContain('font-size:calc(20px*var(--caption-scale,1))');
    expect(CSS_FLAT).toContain('padding:calc(9px*var(--caption-scale,1))');
  });
});

describe('DEV3-02 CaptionOverlay — 工厂与边界', () => {
  it('createCaptionOverlay 返回可挂载元素并正常订阅内核', () => {
    const kernel = createEditorKernel();
    seedCaption(kernel, '工厂挂载', 14);
    render(createCaptionOverlay(kernel, FX_FIXTURE));
    const overlay = screen.getByTestId(CAPTION_OVERLAY_TESTID);
    expect(overlay).toHaveAttribute('data-style-id', 'fx-neon-trend');
    expect(overlay.classList.contains('fx14')).toBe(true);
  });

  it('边界：组件源码只订阅内核，不 dispatch 命令、不碰 video', () => {
    const source = readFeatureFile('CaptionOverlay.tsx');
    expect(source).toContain('subscribeDocument');
    // 负向扫描先剥注释（文件头边界说明会以文字提及这些禁项）。
    const code = source
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/\/\/[^\n]*/g, '');
    expect(code).not.toMatch(/\.dispatch\s*\(/);
    expect(code).not.toContain('createSetCaption');
    expect(code).not.toContain('<video');
    expect(code).not.toContain('features/panels');
  });
});
