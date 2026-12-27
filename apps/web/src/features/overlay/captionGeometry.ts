/**
 * 画布花字拖动的几何纯函数（M1.5-B1；PRD §B3.2/§B3.3）。
 *
 * 坐标系：posX/posY 是**块中心锚点**相对 `.edframe` 的归一化坐标 0..1；
 * 像素换算只依赖画框矩形（getBoundingClientRect），因此全屏/嵌入口径一致
 * （同一矩形同一答案，TC-PLY-004 回归由纯函数保证）。
 *
 * 钳制口径（PRD §B3.3）：块外接矩形（文字测量 offsetWidth/Height）不出画，
 * 且四边最少留 4% 安全边（CAPTION_EDGE_MARGIN）；块比可用区还宽/高时中心回 0.5。
 *
 * 吸附口径：中心线 0.5 与三分线 0.333/0.667，6px 阈值；命中时引导线比例随结果
 * 返回，组件只负责渲染 studio-caption-guide。键盘微调不吸附（PRD 仅拖拽列参考线）。
 *
 * 本模块无 DOM 依赖（矩形/尺寸由调用方测量后传入），happy-dom 下可完整单测。
 */
import { CAPTION_EDGE_MARGIN } from '@hrvs/constants';

/** 吸附阈值（像素；PRD §B3.3）。 */
export const CAPTION_SNAP_DISTANCE_PX = 6;
/** 键盘微调：方向键 1px（PRD §B3.3）。 */
export const CAPTION_KEYBOARD_STEP_PX = 1;
/** 键盘微调：Shift+方向键 10px（PRD §B3.3）。 */
export const CAPTION_KEYBOARD_FINE_STEP_PX = 10;
/**
 * 吸附比例（字面量 0.333/0.667，PRD §B3.3）。顺序即优先级：等距时中心线优先，
 * 其后左/上三分线。
 */
export const CAPTION_SNAP_RATIOS = [0.5, 0.333, 0.667] as const;

export interface FrameRect {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

export interface NormalizedPoint {
  readonly posX: number;
  readonly posY: number;
}

export interface CaptionHalfSize {
  /** 块外接矩形半宽（归一化）。 */
  readonly halfW: number;
  /** 块外接矩形半高（归一化）。 */
  readonly halfH: number;
}

export interface CaptionGuideState {
  /** 命中的竖直参考线 x 比例（null=本轴未吸附）。 */
  readonly guideX: number | null;
  /** 命中的水平参考线 y 比例（null=本轴未吸附）。 */
  readonly guideY: number | null;
}

export type CaptionDragResult = NormalizedPoint & CaptionGuideState;

/** 三位小数字符串（data-pos-x/data-pos-y 冻结格式）。 */
export function formatPos(value: number): string {
  return value.toFixed(3);
}

/** 三位小数取整（落文档与 data 属性同源；0..1 边界由 core 工厂兜底校验）。 */
export function roundPos(value: number): number {
  return Math.round(value * 1000) / 1000;
}

/** 归一化值安全：非有限数回 0.5（中心），再夹 [0,1]。 */
function finiteOrCenter(value: number): number {
  if (!Number.isFinite(value)) return 0.5;
  return Math.min(1, Math.max(0, value));
}

/** 画框内客户端像素点 → 归一化（出画不夹，夹制走 clampCaptionCenter）。 */
export function clientPointToNormalized(
  clientX: number,
  clientY: number,
  frame: FrameRect,
): NormalizedPoint {
  if (frame.width <= 0 || frame.height <= 0) {
    return { posX: 0.5, posY: 0.78 };
  }
  return {
    posX: finiteOrCenter((clientX - frame.left) / frame.width),
    posY: finiteOrCenter((clientY - frame.top) / frame.height),
  };
}

/** 归一化中心 → 画框内客户端像素点。 */
export function normalizedToClientPoint(
  pos: NormalizedPoint,
  frame: FrameRect,
): { readonly x: number; readonly y: number } {
  return {
    x: frame.left + pos.posX * frame.width,
    y: frame.top + pos.posY * frame.height,
  };
}

/** 经文字测量的外接矩形 → 归一化半尺寸；0 尺寸画框回 0。 */
export function measuredHalfSize(
  size: { readonly offsetWidth: number; readonly offsetHeight: number },
  frame: { readonly width: number; readonly height: number },
): CaptionHalfSize {
  if (frame.width <= 0 || frame.height <= 0) return { halfW: 0, halfH: 0 };
  return {
    halfW: Math.max(0, size.offsetWidth / 2 / frame.width),
    halfH: Math.max(0, size.offsetHeight / 2 / frame.height),
  };
}

/**
 * 单轴安全边钳制：中心 ∈ [margin+half, 1−margin−half]；
 * 块比 1−2×margin 可用区还大（区间反向）时中心回 0.5。
 */
export function clampCaptionAxis(
  value: number,
  half: number,
  margin: number = CAPTION_EDGE_MARGIN,
): number {
  const min = margin + half;
  const max = 1 - margin - half;
  if (min > max) return 0.5;
  return Math.min(max, Math.max(min, finiteOrCenter(value)));
}

/** 双轴安全边钳制（外接矩形不出画 + 4% 安全边）。 */
export function clampCaptionCenter(
  pos: NormalizedPoint,
  half: CaptionHalfSize,
  margin: number = CAPTION_EDGE_MARGIN,
): NormalizedPoint {
  return {
    posX: clampCaptionAxis(pos.posX, half.halfW, margin),
    posY: clampCaptionAxis(pos.posY, half.halfH, margin),
  };
}

function nearestSnapRatio(
  value: number,
  spanPx: number,
  thresholdPx: number,
): number | null {
  if (spanPx <= 0) return null;
  let best: number | null = null;
  let bestDistance = thresholdPx;
  for (const ratio of CAPTION_SNAP_RATIOS) {
    const distance = Math.abs(value - ratio) * spanPx;
    // 等距时保留数组顺序（中心线优先）。
    if (
      distance < bestDistance ||
      (distance === bestDistance && best === null)
    ) {
      bestDistance = distance;
      best = ratio;
    }
  }
  return best;
}

/**
 * 拖拽落点计算：6px 吸附（中心线/三分线）后再做安全边钳制；吸附比例被钳制
 * 顶开（块太宽贴不到参考线）时不出引导线。返回值已取三位小数。
 */
export function resolveCaptionDrag(
  desired: NormalizedPoint,
  half: CaptionHalfSize,
  frame: FrameRect,
  thresholdPx: number = CAPTION_SNAP_DISTANCE_PX,
  margin: number = CAPTION_EDGE_MARGIN,
): CaptionDragResult {
  const rawX = finiteOrCenter(desired.posX);
  const rawY = finiteOrCenter(desired.posY);

  let guideX: number | null = null;
  let guideY: number | null = null;
  let nextX = clampCaptionAxis(rawX, half.halfW, margin);
  let nextY = clampCaptionAxis(rawY, half.halfH, margin);

  const snapX = nearestSnapRatio(rawX, frame.width, thresholdPx);
  if (snapX !== null) {
    const clampedSnap = clampCaptionAxis(snapX, half.halfW, margin);
    if (Math.abs(clampedSnap - snapX) < 1e-9) {
      nextX = snapX;
      guideX = snapX;
    }
  }
  const snapY = nearestSnapRatio(rawY, frame.height, thresholdPx);
  if (snapY !== null) {
    const clampedSnap = clampCaptionAxis(snapY, half.halfH, margin);
    if (Math.abs(clampedSnap - snapY) < 1e-9) {
      nextY = snapY;
      guideY = snapY;
    }
  }

  return {
    posX: roundPos(nextX),
    posY: roundPos(nextY),
    guideX,
    guideY,
  };
}

/**
 * 以拖拽起点（像素）+ 当前指针位置计算落点：中心位移等于指针位移。
 */
export function dragCaptionPosition(
  origin: NormalizedPoint,
  originClient: { readonly x: number; readonly y: number },
  clientX: number,
  clientY: number,
  half: CaptionHalfSize,
  frame: FrameRect,
  thresholdPx?: number,
): CaptionDragResult {
  if (frame.width <= 0 || frame.height <= 0) {
    return {
      posX: roundPos(finiteOrCenter(origin.posX)),
      posY: roundPos(finiteOrCenter(origin.posY)),
      guideX: null,
      guideY: null,
    };
  }
  const desired = clientPointToNormalized(
    normalizedToClientPoint(origin, frame).x + (clientX - originClient.x),
    normalizedToClientPoint(origin, frame).y + (clientY - originClient.y),
    frame,
  );
  return resolveCaptionDrag(desired, half, frame, thresholdPx);
}

export type CaptionNudgeDirection = 'left' | 'right' | 'up' | 'down';

/**
 * 键盘微调：方向键 1px、Shift 10px（按当前画框像素换算归一化增量）；
 * 只钳制不吸附；边界按键位置不变时返回 null（调用方不派命令、不入历史）。
 */
export function nudgeCaptionPosition(
  pos: NormalizedPoint,
  direction: CaptionNudgeDirection,
  fine: boolean,
  frame: FrameRect,
  half: CaptionHalfSize,
  margin: number = CAPTION_EDGE_MARGIN,
): NormalizedPoint | null {
  const stepPx = fine
    ? CAPTION_KEYBOARD_FINE_STEP_PX
    : CAPTION_KEYBOARD_STEP_PX;
  const deltaX =
    direction === 'left'
      ? -stepPx / frame.width
      : direction === 'right'
        ? stepPx / frame.width
        : 0;
  const deltaY =
    direction === 'up'
      ? -stepPx / frame.height
      : direction === 'down'
        ? stepPx / frame.height
        : 0;
  const next = clampCaptionCenter(
    { posX: pos.posX + deltaX, posY: pos.posY + deltaY },
    half,
    margin,
  );
  const rounded = { posX: roundPos(next.posX), posY: roundPos(next.posY) };
  if (
    rounded.posX === roundPos(pos.posX) &&
    rounded.posY === roundPos(pos.posY)
  ) {
    return null;
  }
  return rounded;
}

/** 轴对齐矩形（getBoundingClientRect 形状的最小子集）。 */
export interface AxisRect {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
  readonly id: string;
}

/**
 * 未选中 overlay（pointer-events:none）的几何命中测试：浏览器命中跳过它们，
 * 由画框 capture 监听补偿「首次点文字仅选中」。z 序=数组序（后者在上），
 * 重叠点取最上层。
 */
export function hitTestCaptionRects(
  rects: readonly AxisRect[],
  clientX: number,
  clientY: number,
): string | null {
  for (let index = rects.length - 1; index >= 0; index -= 1) {
    const rect = rects[index];
    if (rect === undefined) continue;
    if (
      clientX >= rect.left &&
      clientX <= rect.right &&
      clientY >= rect.top &&
      clientY <= rect.bottom
    ) {
      return rect.id;
    }
  }
  return null;
}
