/**
 * 时间轴拖拽/drop 纯模型（DEV2-02；FR-08-4/FR-08-6；Q1-03 HOOK-14）。
 *
 * 本文件零 React/零 DOM：MIME 冻结常量、三类 drop 载荷互斥分类、
 * 横坐标→插入下标、刻度尺坐标→全局毫秒换算。组件/E2E/单测共用同一口径，
 * 禁止在各处散落字符串字面量或私算阈值（R-P1-008/契约 §8）。
 */

/** 片段排序载荷（原型 dragstart 写入的同一 MIME；HOOK-14 冻结）。 */
export const STUDIO_CLIP_MIME = 'application/x-studio-clip';
/** 素材池卡片追加载荷（DEV4-02 素材卡原生拖入；HOOK-14 冻结）。 */
export const STUDIO_MATERIAL_MIME = 'application/x-studio-material';

/**
 * dnd-kit PointerSensor 激活距离（ADR-0005 §2.2；R-P1-008）：
 * 指针移动 <6px 视为点击（选中），达到 6px 才进入排序拖拽。
 */
export const TIMELINE_DND_ACTIVATION_DISTANCE_PX = 6;

/** FR-08-6 三类互斥 drop 载荷；null = 非本轨接受的拖入。 */
export type TrackDropKind = 'file' | 'clip' | 'material';

/**
 * 按 dataTransfer.types 与文件数判定唯一载荷类别（FR-08-6 互斥）。
 *
 * 自定义 MIME 优先于系统文件：QA 合成 DataTransfer 时可能带空 files 列表；
 * clip 与 material 同时出现属非法混合，按 material 优先（素材追加是外部
 * 卡片拖拽的显式意图），产品侧两类原生拖拽不会同时发生。
 */
export function classifyTrackDrop(
  types: readonly string[],
  fileCount: number,
): TrackDropKind | null {
  if (types.includes(STUDIO_MATERIAL_MIME)) {
    return 'material';
  }
  if (types.includes(STUDIO_CLIP_MIME)) {
    return 'clip';
  }
  if (fileCount > 0) {
    return 'file';
  }
  return null;
}

export interface HorizontalRect {
  readonly left: number;
  readonly width: number;
}

/**
 * 原生 clip 载荷 drop 时按指针横坐标解析插入下标（0..rects.length）。
 * 以各片段水平中点为界：指针在某片段中点左侧即插到该下标，否则落到末尾。
 * dnd-kit 指针排序走自己的 collisionDetection，本函数只服务合成
 * `application/x-studio-clip` DataTransfer 的契约路径（TL-08/HOOK-14）。
 */
export function resolveInsertIndexByX(
  rects: readonly HorizontalRect[],
  clientX: number,
): number {
  for (let index = 0; index < rects.length; index += 1) {
    const rect = rects[index];
    if (rect === undefined) {
      continue;
    }
    if (clientX < rect.left + rect.width / 2) {
      return index;
    }
  }
  return rects.length;
}

/**
 * 刻度尺点击横坐标 → 整数全局毫秒（FR-08-5；Q1-03 TL-05）。
 * `pxPerMsValue = 0.056 × zoom` 由 core 统一给出；负值（点在尺外）归 0。
 */
export function rulerClientXToMs(
  clientX: number,
  rectLeft: number,
  pxPerMsValue: number,
): number {
  if (!(pxPerMsValue > 0)) {
    return 0;
  }
  return Math.max(0, Math.round((clientX - rectLeft) / pxPerMsValue));
}
