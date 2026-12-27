/**
 * 15 组综艺动态花字枚举（PRD v1.3 FR-11-5 逐字固化，裁决 2；D-5：fx10–fx14 不得漏）。
 *
 * 纪律同配乐：id 禁改、表项禁重排、只引用 id；CSS 类名 fx0–fx14 是枚举属性，
 * 真正的样式实现（含 L1818–1819 后置 fx10–fx14）在 apps/web。
 */

export interface FxAnimation {
  /** 原型动画名（CSS keyframes 名）。 */
  readonly name: 'popfx';
  /** 动画时长（毫秒）：原型 1.5s/1.4s。 */
  readonly durationMs: 1500 | 1400;
}

/**
 * 可机器断言的装饰结构化字段；PRD 未给出精确 CSS 值的效果（如「黑投影」）保持 null，
 * 以 decorationNote 的 PRD 原文为准，由 apps/web CSS 落地，禁止在常量中臆造值。
 */
export interface FxDecoration {
  readonly fontWeight: 900 | null;
  readonly italic: boolean;
  readonly fontFamily: string | null;
  /** PRD 给出精确值的投影/发光；其余为 null（见 decorationNote）。 */
  readonly textShadow: string | null;
  readonly border: string | null;
  readonly background: string | null;
  readonly letterSpacingPx: number | null;
}

export interface FxStyle {
  /** 稳定枚举 id，匹配 ^[a-z0-9-]+$。 */
  readonly id: string;
  /** 样式名称（按钮文案，逐字）。 */
  readonly label: string;
  /** 文字色（逐字，小写 #rrggbb）。 */
  readonly color: string;
  /** 原型 CSS 类名 fx0–fx14（FR-06-2；类名是属性，不是持久化引用）。 */
  readonly fxClassName: `fx${number}`;
  readonly decoration: FxDecoration;
  /** PRD FR-11-5 表「字体/装饰」列原文（验收截图/CSS 比对依据）。 */
  readonly decorationNote: string;
  readonly animation: FxAnimation;
}

const POP_1500: FxAnimation = { name: 'popfx', durationMs: 1500 };
const POP_1400: FxAnimation = { name: 'popfx', durationMs: 1400 };

export const FX_STYLES = [
  {
    id: 'fx-explosive-pop',
    label: '爆炸重点',
    color: '#ffe34d',
    fxClassName: 'fx0',
    decoration: {
      fontWeight: 900,
      italic: false,
      fontFamily: null,
      textShadow: null, // 黑投影（精确 CSS 由 apps/web 落地）
      border: null,
      background: '#282a38', // 深色底；圆角在 CSS
      letterSpacingPx: null,
    },
    decorationNote: '默认（粗体 900、深色底 #282a38、圆角、黑投影）',
    animation: POP_1500,
  },
  {
    id: 'fx-bouncy-variety',
    label: '弹跳综艺',
    color: '#ffffff',
    fxClassName: 'fx1',
    decoration: {
      fontWeight: null,
      italic: false,
      fontFamily: null,
      textShadow: null,
      border: null,
      background: null,
      letterSpacingPx: null,
    },
    decorationNote: '默认',
    animation: POP_1400,
  },
  {
    id: 'fx-golden-headline',
    label: '金色大字',
    color: '#f6c96c',
    fxClassName: 'fx2',
    decoration: {
      fontWeight: null,
      italic: true,
      fontFamily: null,
      textShadow: null,
      border: null,
      background: null,
      letterSpacingPx: null,
    },
    decorationNote: '斜体',
    animation: POP_1500,
  },
  {
    id: 'fx-neon-outline',
    label: '霓虹描边',
    color: '#63f6ff',
    fxClassName: 'fx3',
    decoration: {
      fontWeight: null,
      italic: false,
      fontFamily: null,
      textShadow: '0 0 8px cyan',
      border: null,
      background: null,
      letterSpacingPx: null,
    },
    decorationNote: '青色外发光 0 0 8px cyan',
    animation: POP_1500,
  },
  {
    id: 'fx-bubble-tip',
    label: '气泡提示',
    color: '#ffffff',
    fxClassName: 'fx4',
    decoration: {
      fontWeight: null,
      italic: false,
      fontFamily: null,
      textShadow: null,
      border: null,
      background: null,
      letterSpacingPx: null,
    },
    decorationNote: '默认',
    animation: POP_1400,
  },
  {
    id: 'fx-handwritten-accent',
    label: '手写强调',
    color: '#fff8dc',
    fxClassName: 'fx5',
    decoration: {
      fontWeight: null,
      italic: false,
      fontFamily: 'serif',
      textShadow: null,
      border: null,
      background: null,
      letterSpacingPx: null,
    },
    decorationNote: 'font-family: serif',
    animation: POP_1500,
  },
  {
    id: 'fx-bluewhite-tech',
    label: '蓝白科技',
    color: '#80baff',
    fxClassName: 'fx6',
    decoration: {
      fontWeight: null,
      italic: false,
      fontFamily: null,
      textShadow: null, // 青色外发光（PRD 未给精确串，CSS 落地）
      border: null,
      background: null,
      letterSpacingPx: null,
    },
    decorationNote: '青色外发光',
    animation: POP_1500,
  },
  {
    id: 'fx-red-impact',
    label: '红色冲击',
    color: '#ff6969',
    fxClassName: 'fx7',
    decoration: {
      fontWeight: null,
      italic: true,
      fontFamily: null,
      textShadow: null,
      border: null,
      background: null,
      letterSpacingPx: null,
    },
    decorationNote: '斜体',
    animation: POP_1500,
  },
  {
    id: 'fx-duotone-clash',
    label: '双色撞色',
    color: '#ffce59',
    fxClassName: 'fx8',
    decoration: {
      fontWeight: null,
      italic: false,
      fontFamily: null,
      textShadow: null,
      border: '2px solid #fc88c0',
      background: null,
      letterSpacingPx: null,
    },
    decorationNote: 'border:2px solid #fc88c0',
    animation: POP_1500,
  },
  {
    id: 'fx-cute-candy',
    label: '可爱糖果',
    color: '#ffb1dd',
    fxClassName: 'fx9',
    decoration: {
      fontWeight: null,
      italic: false,
      fontFamily: null,
      textShadow: null,
      border: null,
      background: null,
      letterSpacingPx: null,
    },
    decorationNote: '默认',
    animation: POP_1400,
  },
  {
    id: 'fx-hot-bestseller',
    label: '爆款热卖',
    color: '#ff4e47',
    fxClassName: 'fx10',
    decoration: {
      fontWeight: 900,
      italic: false,
      fontFamily: null,
      textShadow: null, // 红/橙双层投影；.5px #ffd856 描边（精确 CSS 由 apps/web 落地）
      border: null,
      background: null,
      letterSpacingPx: null,
    },
    decorationNote: '粗体 900；红/橙双层投影；.5px #ffd856 描边',
    animation: POP_1500,
  },
  {
    id: 'fx-flowing-gilt',
    label: '流光鎏金',
    color: '#f6c96c',
    fxClassName: 'fx11',
    decoration: {
      fontWeight: 900,
      italic: false,
      fontFamily: null,
      textShadow: null, // 金色外发光+暗金投影（精确 CSS 由 apps/web 落地）
      border: null,
      background: null,
      letterSpacingPx: 1,
    },
    decorationNote: '粗体 900、字距 1px、金色外发光+暗金投影',
    animation: POP_1500,
  },
  {
    id: 'fx-minimal-business',
    label: '极简商务',
    color: '#f4f4f6',
    fxClassName: 'fx12',
    decoration: {
      fontWeight: null,
      italic: false,
      fontFamily: null,
      textShadow: '0 2px 5px #25233b',
      border: null,
      background: null,
      letterSpacingPx: null,
    },
    decorationNote: '仅柔和投影 0 2px 5px #25233b',
    animation: POP_1500,
  },
  {
    id: 'fx-energetic-bounce',
    label: '活力弹跳',
    color: '#ff7b2c',
    fxClassName: 'fx13',
    decoration: {
      fontWeight: null,
      italic: false,
      fontFamily: null,
      textShadow: '0 2px 0 #bf3d18',
      border: null,
      background: null,
      letterSpacingPx: null,
    },
    decorationNote: '橙色描边投影 0 2px 0 #bf3d18',
    animation: POP_1400,
  },
  {
    id: 'fx-neon-trend',
    label: '霓虹潮流',
    color: '#b465ff',
    fxClassName: 'fx14',
    decoration: {
      fontWeight: null,
      italic: true,
      fontFamily: null,
      textShadow: null, // 紫色双层外发光（精确 CSS 由 apps/web 落地）
      border: null,
      background: null,
      letterSpacingPx: null,
    },
    decorationNote: '斜体；紫色双层外发光',
    animation: POP_1500,
  },
] as const satisfies readonly FxStyle[];

/** 15 个花字 id 的字面量联合。 */
export type FxId = (typeof FX_STYLES)[number]['id'];

/** 未知枚举 id 回退首项（FR-13-4）。 */
export const FALLBACK_FX_ID: FxId = FX_STYLES[0].id;
