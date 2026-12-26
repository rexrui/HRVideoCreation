import { describe, expect, it } from 'vitest';

import { layoutCaption, layoutScene } from './sceneLayout';

describe('layoutScene contain + 黑边', () => {
  it('横屏 1280×720 进竖屏 720×1280：等比 0.5625、720×405、上下黑边 437.5', () => {
    const layout = layoutScene(
      { width: 720, height: 1280 },
      { width: 1280, height: 720 },
    );
    expect(layout.scale).toBeCloseTo(0.5625, 10);
    expect(layout.video.width).toBe(720);
    expect(layout.video.height).toBe(405);
    expect(layout.video.x).toBe(0);
    expect(layout.video.y).toBeCloseTo(437.5, 5);
    expect(layout.letterbox).toMatchObject({
      top: 437.5,
      bottom: 437.5,
      left: 0,
      right: 0,
    });
  });

  it('竖屏素材进竖屏画布：满幅无黑边', () => {
    const layout = layoutScene(
      { width: 720, height: 1280 },
      { width: 720, height: 1280 },
    );
    expect(layout.video).toEqual({ x: 0, y: 0, width: 720, height: 1280 });
    expect(layout.letterbox).toEqual({ top: 0, right: 0, bottom: 0, left: 0 });
  });

  it('竖屏 720×1280 进横屏 1280×720：左右 pillarbox', () => {
    const layout = layoutScene(
      { width: 1280, height: 720 },
      { width: 720, height: 1280 },
    );
    expect(layout.video.height).toBe(720);
    expect(layout.video.width).toBe(405);
    expect(layout.video.x).toBeCloseTo(437.5, 5);
    expect(layout.letterbox.left).toBeCloseTo(437.5, 5);
    expect(layout.letterbox.right).toBeCloseTo(437.5, 5);
  });

  it('方屏素材进竖屏：按宽度缩放，上下黑边', () => {
    const layout = layoutScene(
      { width: 720, height: 1280 },
      { width: 500, height: 500 },
    );
    expect(layout.video.width).toBe(720);
    expect(layout.video.height).toBe(720);
    expect(layout.letterbox.top).toBe(280);
    expect(layout.letterbox.bottom).toBe(280);
  });

  it('源尺寸非法 → 零矩形全黑边不抛', () => {
    const layout = layoutScene(
      { width: 720, height: 1280 },
      { width: 0, height: 0 },
    );
    expect(layout.scale).toBe(0);
    expect(layout.video).toEqual({ x: 360, y: 640, width: 0, height: 0 });
  });
});

describe('layoutCaption 花字归一化定位', () => {
  it('中心 (0.5,0.78) 换算像素中心，矩形以中心对称', () => {
    const placement = layoutCaption({
      width: 720,
      height: 1280,
      posX: 0.5,
      posY: 0.78,
      textWidth: 200,
      textHeight: 48,
    });
    expect(placement.centerX).toBe(360);
    expect(placement.centerY).toBeCloseTo(998.4, 5);
    expect(placement.rect.x).toBe(260);
    expect(placement.rect.y).toBeCloseTo(974.4, 5);
    expect(placement.rect.width).toBe(200);
    expect(placement.rect.height).toBe(48);
  });

  it('靠近边缘时外接矩形被钳在 4% 安全边内', () => {
    // 4% 短边（720）= 28.8px；posX=0 中心 0，半宽 100 → 应钳到 x=28.8。
    const placement = layoutCaption({
      width: 720,
      height: 1280,
      posX: 0,
      posY: 0.5,
      textWidth: 200,
      textHeight: 40,
    });
    expect(placement.rect.x).toBeCloseTo(28.8, 5);
    expect(placement.rect.y).toBeGreaterThanOrEqual(28.8 - 0.001);
  });

  it('可显式传 edgeMargin=0 关闭钳制', () => {
    const placement = layoutCaption({
      width: 720,
      height: 1280,
      posX: 0,
      posY: 0,
      textWidth: 100,
      textHeight: 40,
      edgeMargin: 0,
    });
    expect(placement.rect.x).toBe(0);
    expect(placement.rect.y).toBe(0);
  });

  it('文字大于可用区域时退化为贴安全边而非负宽', () => {
    const placement = layoutCaption({
      width: 320,
      height: 568,
      posX: 0.5,
      posY: 0.5,
      textWidth: 900,
      textHeight: 800,
    });
    expect(placement.rect.width).toBeGreaterThanOrEqual(0);
    expect(placement.rect.height).toBeGreaterThanOrEqual(0);
    expect(placement.rect.x).toBeCloseTo(12.8, 5); // 4%×320
  });
});
