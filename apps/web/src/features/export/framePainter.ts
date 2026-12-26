/**
 * 导出帧 Canvas2D 绘制（ADR-0012 §5.1；任务 C1-2）。
 *
 * 顺序固定：黑底 → contain 视频（{@link layoutScene}，黑边由黑底天然产生）
 * → 花字（帧内数组序即 z 序，{@link layoutCaption} 安全边钳制 +
 * {@link resolveCaptionStyle} fx0–14 静态等价）。
 *
 * 与预览的共用面：坐标/测量几何全部走 features/export/sceneLayout；
 * 字号缩放与 CaptionOverlay 的 20×width/190 同口径（见 captionStyle）。
 * popfx 动画按 PRD §B1.8 为静态，不实现时间维。
 */
import { CAPTION_EDGE_MARGIN } from '@hrvs/constants';

import {
  buildCaptionFont,
  CAPTION_BASE_FONT_PX,
  CAPTION_LINE_HEIGHT_RATIO,
  captionScaleForWidth,
  resolveCaptionStyle,
  wrapCaptionText,
} from './captionStyle';
import type { ResolvedCaptionStyle } from './captionStyle';
import { layoutCaption, layoutScene } from './sceneLayout';
import type { ExportFrame, ScheduledCaption } from './schedule';

export interface PaintableVideo {
  readonly videoWidth: number;
  readonly videoHeight: number;
}

export interface PaintFrameInput {
  readonly ctx: CanvasRenderingContext2D;
  readonly width: number;
  readonly height: number;
  readonly video: CanvasImageSource & PaintableVideo;
  readonly frame: ExportFrame;
  /** 测试/手跑 harness 钩子：整帧绘制完成、VideoFrame 构造前回调。 */
  readonly onAfterPaint?: (info: {
    readonly ctx: CanvasRenderingContext2D;
    readonly frame: ExportFrame;
    /** 本帧取帧源 video（harness 做源帧指纹/像素比对）。 */
    readonly video: CanvasImageSource & PaintableVideo;
  }) => void;
}

/** 画圆角矩形路径（不依赖较新的 ctx.roundRect，fake/老引擎安全）。 */
function roundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number,
): void {
  const r = Math.max(0, Math.min(radius, width / 2, height / 2));
  ctx.beginPath();
  if (r === 0) {
    ctx.rect(x, y, width, height);
    return;
  }
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + width, y, x + width, y + height, r);
  ctx.arcTo(x + width, y + height, x, y + height, r);
  ctx.arcTo(x, y + height, x, y, r);
  ctx.arcTo(x, y, x + width, y, r);
  ctx.closePath();
}

interface MeasuredCaption {
  readonly caption: ScheduledCaption;
  readonly style: ResolvedCaptionStyle;
  readonly lines: readonly string[];
  readonly fontSize: number;
  readonly lineHeight: number;
  readonly pad: number;
  readonly border: number;
  readonly boxWidth: number;
  readonly boxHeight: number;
}

/** 测量单个花字块的折行/外接盒（导出纯测量面，单测可直接断言）。 */
export function measureCaption(
  ctx: CanvasRenderingContext2D,
  caption: ScheduledCaption,
  canvasWidth: number,
  canvasHeight: number,
): MeasuredCaption {
  const style = resolveCaptionStyle(caption.styleId);
  const scale = captionScaleForWidth(canvasWidth);
  const fontSize = CAPTION_BASE_FONT_PX * scale;
  const lineHeight = fontSize * CAPTION_LINE_HEIGHT_RATIO;
  const pad = style.paddingPx * scale;
  const border = style.borderWidthPx * scale;

  ctx.save();
  ctx.font = buildCaptionFont(style, fontSize);
  if (style.letterSpacingPx > 0 && 'letterSpacing' in ctx) {
    (
      ctx as CanvasRenderingContext2D & { letterSpacing: string }
    ).letterSpacing = `${style.letterSpacingPx * scale}px`;
  }
  const margin = CAPTION_EDGE_MARGIN * Math.min(canvasWidth, canvasHeight);
  const maxTextWidth = Math.max(
    1,
    canvasWidth - 2 * margin - 2 * pad - 2 * border,
  );
  const lines = wrapCaptionText(
    caption.text,
    maxTextWidth,
    (value) => ctx.measureText(value).width,
  );
  let textWidth = 0;
  for (const line of lines) {
    textWidth = Math.max(textWidth, ctx.measureText(line).width);
  }
  ctx.restore();

  const boxWidth = textWidth + 2 * pad + 2 * border;
  const boxHeight = lines.length * lineHeight + 2 * pad + 2 * border;
  return {
    caption,
    style,
    lines,
    fontSize,
    lineHeight,
    pad,
    border,
    boxWidth,
    boxHeight,
  };
}

function paintCaption(
  ctx: CanvasRenderingContext2D,
  measured: MeasuredCaption,
  canvasWidth: number,
  canvasHeight: number,
): void {
  const { style, lines, fontSize, lineHeight, pad, border } = measured;
  const placement = layoutCaption({
    width: canvasWidth,
    height: canvasHeight,
    posX: measured.caption.posX,
    posY: measured.caption.posY,
    textWidth: measured.boxWidth,
    textHeight: measured.boxHeight,
  });
  const box = placement.rect;
  const scale = captionScaleForWidth(canvasWidth);

  ctx.save();

  // 背景圆角盒（.overlay 恒有 #282a38 底；fx8 另有 2px #fc88c0 边框）。
  roundedRectPath(
    ctx,
    box.x,
    box.y,
    box.width,
    box.height,
    style.radiusPx * scale,
  );
  ctx.fillStyle = style.background;
  ctx.fill();
  if (style.borderColor && border > 0) {
    ctx.lineWidth = border;
    ctx.strokeStyle = style.borderColor;
    ctx.stroke();
  }

  // 字形测量状态（font/字距/对齐/基线）。
  ctx.font = buildCaptionFont(style, fontSize);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';
  if (style.letterSpacingPx > 0 && 'letterSpacing' in ctx) {
    (
      ctx as CanvasRenderingContext2D & { letterSpacing: string }
    ).letterSpacing = `${style.letterSpacingPx * scale}px`;
  }

  const textCenterX = box.x + box.width / 2;
  const textTop = box.y + border + pad;
  const drawLines = (): void => {
    lines.forEach((line, index) => {
      const centerY = textTop + lineHeight * (index + 0.5);
      ctx.fillText(line, textCenterX, centerY);
    });
  };

  // 多层 text-shadow：逐层设置 shadow 后填充（阴影落在字形外）。
  for (const shadow of style.shadows) {
    ctx.shadowColor = shadow.color;
    ctx.shadowOffsetX = shadow.offsetX * scale;
    ctx.shadowOffsetY = shadow.offsetY * scale;
    ctx.shadowBlur = shadow.blur * scale;
    ctx.fillStyle = style.color;
    drawLines();
  }

  // 描边（fx10 0.5px #ffd856）+ 无阴影最终填充，保证字形清晰压在阴影上。
  ctx.shadowColor = 'transparent';
  ctx.shadowBlur = 0;
  ctx.shadowOffsetX = 0;
  ctx.shadowOffsetY = 0;
  if (style.strokeColor && style.strokeWidthPx > 0) {
    ctx.lineWidth = style.strokeWidthPx * scale;
    ctx.strokeStyle = style.strokeColor;
    lines.forEach((line, index) => {
      const centerY = textTop + lineHeight * (index + 0.5);
      ctx.strokeText(line, textCenterX, centerY);
    });
  }
  ctx.fillStyle = style.color;
  drawLines();

  ctx.restore();
}

/**
 * 绘制一帧到离屏/可见 canvas。调用方负责 canvas 尺寸已置为目标画布、
 * 上下文以 `{ alpha: false }` 获取（黑底不透明，避免 yuv420p 歧义）。
 */
export function paintExportFrame(input: PaintFrameInput): void {
  const { ctx, width, height, video, frame } = input;

  ctx.save();
  ctx.globalAlpha = 1;
  ctx.fillStyle = '#000000';
  ctx.fillRect(0, 0, width, height);

  if (video.videoWidth > 0 && video.videoHeight > 0) {
    const layout = layoutScene(
      { width, height },
      { width: video.videoWidth, height: video.videoHeight },
    );
    const rect = layout.video;
    ctx.drawImage(
      video,
      Math.round(rect.x),
      Math.round(rect.y),
      Math.round(rect.width),
      Math.round(rect.height),
    );
  }

  // 帧内 captions 已按 captionBlocks 数组序（z 序）排列。
  for (const caption of frame.captions) {
    const measured = measureCaption(ctx, caption, width, height);
    paintCaption(ctx, measured, width, height);
  }

  ctx.restore();
  input.onAfterPaint?.({ ctx, frame, video });
}
