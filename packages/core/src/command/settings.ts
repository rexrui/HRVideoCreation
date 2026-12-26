/**
 * 设置类命令工厂（契约 §7.2）：setProjectName。
 *
 * M1 兼容命令 setMusic/setVolume/setCaptionText/setCaptionStyle 已在
 * M1.5-A1 随「添加块」面板语义删除（调用方改用 music/caption 块命令家族）。
 */
import { MAX_PROJECT_NAME_CHARS } from '@hrvs/constants';
import type { Project } from '../model/project';
import type {
  CommandFactoryResult,
  DocumentCommand,
  SetProjectNamePayload,
} from './commands';

/** 可与栈顶同键命令合并的命令（音量/位置手势实现 mergeWith）。 */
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

// ── setProjectName ──────────────────────────────────────────────────────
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
