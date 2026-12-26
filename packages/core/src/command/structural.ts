/**
 * 结构类命令工厂（契约 §7.2 第 1–5 行；M1.5 §C.3 linked 音频块投影修订）：
 * addClips / deleteClips / trimClip / splitClip / reorderClips。
 *
 * M1.5 linked 投影规则（PRD §B6.3/§C.3）：
 * - trimClip：linked 音频块 startMs/source 区间随片段投影（本片段修剪与后序片段
 *   偏移变化统一由「投影后片段表」重算）；unlinked/配乐/字幕块锚绝对时间不动；
 * - reorderClips：linked 块 startMs 随片段全局偏移派生更新；
 * - splitClip：存在 linked 块时返回 composite——片段分割 + 原块切左 + 新块
 *   （右块 linkedClipId=右新片段，源区间按切点分配）；
 * - deleteClips：存在 linked 块时返回 composite，级联删 linked 块；
 * - unlinked 块一律不动。
 *
 * 工厂为纯函数：非法输入返回 { ok:false,reason }，不产生命令对象。
 */
import type { BlockId, ClipId } from '../model/ids';
import type { MediaRef } from '../model/media';
import type { AudioBlock, Clip, Project } from '../model/project';
import { clipDurationMs } from '../selectors/index';
import { resolveSplitAtMs } from '../selectors/geometry';
import { validateTrim } from '../validation/trim';
import { composite } from './composite';
import {
  createAddAudioBlockCommand,
  createDeleteAudioBlockCommand,
} from './blocks';
import type {
  AddClipsPayload,
  CommandFactoryResult,
  DeleteClipsPayload,
  DocumentCommand,
  LinkedBlockProjection,
  ReorderClipsPayload,
  ResizeBlockPayload,
  SplitClipPayload,
  TrimClipPayload,
} from './commands';

/** 只产出纯数据载荷的工厂结果（区别于产出命令对象的 CommandFactoryResult）。 */
export type PayloadFactoryResult<T> =
  | { readonly ok: true; readonly payload: T }
  | { readonly ok: false; readonly reason: string };

// ── 1 addClips ─────────────────────────────────────────────────────────────
export interface AddClipsCommand extends DocumentCommand {
  readonly kind: 'addClips';
  readonly coalesceKey: null;
  readonly payload: AddClipsPayload;
  /** 多选导入选中最后一个新片段（契约 §7.2 选中列）。 */
  readonly selectionAfter: ClipId;
}

export function createAddClipsCommand(
  input: AddClipsPayload['items'] | readonly Clip[],
): CommandFactoryResult<AddClipsCommand> {
  // 工厂入参兼容裸 Clip[] 与契约载荷 { clip: Clip }[]；
  // 落命令的 payload 永远是契约 §7.2-1 的 { items: { clip }[] } 形状。
  const items: AddClipsPayload['items'] = input.map((entry) =>
    'clip' in entry ? entry : { clip: entry },
  );
  if (items.length === 0) {
    return { ok: false, reason: 'addClips-items-empty' };
  }
  const ids = items.map((item) => item.clip.id);
  if (new Set(ids).size !== ids.length) {
    return { ok: false, reason: 'addClips-duplicate-clip-id' };
  }
  const command: AddClipsCommand = {
    kind: 'addClips',
    coalesceKey: null,
    payload: { items },
    selectionAfter: ids[ids.length - 1] as ClipId,
    apply(doc: Project): Project {
      return {
        ...doc,
        clips: [...doc.clips, ...items.map((item) => item.clip)],
      };
    },
    undo(doc: Project): Project {
      const added = new Set<ClipId>(ids);
      return {
        ...doc,
        clips: doc.clips.filter((clip) => !added.has(clip.id)),
      };
    },
  };
  return { ok: true, command };
}

// ── linked 投影共享纯函数 ──────────────────────────────────────────────────
/** 由片段表派生 clipId → 全局偏移。 */
function offsetMap(clips: readonly Clip[]): ReadonlyMap<ClipId, number> {
  const map = new Map<ClipId, number>();
  let cursor = 0;
  for (const clip of clips) {
    map.set(clip.id, cursor);
    cursor += clipDurationMs(clip);
  }
  return map;
}

interface TimingShape {
  readonly startMs: number;
  readonly durationMs: number;
  readonly sourceStartMs: number;
  readonly sourceEndMs: number;
}

function audioTiming(block: AudioBlock): TimingShape {
  return {
    startMs: block.startMs,
    durationMs: block.durationMs,
    sourceStartMs: block.sourceStartMs,
    sourceEndMs: block.sourceEndMs,
  };
}

/**
 * 以「投影后片段表」为准，计算全部 linked 音频块的时间投影（仅含实际变化项）。
 */
function linkedProjections(
  doc: Project,
  projectedClips: readonly Clip[],
): LinkedBlockProjection[] {
  const newOffsets = offsetMap(projectedClips);
  const byId = new Map(projectedClips.map((clip) => [clip.id, clip]));
  const projections: LinkedBlockProjection[] = [];
  for (const block of doc.audioBlocks) {
    if (block.linkedClipId === null) continue;
    const clip = byId.get(block.linkedClipId);
    const newOffset = newOffsets.get(block.linkedClipId);
    if (clip === undefined || newOffset === undefined) continue; // 片段被删：split/delete 另走 composite
    const next: TimingShape = {
      startMs: newOffset,
      durationMs: clipDurationMs(clip),
      sourceStartMs: clip.trim.sourceStartMs,
      sourceEndMs: clip.trim.sourceEndMs,
    };
    const prev = audioTiming(block);
    if (
      prev.startMs !== next.startMs ||
      prev.durationMs !== next.durationMs ||
      prev.sourceStartMs !== next.sourceStartMs ||
      prev.sourceEndMs !== next.sourceEndMs
    ) {
      projections.push({ blockId: block.id, prev, next });
    }
  }
  return projections;
}

/** 把投影快照数组应用到 audioBlocks（只改命中块）。 */
function applyAudioProjections(
  doc: Project,
  projections: readonly LinkedBlockProjection[],
  direction: 'next' | 'prev',
): Project {
  if (projections.length === 0) return doc;
  const byId = new Map(projections.map((p) => [p.blockId, p]));
  return {
    ...doc,
    audioBlocks: doc.audioBlocks.map((block) => {
      const projection = byId.get(block.id);
      if (projection === undefined) return block;
      const timing = direction === 'next' ? projection.next : projection.prev;
      return {
        ...block,
        startMs: timing.startMs,
        durationMs: timing.durationMs,
        sourceStartMs: timing.sourceStartMs as number,
        sourceEndMs: timing.sourceEndMs as number,
      };
    }),
  };
}

// ── 2 deleteClips（linked 块级联删除 composite）────────────────────────────
export interface DeleteClipsCommand extends DocumentCommand {
  readonly kind: 'deleteClips';
  readonly coalesceKey: null;
  readonly payload: DeleteClipsPayload;
  /** 夹紧：优先后邻 → 前邻 → null（契约 §7.2-2）。 */
  readonly selectionAfter: ClipId | null;
}

/** 从当前文档捕获删除载荷（快照 + 原下标），供工厂与调用方使用。 */
export function buildDeleteClipsPayload(
  doc: Project,
  clipIds: readonly ClipId[],
): PayloadFactoryResult<DeleteClipsPayload> {
  if (clipIds.length === 0) {
    return { ok: false, reason: 'deleteClips-empty-selection' };
  }
  const items: DeleteClipsPayload['items'][number][] = [];
  for (const clipId of clipIds) {
    const indexSnapshot = doc.clips.findIndex((clip) => clip.id === clipId);
    const snapshot = doc.clips[indexSnapshot];
    if (indexSnapshot < 0 || snapshot === undefined) {
      return { ok: false, reason: `deleteClips-clip-not-found:${clipId}` };
    }
    items.push({ clipId, indexSnapshot, snapshot });
  }
  return { ok: true, payload: { items } };
}

function createInnerDeleteClipsCommand(
  doc: Project,
  clipIds: readonly ClipId[],
): CommandFactoryResult<DeleteClipsCommand> {
  const built = buildDeleteClipsPayload(doc, clipIds);
  if (!built.ok) return built;
  const payload = built.payload;

  const removed = new Set<ClipId>(clipIds);
  const nextClips = doc.clips.filter((clip) => !removed.has(clip.id));
  const minIndex = Math.min(...payload.items.map((item) => item.indexSnapshot));
  const clampedIndex = Math.min(minIndex, nextClips.length - 1);
  const selectionAfter =
    nextClips.length === 0
      ? null
      : (nextClips[Math.max(0, clampedIndex)]?.id ?? null);

  const command: DeleteClipsCommand = {
    kind: 'deleteClips',
    coalesceKey: null,
    payload,
    selectionAfter,
    apply(current: Project): Project {
      return {
        ...current,
        clips: current.clips.filter((clip) => !removed.has(clip.id)),
      };
    },
    undo(current: Project): Project {
      // 按下标升序原位插回；升序插入时先插的低下标不影响后插项的原下标。
      const restored = [...current.clips];
      const ordered = [...payload.items].sort(
        (a, b) => a.indexSnapshot - b.indexSnapshot,
      );
      for (const item of ordered) {
        restored.splice(
          Math.min(item.indexSnapshot, restored.length),
          0,
          item.snapshot,
        );
      }
      return { ...current, clips: restored };
    },
  };
  return { ok: true, command };
}

/**
 * 删除命令工厂。存在 linked 音频块时返回 composite：先级联删 linked 块
 * （unlinked 块保留），再删片段；selectionAfter 仍按片段删除夹紧口径。
 */
export function createDeleteClipsCommand(
  doc: Project,
  clipIds: readonly ClipId[],
): CommandFactoryResult<DocumentCommand> {
  const removed = new Set(clipIds);
  const linkedBlocks = doc.audioBlocks.filter(
    (block) => block.linkedClipId !== null && removed.has(block.linkedClipId),
  );
  const inner = createInnerDeleteClipsCommand(doc, clipIds);
  if (!inner.ok) return inner;

  if (linkedBlocks.length === 0) {
    return { ok: true, command: inner.command };
  }
  const children: DocumentCommand[] = [];
  for (const block of linkedBlocks) {
    const deleted = createDeleteAudioBlockCommand(doc, block.id);
    if (!deleted.ok) return deleted;
    children.push(deleted.command);
  }
  children.push(inner.command);
  return {
    ok: true,
    command: composite(children, inner.command.selectionAfter),
  };
}

// ── 3 trimClip（linked 块随投影）──────────────────────────────────────────
export interface TrimClipCommand extends DocumentCommand {
  readonly kind: 'trimClip';
  readonly coalesceKey: null;
  readonly payload: TrimClipPayload;
  readonly selectionAfter: ClipId;
  readonly linkedProjections: readonly LinkedBlockProjection[];
}

/**
 * 应用裁剪命令（仅「应用裁剪」按钮入栈；输入过程不入栈）。
 * 非法（非整数/负/空/超时长）返回 ok:false，不产生历史条目。
 * 用户裁剪取得所有权：trimState→confirmed、trimAdjustedByProbe=false（§5.2）。
 */
export function createTrimClipCommand(
  doc: Project,
  payload: TrimClipPayload,
  asset: MediaRef | null,
): CommandFactoryResult<TrimClipCommand> {
  const target = doc.clips.find((clip) => clip.id === payload.clipId);
  if (target === undefined) {
    return { ok: false, reason: `trimClip-clip-not-found:${payload.clipId}` };
  }
  const validation = validateTrim(payload.next, asset);
  if (!validation.ok) {
    return { ok: false, reason: validation.error.code };
  }
  const nextTrim = validation.trim;
  const projectedClips = doc.clips.map((clip) =>
    clip.id === payload.clipId
      ? {
          ...clip,
          trim: {
            sourceStartMs: nextTrim.sourceStartMs,
            sourceEndMs: nextTrim.sourceEndMs,
          },
          trimState: 'confirmed' as const,
          trimAdjustedByProbe: false,
        }
      : clip,
  );
  const projections = linkedProjections(doc, projectedClips);

  const command: TrimClipCommand = {
    kind: 'trimClip',
    coalesceKey: null,
    payload: { ...payload, next: nextTrim },
    selectionAfter: payload.clipId,
    linkedProjections: projections,
    apply(current: Project): Project {
      const clips = current.clips.map((clip) =>
        clip.id === payload.clipId
          ? {
              ...clip,
              trim: {
                sourceStartMs: nextTrim.sourceStartMs,
                sourceEndMs: nextTrim.sourceEndMs,
              },
              trimState: 'confirmed' as const,
              trimAdjustedByProbe: false,
            }
          : clip,
      );
      return applyAudioProjections({ ...current, clips }, projections, 'next');
    },
    undo(current: Project): Project {
      const clips = current.clips.map((clip) =>
        clip.id === payload.clipId
          ? {
              ...clip,
              trim: {
                sourceStartMs: payload.prev.sourceStartMs,
                sourceEndMs: payload.prev.sourceEndMs,
              },
              // 撤销恢复裁剪前的状态/标记（逆数据的一部分）。
              trimState: target.trimState,
              trimAdjustedByProbe: target.trimAdjustedByProbe,
            }
          : clip,
      );
      return applyAudioProjections({ ...current, clips }, projections, 'prev');
    },
  };
  return { ok: true, command };
}

// ── 4 splitClip（linked 块同步分割 composite）─────────────────────────────
/**
 * 契约 §7.2-4 的 undo 逆数据要求「原片段快照+下标」，且 apply 需要
 * 已解析的回退中点，故在命令数据中补齐这三个纯 JSON 字段（SA-04 走查项）。
 */
export interface SplitClipCommandData extends SplitClipPayload {
  /** resolveSplitAtMs 解析后的实际分割点（端点/越界时为 floor 中点）。 */
  readonly resolvedAtMs: number;
  readonly indexSnapshot: number;
  readonly original: Clip;
}

export interface SplitClipCommand extends DocumentCommand {
  readonly kind: 'splitClip';
  readonly coalesceKey: null;
  readonly payload: SplitClipCommandData;
  /** 选中左段（前段原位，契约 §7.2-4）。 */
  readonly selectionAfter: ClipId;
}

export interface SplitClipOptions {
  /** linked 音频块在场时，右新音频块的预分配 id（blk_ 前缀）。 */
  readonly rightAudioBlockId?: BlockId;
}

export function createSplitClipCommand(
  doc: Project,
  clipId: ClipId,
  requestedAtMs: number,
  leftId: ClipId,
  rightId: ClipId,
  options?: SplitClipOptions,
): CommandFactoryResult<DocumentCommand> {
  const index = doc.clips.findIndex((clip) => clip.id === clipId);
  const original = doc.clips[index];
  if (index < 0 || original === undefined) {
    return { ok: false, reason: `splitClip-clip-not-found:${clipId}` };
  }
  if (leftId === rightId || leftId === clipId || rightId === clipId) {
    return { ok: false, reason: 'splitClip-id-collision' };
  }

  const resolvedAtMs = resolveSplitAtMs(original.trim, requestedAtMs);
  // 合法文档片段长度 ≥1ms；只有中点严格落在开区间内才能产出两段非空片段。
  if (
    resolvedAtMs <= original.trim.sourceStartMs ||
    resolvedAtMs >= original.trim.sourceEndMs
  ) {
    return { ok: false, reason: 'splitClip-segment-too-short' };
  }

  const payload: SplitClipCommandData = {
    clipId,
    atMs: requestedAtMs,
    leftId,
    rightId,
    resolvedAtMs,
    indexSnapshot: index,
    original,
  };

  const split: SplitClipCommand = {
    kind: 'splitClip',
    coalesceKey: null,
    payload,
    selectionAfter: leftId,
    apply(current: Project): Project {
      const at = current.clips.findIndex((clip) => clip.id === clipId);
      const source = current.clips[at];
      if (at < 0 || source === undefined) return current;
      // 两段继承原片段全部字段（含共享 mediaId/clipVolume/clipMuted），仅 id 与 trim 不同。
      const left: Clip = {
        ...source,
        id: leftId,
        trim: {
          sourceStartMs: source.trim.sourceStartMs,
          sourceEndMs: resolvedAtMs,
        },
      };
      const right: Clip = {
        ...source,
        id: rightId,
        trim: {
          sourceStartMs: resolvedAtMs,
          sourceEndMs: source.trim.sourceEndMs,
        },
      };
      const clips = current.clips.slice();
      clips.splice(at, 1, left, right);
      return { ...current, clips };
    },
    undo(current: Project): Project {
      const rest = current.clips.filter(
        (clip) => clip.id !== leftId && clip.id !== rightId,
      );
      rest.splice(Math.min(payload.indexSnapshot, rest.length), 0, original);
      return { ...current, clips: rest };
    },
  };

  // linked 音频块同步分割（PRD §B6.3）：原块切左 + 新右块 link 右新片段。
  const linked = doc.audioBlocks.find((block) => block.linkedClipId === clipId);
  if (linked === undefined) {
    return { ok: true, command: split };
  }
  if (options?.rightAudioBlockId === undefined) {
    return { ok: false, reason: 'splitClip-missing-right-block-id' };
  }
  if (doc.audioBlocks.some((block) => block.id === options.rightAudioBlockId)) {
    return { ok: false, reason: 'splitClip-duplicate-right-block-id' };
  }

  const cut = resolvedAtMs;
  const leftBlock: AudioBlock = {
    ...linked,
    linkedClipId: leftId,
    sourceStartMs: linked.sourceStartMs,
    sourceEndMs: cut,
    startMs: linked.startMs,
    durationMs: cut - linked.sourceStartMs,
  };
  const rightBlock: AudioBlock = {
    ...linked,
    id: options.rightAudioBlockId,
    linkedClipId: rightId,
    sourceStartMs: cut,
    sourceEndMs: linked.sourceEndMs,
    startMs: linked.startMs + (cut - linked.sourceStartMs),
    durationMs: linked.sourceEndMs - cut,
  };
  const resizeLeft = createProjectedAudioReplace(linked.id, linked, leftBlock);
  const addRight = createAddAudioBlockCommand(doc, rightBlock);
  if (!addRight.ok) return addRight;
  return {
    ok: true,
    command: composite([split, resizeLeft, addRight.command], leftId),
  };
}

/**
 * 结构投影专用命令（G1 S5 独立 kind）：**仅出现在 splitClip composite 内**
 * （trim/reorder 的 linked 块投影是命令 apply 内联 applyAudioProjections，
 * 不产出该命令）；用已校验的下一块快照整体替换 audioBlock（不经用户 resize
 * 钳制——linked 投影允许短于 200ms，随片段长度）。coalesceKey=null（并入
 * composite 原子历史）。载荷结构与 ResizeBlockPayload 一致（GC 递归覆盖、
 * 调试面可序列化），gestureId 固定 'structural-projection'。
 */
export interface ProjectLinkedAudioCommand extends DocumentCommand {
  readonly kind: 'projectLinkedAudio';
  readonly coalesceKey: null;
  readonly payload: ResizeBlockPayload;
}

function createProjectedAudioReplace(
  blockId: BlockId,
  prev: AudioBlock,
  next: AudioBlock,
): ProjectLinkedAudioCommand {
  const command: ProjectLinkedAudioCommand = {
    kind: 'projectLinkedAudio',
    coalesceKey: null,
    payload: {
      kind: 'audio',
      blockId,
      edge: 'end',
      prev: {
        startMs: prev.startMs,
        durationMs: prev.durationMs,
        sourceStartMs: prev.sourceStartMs,
        sourceEndMs: prev.sourceEndMs,
      },
      next: {
        startMs: next.startMs,
        durationMs: next.durationMs,
        sourceStartMs: next.sourceStartMs,
        sourceEndMs: next.sourceEndMs,
      },
      gestureId: 'structural-projection',
    },
    apply(doc: Project): Project {
      return {
        ...doc,
        audioBlocks: doc.audioBlocks.map((block) =>
          block.id === blockId ? next : block,
        ),
      };
    },
    undo(doc: Project): Project {
      return {
        ...doc,
        audioBlocks: doc.audioBlocks.map((block) =>
          block.id === blockId ? prev : block,
        ),
      };
    },
  };
  return command;
}

// ── 5 reorderClips（linked 块 startMs 随全局偏移）──────────────────────────
export interface ReorderClipsCommand extends DocumentCommand {
  readonly kind: 'reorderClips';
  readonly coalesceKey: null;
  readonly payload: ReorderClipsPayload;
  /** 逆排列（构造时算出，契约 §7.2-5）。 */
  readonly inverseMoves: ReorderClipsPayload['moves'];
  readonly selectionAfter: ClipId;
  readonly linkedProjections: readonly LinkedBlockProjection[];
}

/** 顺序执行若干基于稳定 id 的移动（同命令支持工具条单步与拖拽单次落点）。 */
function applyMoves(
  clips: readonly Clip[],
  moves: ReorderClipsPayload['moves'],
): readonly Clip[] {
  const next = clips.slice();
  for (const move of moves) {
    const from = next.findIndex((clip) => clip.id === move.clipId);
    if (from < 0) continue;
    const target = Math.max(0, Math.min(move.toIndex, next.length - 1));
    const [moved] = next.splice(from, 1);
    if (moved === undefined) continue;
    next.splice(target, 0, moved);
  }
  return next;
}

/**
 * 单片段重排工厂（前移/后移按钮与拖拽落点共用）。
 * 基于 clipId 而非数组下标；from===to（拖到自身）或越界 no-op → ok:false 不入栈。
 */
export function createReorderClipsCommand(
  doc: Project,
  clipId: ClipId,
  toIndex: number,
): CommandFactoryResult<ReorderClipsCommand> {
  const fromIndex = doc.clips.findIndex((clip) => clip.id === clipId);
  if (fromIndex < 0) {
    return { ok: false, reason: `reorderClips-clip-not-found:${clipId}` };
  }
  if (
    !Number.isInteger(toIndex) ||
    toIndex < 0 ||
    toIndex >= doc.clips.length
  ) {
    return { ok: false, reason: 'reorderClips-index-out-of-bounds' };
  }
  if (fromIndex === toIndex) {
    return { ok: false, reason: 'reorderClips-no-op' };
  }

  const payload: ReorderClipsPayload = {
    moves: [{ clipId, fromIndex, toIndex }],
  };
  // 单移动逆排列：把该 id 从落点移回原下标（apply 基于 id 定位）。
  const inverseMoves: ReorderClipsPayload['moves'] = [
    { clipId, fromIndex: toIndex, toIndex: fromIndex },
  ];

  const projectedClips = applyMoves(doc.clips, payload.moves);
  const projections = linkedProjections(doc, projectedClips);

  const command: ReorderClipsCommand = {
    kind: 'reorderClips',
    coalesceKey: null,
    payload,
    inverseMoves,
    selectionAfter: clipId,
    linkedProjections: projections,
    apply(current: Project): Project {
      const clips = applyMoves(current.clips, payload.moves);
      return applyAudioProjections({ ...current, clips }, projections, 'next');
    },
    undo(current: Project): Project {
      const clips = applyMoves(current.clips, inverseMoves);
      // 投影是绝对时间 prev/next 对：片段排列复原后，块按 prev 回旧偏移即可。
      return applyAudioProjections({ ...current, clips }, projections, 'prev');
    },
  };
  return { ok: true, command };
}
