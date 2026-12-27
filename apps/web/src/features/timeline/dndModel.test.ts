import { describe, expect, it } from 'vitest';

import {
  STUDIO_CLIP_MIME,
  STUDIO_MATERIAL_MIME,
  classifyTrackDrop,
  resolveInsertIndexByX,
  rulerClientXToMs,
} from './dndModel';

describe('dndModel：三类 drop 载荷互斥分类（FR-08-6/HOOK-14）', () => {
  it('material MIME → material，即使同时带空 files', () => {
    expect(classifyTrackDrop([STUDIO_MATERIAL_MIME], 0)).toBe('material');
    expect(classifyTrackDrop([STUDIO_MATERIAL_MIME, 'Files'], 0)).toBe(
      'material',
    );
  });

  it('clip MIME → clip（片段排序的合成 DataTransfer 路径）', () => {
    expect(classifyTrackDrop([STUDIO_CLIP_MIME], 0)).toBe('clip');
  });

  it('仅有文件 → file；无关类型/空拖入 → null', () => {
    expect(classifyTrackDrop(['Files'], 2)).toBe('file');
    expect(classifyTrackDrop([], 1)).toBe('file');
    expect(classifyTrackDrop(['text/plain'], 0)).toBeNull();
    expect(classifyTrackDrop([], 0)).toBeNull();
  });

  it('clip 与 material 混合（非法）按显式素材载荷优先，不产生歧义分类', () => {
    expect(classifyTrackDrop([STUDIO_CLIP_MIME, STUDIO_MATERIAL_MIME], 0)).toBe(
      'material',
    );
  });
});

describe('dndModel：resolveInsertIndexByX 中点边界', () => {
  const rects = [
    { left: 0, width: 100 },
    { left: 100, width: 100 },
    { left: 200, width: 100 },
  ] as const;

  it('指针在片段中点左侧 → 该下标；越过全部中点 → 末尾', () => {
    expect(resolveInsertIndexByX(rects, 10)).toBe(0);
    expect(resolveInsertIndexByX(rects, 149)).toBe(1);
    expect(resolveInsertIndexByX(rects, 240)).toBe(2);
    // 越过 C3 中点（250）→ 末尾下标 3。
    expect(resolveInsertIndexByX(rects, 260)).toBe(3);
    expect(resolveInsertIndexByX(rects, 999)).toBe(3);
  });

  it('空片段集合 → 0', () => {
    expect(resolveInsertIndexByX([], 50)).toBe(0);
  });
});

describe('dndModel：rulerClientXToMs 坐标换算（FR-08-5）', () => {
  it('zoom=1（0.056px/ms）：56px → 1000ms，整数四舍五入', () => {
    expect(rulerClientXToMs(56, 0, 0.056)).toBe(1000);
    expect(rulerClientXToMs(57, 0, 0.056)).toBe(1018);
  });

  it('减去 rect.left；点在尺外（负值）归 0；非法比例归 0', () => {
    expect(rulerClientXToMs(156, 100, 0.056)).toBe(1000);
    expect(rulerClientXToMs(-20, 0, 0.056)).toBe(0);
    expect(rulerClientXToMs(56, 0, 0)).toBe(0);
  });
});
