/**
 * 场景绘制的纯几何部分（PRD §B1.8；ADR-0012 §5.1）。
 *
 * C1 canvas 绘制与预览布局**必须共用本模块**（避免"预览一套、导出一套"）：
 * - contain：横屏素材进竖屏画布按 min(W/vw, H/vh) 等比缩放居中，余区黑底
 *   （letterbox/pillarbox，canvas 黑底天然成边）；
 * - 花字：posX/posY 为块中心归一化坐标（0..1），结合 C1 测量的文字外接
 *   像素尺寸给出绘制矩形；外接矩形钳在画框安全边内（PRD §B3.3 4% 边）。
 * Canvas 2D 实际绘制（字体回退栈/描边/fx0–14 静态等价）留给 C1。
 */
import { CAPTION_EDGE_MARGIN } from '@hrvs/constants';

export interface PixelRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface Size {
  readonly width: number;
  readonly height: number;
}

export interface SceneLayout {
  readonly canvas: PixelRect;
  /** 源视频 contain 后的目标矩形（drawImage 入参）。 */
  readonly video: PixelRect;
  readonly scale: number;
  /** 四条黑边厚度（contain 居中后两侧可能为 0）。 */
  readonly letterbox: {
    readonly top: number;
    readonly right: number;
    readonly bottom: number;
    readonly left: number;
  };
}

/**
 * contain 目标矩形：等比缩放（不裁剪不拉伸）、居中。
 * 源尺寸非正数（探测缺失防御）→ 视频矩形 0×0 居中、全幅黑边。
 */
export function layoutScene(canvas: Size, video: Size): SceneLayout {
  const canvasRect: PixelRect = {
    x: 0,
    y: 0,
    width: canvas.width,
    height: canvas.height,
  };
  const valid = video.width > 0 && video.height > 0;
  const scale = valid
    ? Math.min(canvas.width / video.width, canvas.height / video.height)
    : 0;
  const width = valid ? video.width * scale : 0;
  const height = valid ? video.height * scale : 0;
  const x = (canvas.width - width) / 2;
  const y = (canvas.height - height) / 2;
  return {
    canvas: canvasRect,
    video: { x, y, width, height },
    scale,
    letterbox: {
      top: y,
      left: x,
      right: canvas.width - (x + width),
      bottom: canvas.height - (y + height),
    },
  };
}

export interface CaptionPlacement {
  /** 归一化中心直接换算的像素中心（未钳；与预览 left/top+translate(-50%) 同源）。 */
  readonly centerX: number;
  readonly centerY: number;
  /** 外接矩形（已按安全边钳制，绘制/fillText 测量对齐用）。 */
  readonly rect: PixelRect;
}

export interface CaptionPlacementInput extends Size {
  /** 块中心归一化坐标 0..1。 */
  readonly posX: number;
  readonly posY: number;
  /** C1 canvas measureText 测得的文字外接像素尺寸。 */
  readonly textWidth: number;
  readonly textHeight: number;
  /** 安全边（归一化短边比例）；缺省 CAPTION_EDGE_MARGIN(0.04)，传 0 关闭钳制。 */
  readonly edgeMargin?: number;
}

/**
 * 花字像素定位：center=(posX×W, posY×H)，外接矩形以中心对称，
 * 再整体钳到 [margin, W−margin]×[margin, H−margin]（钳制时中心随之平移，
 * 与 PRD §B3.3「外接矩形不出画、最少留 4% 安全边」同口径）。
 */
export function layoutCaption(input: CaptionPlacementInput): CaptionPlacement {
  const centerX = input.posX * input.width;
  const centerY = input.posY * input.height;
  const halfW = input.textWidth / 2;
  const halfH = input.textHeight / 2;
  const margin =
    input.edgeMargin === undefined
      ? CAPTION_EDGE_MARGIN * Math.min(input.width, input.height)
      : input.edgeMargin;

  const minX = Math.max(margin, centerX - halfW);
  const minY = Math.max(margin, centerY - halfH);
  const maxX = Math.min(input.width - margin, centerX + halfW);
  const maxY = Math.min(input.height - margin, centerY + halfH);

  // 文字宽/高大于可用区域时，max<min：退化为贴边（不产生负宽矩形）。
  const rectX = maxX >= minX ? minX : margin;
  const rectY = maxY >= minY ? minY : margin;
  const rectRight = maxX >= minX ? maxX : input.width - margin;
  const rectBottom = maxY >= minY ? maxY : input.height - margin;

  return {
    centerX,
    centerY,
    rect: {
      x: rectX,
      y: rectY,
      width: rectRight - rectX,
      height: rectBottom - rectY,
    },
  };
}
