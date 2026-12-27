/**
 * timeline 目录内部共享类型（DEV2-01）。
 * 独立成文件以断开 Timeline ↔ TrackRows 的类型导入环（madge 静态依赖计 type import）。
 */

/** 空配乐/字幕轨跳转的目标 Tab（FR-02-4；Q1-03 TL-14/TL-16）。 */
export type TimelineOpenTab = 'music' | 'caption';
