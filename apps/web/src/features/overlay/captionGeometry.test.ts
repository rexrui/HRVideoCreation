/**
 * M1.5-B1 花字几何纯函数单测（PRD §B3.2/§B3.3；TC-M15-026/027 几何口径）。
 *
 * 不依赖 DOM 布局：FrameRect/尺寸全部由用例构造，故全屏（720×1280）与窗口
 * （400×800）同一相对点必须得到同一归一化坐标（TC-PLY-004 回归的纯函数保证）。
 */
import { describe, expect, it } from 'vitest';

import { CAPTION_EDGE_MARGIN } from '@hrvs/constants';

import {
  CAPTION_KEYBOARD_FINE_STEP_PX,
  CAPTION_KEYBOARD_STEP_PX,
  CAPTION_SNAP_DISTANCE_PX,
  CAPTION_SNAP_RATIOS,
  clampCaptionAxis,
  clampCaptionCenter,
  clientPointToNormalized,
  dragCaptionPosition,
  formatPos,
  hitTestCaptionRects,
  measuredHalfSize,
  nudgeCaptionPosition,
  resolveCaptionDrag,
  roundPos,
} from './captionGeometry';
import type { AxisRect, FrameRect } from './captionGeometry';

const FRAME: FrameRect = { left: 100, top: 50, width: 400, height: 800 };
const FULLSCREEN_FRAME: FrameRect = {
  left: 0,
  top: 0,
  width: 720,
  height: 1280,
};
const HALF = { halfW: 0.15, halfH: 0.0275 }; // 120×44 块在 400×800 画框

describe('M1.5-B1 坐标换算（中心锚点 0..1；全屏同口径）', () => {
  it('clientPointToNormalized：画框左上/中心/右下与 frame.left/top 偏移', () => {
    expect(clientPointToNormalized(100, 50, FRAME)).toEqual({
      posX: 0,
      posY: 0,
    });
    expect(clientPointToNormalized(300, 450, FRAME)).toEqual({
      posX: 0.5,
      posY: 0.5,
    });
    expect(clientPointToNormalized(500, 850, FRAME)).toEqual({
      posX: 1,
      posY: 1,
    });
  });

  it('全屏 720×1280 与窗口 400×800：同一相对位置归一化一致（ResizeObserver 口径）', () => {
    const windowPoint = clientPointToNormalized(
      FRAME.left + FRAME.width * 0.78,
      FRAME.top + FRAME.height * 0.3,
      FRAME,
    );
    const fullPoint = clientPointToNormalized(
      FULLSCREEN_FRAME.width * 0.78,
      FULLSCREEN_FRAME.height * 0.3,
      FULLSCREEN_FRAME,
    );
    expect(windowPoint.posX).toBeCloseTo(fullPoint.posX, 12);
    expect(windowPoint.posY).toBeCloseTo(fullPoint.posY, 12);
  });

  it('零尺寸画框回退默认 (0.5,0.78)；非有限值夹 [0,1]', () => {
    expect(
      clientPointToNormalized(10, 10, { left: 0, top: 0, width: 0, height: 0 }),
    ).toEqual({ posX: 0.5, posY: 0.78 });
    const nonFinite = clientPointToNormalized(
      Number.NaN,
      Number.POSITIVE_INFINITY,
      FRAME,
    );
    expect(nonFinite.posX).toBe(0.5);
    expect(nonFinite.posY).toBe(0.5);
    const outOfRange = clientPointToNormalized(5000, -5000, FRAME);
    expect(outOfRange.posX).toBe(1);
    expect(outOfRange.posY).toBe(0);
  });

  it('formatPos 三位小数；roundPos 与 data 属性同源', () => {
    expect(formatPos(0.5)).toBe('0.500');
    expect(formatPos(0.78)).toBe('0.780');
    expect(formatPos(1 / 3)).toBe('0.333');
    expect(roundPos(0.123456)).toBe(0.123);
  });

  it('measuredHalfSize：offset 尺寸 → 归一化半尺寸；零画框回 0', () => {
    expect(
      measuredHalfSize({ offsetWidth: 120, offsetHeight: 44 }, FRAME),
    ).toEqual(HALF);
    expect(
      measuredHalfSize(
        { offsetWidth: 120, offsetHeight: 44 },
        { width: 0, height: 0 },
      ),
    ).toEqual({ halfW: 0, halfH: 0 });
  });
});

describe('M1.5-B1 4% 安全边 + 外接矩形不出画钳制', () => {
  it('单轴：中心区间 [margin+half, 1-margin-half]', () => {
    expect(clampCaptionAxis(0.5, 0.15)).toBe(0.5);
    expect(clampCaptionAxis(0.99, 0.15)).toBeCloseTo(0.81, 12); // 1-.04-.15
    expect(clampCaptionAxis(0.01, 0.15)).toBeCloseTo(0.19, 12); // .04+.15
  });

  it('块比可用区还宽（min>max）时中心回 0.5', () => {
    expect(clampCaptionAxis(0.2, 0.6)).toBe(0.5);
  });

  it('双轴钳制：拖到右上角外，外接矩形仍在安全边内', () => {
    const clamped = clampCaptionCenter(
      { posX: 1.4, posY: -0.4 },
      HALF,
      CAPTION_EDGE_MARGIN,
    );
    expect(clamped.posX).toBeCloseTo(0.81, 12);
    expect(clamped.posY).toBeCloseTo(0.0675, 12);
    // 外接矩形右/上缘不越 0.96/0.04。
    expect(clamped.posX + HALF.halfW).toBeLessThanOrEqual(0.96 + 1e-12);
    expect(clamped.posY - HALF.halfH).toBeGreaterThanOrEqual(0.04 - 1e-12);
  });
});

describe('M1.5-B1 中心/三分线 6px 吸附 + studio-caption-guide 口径', () => {
  it('x 距中线 3px：吸附 0.5 并回 guideX；y 远离参考线不吸附', () => {
    const result = resolveCaptionDrag(
      { posX: 0.5075, posY: 0.3 }, // 0.0075*400=3px
      HALF,
      FRAME,
    );
    expect(result.posX).toBe(0.5);
    expect(result.guideX).toBe(0.5);
    expect(result.guideY).toBeNull();
  });

  it('x 距三分线 4px：吸附 0.333；距 8px 不吸附（阈值 6）', () => {
    const near = resolveCaptionDrag({ posX: 0.343, posY: 0.5 }, HALF, FRAME);
    // |0.343-0.333|*400 = 4px
    expect(near.guideX).toBe(0.333);
    expect(near.posX).toBe(0.333);

    const far = resolveCaptionDrag({ posX: 0.353, posY: 0.5 }, HALF, FRAME);
    // |0.353-0.333|*400 = 8px
    expect(far.guideX).toBeNull();
  });

  it('吸附比例冻结为中心线 0.5 优先、其后三分线 0.333/0.667', () => {
    expect([...CAPTION_SNAP_RATIOS]).toEqual([0.5, 0.333, 0.667]);
    expect(CAPTION_SNAP_DISTANCE_PX).toBe(6);
  });

  it('吸附位置被安全边钳制顶开时不出引导线（块太宽贴不到参考线）', () => {
    const wide = { halfW: 0.45, halfH: 0.02 };
    const result = resolveCaptionDrag({ posX: 0.5, posY: 0.5 }, wide, FRAME);
    // 0.5 吸附后钳制区间 [0.49,0.51]，0.5 仍可贴；换 0.333：min=.49 > .333 被顶开。
    const third = resolveCaptionDrag({ posX: 0.333, posY: 0.5 }, wide, FRAME);
    expect(third.guideX).toBeNull();
    expect(result.guideX).toBe(0.5);
  });

  it('dragCaptionPosition：中心位移=指针位移；零画框回原位无 guide', () => {
    const result = dragCaptionPosition(
      { posX: 0.5, posY: 0.78 },
      { x: 200, y: 624 },
      240, // +40px → +0.1
      544, // -80px → -0.1
      HALF,
      FRAME,
    );
    expect(result.posX).toBe(0.6);
    expect(result.posY).toBe(0.68);

    const frozen = dragCaptionPosition(
      { posX: 0.5, posY: 0.78 },
      { x: 0, y: 0 },
      100,
      100,
      HALF,
      { left: 0, top: 0, width: 0, height: 0 },
    );
    expect(frozen).toEqual({
      posX: 0.5,
      posY: 0.78,
      guideX: null,
      guideY: null,
    });
  });
});

describe('M1.5-B1 键盘微调（1px / Shift 10px，只钳不吸附）', () => {
  it('常量冻结：1 与 10', () => {
    expect(CAPTION_KEYBOARD_STEP_PX).toBe(1);
    expect(CAPTION_KEYBOARD_FINE_STEP_PX).toBe(10);
  });

  it('→ 1px：归一化增量 1/width；Shift+→ 10px', () => {
    const one = nudgeCaptionPosition(
      { posX: 0.5, posY: 0.78 },
      'right',
      false,
      FRAME,
      HALF,
    );
    expect(one?.posX).toBe(roundPos(0.5 + 1 / 400));
    const ten = nudgeCaptionPosition(
      { posX: 0.5, posY: 0.78 },
      'right',
      true,
      FRAME,
      HALF,
    );
    expect(ten?.posX).toBe(roundPos(0.5 + 10 / 400));
  });

  it('←/↑ 负向；↓ 正向；Y 按 height 折算', () => {
    expect(
      nudgeCaptionPosition(
        { posX: 0.5, posY: 0.78 },
        'left',
        false,
        FRAME,
        HALF,
      )?.posX,
    ).toBe(roundPos(0.5 - 1 / 400));
    expect(
      nudgeCaptionPosition({ posX: 0.5, posY: 0.78 }, 'up', true, FRAME, HALF)
        ?.posY,
    ).toBe(roundPos(0.78 - 10 / 800));
    expect(
      nudgeCaptionPosition(
        { posX: 0.5, posY: 0.78 },
        'down',
        false,
        FRAME,
        HALF,
      )?.posY,
    ).toBe(roundPos(0.78 + 1 / 800));
  });

  it('边界按键位置不变时返回 null（调用方不派命令、不入历史）', () => {
    // halfW=.15 → 左钳 0.19；从 0.19 再按 ← 被夹回 0.19，三位取整相同 → null。
    expect(
      nudgeCaptionPosition(
        { posX: 0.19, posY: 0.5 },
        'left',
        false,
        FRAME,
        HALF,
      ),
    ).toBeNull();
  });
});

describe('M1.5-B1 未选中 overlay 几何命中（首次点文字仅选中）', () => {
  const rects: AxisRect[] = [
    { id: 'a', left: 0, top: 600, right: 120, bottom: 644 },
    { id: 'b', left: 100, top: 600, right: 220, bottom: 644 }, // 与 a 重叠
  ];

  it('命中返回 id；重叠点取数组序最上层（后者）', () => {
    expect(hitTestCaptionRects(rects, 50, 622)).toBe('a');
    expect(hitTestCaptionRects(rects, 110, 622)).toBe('b');
    expect(hitTestCaptionRects(rects, 300, 622)).toBeNull();
  });

  it('边界闭区间（边缘也算命中）', () => {
    expect(hitTestCaptionRects(rects, 0, 600)).toBe('a');
    expect(hitTestCaptionRects(rects, 220, 644)).toBe('b');
  });
});
