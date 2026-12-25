/**
 * 选择器签名全集（数据契约 §8；ADR-0003 §2.9 / ADR-0004）。
 * 虚拟化投影在内核，UI 不得私算坐标。文档级选择器由 DEV1-02 实现。
 */
import { notImplemented } from '../not-implemented';
import type { ClipId, MediaId } from '../model/ids';
import type { Project } from '../model/project';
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

// ── 时间投影 ──────────────────────────────────────────────────────────────
export function totalMs(doc: Project): number {
  return notImplemented('totalMs', 'DEV1-02', doc);
}

export function offsetMs(doc: Project, clipId: ClipId): number | null {
  return notImplemented('offsetMs', 'DEV1-02', doc, clipId);
}

/** 归属规则：[offset, offset+duration) 左闭右开（边界相等有确定归属）。 */
export function clipAtTime(doc: Project, globalMs: number): ClipId | null {
  return notImplemented('clipAtTime', 'DEV1-02', doc, globalMs);
}

// ── 派生集合 ──────────────────────────────────────────────────────────────
export interface MaterialPoolItem {
  readonly mediaId: MediaId;
  readonly usedByClipIds: readonly ClipId[];
}

/** 按 mediaId 去重投影（保持首次出现序）；AI 占位片段不进素材池。 */
export function selectMaterialPool(doc: Project): readonly MaterialPoolItem[] {
  return notImplemented('selectMaterialPool', 'DEV1-02', doc);
}

export function selectCanDelete(doc: Project, clipId: ClipId | null): boolean {
  return notImplemented('selectCanDelete', 'DEV1-02', doc, clipId);
}

export interface MoveBounds {
  readonly canMoveLeft: boolean;
  readonly canMoveRight: boolean;
}
export function selectMoveBounds(
  doc: Project,
  clipId: ClipId | null,
): MoveBounds {
  return notImplemented('selectMoveBounds', 'DEV1-02', doc, clipId);
}

/** FR-16-4：undo/redo 后播放头超出 [0,totalMs] 时钳制（空工程钳 0）。 */
export function clampPlayheadMs(doc: Project, playheadMs: number): number {
  return notImplemented('clampPlayheadMs', 'DEV1-02', doc, playheadMs);
}

// ── 虚拟化 ────────────────────────────────────────────────────────────────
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
    'DEV1-02',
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
    'DEV1-02',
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
    'DEV1-02',
    doc,
    zoom,
    scrollLeftMs,
    viewportWidthMs,
  );
}
