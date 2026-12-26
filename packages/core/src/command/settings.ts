/* eslint-disable @typescript-eslint/no-deprecated -- M1.5 A0 兼容层：单例块命令/选择器在 A1 删除，A0 故意保留使用 */
/**
 * 设置类命令工厂（契约 §7.2 第 6–10 行 / §7.4）：
 * setProjectName 保持 M1 口径。
 *
 * M1.5 schema v2 兼容层（@deprecated M1.5-A1 删除，调用方改块命令）：
 * setMusic/setVolume/setCaptionText/setCaptionStyle 保留**命令种类名与载荷形状**，
 * 内部改写为对「单例块」（各块轨首个块）的操作，使 apps/web M1 代码与 52 P0 E2E
 * 在 A0 零行为变化：
 * - setMusic：无块时新建全宽配乐块（默认音量 DEFAULT_VOLUME），有块替换首个块 musicId；
 *   setMusic(null) 删除首个块；
 * - setVolume：改首个 musicBlock.volume；无块 = no-op（工厂 ok:false，不写历史）；
 * - setCaptionText：作用首个 captionBlock；空→非空且无块时建全宽块；清空文本不删块；
 * - setCaptionStyle：作用首个 captionBlock。
 *
 * 除音量手势外 coalesceKey 恒 null；setVolume 沿用 M1 合并键 `volume:<gestureId>`。
 */
import {
  CAPTION_DEFAULT_POS_X,
  CAPTION_DEFAULT_POS_Y,
  DEFAULT_CAPTION_DURATION_MS,
  DEFAULT_CAPTION_TEXT,
  DEFAULT_VOLUME,
  MAX_PROJECT_NAME_CHARS,
  MIN_BLOCK_DURATION_MS,
} from '@hrvs/constants';
import type { FxId } from '@hrvs/constants';
import type { BlockId } from '../model/ids';
import type { IdGenerator } from '../ports/seams';
import type { CaptionBlock, MusicBlock, Project } from '../model/project';
import { totalMs } from '../selectors/index';
import type {
  CommandFactoryResult,
  DocumentCommand,
  SetCaptionStylePayload,
  SetCaptionTextPayload,
  SetMusicPayload,
  SetProjectNamePayload,
  SetVolumePayload,
} from './commands';

/** 可与栈顶同键命令合并的命令（仅音量/位置手势实现）。 */
export interface CoalescableCommand extends DocumentCommand {
  mergeWith(next: DocumentCommand): DocumentCommand;
}

export function isCoalescableCommand(
  command: DocumentCommand,
): command is CoalescableCommand {
  return (
    typeof (command as { readonly mergeWith?: unknown }).mergeWith ===
    'function'
  );
}

// ── 6 setMusic（@deprecated M1.5-A1）──────────────────────────────────────
export interface SetMusicCommand extends DocumentCommand {
  readonly kind: 'setMusic';
  readonly coalesceKey: null;
  readonly payload: SetMusicPayload;
}

/**
 * @deprecated M1.5-A1 删除，调用方改 addMusicBlock/setMusicBlockTrack/deleteMusicBlock。
 */
export function createSetMusicCommand(
  doc: Project,
  ids: IdGenerator,
  payload: SetMusicPayload,
): CommandFactoryResult<SetMusicCommand> {
  const existing = doc.musicBlocks[0];

  let blockId: BlockId;
  let mode: 'add' | 'replace' | 'delete';
  let addedBlock: MusicBlock | null = null;
  let deletedIndex = 0;

  if (payload.next === null) {
    if (existing === undefined) {
      return { ok: false, reason: 'setMusic-no-block' };
    }
    blockId = existing.id;
    mode = 'delete';
    deletedIndex = 0;
  } else if (existing !== undefined) {
    blockId = existing.id;
    mode = 'replace';
  } else {
    blockId = `blk_${ids.next()}`;
    const durationMs = Math.max(totalMs(doc), MIN_BLOCK_DURATION_MS);
    // A0 兼容：面板可先调音量再选曲（TC-AUD-007），建块时继承该音量。
    const volume =
      typeof payload.volume === 'number' &&
      Number.isInteger(payload.volume) &&
      payload.volume >= 0 &&
      payload.volume <= 100
        ? payload.volume
        : DEFAULT_VOLUME;
    addedBlock = {
      id: blockId,
      kind: 'music',
      musicId: payload.next,
      startMs: 0,
      durationMs,
      volume,
    };
    mode = 'add';
  }

  const command: SetMusicCommand = {
    kind: 'setMusic',
    coalesceKey: null,
    payload,
    apply(current: Project): Project {
      if (mode === 'add') {
        if (current.musicBlocks.some((b) => b.id === blockId)) return current;
        return {
          ...current,
          musicBlocks: [...current.musicBlocks, addedBlock as MusicBlock],
        };
      }
      if (mode === 'delete') {
        return {
          ...current,
          musicBlocks: current.musicBlocks.filter((_, i) => i !== deletedIndex),
        };
      }
      return {
        ...current,
        musicBlocks: current.musicBlocks.map((block, i) =>
          i === 0 && payload.next !== null
            ? { ...block, musicId: payload.next }
            : block,
        ),
      };
    },
    undo(current: Project): Project {
      if (mode === 'add') {
        return {
          ...current,
          musicBlocks: current.musicBlocks.filter((b) => b.id !== blockId),
        };
      }
      if (mode === 'delete') {
        if (existing === undefined) return current;
        const restored = [...current.musicBlocks];
        restored.splice(deletedIndex, 0, existing);
        return { ...current, musicBlocks: restored };
      }
      return {
        ...current,
        musicBlocks: current.musicBlocks.map((block, i) =>
          i === 0 && payload.prev !== null
            ? { ...block, musicId: payload.prev }
            : block,
        ),
      };
    },
  };
  return { ok: true, command };
}

// ── 7 setVolume（@deprecated M1.5-A1）─────────────────────────────────────
export const VOLUME_MIN = 0;
export const VOLUME_MAX = 100;

/** @deprecated M1.5-A1 删除（新键位 setBlockVolume 用 blkvol: 前缀）。 */
export function volumeCoalesceKey(gestureId: string): string {
  return `volume:${gestureId}`;
}

export interface SetVolumeCommand extends CoalescableCommand {
  readonly kind: 'setVolume';
  readonly coalesceKey: string;
  readonly payload: SetVolumePayload;
}

function normalizeVolume(value: number): number | null {
  if (!Number.isInteger(value)) return null;
  if (value < VOLUME_MIN || value > VOLUME_MAX) return null;
  return value;
}

/**
 * @deprecated M1.5-A1 删除，调用方改 setBlockVolume(kind:'music')。
 * 无配乐块时为 no-op（工厂 ok:false，不写文档、不入栈；app 侧 dev warn）。
 */
export function createSetVolumeCommand(
  doc: Project,
  payload: SetVolumePayload,
): CommandFactoryResult<SetVolumeCommand> {
  const next = normalizeVolume(payload.next);
  const prev = normalizeVolume(payload.prev);
  if (next === null || prev === null) {
    return { ok: false, reason: 'volume-out-of-range-or-non-integer' };
  }
  if (doc.musicBlocks.length === 0) {
    return { ok: false, reason: 'setVolume-no-music-block' };
  }
  const safePayload: SetVolumePayload = { ...payload, next, prev };
  const command: SetVolumeCommand = {
    kind: 'setVolume',
    coalesceKey: volumeCoalesceKey(payload.gestureId),
    payload: safePayload,
    apply(current: Project): Project {
      return {
        ...current,
        musicBlocks: current.musicBlocks.map((block, i) =>
          i === 0 ? { ...block, volume: safePayload.next } : block,
        ),
      };
    },
    undo(current: Project): Project {
      return {
        ...current,
        musicBlocks: current.musicBlocks.map((block, i) =>
          i === 0 ? { ...block, volume: safePayload.prev } : block,
        ),
      };
    },
    mergeWith(nextCommand: DocumentCommand): DocumentCommand {
      if (nextCommand.kind !== 'setVolume') return this;
      const incoming = (nextCommand as SetVolumeCommand).payload;
      const merged = createSetVolumeCommand(doc, {
        next: incoming.next,
        prev: safePayload.prev,
        gestureId: safePayload.gestureId,
      });
      return merged.ok ? merged.command : this;
    },
  };
  return { ok: true, command };
}

// ── 8 setCaptionText（@deprecated M1.5-A1；仅 EditSession commit 物化）────
export interface SetCaptionTextCommand extends DocumentCommand {
  readonly kind: 'setCaptionText';
  readonly coalesceKey: null;
  readonly payload: SetCaptionTextPayload;
}

function fullWidthCaptionBlock(
  id: BlockId,
  text: string,
  styleId: FxId | null,
  total: number,
): CaptionBlock {
  return {
    id,
    kind: 'caption',
    text,
    styleId,
    startMs: 0,
    durationMs: Math.max(total, DEFAULT_CAPTION_DURATION_MS),
    posX: CAPTION_DEFAULT_POS_X,
    posY: CAPTION_DEFAULT_POS_Y,
  };
}

/**
 * @deprecated M1.5-A1 删除，调用方改 addCaptionBlock/setCaptionBlockText。
 * 作用首个 captionBlock；从空变非空且无块时创建全宽块；清空文本不删块
 *（M1 空文本=overlay 移出 DOM 语义保持）；无块且清空 = no-op。
 */
export function createSetCaptionTextCommand(
  doc: Project,
  ids: IdGenerator,
  payload: SetCaptionTextPayload,
): CommandFactoryResult<SetCaptionTextCommand> {
  const existing = doc.captionBlocks[0];
  if (existing === undefined) {
    if (payload.next.trim() === '') {
      return { ok: false, reason: 'setCaptionText-empty-no-block' };
    }
    const block = fullWidthCaptionBlock(
      `blk_${ids.next()}`,
      payload.next,
      null,
      totalMs(doc),
    );
    const command: SetCaptionTextCommand = {
      kind: 'setCaptionText',
      coalesceKey: null,
      payload,
      apply(current) {
        if (current.captionBlocks.some((b) => b.id === block.id))
          return current;
        return {
          ...current,
          captionBlocks: [...current.captionBlocks, block],
        };
      },
      undo(current) {
        return {
          ...current,
          captionBlocks: current.captionBlocks.filter((b) => b.id !== block.id),
        };
      },
    };
    return { ok: true, command };
  }

  const command: SetCaptionTextCommand = {
    kind: 'setCaptionText',
    coalesceKey: null,
    payload,
    apply(current: Project): Project {
      return {
        ...current,
        captionBlocks: current.captionBlocks.map((block, i) =>
          i === 0 ? { ...block, text: payload.next } : block,
        ),
      };
    },
    undo(current: Project): Project {
      return {
        ...current,
        captionBlocks: current.captionBlocks.map((block, i) =>
          i === 0 ? { ...block, text: payload.prev } : block,
        ),
      };
    },
  };
  return { ok: true, command };
}

// ── 9 setCaptionStyle（@deprecated M1.5-A1）───────────────────────────────
export interface SetCaptionStyleCommand extends DocumentCommand {
  readonly kind: 'setCaptionStyle';
  readonly coalesceKey: null;
  readonly payload: SetCaptionStylePayload;
}

/** @deprecated M1.5-A1 删除，调用方改 setCaptionBlockStyle。 */
export function createSetCaptionStyleCommand(
  doc: Project,
  payload: SetCaptionStylePayload,
): CommandFactoryResult<SetCaptionStyleCommand> {
  if (doc.captionBlocks.length === 0) {
    return { ok: false, reason: 'setCaptionStyle-no-block' };
  }
  const command: SetCaptionStyleCommand = {
    kind: 'setCaptionStyle',
    coalesceKey: null,
    payload,
    apply(doc: Project): Project {
      return {
        ...doc,
        captionBlocks: doc.captionBlocks.map((block, i) =>
          i === 0 ? { ...block, styleId: payload.next } : block,
        ),
      };
    },
    undo(doc: Project): Project {
      return {
        ...doc,
        captionBlocks: doc.captionBlocks.map((block, i) =>
          i === 0 ? { ...block, styleId: payload.prev } : block,
        ),
      };
    },
  };
  return { ok: true, command };
}

/**
 * 空文本点花字样式的命令规划（契约 §7.2-9 / FR-11-4；@deprecated M1.5-A1）：
 * - 首个字幕块文本非空：仅 1 条 setCaptionStyle；
 * - 无块或首块空文本：按序返回 [setCaptionText(默认文案), setCaptionStyle] 两条，
 *   调用方依次 dispatch（历史恰增 2 条；EditSession 活动时先隐式 commit）。
 */
export function planCaptionStyleCommands(
  doc: Project,
  ids: IdGenerator,
  nextStyleId: FxId | null,
): readonly DocumentCommand[] {
  const first = doc.captionBlocks[0];
  if ((first?.text ?? '').trim() !== '') {
    // 非空文本：仅样式一条（作用首个块）。
    const styleResult = createSetCaptionStyleCommand(doc, {
      next: nextStyleId,
      prev: first?.styleId ?? null,
    });
    return styleResult.ok ? [styleResult.command] : [];
  }
  // 无块/空文本：文本命令先建块或写默认文案，样式命令作用于投影后的文档，
  // 调用方按序 dispatch 后历史恰为 [setCaptionText, setCaptionStyle]。
  const textResult = createSetCaptionTextCommand(doc, ids, {
    next: DEFAULT_CAPTION_TEXT,
    prev: first?.text ?? '',
  });
  if (!textResult.ok) return [];
  const projected = textResult.command.apply(doc);
  const styleResult = createSetCaptionStyleCommand(projected, {
    next: nextStyleId,
    prev: null,
  });
  if (!styleResult.ok) return [textResult.command];
  return [textResult.command, styleResult.command];
}

// ── 10 setProjectName ──────────────────────────────────────────────────────
export interface SetProjectNameCommand extends DocumentCommand {
  readonly kind: 'setProjectName';
  readonly coalesceKey: null;
  readonly payload: SetProjectNamePayload;
}

export interface NormalizedProjectName {
  readonly ok: boolean;
  readonly value: string;
  readonly reason?: 'empty' | 'too-long';
}

/** trim 后 1..50 字（NFR-QUALITY / MAX_PROJECT_NAME_CHARS）。 */
export function normalizeProjectName(raw: string): NormalizedProjectName {
  const value = raw.trim();
  if (value.length === 0) return { ok: false, value, reason: 'empty' };
  if (value.length > MAX_PROJECT_NAME_CHARS) {
    return { ok: false, value, reason: 'too-long' };
  }
  return { ok: true, value };
}

export function createSetProjectNameCommand(
  payload: SetProjectNamePayload,
): CommandFactoryResult<SetProjectNameCommand> {
  const normalized = normalizeProjectName(payload.next);
  if (!normalized.ok) {
    return {
      ok: false,
      reason: normalized.reason === 'too-long' ? 'name-too-long' : 'name-empty',
    };
  }
  const next = normalized.value;
  if (next === payload.prev) {
    return { ok: false, reason: 'name-unchanged' };
  }
  const command: SetProjectNameCommand = {
    kind: 'setProjectName',
    coalesceKey: null,
    payload: { next, prev: payload.prev },
    apply(doc: Project): Project {
      return { ...doc, name: next };
    },
    undo(doc: Project): Project {
      return { ...doc, name: payload.prev };
    },
  };
  return { ok: true, command };
}
