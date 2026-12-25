/**
 * 选择器全集（数据契约 §8；ADR-0003 §2.9 / ADR-0004）。
 * 文档派生选择器（totalMs/offsetMs/clipAtTime/素材池/禁用态/clampPlayhead）
 * 由 DEV1-02 实现；虚拟化三选择器（selectVisibleTicks/Clips/TimelineWindow）
 * 归 DEV1-03，本文件仅保留签名与占位。
 */
import type { ClipId, MediaId } from '../model/ids';
import type { Clip, Project } from '../model/project';
import { clampMs } from '../model/time';
import { notImplemented } from '../not-implemented';
import {
  computeContentWidthMs,
  msToPx,
  pxPerMs,
  pxToMs,
  resolveSplitAtMs,
  tickSpacingMs,
} from './geometry';

export {
  computeContentWidthMs,
  msToPx,
  pxPerMs,
  pxToMs,
  resolveSplitAtMs,
  tickSpacingMs,
};

/** 片段在轨道上的时长 = sourceEndMs − sourceStartMs（契约 §1.2 派生量）。 */
export function clipDurationMs(clip: Clip): number {
  return clip.trim.sourceEndMs - clip.trim.sourceStartMs;
}

// ── 时间投影 ──────────────────────────────────────────────────────────────
/** totalMs = Σ(end−start)；空工程 0；含 AI 占位片段（固定 5000）同样计入。 */
export function totalMs(doc: Project): number {
  return doc.clips.reduce((sum, clip) => sum + clipDurationMs(clip), 0);
}

/** 片段起点在全局轨道上的毫秒偏移 = 前序片段时长之和；不存在 → null。 */
export function offsetMs(doc: Project, clipId: ClipId): number | null {
  let offset = 0;
  for (const clip of doc.clips) {
    if (clip.id === clipId) return offset;
    offset += clipDurationMs(clip);
  }
  return null;
}

/**
 * 归属规则 [offset, offset+duration) 左闭右开（契约 §8）：
 * 边界相等归属右侧片段；恰在总时长终点/越界/空工程/负时间 → null。
 */
export function clipAtTime(doc: Project, globalMs: number): ClipId | null {
  if (!Number.isFinite(globalMs) || globalMs < 0) return null;
  let offset = 0;
  for (const clip of doc.clips) {
    const duration = clipDurationMs(clip);
    if (globalMs >= offset && globalMs < offset + duration) {
      return clip.id;
    }
    offset += duration;
  }
  return null;
}

// ── 派生集合 ──────────────────────────────────────────────────────────────
export interface MaterialPoolItem {
  readonly mediaId: MediaId;
  readonly usedByClipIds: readonly ClipId[];
}

/**
 * 按 mediaId 去重投影（保持首次出现序）；AI 占位片段 mediaId=null 不入池。
 * usedByClipIds 保持片段在轨道中的出现顺序。
 */
export function selectMaterialPool(doc: Project): readonly MaterialPoolItem[] {
  const order: MediaId[] = [];
  const usedBy = new Map<MediaId, ClipId[]>();
  for (const clip of doc.clips) {
    if (clip.mediaId === null) continue;
    let list = usedBy.get(clip.mediaId);
    if (list === undefined) {
      list = [];
      usedBy.set(clip.mediaId, list);
      order.push(clip.mediaId);
    }
    list.push(clip.id);
  }
  return order.map((mediaId) => ({
    mediaId,
    usedByClipIds: usedBy.get(mediaId) ?? [],
  }));
}

/** 有选中且片段仍存在才可删除；空工程/无选中 → false。 */
export function selectCanDelete(doc: Project, clipId: ClipId | null): boolean {
  if (clipId === null) return false;
  return doc.clips.some((clip) => clip.id === clipId);
}

export interface MoveBounds {
  readonly canMoveLeft: boolean;
  readonly canMoveRight: boolean;
}

/** 首片段禁左移、末片段禁右移；无选中/不存在两者皆 false。 */
export function selectMoveBounds(
  doc: Project,
  clipId: ClipId | null,
): MoveBounds {
  if (clipId === null) return { canMoveLeft: false, canMoveRight: false };
  const index = doc.clips.findIndex((clip) => clip.id === clipId);
  if (index < 0) return { canMoveLeft: false, canMoveRight: false };
  return {
    canMoveLeft: index > 0,
    canMoveRight: index < doc.clips.length - 1,
  };
}

/**
 * FR-16-4：播放头钳到 [0,totalMs]；空工程 totalMs=0 → 0。
 * 非有限/负值防御归 0。undo/redo 与探测钳制后由内核会话投影调用，
 * 属会话态修正：不入历史、不触发播放。
 *
 * 注：本函数按 SA-02 映射 §1.3-6 属 DEV1-03 验收条目；DEV1-02 为关闭
 * 1.1-17 内核接线项将此 3 行纯函数提前落地并由内核集成测试覆盖，
 * 选择器级专用用例仍在 selectors.test.ts 同条目标记下补齐（同属 DEV-1）。
 */
export function clampPlayheadMs(doc: Project, playheadMs: number): number {
  const total = totalMs(doc);
  if (!Number.isFinite(playheadMs) || playheadMs < 0) return 0;
  return clampMs(playheadMs, 0, total);
}

// ── 虚拟化（DEV1-03；以下签名锁死，占位待实现）────────────────────────────
export interface Tick {
  readonly startMs: number;
  readonly major: boolean;
}

/**
 * 仅生成与 [scrollLeftMs-overscan, scrollLeftMs+width+overscan] 相交刻度，
 * overscan=1 视口宽；总数硬上限 TICK_HARD_LIMIT(3000)。
 */
export function selectVisibleTicks(
  doc: Project,
  zoom: number,
  scrollLeftMs: number,
  viewportWidthMs: number,
): readonly Tick[] {
  return notImplemented(
    'selectVisibleTicks',
    'DEV1-03',
    doc,
    zoom,
    scrollLeftMs,
    viewportWidthMs,
  );
}

export interface VisibleClip {
  readonly clipId: ClipId;
  readonly index: number;
  readonly offsetMs: number;
  readonly durationMs: number;
}

/** 与视口相交 + 两侧各 overscan 2 个；offsetMs 有序，二分查找。 */
export function selectVisibleClips(
  doc: Project,
  scrollLeftMs: number,
  viewportWidthMs: number,
): readonly VisibleClip[] {
  return notImplemented(
    'selectVisibleClips',
    'DEV1-03',
    doc,
    scrollLeftMs,
    viewportWidthMs,
  );
}

export interface TimelineWindow {
  readonly contentWidthMs: number;
  readonly pxPerMs: number;
  readonly ticks: readonly Tick[];
  readonly clips: readonly VisibleClip[];
}

export function selectTimelineWindow(
  doc: Project,
  zoom: number,
  scrollLeftMs: number,
  viewportWidthMs: number,
): TimelineWindow {
  return notImplemented(
    'selectTimelineWindow',
    'DEV1-03',
    doc,
    zoom,
    scrollLeftMs,
    viewportWidthMs,
  );
}
