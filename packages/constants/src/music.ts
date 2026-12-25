/**
 * 15 首广告配乐枚举（PRD v1.3 FR-10-2 逐字固化，裁决 2）。
 *
 * 纪律：
 * - id 字符串值一经定版禁止变更；表项禁止重排；
 * - 保存/导出 DTO 只引用 id，禁止下标/中文名键；
 * - 未知 id 回退首项 FALLBACK_MUSIC_ID（FR-13-4）。
 */

export type Waveform = 'sine' | 'triangle';

/**
 * 旋律来源：
 * - formula：0–9 号，固定音符数组 + 序号偏移 (j + i*2) % 8（公式在 @hrvs/audio 实现）；
 * - independent：10–14 号，5 组独立 pattern（半音偏移序列，原型 L1093 patterns）。
 */
export type PatternKind = 'formula' | 'independent';

export interface MusicTrack {
  /** 稳定枚举 id，匹配 ^[a-z0-9-]+$。 */
  readonly id: string;
  /** 中文名（面板只显示它，title 悬浮显示 mood）。 */
  readonly label: string;
  /** 情绪标签（逐字）。 */
  readonly mood: string;
  /** 每分钟节拍数（beat = 60/BPM 秒）。 */
  readonly bpm: number;
  /** 合成波形：#1/#11/#13 为 triangle，其余 sine（FR-10-3）。 */
  readonly waveform: Waveform;
  readonly patternKind: PatternKind;
  /**
   * independent 轨的 16 拍音符序列：元素为 MIDI 音符编号（A4=69=440Hz），
   * audio 包按原型公式 freq = 440 * 2^((n-69)/12) 换算；
   * 0–9 号 formula 轨本字段为 null（由固定音符数组+(j+i*2)%8 生成）。
   * 五组数值逐字移植自 clean 原型 playMusic() L1093 patterns（2026-12-25 SA-02）。
   */
  readonly pattern: readonly number[] | null;
}

export const MUSIC_TRACKS = [
  {
    id: 'music-upbeat-commerce',
    label: '轻快商业',
    mood: '轻松 · 商品展示',
    bpm: 110,
    waveform: 'sine',
    patternKind: 'formula',
    pattern: null,
  },
  {
    id: 'music-industrial-beat',
    label: '工业节奏',
    mood: '稳健 · 工厂实力',
    bpm: 86,
    waveform: 'triangle',
    patternKind: 'formula',
    pattern: null,
  },
  {
    id: 'music-soft-ambient',
    label: '柔和氛围',
    mood: '优雅 · 美妆展示',
    bpm: 72,
    waveform: 'sine',
    patternKind: 'formula',
    pattern: null,
  },
  {
    id: 'music-vibrant-newarrival',
    label: '活力新品',
    mood: '明快 · 玩具推广',
    bpm: 124,
    waveform: 'sine',
    patternKind: 'formula',
    pattern: null,
  },
  {
    id: 'music-brand-prelude',
    label: '品牌序章',
    mood: '商务 · 品牌宣传',
    bpm: 96,
    waveform: 'sine',
    patternKind: 'formula',
    pattern: null,
  },
  {
    id: 'music-tech-pulse',
    label: '科技脉动',
    mood: '现代 · 数码广告',
    bpm: 118,
    waveform: 'sine',
    patternKind: 'formula',
    pattern: null,
  },
  {
    id: 'music-chic-texture',
    label: '轻奢质感',
    mood: '精致 · 产品特写',
    bpm: 78,
    waveform: 'sine',
    patternKind: 'formula',
    pattern: null,
  },
  {
    id: 'music-sourcing-march',
    label: '采购进行曲',
    mood: '节奏 · 批发采购',
    bpm: 105,
    waveform: 'sine',
    patternKind: 'formula',
    pattern: null,
  },
  {
    id: 'music-future-manufacturing',
    label: '未来制造',
    mood: '科技 · 工业',
    bpm: 128,
    waveform: 'sine',
    patternKind: 'formula',
    pattern: null,
  },
  {
    id: 'music-warm-daily',
    label: '温暖日常',
    mood: '生活 · 家居',
    bpm: 90,
    waveform: 'sine',
    patternKind: 'formula',
    pattern: null,
  },
  {
    id: 'music-lively-newproduct',
    label: '活力上新',
    mood: '轻快电商 · 商品推广',
    bpm: 116,
    waveform: 'sine',
    patternKind: 'independent',
    pattern: [60, 64, 67, 72, 69, 67, 64, 62, 65, 69, 72, 76, 74, 69, 67, 64],
  },
  {
    id: 'music-global-business',
    label: '全球商机',
    mood: '国际商务 · 企业宣传',
    bpm: 94,
    waveform: 'triangle',
    patternKind: 'independent',
    pattern: [55, 62, 66, 69, 71, 69, 66, 62, 52, 59, 64, 67, 69, 64, 62, 59],
  },
  {
    id: 'music-trendy-beat',
    label: '潮流节拍',
    mood: '时尚卡点 · 新品展示',
    bpm: 122,
    waveform: 'sine',
    patternKind: 'independent',
    pattern: [57, 69, 64, 72, 67, 64, 69, 76, 53, 65, 60, 69, 64, 60, 67, 72],
  },
  {
    id: 'music-smart-factory',
    label: '智造未来',
    mood: '工业科技 · 工厂实力',
    bpm: 108,
    waveform: 'triangle',
    patternKind: 'independent',
    pattern: [50, 57, 62, 65, 50, 57, 69, 65, 48, 55, 60, 64, 48, 55, 67, 64],
  },
  {
    id: 'music-shining-moment',
    label: '闪耀时刻',
    mood: '高级质感 · 商品特写',
    bpm: 82,
    waveform: 'sine',
    patternKind: 'independent',
    pattern: [63, 67, 70, 74, 77, 74, 70, 67, 60, 63, 67, 72, 75, 72, 70, 67],
  },
] as const satisfies readonly MusicTrack[];

/** 15 个配乐 id 的字面量联合（持久化/内核引用类型）。 */
export type MusicId = (typeof MUSIC_TRACKS)[number]['id'];

/** 未知枚举 id 回退首项（FR-13-4）。 */
export const FALLBACK_MUSIC_ID: MusicId = MUSIC_TRACKS[0].id;
