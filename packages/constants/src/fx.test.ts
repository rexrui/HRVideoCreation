import { describe, expect, it } from 'vitest';
import { FALLBACK_FX_ID, FX_STYLES, type FxId, type FxStyle } from './fx';

/** PRD v1.3 FR-11-5 逐字快照（idx/id/label/color/装饰原文）。表项禁止重排（裁决 2）。 */
const PRD_TABLE: ReadonlyArray<readonly [string, string, string, string]> = [
  [
    'fx-explosive-pop',
    '爆炸重点',
    '#ffe34d',
    '默认（粗体 900、深色底 #282a38、圆角、黑投影）',
  ],
  ['fx-bouncy-variety', '弹跳综艺', '#ffffff', '默认'],
  ['fx-golden-headline', '金色大字', '#f6c96c', '斜体'],
  ['fx-neon-outline', '霓虹描边', '#63f6ff', '青色外发光 0 0 8px cyan'],
  ['fx-bubble-tip', '气泡提示', '#ffffff', '默认'],
  ['fx-handwritten-accent', '手写强调', '#fff8dc', 'font-family: serif'],
  ['fx-bluewhite-tech', '蓝白科技', '#80baff', '青色外发光'],
  ['fx-red-impact', '红色冲击', '#ff6969', '斜体'],
  ['fx-duotone-clash', '双色撞色', '#ffce59', 'border:2px solid #fc88c0'],
  ['fx-cute-candy', '可爱糖果', '#ffb1dd', '默认'],
  [
    'fx-hot-bestseller',
    '爆款热卖',
    '#ff4e47',
    '粗体 900；红/橙双层投影；.5px #ffd856 描边',
  ],
  [
    'fx-flowing-gilt',
    '流光鎏金',
    '#f6c96c',
    '粗体 900、字距 1px、金色外发光+暗金投影',
  ],
  [
    'fx-minimal-business',
    '极简商务',
    '#f4f4f6',
    '仅柔和投影 0 2px 5px #25233b',
  ],
  [
    'fx-energetic-bounce',
    '活力弹跳',
    '#ff7b2c',
    '橙色描边投影 0 2px 0 #bf3d18',
  ],
  ['fx-neon-trend', '霓虹潮流', '#b465ff', '斜体；紫色双层外发光'],
];

const ENUM_ID_RE = /^[a-z0-9-]+$/;
const HEX_COLOR_RE = /^#[0-9a-f]{6}$/;
const POP_1400_INDEXES = new Set([1, 4, 9, 13]);

describe('FX_STYLES — FR-11-5 逐字固化（含 fx10–fx14，D-5）', () => {
  it('恰 15 项', () => {
    expect(FX_STYLES).toHaveLength(15);
  });

  it('id/label/color/decorationNote 与 PRD 表逐字相等且顺序一致', () => {
    expect(
      FX_STYLES.map((s) => [s.id, s.label, s.color, s.decorationNote]),
    ).toEqual(PRD_TABLE.map((row) => [...row]));
  });

  it('全部 id 匹配 ^[a-z0-9-]+$ 且全局唯一', () => {
    const ids = FX_STYLES.map((s) => s.id);
    for (const id of ids) {
      expect(id).toMatch(ENUM_ID_RE);
    }
    expect(new Set(ids)).toHaveLength(ids.length);
  });

  it('色值均为小写 #rrggbb', () => {
    for (const s of FX_STYLES) {
      expect(s.color).toMatch(HEX_COLOR_RE);
    }
  });

  it('fxClassName 与下标严格对应 fx0..fx14（FR-06-2）', () => {
    FX_STYLES.forEach((s, i) => {
      expect(s.fxClassName).toBe('fx' + String(i));
    });
  });

  it('动画为 popfx，时长 #1/#4/#9/#13 = 1400ms，其余 1500ms', () => {
    FX_STYLES.forEach((s, i) => {
      expect(s.animation.name).toBe('popfx');
      expect(s.animation.durationMs).toBe(
        POP_1400_INDEXES.has(i) ? 1400 : 1500,
      );
    });
  });

  it('结构化装饰抽查：精确值落位、未给精确 CSS 的效果不臆造', () => {
    const byId = new Map(FX_STYLES.map((s) => [s.id, s]));
    expect(byId.get('fx-neon-outline')?.decoration.textShadow).toBe(
      '0 0 8px cyan',
    );
    expect(byId.get('fx-duotone-clash')?.decoration.border).toBe(
      '2px solid #fc88c0',
    );
    expect(byId.get('fx-minimal-business')?.decoration.textShadow).toBe(
      '0 2px 5px #25233b',
    );
    expect(byId.get('fx-energetic-bounce')?.decoration.textShadow).toBe(
      '0 2px 0 #bf3d18',
    );
    expect(byId.get('fx-explosive-pop')?.decoration.fontWeight).toBe(900);
    expect(byId.get('fx-explosive-pop')?.decoration.background).toBe('#282a38');
    expect(byId.get('fx-flowing-gilt')?.decoration.letterSpacingPx).toBe(1);
    // 斜体三轨
    for (const id of [
      'fx-golden-headline',
      'fx-red-impact',
      'fx-neon-trend',
    ] as const) {
      expect(byId.get(id)?.decoration.italic).toBe(true);
    }
    // 默认项无结构化装饰
    expect(byId.get('fx-bouncy-variety')?.decoration.fontWeight).toBeNull();
    expect(byId.get('fx-bouncy-variety')?.decoration.italic).toBe(false);
  });

  it('回退首项 = fx-explosive-pop（FR-13-4）', () => {
    expect(FALLBACK_FX_ID).toBe('fx-explosive-pop');
    expect(FALLBACK_FX_ID).toBe(FX_STYLES[0].id);
  });

  it('FxId 联合类型 round-trip', () => {
    const id: FxId = 'fx-hot-bestseller';
    const found: FxStyle | undefined = FX_STYLES.find((s) => s.id === id);
    expect(found?.fxClassName).toBe('fx10');
  });
});
