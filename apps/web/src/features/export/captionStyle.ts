/**
 * 花字 fx0–fx14 → Canvas2D 静态等价映射（PRD §B3.2/§B3.3；ADR-0012 §5.1）。
 *
 * 唯一视觉事实源：
 * - 枚举/颜色/字重/装饰：`@hrvs/constants` FX_STYLES（FR-11-5 冻结）；
 * - 可绘制的 CSS 细节：apps/web/src/features/overlay/Overlay.module.css
 *   （.overlay 基础规则 + .fx0–.fx14 差异规则）。
 *
 * 成片为**静态等价**：popfx 的 scale .95↔1.08 是 CSS 入场/循环动画，
 * PRD §B1.8 明示导出不烧动画，故本映射不含时间维（绘制时钟不影响字形）。
 *
 * 比例口径与预览同源：预览 CaptionOverlay `font-size = 20px × frameWidth/190`
 * （PROTOTYPE_FRAME_WIDTH_PX=190、基准字号 20），导出画布宽 W 即画框宽，
 * 故导出缩放 s = W/190，表内所有原型 px（字号/内边距/圆角/描边/阴影/字距）
 * 统一乘 s，保证 720/1080/480 档与不同画幅下相对画框比例一致。
 */
import { FX_STYLES } from '@hrvs/constants';
import type { FxId } from '@hrvs/constants';

/** 与 CaptionOverlay.tsx 冻结常量保持一致（其单测有 parity 断言）。 */
export const CAPTION_BASE_FONT_PX = 20;
export const CAPTION_PROTOTYPE_FRAME_WIDTH_PX = 190;
/** CSS .overlay line-height:1.4。 */
export const CAPTION_LINE_HEIGHT_RATIO = 1.4;
/** CSS .overlay padding: calc(9px * scale)。 */
export const CAPTION_BASE_PADDING_PX = 9;
/** CSS .overlay border-radius: calc(7px * scale)。 */
export const CAPTION_BASE_RADIUS_PX = 7;

const SANS_FONT_FAMILY =
  '"PingFang SC", "Microsoft YaHei", "Noto Sans CJK SC", "Hiragino Sans GB", sans-serif';
const SERIF_FONT_FAMILY =
  'Georgia, "Times New Roman", "Songti SC", "SimSun", "Noto Serif CJK SC", serif';

export interface CaptionShadowLayer {
  readonly color: string;
  /** 原型 px（绘制时乘画布缩放）。 */
  readonly offsetX: number;
  readonly offsetY: number;
  readonly blur: number;
}

export interface ResolvedCaptionStyle {
  readonly fxId: FxId | null;
  readonly color: string;
  readonly fontWeight: 400 | 700 | 900;
  readonly fontStyle: 'normal' | 'italic';
  readonly fontFamily: string;
  /** CSS .overlay 恒有深色底 #282a38（fx0 即默认外观）。 */
  readonly background: string;
  readonly paddingPx: number;
  readonly radiusPx: number;
  /** 原型 px；0 = 无边框。 */
  readonly borderColor: string | null;
  readonly borderWidthPx: number;
  /** 原型 px；null = 无描边。 */
  readonly strokeColor: string | null;
  readonly strokeWidthPx: number;
  /** 原型 px。 */
  readonly letterSpacingPx: number;
  /** 有序多层阴影（Canvas 逐层 fillText 模拟 text-shadow 列表）。 */
  readonly shadows: readonly CaptionShadowLayer[];
}

const BASE_BACKGROUND = '#282a38';
const BASE_SHADOW: CaptionShadowLayer = {
  color: '#000000',
  offsetX: 1,
  offsetY: 2,
  blur: 2,
};
const CYAN_GLOW: CaptionShadowLayer = {
  color: 'cyan',
  offsetX: 0,
  offsetY: 0,
  blur: 8,
};

const FX_BY_ID = new Map<FxId, (typeof FX_STYLES)[number]>(
  FX_STYLES.map((style) => [style.id, style]),
);

/**
 * fx id → Canvas 静态样式。`styleId === null` 用 .overlay 默认外观
 * （#ffe34d/900/深底/黑投影）；未知 id 按 FR-13-4 回退 FX_STYLES[0]（fx0）。
 */
export function resolveCaptionStyle(
  styleId: FxId | null,
): ResolvedCaptionStyle {
  const fx =
    styleId === null ? undefined : (FX_BY_ID.get(styleId) ?? FX_STYLES[0]);
  const fxClass = fx?.fxClassName ?? null;
  const decoration = fx?.decoration;

  const italic = decoration?.italic ?? false;
  const weight = decoration?.fontWeight ?? 900;
  const color = fx?.color ?? '#ffe34d';
  const serif = decoration?.fontFamily === 'serif';

  let borderColor: string | null = null;
  let borderWidthPx = 0;
  if (decoration?.border) {
    // 冻结串形如 '2px solid #fc88c0'（fx8）。
    const match = /^(\d+(?:\.\d+)?)px\s+\w+\s+(#?[0-9a-fA-F]+)$/.exec(
      decoration.border,
    );
    if (match) {
      borderWidthPx = Number(match[1]);
      borderColor = match[2] ?? null;
    }
  }

  let strokeColor: string | null = null;
  let strokeWidthPx = 0;
  let shadows: readonly CaptionShadowLayer[] = [BASE_SHADOW];
  let letterSpacingPx = decoration?.letterSpacingPx ?? 0;

  switch (fxClass) {
    case 'fx3':
    case 'fx6':
      // 青色外发光替换基础黑投影（CSS 同名属性整体覆盖）。
      shadows = [CYAN_GLOW];
      break;
    case 'fx10':
      // -webkit-text-stroke: 0.5px #ffd856；红/橙双层投影。
      strokeColor = '#ffd856';
      strokeWidthPx = 0.5;
      shadows = [
        { color: '#b51d22', offsetX: 2, offsetY: 2, blur: 0 },
        { color: '#ffae42', offsetX: 0, offsetY: 0, blur: 12 },
      ];
      break;
    case 'fx11':
      // 字距 1px；金色外发光 + 暗金投影。
      letterSpacingPx = 1;
      shadows = [
        { color: '#8a5a16', offsetX: 0, offsetY: 1, blur: 2 },
        { color: '#f6c96c', offsetX: 0, offsetY: 0, blur: 10 },
      ];
      break;
    case 'fx12':
      shadows = [{ color: '#25233b', offsetX: 0, offsetY: 2, blur: 5 }];
      break;
    case 'fx13':
      shadows = [{ color: '#bf3d18', offsetX: 0, offsetY: 2, blur: 0 }];
      break;
    case 'fx14':
      shadows = [
        { color: '#b465ff', offsetX: 0, offsetY: 0, blur: 6 },
        { color: '#7751ff', offsetX: 0, offsetY: 0, blur: 14 },
      ];
      break;
    default:
      // fx0/1/2/4/5/7/8/9：基础黑投影（fx8 另有边框，fx2/7 斜体，fx5 serif）。
      break;
  }

  return {
    fxId: fx?.id ?? null,
    color,
    fontWeight: weight === 900 ? 900 : weight === 700 ? 700 : 400,
    fontStyle: italic ? 'italic' : 'normal',
    fontFamily: serif ? SERIF_FONT_FAMILY : SANS_FONT_FAMILY,
    background: BASE_BACKGROUND,
    paddingPx: CAPTION_BASE_PADDING_PX,
    radiusPx: CAPTION_BASE_RADIUS_PX,
    borderColor,
    borderWidthPx,
    strokeColor,
    strokeWidthPx,
    letterSpacingPx,
    shadows,
  };
}

/** 画布宽 → 花字相对缩放（与预览 frameWidth/190 同口径）。 */
export function captionScaleForWidth(canvasWidth: number): number {
  if (!(Number.isFinite(canvasWidth) && canvasWidth > 0)) return 1;
  return canvasWidth / CAPTION_PROTOTYPE_FRAME_WIDTH_PX;
}

/** 构造 Canvas2D font 串（字号已为设备像素）。 */
export function buildCaptionFont(
  style: ResolvedCaptionStyle,
  fontSizePx: number,
): string {
  return `${style.fontStyle} ${style.fontWeight} ${fontSizePx}px ${style.fontFamily}`;
}

/**
 * 按最大文本宽贪心折行（混合 CJK 逐字、拉丁按词；空白折叠，与 HTML
 * 默认 white-space:normal 的折叠语义一致）。measure 由调用方注入
 * （ctx.measureText.bind(ctx)），纯函数单测可传假测量。
 */
export function wrapCaptionText(
  text: string,
  maxWidthPx: number,
  measure: (line: string) => number,
): readonly string[] {
  const collapsed = text.replace(/\s+/g, ' ').trim();
  if (collapsed === '') return [];
  if (!(maxWidthPx > 0) || measure(collapsed) <= maxWidthPx) {
    return [collapsed];
  }

  // 切分为：拉丁/数字词、单个 CJK/全角字符、空白。
  const tokens: string[] = [];
  const tokenRe =
    /[A-Za-z0-9][A-Za-z0-9'’.,!?%+\-*/=:;#&@_]*|[\u3400-\u9fff\uf900-\ufaff\uff00-\uffef]|\s+/g;
  let last = 0;
  for (const match of collapsed.matchAll(tokenRe)) {
    const index = match.index ?? 0;
    if (index > last) tokens.push(collapsed.slice(last, index));
    tokens.push(match[0]);
    last = index + match[0].length;
  }
  if (last < collapsed.length) tokens.push(collapsed.slice(last));

  const lines: string[] = [];
  let line = '';
  const append = (token: string): void => {
    const candidate = line + token;
    if (line === '' || measure(candidate) <= maxWidthPx) {
      line = candidate;
      return;
    }
    lines.push(line.trimEnd());
    line = token.trimStart();
  };

  for (const token of tokens) {
    if (/^\s+$/.test(token)) {
      if (line !== '' && !line.endsWith(' ')) append(' ');
      continue;
    }
    append(token);
  }
  if (line.trim() !== '') lines.push(line.trim());
  return lines.length > 0 ? lines : [collapsed];
}
