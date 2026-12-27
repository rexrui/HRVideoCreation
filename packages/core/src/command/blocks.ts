/**
 * M1.5 多轨块命令家族（PRD §B2.6/§C.3）：
 * 配乐块 addMusicBlock/deleteMusicBlock/setMusicBlockTrack/setBlockVolume(music)；
 * 音频块 addAudioBlock/deleteAudioBlock/setBlockVolume(audio)/setAudioBlockMuted；
 * 字幕块 addCaptionBlock/deleteCaptionBlock/setCaptionBlockText/
 * setCaptionBlockStyle/moveCaptionPosition；
 * 三类块通用 moveBlock/resizeBlock（不 ripple 其他块、不影响总时长）。
 *
 * 全部 do/undo 纯函数不可变更新；非法输入工厂返回 {ok:false,reason}；
 * 手势类命令实现 mergeWith（clipvol/blkvol/move/resize/capos 合并口径）。
 */
import {
  DEFAULT_CAPTION_DURATION_MS,
  MIN_BLOCK_DURATION_MS,
} from '@hrvs/constants';
import type { BlockId } from '../model/ids';
import type {
  AudioBlock,
  CaptionBlock,
  MusicBlock,
  Project,
} from '../model/project';
import type { CoalescableCommand } from './settings';
import { clampBlockInterval } from '../validation/blocks';
import {
  normalizeVolumeInteger,
  validateAudioSource,
  validateBlockInterval,
  validateCaptionPosition,
} from '../validation/blocks';
import { clampBlockMove, clampBlockResize, totalMs } from '../selectors/index';
import type {
  AddAudioBlockPayload,
  AddCaptionBlockPayload,
  AddMusicBlockPayload,
  BlockTimingSnapshot,
  BlockTrackKind,
  CommandFactoryResult,
  DeleteAudioBlockPayload,
  DeleteCaptionBlockPayload,
  DeleteMusicBlockPayload,
  DocumentCommand,
  MoveBlockPayload,
  MoveCaptionPositionPayload,
  ResizeBlockPayload,
  SetAudioBlockMutedPayload,
  SetBlockVolumePayload,
  SetCaptionBlockStylePayload,
  SetCaptionBlockTextPayload,
  SetMusicBlockTrackPayload,
} from './commands';

function fail<T extends DocumentCommand>(
  reason: string,
): CommandFactoryResult<T> {
  return { ok: false, reason };
}

function blockArray(
  doc: Project,
  kind: BlockTrackKind,
): readonly (MusicBlock | AudioBlock | CaptionBlock)[] {
  if (kind === 'music') return doc.musicBlocks;
  if (kind === 'audio') return doc.audioBlocks;
  return doc.captionBlocks;
}

function withBlockArray(
  doc: Project,
  kind: BlockTrackKind,
  next: readonly (MusicBlock | AudioBlock | CaptionBlock)[],
): Project {
  if (kind === 'music') {
    return { ...doc, musicBlocks: next as readonly MusicBlock[] };
  }
  if (kind === 'audio') {
    return { ...doc, audioBlocks: next as readonly AudioBlock[] };
  }
  return { ...doc, captionBlocks: next as readonly CaptionBlock[] };
}

/** 字幕块允许的最小时钟跨度：空/极短工程也至少承载 3000ms 默认块（迁移同口径）。 */
function effectiveTotalForCaption(total: number): number {
  return Math.max(total, DEFAULT_CAPTION_DURATION_MS);
}

// ── add / delete（快照 + 原下标，逆数据建命令时捕获）────────────────────────

export interface AddMusicBlockCommand extends DocumentCommand {
  readonly kind: 'addMusicBlock';
  readonly coalesceKey: null;
  readonly payload: AddMusicBlockPayload;
}

export function createAddMusicBlockCommand(
  doc: Project,
  block: MusicBlock,
): CommandFactoryResult<AddMusicBlockCommand> {
  const total = totalMs(doc);
  if (total < MIN_BLOCK_DURATION_MS) return fail('music-block-total-too-short');
  if (doc.musicBlocks.some((item) => item.id === block.id)) {
    return fail('music-block-duplicate-id');
  }
  const intervalValidation = validateBlockInterval(
    block.startMs,
    block.durationMs,
  );
  if (!intervalValidation.ok)
    return fail(intervalValidation.code ?? 'bad-interval');
  if (normalizeVolumeInteger(block.volume) === null) {
    return fail('music-block-bad-volume');
  }
  const clamped = clampBlockInterval(block.startMs, block.durationMs, total);
  const finalBlock: MusicBlock = {
    ...block,
    startMs: clamped.startMs,
    durationMs: clamped.durationMs,
    volume: normalizeVolumeInteger(block.volume) as number,
  };
  return {
    ok: true,
    command: {
      kind: 'addMusicBlock',
      coalesceKey: null,
      payload: { block: finalBlock },
      apply(current) {
        if (current.musicBlocks.some((b) => b.id === finalBlock.id))
          return current;
        return {
          ...current,
          musicBlocks: [...current.musicBlocks, finalBlock],
        };
      },
      undo(current) {
        return {
          ...current,
          musicBlocks: current.musicBlocks.filter(
            (b) => b.id !== finalBlock.id,
          ),
        };
      },
    },
  };
}

export interface DeleteMusicBlockCommand extends DocumentCommand {
  readonly kind: 'deleteMusicBlock';
  readonly coalesceKey: null;
  readonly payload: DeleteMusicBlockPayload;
}

export function createDeleteMusicBlockCommand(
  doc: Project,
  blockId: BlockId,
): CommandFactoryResult<DeleteMusicBlockCommand> {
  const indexSnapshot = doc.musicBlocks.findIndex((b) => b.id === blockId);
  const snapshot = doc.musicBlocks[indexSnapshot];
  if (indexSnapshot < 0 || snapshot === undefined) {
    return fail(`music-block-not-found:${blockId}`);
  }
  return {
    ok: true,
    command: {
      kind: 'deleteMusicBlock',
      coalesceKey: null,
      payload: { blockId, indexSnapshot, snapshot },
      apply(current) {
        return {
          ...current,
          musicBlocks: current.musicBlocks.filter((b) => b.id !== blockId),
        };
      },
      undo(current) {
        const restored = [...current.musicBlocks];
        restored.splice(Math.min(indexSnapshot, restored.length), 0, snapshot);
        return { ...current, musicBlocks: restored };
      },
    },
  };
}

// ── setMusicBlockTrack（换曲）──────────────────────────────────────────────
export interface SetMusicBlockTrackCommand extends DocumentCommand {
  readonly kind: 'setMusicBlockTrack';
  readonly coalesceKey: null;
  readonly payload: SetMusicBlockTrackPayload;
}

export function createSetMusicBlockTrackCommand(
  doc: Project,
  payload: SetMusicBlockTrackPayload,
): CommandFactoryResult<SetMusicBlockTrackCommand> {
  if (!doc.musicBlocks.some((b) => b.id === payload.blockId)) {
    return fail(`music-block-not-found:${payload.blockId}`);
  }
  return {
    ok: true,
    command: {
      kind: 'setMusicBlockTrack',
      coalesceKey: null,
      payload,
      apply(current) {
        return {
          ...current,
          musicBlocks: current.musicBlocks.map((b) =>
            b.id === payload.blockId ? { ...b, musicId: payload.next } : b,
          ),
        };
      },
      undo(current) {
        return {
          ...current,
          musicBlocks: current.musicBlocks.map((b) =>
            b.id === payload.blockId ? { ...b, musicId: payload.prev } : b,
          ),
        };
      },
    },
  };
}

// ── setBlockVolume（music|audio；coalesce blkvol:kind:gestureId）───────────
export interface SetBlockVolumeCommand extends CoalescableCommand {
  readonly kind: 'setBlockVolume';
  readonly coalesceKey: string;
  readonly payload: SetBlockVolumePayload;
}

export function blockVolumeCoalesceKey(
  kind: 'music' | 'audio',
  gestureId: string,
): string {
  return `blkvol:${kind}:${gestureId}`;
}

export function createSetBlockVolumeCommand(
  doc: Project,
  payload: SetBlockVolumePayload,
): CommandFactoryResult<SetBlockVolumeCommand> {
  const next = normalizeVolumeInteger(payload.next);
  const prev = normalizeVolumeInteger(payload.prev);
  if (next === null || prev === null) return fail('block-volume-out-of-range');
  const exists =
    payload.kind === 'music'
      ? doc.musicBlocks.some((b) => b.id === payload.blockId)
      : doc.audioBlocks.some((b) => b.id === payload.blockId);
  if (!exists) return fail(`block-not-found:${payload.blockId}`);
  const safe: SetBlockVolumePayload = { ...payload, next, prev };
  const command: SetBlockVolumeCommand = {
    kind: 'setBlockVolume',
    coalesceKey: blockVolumeCoalesceKey(safe.kind, safe.gestureId),
    payload: safe,
    apply(current) {
      if (safe.kind === 'music') {
        return {
          ...current,
          musicBlocks: current.musicBlocks.map((b) =>
            b.id === safe.blockId ? { ...b, volume: safe.next } : b,
          ),
        };
      }
      return {
        ...current,
        audioBlocks: current.audioBlocks.map((b) =>
          b.id === safe.blockId ? { ...b, volume: safe.next } : b,
        ),
      };
    },
    undo(current) {
      if (safe.kind === 'music') {
        return {
          ...current,
          musicBlocks: current.musicBlocks.map((b) =>
            b.id === safe.blockId ? { ...b, volume: safe.prev } : b,
          ),
        };
      }
      return {
        ...current,
        audioBlocks: current.audioBlocks.map((b) =>
          b.id === safe.blockId ? { ...b, volume: safe.prev } : b,
        ),
      };
    },
    mergeWith(incoming: DocumentCommand): DocumentCommand {
      if (incoming.kind !== 'setBlockVolume') return this;
      const nextPayload = (incoming as SetBlockVolumeCommand).payload;
      if (
        nextPayload.kind !== safe.kind ||
        nextPayload.blockId !== safe.blockId
      ) {
        return this;
      }
      const rebuilt = createSetBlockVolumeCommand(doc, {
        ...nextPayload,
        prev: safe.prev,
        gestureId: safe.gestureId,
      });
      return rebuilt.ok ? rebuilt.command : this;
    },
  };
  return { ok: true, command };
}

// ── 音频块 add/delete/muted ────────────────────────────────────────────────
export interface AddAudioBlockCommand extends DocumentCommand {
  readonly kind: 'addAudioBlock';
  readonly coalesceKey: null;
  readonly payload: AddAudioBlockPayload;
}

/**
 * 分离产物工厂：linked 块是片段投影，时长随片段（允许 <200ms）；
 * 源区间长度必须等于 durationMs。id 重复/同 clip 重复 linked 拒绝。
 *
 * unlinked 块（用户独立添加）与 music/caption 同口径：totalMs<MIN 拒绝插入，
 * 提交时钳到视频总时长（G1 S8；DTO 守卫按设计不封上界）；钳制缩短时长时
 * 源区间同步从源起点截断（sourceEndMs = sourceStartMs + duration）。
 */
export function createAddAudioBlockCommand(
  doc: Project,
  block: AudioBlock,
): CommandFactoryResult<AddAudioBlockCommand> {
  if (doc.audioBlocks.some((b) => b.id === block.id)) {
    return fail('audio-block-duplicate-id');
  }
  if (normalizeVolumeInteger(block.volume) === null) {
    return fail('audio-block-bad-volume');
  }
  const projection = block.linkedClipId !== null;
  let finalBlock: AudioBlock = block;
  if (projection) {
    if (doc.audioBlocks.some((b) => b.linkedClipId === block.linkedClipId)) {
      return fail('audio-block-duplicate-linked-clip');
    }
    if (
      !Number.isInteger(block.sourceStartMs) ||
      !Number.isInteger(block.sourceEndMs) ||
      block.sourceStartMs < 0 ||
      block.sourceEndMs <= block.sourceStartMs ||
      !Number.isInteger(block.startMs) ||
      block.startMs < 0 ||
      !Number.isInteger(block.durationMs) ||
      block.durationMs < 1 ||
      block.sourceEndMs - block.sourceStartMs !== block.durationMs
    ) {
      return fail('audio-block-bad-source-interval');
    }
  } else {
    const total = totalMs(doc);
    if (total < MIN_BLOCK_DURATION_MS) {
      return fail('audio-block-total-too-short');
    }
    const interval = validateBlockInterval(block.startMs, block.durationMs);
    if (!interval.ok) return fail(interval.code ?? 'bad-interval');
    // 源区间一致性先按入参裁决（保持 A0 红线：length===durationMs），
    // 再做 total 钳制；钳制缩短时长时源区间同源起点截断。
    const source = validateAudioSource(
      block.sourceStartMs,
      block.sourceEndMs,
      block.durationMs,
    );
    if (!source.ok) return fail(source.code ?? 'bad-source');
    const clamped = clampBlockInterval(block.startMs, block.durationMs, total);
    finalBlock = {
      ...block,
      startMs: clamped.startMs,
      durationMs: clamped.durationMs,
      sourceStartMs: block.sourceStartMs,
      sourceEndMs: block.sourceStartMs + clamped.durationMs,
    };
  }
  return {
    ok: true,
    command: {
      kind: 'addAudioBlock',
      coalesceKey: null,
      payload: { block: finalBlock },
      apply(current) {
        if (current.audioBlocks.some((b) => b.id === finalBlock.id)) {
          return current;
        }
        return {
          ...current,
          audioBlocks: [...current.audioBlocks, finalBlock],
        };
      },
      undo(current) {
        return {
          ...current,
          audioBlocks: current.audioBlocks.filter(
            (b) => b.id !== finalBlock.id,
          ),
        };
      },
    },
  };
}

export interface DeleteAudioBlockCommand extends DocumentCommand {
  readonly kind: 'deleteAudioBlock';
  readonly coalesceKey: null;
  readonly payload: DeleteAudioBlockPayload;
}

/** 普通删除（快照+原下标）；linked 恢复语义由 restoreClipAudio composite 表达。 */
export function createDeleteAudioBlockCommand(
  doc: Project,
  blockId: BlockId,
): CommandFactoryResult<DeleteAudioBlockCommand> {
  const indexSnapshot = doc.audioBlocks.findIndex((b) => b.id === blockId);
  const snapshot = doc.audioBlocks[indexSnapshot];
  if (indexSnapshot < 0 || snapshot === undefined) {
    return fail(`audio-block-not-found:${blockId}`);
  }
  return {
    ok: true,
    command: {
      kind: 'deleteAudioBlock',
      coalesceKey: null,
      payload: { blockId, indexSnapshot, snapshot },
      apply(current) {
        return {
          ...current,
          audioBlocks: current.audioBlocks.filter((b) => b.id !== blockId),
        };
      },
      undo(current) {
        const restored = [...current.audioBlocks];
        restored.splice(Math.min(indexSnapshot, restored.length), 0, snapshot);
        return { ...current, audioBlocks: restored };
      },
    },
  };
}

export interface SetAudioBlockMutedCommand extends DocumentCommand {
  readonly kind: 'setAudioBlockMuted';
  readonly coalesceKey: null;
  readonly payload: SetAudioBlockMutedPayload;
}

export function createSetAudioBlockMutedCommand(
  doc: Project,
  payload: SetAudioBlockMutedPayload,
): CommandFactoryResult<SetAudioBlockMutedCommand> {
  if (!doc.audioBlocks.some((b) => b.id === payload.blockId)) {
    return fail(`audio-block-not-found:${payload.blockId}`);
  }
  return {
    ok: true,
    command: {
      kind: 'setAudioBlockMuted',
      coalesceKey: null,
      payload,
      apply(current) {
        return {
          ...current,
          audioBlocks: current.audioBlocks.map((b) =>
            b.id === payload.blockId ? { ...b, muted: payload.next } : b,
          ),
        };
      },
      undo(current) {
        return {
          ...current,
          audioBlocks: current.audioBlocks.map((b) =>
            b.id === payload.blockId ? { ...b, muted: payload.prev } : b,
          ),
        };
      },
    },
  };
}

// ── 字幕块 add/delete/text/style/position ──────────────────────────────────
export interface AddCaptionBlockCommand extends DocumentCommand {
  readonly kind: 'addCaptionBlock';
  readonly coalesceKey: null;
  readonly payload: AddCaptionBlockPayload;
}

export function createAddCaptionBlockCommand(
  doc: Project,
  block: CaptionBlock,
): CommandFactoryResult<AddCaptionBlockCommand> {
  if (doc.captionBlocks.some((b) => b.id === block.id)) {
    return fail('caption-block-duplicate-id');
  }
  const interval = validateBlockInterval(block.startMs, block.durationMs);
  if (!interval.ok) return fail(interval.code ?? 'bad-interval');
  const position = validateCaptionPosition(block.posX, block.posY);
  if (!position.ok) return fail(position.code ?? 'bad-position');
  const total = effectiveTotalForCaption(totalMs(doc));
  const clamped = clampBlockInterval(block.startMs, block.durationMs, total);
  const finalBlock: CaptionBlock = { ...block, ...clamped };
  return {
    ok: true,
    command: {
      kind: 'addCaptionBlock',
      coalesceKey: null,
      payload: { block: finalBlock },
      apply(current) {
        if (current.captionBlocks.some((b) => b.id === finalBlock.id)) {
          return current;
        }
        return {
          ...current,
          captionBlocks: [...current.captionBlocks, finalBlock],
        };
      },
      undo(current) {
        return {
          ...current,
          captionBlocks: current.captionBlocks.filter(
            (b) => b.id !== finalBlock.id,
          ),
        };
      },
    },
  };
}

export interface DeleteCaptionBlockCommand extends DocumentCommand {
  readonly kind: 'deleteCaptionBlock';
  readonly coalesceKey: null;
  readonly payload: DeleteCaptionBlockPayload;
}

export function createDeleteCaptionBlockCommand(
  doc: Project,
  blockId: BlockId,
): CommandFactoryResult<DeleteCaptionBlockCommand> {
  const indexSnapshot = doc.captionBlocks.findIndex((b) => b.id === blockId);
  const snapshot = doc.captionBlocks[indexSnapshot];
  if (indexSnapshot < 0 || snapshot === undefined) {
    return fail(`caption-block-not-found:${blockId}`);
  }
  return {
    ok: true,
    command: {
      kind: 'deleteCaptionBlock',
      coalesceKey: null,
      payload: { blockId, indexSnapshot, snapshot },
      apply(current) {
        return {
          ...current,
          captionBlocks: current.captionBlocks.filter((b) => b.id !== blockId),
        };
      },
      undo(current) {
        const restored = [...current.captionBlocks];
        restored.splice(Math.min(indexSnapshot, restored.length), 0, snapshot);
        return { ...current, captionBlocks: restored };
      },
    },
  };
}

export interface SetCaptionBlockTextCommand extends DocumentCommand {
  readonly kind: 'setCaptionBlockText';
  readonly coalesceKey: null;
  readonly payload: SetCaptionBlockTextPayload;
}

/** EditSession 提交口径：仅 commit 物化（文本不入实时栈）。 */
export function createSetCaptionBlockTextCommand(
  doc: Project,
  payload: SetCaptionBlockTextPayload,
): CommandFactoryResult<SetCaptionBlockTextCommand> {
  if (!doc.captionBlocks.some((b) => b.id === payload.blockId)) {
    return fail(`caption-block-not-found:${payload.blockId}`);
  }
  return {
    ok: true,
    command: {
      kind: 'setCaptionBlockText',
      coalesceKey: null,
      payload,
      apply(current) {
        return {
          ...current,
          captionBlocks: current.captionBlocks.map((b) =>
            b.id === payload.blockId ? { ...b, text: payload.next } : b,
          ),
        };
      },
      undo(current) {
        return {
          ...current,
          captionBlocks: current.captionBlocks.map((b) =>
            b.id === payload.blockId ? { ...b, text: payload.prev } : b,
          ),
        };
      },
    },
  };
}

export interface SetCaptionBlockStyleCommand extends DocumentCommand {
  readonly kind: 'setCaptionBlockStyle';
  readonly coalesceKey: null;
  readonly payload: SetCaptionBlockStylePayload;
}

export function createSetCaptionBlockStyleCommand(
  doc: Project,
  payload: SetCaptionBlockStylePayload,
): CommandFactoryResult<SetCaptionBlockStyleCommand> {
  if (!doc.captionBlocks.some((b) => b.id === payload.blockId)) {
    return fail(`caption-block-not-found:${payload.blockId}`);
  }
  return {
    ok: true,
    command: {
      kind: 'setCaptionBlockStyle',
      coalesceKey: null,
      payload,
      apply(current) {
        return {
          ...current,
          captionBlocks: current.captionBlocks.map((b) =>
            b.id === payload.blockId ? { ...b, styleId: payload.next } : b,
          ),
        };
      },
      undo(current) {
        return {
          ...current,
          captionBlocks: current.captionBlocks.map((b) =>
            b.id === payload.blockId ? { ...b, styleId: payload.prev } : b,
          ),
        };
      },
    },
  };
}

export interface MoveCaptionPositionCommand extends CoalescableCommand {
  readonly kind: 'moveCaptionPosition';
  readonly coalesceKey: string;
  readonly payload: MoveCaptionPositionPayload;
}

export function captionPositionCoalesceKey(gestureId: string): string {
  return `capos:${gestureId}`;
}

export function createMoveCaptionPositionCommand(
  doc: Project,
  payload: MoveCaptionPositionPayload,
): CommandFactoryResult<MoveCaptionPositionCommand> {
  if (!doc.captionBlocks.some((b) => b.id === payload.blockId)) {
    return fail(`caption-block-not-found:${payload.blockId}`);
  }
  const nextPosition = validateCaptionPosition(
    payload.next.posX,
    payload.next.posY,
  );
  const prevPosition = validateCaptionPosition(
    payload.prev.posX,
    payload.prev.posY,
  );
  if (!nextPosition.ok || !prevPosition.ok) {
    return fail('caption-bad-position');
  }
  const command: MoveCaptionPositionCommand = {
    kind: 'moveCaptionPosition',
    coalesceKey: captionPositionCoalesceKey(payload.gestureId),
    payload,
    apply(current) {
      return {
        ...current,
        captionBlocks: current.captionBlocks.map((b) =>
          b.id === payload.blockId
            ? { ...b, posX: payload.next.posX, posY: payload.next.posY }
            : b,
        ),
      };
    },
    undo(current) {
      return {
        ...current,
        captionBlocks: current.captionBlocks.map((b) =>
          b.id === payload.blockId
            ? { ...b, posX: payload.prev.posX, posY: payload.prev.posY }
            : b,
        ),
      };
    },
    mergeWith(incoming: DocumentCommand): DocumentCommand {
      if (incoming.kind !== 'moveCaptionPosition') return this;
      const nextPayload = (incoming as MoveCaptionPositionCommand).payload;
      if (nextPayload.blockId !== payload.blockId) return this;
      const rebuilt = createMoveCaptionPositionCommand(doc, {
        ...nextPayload,
        prev: payload.prev,
        gestureId: payload.gestureId,
      });
      return rebuilt.ok ? rebuilt.command : this;
    },
  };
  return { ok: true, command };
}

// ── moveBlock / resizeBlock（三类块通用；绝对时间、不 ripple）───────────────
export interface MoveBlockCommand extends CoalescableCommand {
  readonly kind: 'moveBlock';
  readonly coalesceKey: string;
  readonly payload: MoveBlockPayload;
}

export function moveBlockCoalesceKey(
  kind: BlockTrackKind,
  gestureId: string,
): string {
  return `move:${kind}:${gestureId}`;
}

export function createMoveBlockCommand(
  doc: Project,
  input: {
    readonly kind: BlockTrackKind;
    readonly blockId: BlockId;
    readonly desiredStartMs: number;
    readonly gestureId: string;
    /**
     * linked 音频块独立移动必须显式解链（PRD §B6.3「用户一旦独立移动/修剪该块，
     * linkedClipId 置 null」）：置 true 时本命令同时把 linkedClipId 置 null，
     * 逆数据恢复联动；缺省/false 时与 resizeBlock 对称拒绝。
     */
    readonly detachLinked?: boolean;
  },
): CommandFactoryResult<MoveBlockCommand> {
  const blocks = blockArray(doc, input.kind);
  const current = blocks.find((b) => b.id === input.blockId);
  if (current === undefined) return fail(`block-not-found:${input.blockId}`);
  // linked 音频块是片段投影：移动会被后续 trim/reorder 投影静默覆盖，
  // 未显式解链直接拒绝（与 resizeBlock 对称）。
  const linkedClipId =
    input.kind === 'audio' ? (current as AudioBlock).linkedClipId : null;
  if (linkedClipId !== null && input.detachLinked !== true) {
    return fail('move-linked-block-projects-with-clip');
  }
  if (!Number.isInteger(input.desiredStartMs) || input.desiredStartMs < 0) {
    return fail('move-block-bad-start');
  }
  // 移动保持时长：起点钳 [0,total−duration]，UI 与工厂共用 clampBlockMove
  // （契约 §8 同源；caption 时钟跨度 max(total,3000)）。
  const nextStartMs = clampBlockMove(
    doc,
    input.kind,
    input.blockId,
    input.desiredStartMs,
  );
  if (nextStartMs === null) return fail('move-block-bad-start');
  const detachClipId =
    linkedClipId !== null && input.detachLinked === true
      ? linkedClipId
      : undefined;
  const payload: MoveBlockPayload = {
    kind: input.kind,
    blockId: input.blockId,
    prevStartMs: current.startMs,
    nextStartMs,
    gestureId: input.gestureId,
    ...(detachClipId !== undefined ? { prevLinkedClipId: detachClipId } : {}),
  };
  if (
    payload.prevStartMs === payload.nextStartMs &&
    detachClipId === undefined
  ) {
    return fail('move-block-no-op');
  }
  const command: MoveBlockCommand = {
    kind: 'moveBlock',
    coalesceKey: moveBlockCoalesceKey(input.kind, input.gestureId),
    payload,
    apply(currentDoc) {
      const list = blockArray(currentDoc, payload.kind);
      return withBlockArray(
        currentDoc,
        payload.kind,
        list.map((b) =>
          b.id === payload.blockId
            ? {
                ...b,
                startMs: payload.nextStartMs,
                ...(payload.prevLinkedClipId !== undefined
                  ? { linkedClipId: null }
                  : {}),
              }
            : b,
        ),
      );
    },
    undo(currentDoc) {
      const list = blockArray(currentDoc, payload.kind);
      return withBlockArray(
        currentDoc,
        payload.kind,
        list.map((b) =>
          b.id === payload.blockId
            ? {
                ...b,
                startMs: payload.prevStartMs,
                ...(payload.prevLinkedClipId !== undefined
                  ? { linkedClipId: payload.prevLinkedClipId }
                  : {}),
              }
            : b,
        ),
      );
    },
    mergeWith(incoming: DocumentCommand): DocumentCommand {
      if (incoming.kind !== 'moveBlock') return this;
      const nextPayload = (incoming as MoveBlockCommand).payload;
      if (
        nextPayload.kind !== payload.kind ||
        nextPayload.blockId !== payload.blockId
      ) {
        return this;
      }
      const rebuilt = createMoveBlockCommand(doc, {
        kind: payload.kind,
        blockId: payload.blockId,
        desiredStartMs: nextPayload.nextStartMs,
        gestureId: payload.gestureId,
        detachLinked: payload.prevLinkedClipId !== undefined,
      });
      return rebuilt.ok ? rebuilt.command : this;
    },
  };
  return { ok: true, command };
}

export interface ResizeBlockCommand extends CoalescableCommand {
  readonly kind: 'resizeBlock';
  readonly coalesceKey: string;
  readonly payload: ResizeBlockPayload;
}

export function resizeBlockCoalesceKey(
  kind: BlockTrackKind,
  gestureId: string,
): string {
  return `resize:${kind}:${gestureId}`;
}

/**
 * 计算 resize 后的时间快照——**唯一实现是选择器 clampBlockResize**
 * （契约 §8「同源」，G1 S1 收口；本函数仅保留命令层入口名，委托选择器，
 * 两份实现不得再分歧）。linked 音频投影块选择器返回 null（工厂先于本调用拒绝）。
 */
export function resolveBlockResize(
  doc: Project,
  kind: BlockTrackKind,
  blockId: BlockId,
  edge: 'start' | 'end',
  desiredEdgeMs: number,
): BlockTimingSnapshot | null {
  return clampBlockResize(doc, kind, blockId, { edge, desiredEdgeMs });
}

export function createResizeBlockCommand(
  doc: Project,
  input: {
    readonly kind: BlockTrackKind;
    readonly blockId: BlockId;
    readonly edge: 'start' | 'end';
    readonly desiredEdgeMs: number;
    readonly gestureId: string;
  },
): CommandFactoryResult<ResizeBlockCommand> {
  const blocks = blockArray(doc, input.kind);
  const block = blocks.find((b) => b.id === input.blockId);
  if (block === undefined) return fail(`block-not-found:${input.blockId}`);
  if (input.kind === 'audio') {
    const audio = block as AudioBlock;
    if (audio.linkedClipId !== null) {
      return fail('resize-linked-block-projects-with-clip');
    }
  }
  const next = resolveBlockResize(
    doc,
    input.kind,
    input.blockId,
    input.edge,
    input.desiredEdgeMs,
  );
  if (next === null) return fail('resize-block-bad-input');
  const prev: BlockTimingSnapshot =
    input.kind === 'audio'
      ? {
          startMs: block.startMs,
          durationMs: block.durationMs,
          sourceStartMs: (block as AudioBlock).sourceStartMs,
          sourceEndMs: (block as AudioBlock).sourceEndMs,
        }
      : { startMs: block.startMs, durationMs: block.durationMs };

  const payload: ResizeBlockPayload = {
    kind: input.kind,
    blockId: input.blockId,
    edge: input.edge,
    prev,
    next,
    gestureId: input.gestureId,
  };

  const command: ResizeBlockCommand = {
    kind: 'resizeBlock',
    coalesceKey: resizeBlockCoalesceKey(input.kind, input.gestureId),
    payload,
    apply(currentDoc) {
      const list = blockArray(currentDoc, payload.kind);
      return withBlockArray(
        currentDoc,
        payload.kind,
        list.map((b) => {
          if (b.id !== payload.blockId) return b;
          if (payload.kind === 'audio') {
            return {
              ...b,
              startMs: payload.next.startMs,
              durationMs: payload.next.durationMs,
              sourceStartMs: payload.next.sourceStartMs as number,
              sourceEndMs: payload.next.sourceEndMs as number,
            } as AudioBlock;
          }
          return {
            ...b,
            startMs: payload.next.startMs,
            durationMs: payload.next.durationMs,
          };
        }),
      );
    },
    undo(currentDoc) {
      const list = blockArray(currentDoc, payload.kind);
      return withBlockArray(
        currentDoc,
        payload.kind,
        list.map((b) => {
          if (b.id !== payload.blockId) return b;
          if (payload.kind === 'audio') {
            return {
              ...b,
              startMs: payload.prev.startMs,
              durationMs: payload.prev.durationMs,
              sourceStartMs: payload.prev.sourceStartMs as number,
              sourceEndMs: payload.prev.sourceEndMs as number,
            } as AudioBlock;
          }
          return {
            ...b,
            startMs: payload.prev.startMs,
            durationMs: payload.prev.durationMs,
          };
        }),
      );
    },
    mergeWith(incoming: DocumentCommand): DocumentCommand {
      if (incoming.kind !== 'resizeBlock') return this;
      const nextPayload = (incoming as ResizeBlockCommand).payload;
      if (
        nextPayload.kind !== payload.kind ||
        nextPayload.blockId !== payload.blockId ||
        nextPayload.edge !== payload.edge
      ) {
        return this;
      }
      // 以最新 desiredEdge（=next 的块边缘）重建，保留手势起点 prev。
      const desired =
        payload.edge === 'end'
          ? nextPayload.next.startMs + nextPayload.next.durationMs
          : nextPayload.next.startMs;
      const rebuilt = createResizeBlockCommand(doc, {
        kind: payload.kind,
        blockId: payload.blockId,
        edge: payload.edge,
        desiredEdgeMs: desired,
        gestureId: payload.gestureId,
      });
      return rebuilt.ok ? rebuilt.command : this;
    },
  };
  return { ok: true, command };
}
