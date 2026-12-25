/**
 * 设置类命令工厂（契约 §7.2 第 6–10 行 / §7.4）：
 * setMusic / setVolume( coalesce ) / setCaptionText / setCaptionStyle /
 * setProjectName。
 *
 * 除 setVolume 外 coalesceKey 恒 null；setVolume 同手势 50 次 input
 * 经 `volume:<gestureId>` 合并为栈顶一条，逆数据保留手势起点 prev。
 * 键盘步进每次使用独立 gestureId（或 null 键），因此不合并。
 */
import { DEFAULT_CAPTION_TEXT, MAX_PROJECT_NAME_CHARS } from '@hrvs/constants';
import type { FxId } from '@hrvs/constants';
import type { Project } from '../model/project';
import type {
  CommandFactoryResult,
  DocumentCommand,
  SetCaptionStylePayload,
  SetCaptionTextPayload,
  SetMusicPayload,
  SetProjectNamePayload,
  SetVolumePayload,
} from './commands';

/** 可与栈顶同键命令合并的命令（仅 setVolume 实现）。 */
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

// ── 6 setMusic ─────────────────────────────────────────────────────────────
export interface SetMusicCommand extends DocumentCommand {
  readonly kind: 'setMusic';
  readonly coalesceKey: null;
  readonly payload: SetMusicPayload;
}

export function createSetMusicCommand(
  payload: SetMusicPayload,
): CommandFactoryResult<SetMusicCommand> {
  const command: SetMusicCommand = {
    kind: 'setMusic',
    coalesceKey: null,
    payload,
    apply(doc: Project): Project {
      return { ...doc, music: { ...doc.music, musicId: payload.next } };
    },
    undo(doc: Project): Project {
      return { ...doc, music: { ...doc.music, musicId: payload.prev } };
    },
  };
  return { ok: true, command };
}

// ── 7 setVolume ────────────────────────────────────────────────────────────
export const VOLUME_MIN = 0;
export const VOLUME_MAX = 100;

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

export function createSetVolumeCommand(
  payload: SetVolumePayload,
): CommandFactoryResult<SetVolumeCommand> {
  const next = normalizeVolume(payload.next);
  const prev = normalizeVolume(payload.prev);
  if (next === null || prev === null) {
    return { ok: false, reason: 'volume-out-of-range-or-non-integer' };
  }
  const safePayload: SetVolumePayload = { ...payload, next, prev };
  const command: SetVolumeCommand = {
    kind: 'setVolume',
    coalesceKey: volumeCoalesceKey(payload.gestureId),
    payload: safePayload,
    apply(doc: Project): Project {
      return { ...doc, music: { ...doc.music, volume: safePayload.next } };
    },
    undo(doc: Project): Project {
      return { ...doc, music: { ...doc.music, volume: safePayload.prev } };
    },
    mergeWith(nextCommand: DocumentCommand): DocumentCommand {
      if (nextCommand.kind !== 'setVolume') return this;
      const incoming = (nextCommand as SetVolumeCommand).payload;
      // 保留栈顶（手势起点）prev 与原 gestureId，仅更新 next。
      const merged = createSetVolumeCommand({
        next: incoming.next,
        prev: safePayload.prev,
        gestureId: safePayload.gestureId,
      });
      return merged.ok ? merged.command : this;
    },
  };
  return { ok: true, command };
}

// ── 8 setCaptionText（仅 EditSession commit 物化）─────────────────────────
export interface SetCaptionTextCommand extends DocumentCommand {
  readonly kind: 'setCaptionText';
  readonly coalesceKey: null;
  readonly payload: SetCaptionTextPayload;
}

export function createSetCaptionTextCommand(
  payload: SetCaptionTextPayload,
): CommandFactoryResult<SetCaptionTextCommand> {
  const command: SetCaptionTextCommand = {
    kind: 'setCaptionText',
    coalesceKey: null,
    payload,
    apply(doc: Project): Project {
      return { ...doc, caption: { ...doc.caption, text: payload.next } };
    },
    undo(doc: Project): Project {
      return { ...doc, caption: { ...doc.caption, text: payload.prev } };
    },
  };
  return { ok: true, command };
}

// ── 9 setCaptionStyle ─────────────────────────────────────────────────────
export interface SetCaptionStyleCommand extends DocumentCommand {
  readonly kind: 'setCaptionStyle';
  readonly coalesceKey: null;
  readonly payload: SetCaptionStylePayload;
}

export function createSetCaptionStyleCommand(
  payload: SetCaptionStylePayload,
): CommandFactoryResult<SetCaptionStyleCommand> {
  const command: SetCaptionStyleCommand = {
    kind: 'setCaptionStyle',
    coalesceKey: null,
    payload,
    apply(doc: Project): Project {
      return {
        ...doc,
        caption: { ...doc.caption, styleId: payload.next },
      };
    },
    undo(doc: Project): Project {
      return {
        ...doc,
        caption: { ...doc.caption, styleId: payload.prev },
      };
    },
  };
  return { ok: true, command };
}

/**
 * 空文本点花字样式的命令规划（契约 §7.2-9 / FR-11-4）：
 * - 当前字幕文本非空：仅 1 条 setCaptionStyle；
 * - 当前文本为空：按序返回 [setCaptionText(默认文案), setCaptionStyle] 两条，
 *   调用方依次 dispatch（历史恰增 2 条；EditSession 活动时先隐式 commit）。
 * 非空但与默认文案相同的普通文本不触发补填。
 */
export function planCaptionStyleCommands(
  doc: Project,
  nextStyleId: FxId | null,
): readonly DocumentCommand[] {
  const prevStyleId = doc.caption.styleId;
  const styleResult = createSetCaptionStyleCommand({
    next: nextStyleId,
    prev: prevStyleId,
  });
  const styleCommand = styleResult.ok ? styleResult.command : null;
  if (doc.caption.text.trim() !== '' || styleCommand === null) {
    return styleCommand === null ? [] : [styleCommand];
  }
  const textResult = createSetCaptionTextCommand({
    next: DEFAULT_CAPTION_TEXT,
    prev: doc.caption.text,
  });
  if (!textResult.ok) return [styleCommand];
  return [textResult.command, styleCommand];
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
