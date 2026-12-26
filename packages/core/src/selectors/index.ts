/**
 * 选择器全集（数据契约 §8；ADR-0003 §2.9 / ADR-0004）。
 * 文档派生选择器（totalMs/offsetMs/clipAtTime/素材池/禁用态/clampPlayhead）
 * 由 DEV1-02 实现；虚拟化三选择器（selectVisibleTicks/Clips/TimelineWindow）
 * 归 DEV1-03，本文件仅保留签名与占位。
 */
import { TICK_HARD_LIMIT } from '@hrvs/constants';
import type { ClipId, MediaId } from '../model/ids';
import type { Clip, Project } from '../model/project';
import { clampMs } from '../model/time';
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

// M1.5 多轨块选择器/几何（命中、移动/resize 钳制、磁吸、兼容投影）。
export * from './blocks';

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

// ── 虚拟化（DEV1-03；ADR-0004 §2.3/2.4/§3.1；签名与契约 §8 一致）──────────
export interface Tick {
  readonly startMs: number;
  readonly major: boolean;
}

/**
 * 每 5 个密度刻度一个 major（刻度尺五级节奏）：三档密度下 major 间隔恰为
 * 20s/10s/5s 整数秒；major 归属只取决于全局格序号 k（startMs/spacing），
 * 不随滚动窗口变化，保证滚动/缩放时节点 key 与 major 样式稳定。
 * 刻度间的次级短线由 RulerLayer 的 CSS 渐变绘制（ADR-0004 §2.3），不进 DOM 数据。
 *
 * 注：`major` 语义契约 §8 仅给字段未定义规则，此处为 DEV1-03 定稿口径，
 * 已在 PR 描述登记请甲SA G1 复核；如需改规则只动本常量与 isMajorTick。
 */
export const MAJOR_TICK_EVERY = 5;

export function isMajorTick(gridIndex: number): boolean {
  return gridIndex % MAJOR_TICK_EVERY === 0;
}

function nonNegativeFiniteOrZero(value: number): number {
  return Number.isFinite(value) && value > 0 ? value : 0;
}

/**
 * 仅生成与 [scrollLeftMs-overscan, scrollLeftMs+width+overscan] 相交的刻度，
 * overscan = 1 个视口宽（ADR-0004 §2.3）；刻度从时间 0 的全局格点起算
 * （不生成负时间刻度），相邻 startMs 差恒为 tickSpacingMs(zoom) 三档值。
 * 总数硬上限 TICK_HARD_LIMIT(3000)：异常超大视窗/任意滚动下也绝不突破，
 * 正常视窗（overscan 后跨度 ≈ 3 视口）内刻度数远小于该上限。
 *
 * `doc` 不参与刻度网格（网格是全局时间轴格点，与片段无关），保留参数以符合
 * 契约 §8 锁定签名并供未来内容边界收口。
 */
export function selectVisibleTicks(
  doc: Project,
  zoom: number,
  scrollLeftMs: number,
  viewportWidthMs: number,
): readonly Tick[] {
  // doc 不参与刻度网格（全局时间格点，与片段无关）；保留参数以符合契约 §8 锁定签名。
  const spacing = tickSpacingMs(zoom);
  const left = nonNegativeFiniteOrZero(scrollLeftMs);
  const width = nonNegativeFiniteOrZero(viewportWidthMs);
  const overscan = width;

  const rangeStart = left - overscan;
  const rangeEnd = left + width + overscan;
  // 全局格序号 k：startMs = k*spacing；首格向上取整、末格向下取整（闭区间相交）。
  const firstIndex = Math.max(0, Math.ceil(rangeStart / spacing));
  const lastIndex = Math.floor(rangeEnd / spacing);

  const ticks: Tick[] = [];
  for (
    let gridIndex = firstIndex;
    gridIndex <= lastIndex && ticks.length < TICK_HARD_LIMIT;
    gridIndex += 1
  ) {
    ticks.push({
      startMs: gridIndex * spacing,
      major: isMajorTick(gridIndex),
    });
  }
  return ticks;
}

export interface VisibleClip {
  readonly clipId: ClipId;
  readonly index: number;
  readonly offsetMs: number;
  readonly durationMs: number;
}

/**
 * 片段窗口化（ADR-0004 §2.4）：挂载集合 = 时间区间与视口
 * [scrollLeftMs, scrollLeftMs+viewportWidthMs] 相交的片段，再向两侧各扩
 * overscan 2 个（按轨道序号）。片段在轨道上首尾相接，offsetMs/endMs 单调，
 * 相交边界由两次二分查找定位（firstEndAfterLeft / firstOffsetAtOrAfterRight）。
 * 视口在整片之后（无相交）时回退为末端 2 个、在原点之前时为首端 2 个，
 * 保证边缘 overscan 行为确定；空工程返回 []。
 */
export function selectVisibleClips(
  doc: Project,
  scrollLeftMs: number,
  viewportWidthMs: number,
): readonly VisibleClip[] {
  const clips = doc.clips;
  const count = clips.length;
  if (count === 0) return [];

  const left = nonNegativeFiniteOrZero(scrollLeftMs);
  const width = nonNegativeFiniteOrZero(viewportWidthMs);
  const right = left + width;

  // 投影所需的 offset/end 累计表（end[i] = offset[i+1]，末片段 end = totalMs）。
  const offsets = new Array<number>(count);
  const ends = new Array<number>(count);
  let cursor = 0;
  for (let i = 0; i < count; i += 1) {
    offsets[i] = cursor;
    cursor += clipDurationMs(clips[i] as Clip);
    ends[i] = cursor;
  }

  // 二分 1：第一个 endMs > left 的片段（endMs <= left 完全在视口左侧外）。
  let lo = 0;
  let hi = count;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if ((ends[mid] as number) <= left) lo = mid + 1;
    else hi = mid;
  }
  const firstIntersect = lo;

  // 二分 2：第一个 offsetMs >= right 的片段；其前一个是末个 offsetMs < right。
  lo = 0;
  hi = count;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if ((offsets[mid] as number) < right) lo = mid + 1;
    else hi = mid;
  }
  const lastIntersect = lo - 1;

  let from: number;
  let to: number;
  if (firstIntersect <= lastIntersect) {
    from = Math.max(0, firstIntersect - 2);
    to = Math.min(count - 1, lastIntersect + 2);
  } else {
    // 无相交（视口在原点前或整片终点后）：以插入位为锚给两侧 overscan。
    const anchor = Math.min(count, Math.max(0, firstIntersect));
    from = Math.max(0, anchor - 2);
    to = Math.min(count - 1, anchor + 1);
  }

  const visible: VisibleClip[] = [];
  for (let i = from; i <= to; i += 1) {
    const clip = clips[i] as Clip;
    const offset = offsets[i] as number;
    visible.push({
      clipId: clip.id,
      index: i,
      offsetMs: offset,
      durationMs: (ends[i] as number) - offset,
    });
  }
  return visible;
}

export interface TimelineWindow {
  readonly contentWidthMs: number;
  readonly pxPerMs: number;
  readonly ticks: readonly Tick[];
  readonly clips: readonly VisibleClip[];
}

/**
 * 时间轴一帧投影（ADR-0004 §2.5「每帧只调度一次投影」）：四要素
 * contentWidthMs / pxPerMs / ticks / clips 用同一份归一化入参一次算出，
 * 保证 rAF 合帧回调与 React 订阅拿到一致快照；本函数为纯函数，高频调用安全。
 */
export function selectTimelineWindow(
  doc: Project,
  zoom: number,
  scrollLeftMs: number,
  viewportWidthMs: number,
): TimelineWindow {
  const width = nonNegativeFiniteOrZero(viewportWidthMs);
  return {
    contentWidthMs: computeContentWidthMs(totalMs(doc), width),
    pxPerMs: pxPerMs(zoom),
    ticks: selectVisibleTicks(doc, zoom, scrollLeftMs, width),
    clips: selectVisibleClips(doc, scrollLeftMs, width),
  };
}
