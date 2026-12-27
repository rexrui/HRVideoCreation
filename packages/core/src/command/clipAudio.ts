/**
 * M1.5 片段原音与分离音频命令（PRD §B4/§B6/§C.3）：
 * - setClipVolume（coalesce `clipvol:${gestureId}`）/ setClipMuted（不合并）；
 * - separateAudio composite：addAudioBlock(linked) + setClipMuted(true)，一条历史；
 * - restoreClipAudio composite：deleteAudioBlock + setClipMuted(false)
 *   （删 linked 块恢复原音，app 层 B6 调用）。
 */
import { DEFAULT_CLIP_VOLUME } from '@hrvs/constants';
import type { BlockId, ClipId } from '../model/ids';
import type { AudioBlock, Project } from '../model/project';
import type { CoalescableCommand } from './settings';
import { clipDurationMs, offsetMs } from '../selectors/index';
import { normalizeVolumeInteger } from '../validation/blocks';
import { composite } from './composite';
import type {
  CommandFactoryResult,
  DocumentCommand,
  SetClipMutedPayload,
  SetClipVolumePayload,
} from './commands';
import {
  createAddAudioBlockCommand,
  createDeleteAudioBlockCommand,
} from './blocks';

// ── setClipVolume ─────────────────────────────────────────────────────────
export interface SetClipVolumeCommand extends CoalescableCommand {
  readonly kind: 'setClipVolume';
  readonly coalesceKey: string;
  readonly payload: SetClipVolumePayload;
}

export function clipVolumeCoalesceKey(gestureId: string): string {
  return `clipvol:${gestureId}`;
}

export function createSetClipVolumeCommand(
  doc: Project,
  payload: SetClipVolumePayload,
): CommandFactoryResult<SetClipVolumeCommand> {
  if (!doc.clips.some((clip) => clip.id === payload.clipId)) {
    return {
      ok: false,
      reason: `setClipVolume-clip-not-found:${payload.clipId}`,
    };
  }
  const next = normalizeVolumeInteger(payload.next);
  const prev = normalizeVolumeInteger(payload.prev);
  if (next === null || prev === null) {
    return { ok: false, reason: 'clip-volume-out-of-range-or-non-integer' };
  }
  const safe: SetClipVolumePayload = { ...payload, next, prev };
  const command: SetClipVolumeCommand = {
    kind: 'setClipVolume',
    coalesceKey: clipVolumeCoalesceKey(safe.gestureId),
    payload: safe,
    apply(current) {
      return {
        ...current,
        clips: current.clips.map((clip) =>
          clip.id === safe.clipId ? { ...clip, clipVolume: safe.next } : clip,
        ),
      };
    },
    undo(current) {
      return {
        ...current,
        clips: current.clips.map((clip) =>
          clip.id === safe.clipId ? { ...clip, clipVolume: safe.prev } : clip,
        ),
      };
    },
    mergeWith(incoming: DocumentCommand): DocumentCommand {
      if (incoming.kind !== 'setClipVolume') return this;
      const nextPayload = (incoming as SetClipVolumeCommand).payload;
      if (nextPayload.clipId !== safe.clipId) return this;
      const rebuilt = createSetClipVolumeCommand(doc, {
        ...nextPayload,
        prev: safe.prev,
        gestureId: safe.gestureId,
      });
      return rebuilt.ok ? rebuilt.command : this;
    },
  };
  return { ok: true, command };
}

// ── setClipMuted ───────────────────────────────────────────────────────────
export interface SetClipMutedCommand extends DocumentCommand {
  readonly kind: 'setClipMuted';
  readonly coalesceKey: null;
  readonly payload: SetClipMutedPayload;
}

export function createSetClipMutedCommand(
  doc: Project,
  payload: SetClipMutedPayload,
): CommandFactoryResult<SetClipMutedCommand> {
  if (!doc.clips.some((clip) => clip.id === payload.clipId)) {
    return {
      ok: false,
      reason: `setClipMuted-clip-not-found:${payload.clipId}`,
    };
  }
  return {
    ok: true,
    command: {
      kind: 'setClipMuted',
      coalesceKey: null,
      payload,
      apply(current) {
        return {
          ...current,
          clips: current.clips.map((clip) =>
            clip.id === payload.clipId
              ? { ...clip, clipMuted: payload.next }
              : clip,
          ),
        };
      },
      undo(current) {
        return {
          ...current,
          clips: current.clips.map((clip) =>
            clip.id === payload.clipId
              ? { ...clip, clipMuted: payload.prev }
              : clip,
          ),
        };
      },
    },
  };
}

/** 派生：clip 是否已分离（存在 linkedClipId===clip.id 的 audioBlock）。 */
export function findLinkedAudioBlock(
  doc: Project,
  clipId: ClipId,
): AudioBlock | null {
  return doc.audioBlocks.find((block) => block.linkedClipId === clipId) ?? null;
}

// ── separateAudio composite（PRD §B6.2；一条历史）─────────────────────────
export interface SeparateAudioInput {
  readonly clipId: ClipId;
  /** 新音频块 id（app 经 IdGenerator 预分配，blk_ 前缀）。 */
  readonly blockId: BlockId;
}

/**
 * 产物：同 mediaId 不复制 Blob；区间=当前裁剪 sourceStart/End 投影；
 * start=片段全局起点、duration=片段时长；volume=100、muted=false；
 * linkedClipId=片段 id；片段 clipMuted=true。
 * 拒绝：片段不存在/AI 占位/无 mediaId/已存在 linked 块。
 * selectionAfter 保持来源片段选中（任务书定稿）。
 */
export function createSeparateAudioCommand(
  doc: Project,
  input: SeparateAudioInput,
): CommandFactoryResult<DocumentCommand> {
  const clip = doc.clips.find((item) => item.id === input.clipId);
  if (clip === undefined) {
    return {
      ok: false,
      reason: `separateAudio-clip-not-found:${input.clipId}`,
    };
  }
  if (clip.kind === 'ai-placeholder' || clip.mediaId === null) {
    return { ok: false, reason: 'separateAudio-unsupported-clip' };
  }
  if (findLinkedAudioBlock(doc, clip.id) !== null) {
    return { ok: false, reason: 'separateAudio-already-separated' };
  }
  const startMs = offsetMs(doc, clip.id) ?? 0;
  const durationMs = clipDurationMs(clip);
  const block: AudioBlock = {
    id: input.blockId,
    kind: 'audio',
    mediaId: clip.mediaId,
    linkedClipId: clip.id,
    sourceStartMs: clip.trim.sourceStartMs,
    sourceEndMs: clip.trim.sourceEndMs,
    startMs,
    durationMs,
    volume: DEFAULT_CLIP_VOLUME,
    muted: false,
  };
  const addResult = createAddAudioBlockCommand(doc, block);
  if (!addResult.ok) return addResult;
  const muteResult = createSetClipMutedCommand(doc, {
    clipId: clip.id,
    prev: clip.clipMuted,
    next: true,
  });
  if (!muteResult.ok) return muteResult;
  return {
    ok: true,
    command: composite([addResult.command, muteResult.command], clip.id),
  };
}

/**
 * 删 linked 块恢复原音 composite（PRD §B6.4）：deleteAudioBlock +
 * setClipMuted(false)。unlinked 块普通删除应直接用 createDeleteAudioBlockCommand。
 */
export function createRestoreClipAudioCommand(
  doc: Project,
  blockId: BlockId,
): CommandFactoryResult<DocumentCommand> {
  const block = doc.audioBlocks.find((item) => item.id === blockId);
  if (block === undefined) {
    return { ok: false, reason: `restoreClipAudio-block-not-found:${blockId}` };
  }
  if (block.linkedClipId === null) {
    return { ok: false, reason: 'restoreClipAudio-not-linked' };
  }
  const clip = doc.clips.find((item) => item.id === block.linkedClipId);
  if (clip === undefined) {
    return { ok: false, reason: 'restoreClipAudio-clip-not-found' };
  }
  const deleteResult = createDeleteAudioBlockCommand(doc, blockId);
  if (!deleteResult.ok) return deleteResult;
  const unmuteResult = createSetClipMutedCommand(doc, {
    clipId: clip.id,
    prev: clip.clipMuted,
    next: false,
  });
  if (!unmuteResult.ok) return unmuteResult;
  // 删除先于解除静音：undo 逆序先恢复 muted=true 再插回块，中间态不外显（同一条历史）。
  return {
    ok: true,
    command: composite([deleteResult.command, unmuteResult.command], clip.id),
  };
}
