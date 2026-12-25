/**
 * CompositeCommand 工厂（数据契约 §7.3；ADR-0003 §2.10）。
 * 栈中一个条目：顺序 apply / 逆序 undo / 中途失败整体不生效 / 一次通知。
 * M1 提供工厂与单测，无业务调用方。
 */
import type { ClipId } from '../model/ids';
import type { Project } from '../model/project';
import { notImplemented } from '../not-implemented';
import type { DocumentCommand } from './commands';

export interface CompositeCommand extends DocumentCommand {
  readonly kind: 'composite';
  readonly coalesceKey: null;
  readonly children: readonly DocumentCommand[];
  readonly selectionAfter: ClipId | null;
}

export function composite(
  children: readonly DocumentCommand[],
  selectionAfter: ClipId | null,
): CompositeCommand {
  return notImplemented('composite', 'DEV1-02', children, selectionAfter);
}

/** 折叠顺序 apply（中途失败由工厂保证整体不提交）。 */
export function applyChildren(
  doc: Project,
  children: readonly DocumentCommand[],
): Project {
  return notImplemented('applyChildren', 'DEV1-02', doc, children);
}
