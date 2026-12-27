/**
 * 枚举 id → 中文 label 解析缝（DEV2-01；Q1-03 TL-17「QA 不以下标断言」）。
 *
 * 冻结枚举表 MUSIC_TRACKS/FX_STYLES 归 @hrvs/constants；本任务写入边界不含
 * apps/web/package.json（不直接新增 @hrvs/constants 依赖声明），且组合根归
 * DEV5-04。因此时间轴只定义解析接口与「注入建表」纯工厂：DEV5-04 在
 * bootstrap 以 MUSIC_TRACKS/FX_STYLES 为入参调用 createTimelineLabels 后注入
 * <TimelineKernel labels={...}/>。组件测试可注入迷你字典，不依赖枚举包。
 */

export interface TimelineLabelDictionary {
  /** 配乐枚举 id → 曲目中文名（如 music-brand-prelude → 品牌序章）。 */
  musicLabel(musicId: string): string;
  /** 花字样式枚举 id → 样式中文名（如 fx-neon-trend → 霓虹潮流）。 */
  fxLabel(styleId: string): string;
}

export interface LabelTableEntry {
  readonly id: string;
  readonly label: string;
}

/**
 * 由枚举表构造字典；未知 id 防御性回退为 id 本身（不伪造中文名），
 * 与契约「未知 musicId 回退首项」的内核/导入域策略不冲突——那是写路径，
 * 本字典只负责只读展示。
 */
export function createTimelineLabels(tables: {
  readonly musicTracks: readonly LabelTableEntry[];
  readonly fxStyles: readonly LabelTableEntry[];
}): TimelineLabelDictionary {
  const music = new Map(
    tables.musicTracks.map((item) => [item.id, item.label]),
  );
  const fx = new Map(tables.fxStyles.map((item) => [item.id, item.label]));
  return {
    musicLabel: (musicId) => music.get(musicId) ?? musicId,
    fxLabel: (styleId) => fx.get(styleId) ?? styleId,
  };
}

/** 无注入时的恒等字典：直接显示枚举 id，保证独立挂载/测试不崩。 */
export const IDENTITY_TIMELINE_LABELS: TimelineLabelDictionary = {
  musicLabel: (musicId) => musicId,
  fxLabel: (styleId) => styleId,
};
