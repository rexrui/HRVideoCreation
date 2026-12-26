import { describe, expect, it } from 'vitest';

import { FX_STYLES } from '@hrvs/constants';

import {
  buildCaptionFont,
  CAPTION_BASE_FONT_PX,
  CAPTION_PROTOTYPE_FRAME_WIDTH_PX,
  captionScaleForWidth,
  resolveCaptionStyle,
  wrapCaptionText,
} from './captionStyle';
import { PROTOTYPE_FRAME_WIDTH_PX } from '../overlay/CaptionOverlay';

describe('captionStyle fx0–fx14 映射表', () => {
  it('15 个 fx id 全部可解析且颜色与 FX_STYLES 一致（D-5 不漏 fx10–14）', () => {
    expect(FX_STYLES).toHaveLength(15);
    for (const fx of FX_STYLES) {
      const style = resolveCaptionStyle(fx.id);
      expect(style.color.toLowerCase()).toBe(fx.color.toLowerCase());
      expect(style.background).toBe('#282a38');
      expect(style.fontWeight).toBe(fx.decoration.fontWeight ?? 900);
      expect(style.fontStyle).toBe(fx.decoration.italic ? 'italic' : 'normal');
    }
  });

  it('null 样式 = .overlay 默认外观（#ffe34d/900/基础黑投影）', () => {
    const style = resolveCaptionStyle(null);
    expect(style.color).toBe('#ffe34d');
    expect(style.fontWeight).toBe(900);
    expect(style.shadows).toEqual([
      { color: '#000000', offsetX: 1, offsetY: 2, blur: 2 },
    ]);
    expect(style.strokeColor).toBeNull();
  });

  it('未知 id 按 FR-13-4 回退 fx0', () => {
    const style = resolveCaptionStyle('not-a-real-fx' as never);
    expect(style.fxId).toBe(FX_STYLES[0]!.id);
    expect(style.color).toBe('#ffe34d');
  });

  it('fx3/fx6 青色外发光替换基础阴影', () => {
    for (const id of ['fx-neon-outline', 'fx-bluewhite-tech'] as const) {
      const style = resolveCaptionStyle(id);
      expect(style.shadows).toEqual([
        { color: 'cyan', offsetX: 0, offsetY: 0, blur: 8 },
      ]);
    }
  });

  it('fx8 粉色边框 2px；fx10 金描边 + 红/橙双层投影；fx11 字距 1 + 金双层', () => {
    const fx8 = resolveCaptionStyle('fx-duotone-clash');
    expect(fx8.borderColor).toBe('#fc88c0');
    expect(fx8.borderWidthPx).toBe(2);

    const fx10 = resolveCaptionStyle('fx-hot-bestseller');
    expect(fx10.strokeColor).toBe('#ffd856');
    expect(fx10.strokeWidthPx).toBe(0.5);
    expect(fx10.shadows).toHaveLength(2);
    expect(fx10.shadows[0]!.color).toBe('#b51d22');
    expect(fx10.shadows[1]!.color).toBe('#ffae42');

    const fx11 = resolveCaptionStyle('fx-flowing-gilt');
    expect(fx11.letterSpacingPx).toBe(1);
    expect(fx11.shadows.map((s) => s.color)).toEqual(['#8a5a16', '#f6c96c']);
  });

  it('fx12/fx13/fx14 阴影与斜体逐项对齐 Overlay.module.css', () => {
    expect(resolveCaptionStyle('fx-minimal-business').shadows[0]).toEqual({
      color: '#25233b',
      offsetX: 0,
      offsetY: 2,
      blur: 5,
    });
    expect(resolveCaptionStyle('fx-energetic-bounce').shadows[0]).toEqual({
      color: '#bf3d18',
      offsetX: 0,
      offsetY: 2,
      blur: 0,
    });
    const fx14 = resolveCaptionStyle('fx-neon-trend');
    expect(fx14.fontStyle).toBe('italic');
    expect(fx14.shadows.map((s) => s.color)).toEqual(['#b465ff', '#7751ff']);
  });

  it('fx5 走 serif 字体栈；其余走 PingFang/YaHei 中文回退栈', () => {
    expect(resolveCaptionStyle('fx-handwritten-accent').fontFamily).toContain(
      'serif',
    );
    const base = resolveCaptionStyle(null).fontFamily;
    expect(base).toContain('"PingFang SC"');
    expect(base).toContain('"Microsoft YaHei"');
    expect(base).toContain('sans-serif');
  });

  it('缩放与预览 CaptionOverlay 的 20×width/190 口径一致（parity 守卫）', () => {
    expect(CAPTION_PROTOTYPE_FRAME_WIDTH_PX).toBe(PROTOTYPE_FRAME_WIDTH_PX);
    expect(CAPTION_BASE_FONT_PX).toBe(20);
    expect(captionScaleForWidth(720)).toBeCloseTo(720 / 190, 10);
    expect(captionScaleForWidth(1080)).toBeCloseTo(1080 / 190, 10);
    expect(captionScaleForWidth(0)).toBe(1);
    const font = buildCaptionFont(
      resolveCaptionStyle(null),
      CAPTION_BASE_FONT_PX * captionScaleForWidth(720),
    );
    expect(font).toContain('900');
    expect(font).toContain(`${(20 * 720) / 190}px`);
  });
});

describe('wrapCaptionText', () => {
  const measure = (text: string): number => text.length * 10;

  it('短文本不折行；空白折叠为单空格', () => {
    expect(wrapCaptionText('你好  世界', 1000, measure)).toEqual(['你好 世界']);
  });

  it('超宽时 CJK 逐字折行且不丢字', () => {
    const lines = wrapCaptionText('一二三四五六七八', 32, measure);
    expect(lines.join('')).toBe('一二三四五六七八');
    expect(lines.length).toBeGreaterThan(1);
  });

  it('拉丁按词折行，不劈开单词', () => {
    const narrow = (text: string): number => text.length * 6;
    const lines = wrapCaptionText('hello wonderful world', 70, narrow);
    expect(lines.length).toBeGreaterThan(1);
    for (const line of lines) {
      for (const word of line.split(' ')) {
        if (word === '') continue;
        expect(narrow(word)).toBeLessThanOrEqual(70);
      }
    }
    expect(lines.join(' ')).toBe('hello wonderful world');
  });

  it('空/纯空白返回空数组', () => {
    expect(wrapCaptionText('   \n\t ', 100, measure)).toEqual([]);
  });
});
