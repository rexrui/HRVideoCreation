import { describe, expect, it } from 'vitest';
import {
  FALLBACK_MUSIC_ID,
  MUSIC_TRACKS,
  type MusicId,
  type MusicTrack,
} from './music';

/** PRD v1.3 FR-10-2 逐字快照（#/id/label/mood/bpm）。表项禁止重排（裁决 2）。 */
const PRD_TABLE: ReadonlyArray<readonly [string, string, string, number]> = [
  ['music-upbeat-commerce', '轻快商业', '轻松 · 商品展示', 110],
  ['music-industrial-beat', '工业节奏', '稳健 · 工厂实力', 86],
  ['music-soft-ambient', '柔和氛围', '优雅 · 美妆展示', 72],
  ['music-vibrant-newarrival', '活力新品', '明快 · 玩具推广', 124],
  ['music-brand-prelude', '品牌序章', '商务 · 品牌宣传', 96],
  ['music-tech-pulse', '科技脉动', '现代 · 数码广告', 118],
  ['music-chic-texture', '轻奢质感', '精致 · 产品特写', 78],
  ['music-sourcing-march', '采购进行曲', '节奏 · 批发采购', 105],
  ['music-future-manufacturing', '未来制造', '科技 · 工业', 128],
  ['music-warm-daily', '温暖日常', '生活 · 家居', 90],
  ['music-lively-newproduct', '活力上新', '轻快电商 · 商品推广', 116],
  ['music-global-business', '全球商机', '国际商务 · 企业宣传', 94],
  ['music-trendy-beat', '潮流节拍', '时尚卡点 · 新品展示', 122],
  ['music-smart-factory', '智造未来', '工业科技 · 工厂实力', 108],
  ['music-shining-moment', '闪耀时刻', '高级质感 · 商品特写', 82],
];

const ENUM_ID_RE = /^[a-z0-9-]+$/;
const TRIANGLE_INDEXES = new Set([1, 11, 13]);

describe('MUSIC_TRACKS — FR-10-2 逐字固化', () => {
  it('恰 15 项', () => {
    expect(MUSIC_TRACKS).toHaveLength(15);
  });

  it('id/label/mood/bpm 与 PRD 表逐字相等且顺序一致（禁重排快照）', () => {
    expect(MUSIC_TRACKS.map((t) => [t.id, t.label, t.mood, t.bpm])).toEqual(
      PRD_TABLE.map((row) => [...row]),
    );
  });

  it('全部 id 匹配 ^[a-z0-9-]+$ 且全局唯一', () => {
    const ids = MUSIC_TRACKS.map((t) => t.id);
    for (const id of ids) {
      expect(id).toMatch(ENUM_ID_RE);
    }
    expect(new Set(ids)).toHaveLength(ids.length);
  });

  it('bpm 为 40..200 之间的整数', () => {
    for (const t of MUSIC_TRACKS) {
      expect(Number.isInteger(t.bpm), `${t.id} bpm 必须整数`).toBe(true);
      expect(t.bpm).toBeGreaterThanOrEqual(40);
      expect(t.bpm).toBeLessThanOrEqual(200);
    }
  });

  it('波形：#1/#11/#13 为 triangle，其余 sine（FR-10-3）', () => {
    MUSIC_TRACKS.forEach((t, i) => {
      expect(t.waveform).toBe(TRIANGLE_INDEXES.has(i) ? 'triangle' : 'sine');
    });
  });

  it('旋律来源：0–9 formula，10–14 independent', () => {
    MUSIC_TRACKS.forEach((t, i) => {
      expect(t.patternKind).toBe(i < 10 ? 'formula' : 'independent');
    });
    MUSIC_TRACKS.slice(0, 10).forEach((track) => {
      expect(track.pattern).toBeNull();
    });
  });

  it('independent 五轨 pattern 与 clean 原型 playMusic() L1093 逐字一致（MIDI 编号、16 拍）', () => {
    /** 原型 L1093 patterns（MIDI 音符编号；audio 包按 440*2^((n-69)/12) 换算频率）。 */
    const PROTOTYPE_PATTERNS: readonly (readonly number[])[] = [
      [60, 64, 67, 72, 69, 67, 64, 62, 65, 69, 72, 76, 74, 69, 67, 64],
      [55, 62, 66, 69, 71, 69, 66, 62, 52, 59, 64, 67, 69, 64, 62, 59],
      [57, 69, 64, 72, 67, 64, 69, 76, 53, 65, 60, 69, 64, 60, 67, 72],
      [50, 57, 62, 65, 50, 57, 69, 65, 48, 55, 60, 64, 48, 55, 67, 64],
      [63, 67, 70, 74, 77, 74, 70, 67, 60, 63, 67, 72, 75, 72, 70, 67],
    ];
    MUSIC_TRACKS.slice(10, 15).forEach((track: MusicTrack, k) => {
      expect(track.patternKind).toBe('independent');
      expect(track.pattern).toEqual(PROTOTYPE_PATTERNS[k]);
      expect(track.pattern).toHaveLength(16);
      for (const n of track.pattern ?? []) {
        expect(Number.isInteger(n)).toBe(true);
        expect(n).toBeGreaterThanOrEqual(0);
        expect(n).toBeLessThanOrEqual(127);
      }
    });
  });

  it('回退首项 = music-upbeat-commerce（FR-13-4）', () => {
    expect(FALLBACK_MUSIC_ID).toBe('music-upbeat-commerce');
    expect(FALLBACK_MUSIC_ID).toBe(MUSIC_TRACKS[0].id);
  });

  it('MusicId 联合可由首项赋值（类型层 round-trip）', () => {
    const id: MusicId = 'music-tech-pulse';
    expect(MUSIC_TRACKS.some((t) => t.id === id)).toBe(true);
  });
});
