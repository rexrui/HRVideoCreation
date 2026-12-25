/**
 * 结构类命令工厂（契约 §7.2 第 1–5 行）：
 * addClips / deleteClips / trimClip / splitClip / reorderClips。
 *
 * 工厂为纯函数：非法输入返回 { ok:false,reason }，不产生命令对象，
 * 调用方（历史引擎/kernel）因此不会写入历史条目（契约 §7.1）。
 * 所有逆数据在建命令时从当前文档捕获，命令 apply/undo 不读服务/DOM。
 */
import type { ClipId } from '../model/ids';
import type { MediaRef } from '../model/media';
import type { Clip, Project } from '../model/project';
import { resolveSplitAtMs } from '../selectors/geometry';
import { validateTrim } from '../validation/trim';
import type {
  AddClipsPayload,
  CommandFactoryResult,
  DeleteClipsPayload,
  DocumentCommand,
  ReorderClipsPayload,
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

// ── 2 deleteClips ──────────────────────────────────────────────────────────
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

/**
 * 删除命令工厂。selectionAfter 按删除后的文档投影计算：
 * 取最小被删下标位置上的后邻；若删的是末段则夹到前邻；空工程为 null。
 */
export function createDeleteClipsCommand(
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

// ── 3 trimClip ─────────────────────────────────────────────────────────────
export interface TrimClipCommand extends DocumentCommand {
  readonly kind: 'trimClip';
  readonly coalesceKey: null;
  readonly payload: TrimClipPayload;
  readonly selectionAfter: ClipId;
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
  const command: TrimClipCommand = {
    kind: 'trimClip',
    coalesceKey: null,
    payload: { ...payload, next: nextTrim },
    selectionAfter: payload.clipId,
    apply(current: Project): Project {
      return {
        ...current,
        clips: current.clips.map((clip) =>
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
        ),
      };
    },
    undo(current: Project): Project {
      return {
        ...current,
        clips: current.clips.map((clip) =>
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
        ),
      };
    },
  };
  return { ok: true, command };
}

// ── 4 splitClip ────────────────────────────────────────────────────────────
/**
 * 骨架 SplitClipPayload 只列了 {clipId,atMs,leftId,rightId}；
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

export function createSplitClipCommand(
  doc: Project,
  clipId: ClipId,
  requestedAtMs: number,
  leftId: ClipId,
  rightId: ClipId,
): CommandFactoryResult<SplitClipCommand> {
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

  const command: SplitClipCommand = {
    kind: 'splitClip',
    coalesceKey: null,
    payload,
    selectionAfter: leftId,
    apply(current: Project): Project {
      const at = current.clips.findIndex((clip) => clip.id === clipId);
      const source = current.clips[at];
      if (at < 0 || source === undefined) return current;
      // 两段继承原片段全部字段（含共享 mediaId），仅 id 与 trim 不同。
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
  return { ok: true, command };
}

// ── 5 reorderClips ─────────────────────────────────────────────────────────
export interface ReorderClipsCommand extends DocumentCommand {
  readonly kind: 'reorderClips';
  readonly coalesceKey: null;
  readonly payload: ReorderClipsPayload;
  /** 逆排列（构造时算出，契约 §7.2-5）。 */
  readonly inverseMoves: ReorderClipsPayload['moves'];
  readonly selectionAfter: ClipId;
}

/** 顺序执行若干基于稳定 id 的移动（同命令支持工具条单步与拖拽单次落点）。 */
function applyMoves(
  doc: Project,
  moves: ReorderClipsPayload['moves'],
): Project {
  const clips = doc.clips.slice();
  for (const move of moves) {
    const from = clips.findIndex((clip) => clip.id === move.clipId);
    if (from < 0) continue;
    const target = Math.max(0, Math.min(move.toIndex, clips.length - 1));
    const [moved] = clips.splice(from, 1);
    if (moved === undefined) continue;
    clips.splice(target, 0, moved);
  }
  return { ...doc, clips };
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

  const command: ReorderClipsCommand = {
    kind: 'reorderClips',
    coalesceKey: null,
    payload,
    inverseMoves,
    selectionAfter: clipId,
    apply(current: Project): Project {
      return applyMoves(current, payload.moves);
    },
    undo(current: Project): Project {
      return applyMoves(current, inverseMoves);
    },
  };
  return { ok: true, command };
}
