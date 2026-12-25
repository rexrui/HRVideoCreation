/**
 * CompositeCommand 工厂（数据契约 §7.3；ADR-0003 §2.10）。
 * 栈中一个条目：顺序 apply / 逆序 undo；原子折叠（先算出完整新文档，
 * 任一子命令抛错则整体不提交，无半截文档）；一次订阅通知（引擎按一条
 * 历史条目 dispatch，天然只通知一次）；GC 引用统计递归包含全部子命令
 * 引用的 mediaId（契约 §7.3 / ADR-0008 §6.2 会话内第三引用根）。
 *
 * M1 提供工厂与单测但无业务调用方（多文件导入用单条 addClips 数组载荷；
 * 批量是否走 composite 由 SA-04 走查，契约 §10.4 两路径均已保证）。
 */
import { isMediaId } from '../model/ids';
import type { MediaId } from '../model/ids';
import type { ClipId } from '../model/ids';
import type { Project } from '../model/project';
import type { DocumentCommand } from './commands';

export interface CompositeCommand extends DocumentCommand {
  readonly kind: 'composite';
  readonly coalesceKey: null;
  readonly children: readonly DocumentCommand[];
  readonly selectionAfter: ClipId | null;
}

export function isCompositeCommand(
  command: DocumentCommand,
): command is CompositeCommand {
  return command.kind === 'composite';
}

/** 构造时打平一层嵌套（嵌套 composite 的 children 直接并入，不再保留嵌套层）。 */
function flattenOneLevel(
  children: readonly DocumentCommand[],
): readonly DocumentCommand[] {
  const flattened: DocumentCommand[] = [];
  for (const child of children) {
    if (isCompositeCommand(child)) {
      flattened.push(...child.children);
    } else {
      flattened.push(child);
    }
  }
  return flattened;
}

export function composite(
  children: readonly DocumentCommand[],
  selectionAfter: ClipId | null,
): CompositeCommand {
  const flat = flattenOneLevel(children);
  const command: CompositeCommand = {
    kind: 'composite',
    coalesceKey: null,
    children: flat,
    selectionAfter,
    apply(doc: Project): Project {
      return applyChildren(doc, flat);
    },
    undo(doc: Project): Project {
      // 逆序 undo：后应用的子命令先回退。
      let current = doc;
      for (let i = flat.length - 1; i >= 0; i -= 1) {
        const child = flat[i];
        if (child !== undefined) current = child.undo(current);
      }
      return current;
    },
  };
  return command;
}

/**
 * 顺序折叠 apply。纯函数：每个子命令返回新文档，折叠中途抛错时异常直接
 * 向上传播，调用方（history.dispatch）在拿到返回值前不提交任何状态。
 */
export function applyChildren(
  doc: Project,
  children: readonly DocumentCommand[],
): Project {
  let current = doc;
  for (const child of children) {
    current = child.apply(current);
  }
  return current;
}

/**
 * 递归收集命令（含 composite 全部子命令）载荷中出现的 mediaId，
 * 作为会话内 GC 第三引用根（past/future 载荷，契约 §11.4-3 根 C）。
 * 仅收集符合 `media_<uuid>` 形状的字符串；跳过函数与环。
 */
export function collectCommandMediaIds(
  command: DocumentCommand,
  accumulator: Set<MediaId> = new Set<MediaId>(),
): Set<MediaId> {
  if (isCompositeCommand(command)) {
    for (const child of command.children) {
      collectCommandMediaIds(child, accumulator);
    }
    return accumulator;
  }
  visitUnknown(command, accumulator, new WeakSet());
  return accumulator;
}

function visitUnknown(
  value: unknown,
  accumulator: Set<MediaId>,
  seen: WeakSet<object>,
): void {
  if (typeof value === 'string') {
    if (isMediaId(value)) accumulator.add(value);
    return;
  }
  if (value === null || typeof value !== 'object') return;
  if (seen.has(value)) return;
  seen.add(value);
  if (Array.isArray(value)) {
    for (const item of value) visitUnknown(item, accumulator, seen);
    return;
  }
  const record = value as Record<string, unknown>;
  for (const key of Object.keys(record)) {
    // 命令方法是函数；遍历到函数时其属性无意义，直接跳过。
    const child = record[key];
    if (typeof child === 'function') continue;
    visitUnknown(child, accumulator, seen);
  }
}
