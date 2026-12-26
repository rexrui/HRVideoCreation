/**
 * M1.5 多轨块选择器与几何纯函数（PRD §B2.6/§C.4）。
 * UI 不得私算坐标/吸附/钳制：移动、resize、磁吸、命中全部经本模块。
 * 块命中区间规则 [startMs, startMs+durationMs)（左闭右开，与 clipAtTime 一致）。
 */
import {
  DEFAULT_CAPTION_DURATION_MS,
  DEFAULT_VOLUME,
  MIN_BLOCK_DURATION_MS,
  SNAP_DISTANCE_PX,
} from '@hrvs/constants';
import type {
  AudioBlock,
  CaptionBlock,
  MusicBlock,
  Project,
} from '../model/project';
import type { Clip } from '../model/project';
import type { ClipId } from '../model/ids';

/** 片段时长（与 selectors/index.clipDurationMs 同源；本地定义避免模块环）。 */
function durationOf(clip: Clip): number {
  return clip.trim.sourceEndMs - clip.trim.sourceStartMs;
}

function totalOf(doc: Project): number {
  return doc.clips.reduce((sum, clip) => sum + durationOf(clip), 0);
}

export interface GlobalRange {
  readonly startMs: number;
  readonly endMs: number;
}

/** 片段全局区间（Σ 偏移）；不存在 → null。 */
export function clipGlobalRange(
  doc: Project,
  clipId: ClipId,
): GlobalRange | null {
  let offset = 0;
  for (const clip of doc.clips) {
    const duration = durationOf(clip);
    if (clip.id === clipId) {
      return { startMs: offset, endMs: offset + duration };
    }
    offset += duration;
  }
  return null;
}

function blocksAt<
  T extends { readonly startMs: number; readonly durationMs: number },
>(blocks: readonly T[], globalMs: number): readonly T[] {
  if (!Number.isFinite(globalMs) || globalMs < 0) return [];
  return blocks.filter(
    (block) =>
      globalMs >= block.startMs && globalMs < block.startMs + block.durationMs,
  );
}

/** 命中播放时刻的配乐块（含 start、不含 end）。 */
export function musicBlocksAt(
  doc: Project,
  globalMs: number,
): readonly MusicBlock[] {
  return blocksAt(doc.musicBlocks, globalMs);
}

/** 命中播放时刻的音频块。 */
export function audioBlocksAt(
  doc: Project,
  globalMs: number,
): readonly AudioBlock[] {
  return blocksAt(doc.audioBlocks, globalMs);
}

/** 命中播放时刻的字幕块（空文本块同样命中，overlay 渲染侧自行隐藏）。 */
export function captionBlocksAt(
  doc: Project,
  globalMs: number,
): readonly CaptionBlock[] {
  return blocksAt(doc.captionBlocks, globalMs);
}

/**
 * A0 overlay 兼容投影：命中块数组（z 序=数组序，PRD §A.2「命中块全部渲染」）。
 * A0 行为取首个命中块；多块渲染留 B1。
 */
export function activeCaptionBlocks(
  doc: Project,
  globalMs: number,
): readonly CaptionBlock[] {
  return captionBlocksAt(doc, globalMs);
}

// ── 移动/resize 钳制（命令层与 UI 共同口径）────────────────────────────────
export type MovableBlockKind = 'music' | 'audio' | 'caption';

function getBlock(
  doc: Project,
  kind: MovableBlockKind,
  blockId: string,
): MusicBlock | AudioBlock | CaptionBlock | undefined {
  if (kind === 'music') return doc.musicBlocks.find((b) => b.id === blockId);
  if (kind === 'audio') return doc.audioBlocks.find((b) => b.id === blockId);
  return doc.captionBlocks.find((b) => b.id === blockId);
}

function clockTotal(doc: Project, kind: MovableBlockKind): number {
  const total = totalOf(doc);
  // 字幕块允许 3000ms 默认时钟跨度（迁移/默认块同口径）。
  return kind === 'caption'
    ? Math.max(total, DEFAULT_CAPTION_DURATION_MS)
    : total;
}

/**
 * 块移动起点钳制：保持时长不变，起点钳 [0, total−duration]（caption 时钟跨度
 * 同 max(total,3000)）。非法块/非整数输入返回 null。
 */
export function clampBlockMove(
  doc: Project,
  kind: MovableBlockKind,
  blockId: string,
  desiredStartMs: number,
): number | null {
  const block = getBlock(doc, kind, blockId);
  if (block === undefined || !Number.isInteger(desiredStartMs)) return null;
  const maxStart = Math.max(0, clockTotal(doc, kind) - block.durationMs);
  return Math.min(Math.max(0, desiredStartMs), maxStart);
}

export interface ResizeClampInput {
  readonly edge: 'start' | 'end';
  readonly desiredEdgeMs: number;
}

export interface ResizeClampResult {
  readonly startMs: number;
  readonly durationMs: number;
  /** 仅 audio：源区间随边缘联动。 */
  readonly sourceStartMs?: number;
  readonly sourceEndMs?: number;
}

/**
 * 块 resize 钳制：块尾钳 [start+MIN, total]；块首钳 [0, end−MIN]；
 * audio 同步给出 sourceStart/sourceEnd。linked 音频块拒绝（随片段投影，
 * 由结构命令维护）。
 */
export function clampBlockResize(
  doc: Project,
  kind: MovableBlockKind,
  blockId: string,
  input: ResizeClampInput,
): ResizeClampResult | null {
  const block = getBlock(doc, kind, blockId);
  if (block === undefined || !Number.isInteger(input.desiredEdgeMs))
    return null;
  if (kind === 'audio') {
    const audio = block as AudioBlock;
    if (audio.linkedClipId !== null) return null;
  }
  const total = clockTotal(doc, kind);
  const oldEnd = block.startMs + block.durationMs;
  let start: number;
  let end: number;
  if (input.edge === 'end') {
    start = block.startMs;
    end = Math.min(
      Math.max(input.desiredEdgeMs, start + MIN_BLOCK_DURATION_MS),
      total,
    );
  } else {
    end = Math.min(oldEnd, total);
    start = Math.min(
      Math.max(input.desiredEdgeMs, 0),
      end - MIN_BLOCK_DURATION_MS,
    );
  }
  const result: ResizeClampResult = {
    startMs: start,
    durationMs: end - start,
  };
  if (kind === 'audio') {
    const audio = block as AudioBlock;
    if (input.edge === 'end') {
      return {
        ...result,
        sourceStartMs: audio.sourceStartMs,
        sourceEndMs: audio.sourceStartMs + result.durationMs,
      };
    }
    return {
      ...result,
      sourceStartMs: audio.sourceEndMs - result.durationMs,
      sourceEndMs: audio.sourceEndMs,
    };
  }
  return result;
}

// ── 磁吸（PRD §B2.6：8px；播放头 > 接缝/块缘 > 0）─────────────────────────
export type SnapTargetKind = 'playhead' | 'seam' | 'block-edge' | 'zero';

export interface SnapCandidate {
  readonly ms: number;
  readonly kind: SnapTargetKind;
}

export interface SnapInput {
  /** 候选播放头（UI 层传入；null=不含播放头候选）。 */
  readonly playheadMs?: number | null;
  /** 被拖块自身的两个边缘，从候选中剔除（避免自吸）。 */
  readonly selfBlockId?: string | null;
}

export interface SnapResult extends SnapCandidate {
  /** 命中的实际边缘（拖块应对齐到该边缘的 start/end 侧；UI 直接取 ms 即可）。 */
  readonly distanceMs: number;
}

/**
 * 收集吸附候选：0 点、视频接缝（每片段 offset + totalMs 终点）、
 * 三条块轨全部块边缘（不含被拖块自身）。
 */
export function snapCandidatesAt(
  doc: Project,
  input: SnapInput = {},
): readonly SnapCandidate[] {
  const candidates: SnapCandidate[] = [];
  if (
    input.playheadMs !== undefined &&
    input.playheadMs !== null &&
    Number.isInteger(input.playheadMs) &&
    input.playheadMs >= 0
  ) {
    candidates.push({ ms: input.playheadMs, kind: 'playhead' });
  }
  let offset = 0;
  for (const clip of doc.clips) {
    candidates.push({ ms: offset, kind: 'seam' });
    offset += durationOf(clip);
  }
  candidates.push({ ms: offset, kind: 'seam' });

  const all: ReadonlyArray<{
    readonly id: string;
    readonly startMs: number;
    readonly durationMs: number;
  }> = [
    ...doc.musicBlocks.map((b) => ({
      id: b.id,
      startMs: b.startMs,
      durationMs: b.durationMs,
    })),
    ...doc.audioBlocks.map((b) => ({
      id: b.id,
      startMs: b.startMs,
      durationMs: b.durationMs,
    })),
    ...doc.captionBlocks.map((b) => ({
      id: b.id,
      startMs: b.startMs,
      durationMs: b.durationMs,
    })),
  ];
  for (const block of all) {
    if (block.id === input.selfBlockId) continue;
    candidates.push({ ms: block.startMs, kind: 'block-edge' });
    candidates.push({
      ms: block.startMs + block.durationMs,
      kind: 'block-edge',
    });
  }
  candidates.push({ ms: 0, kind: 'zero' });
  return candidates;
}

/**
 * 在 desiredMs 周围按像素阈值吸附；pxPerMs 由调用方按 zoom 传入。
 * 优先级：播放头 > 接缝/块缘 > 0；同优先级取最近。返回 null=不吸附。
 */
export function snapBlockEdge(
  doc: Project,
  desiredMs: number,
  pxPerMsValue: number,
  input: SnapInput = {},
): SnapResult | null {
  if (!Number.isFinite(desiredMs) || !(pxPerMsValue > 0)) return null;
  const thresholdMs = SNAP_DISTANCE_PX / pxPerMsValue;
  const candidates = snapCandidatesAt(doc, input);
  let best: SnapResult | null = null;
  let bestPriority = Number.MAX_SAFE_INTEGER;
  const priorityOf = (kind: SnapTargetKind): number =>
    kind === 'playhead' ? 0 : kind === 'zero' ? 2 : 1;
  for (const candidate of candidates) {
    const distanceMs = candidate.ms - desiredMs;
    if (Math.abs(distanceMs) > thresholdMs) continue;
    const priority = priorityOf(candidate.kind);
    if (
      best === null ||
      priority < bestPriority ||
      (priority === bestPriority &&
        Math.abs(distanceMs) < Math.abs(best.distanceMs))
    ) {
      best = { ...candidate, distanceMs };
      bestPriority = priority;
    }
  }
  return best;
}

// ── M1 兼容投影（@deprecated M1.5-A1 删除）────────────────────────────────
export interface LegacyMusicSelection {
  readonly musicId: MusicBlock['musicId'] | null;
  readonly volume: number;
}

/**
 * @deprecated M1.5-A1 删除，调用方改 musicBlocks 选择器。
 * 取首个配乐块（数组序，迁移/单例命令都落首个位置）；无块 = 未选曲 + 默认音量。
 */
export function getLegacyMusicSelection(doc: Project): LegacyMusicSelection {
  const first = doc.musicBlocks[0];
  if (first === undefined) {
    return { musicId: null, volume: DEFAULT_VOLUME };
  }
  return { musicId: first.musicId, volume: first.volume };
}

export interface LegacyCaption {
  readonly text: string;
  readonly styleId: CaptionBlock['styleId'];
  /** 命中块 id（面板编辑目标）；无块为 null。 */
  readonly blockId: string | null;
}

/**
 * @deprecated M1.5-A1 删除，调用方改 captionBlocks 选择器。
 * A0 单例投影：取首个字幕块（数组序）；无块返回空字幕。
 */
export function getLegacyCaption(doc: Project): LegacyCaption {
  const first = doc.captionBlocks[0];
  if (first === undefined) {
    return { text: '', styleId: null, blockId: null };
  }
  return { text: first.text, styleId: first.styleId, blockId: first.id };
}
