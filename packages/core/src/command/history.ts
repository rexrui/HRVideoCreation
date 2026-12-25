/**
 * 历史引擎（数据契约 §7.1/§7.2/§7.4；ADR-0003 §2.3）。
 *
 * - 新命令入栈清空 future；undo/redo 为 LIFO 同步操作；
 * - 同 coalesceKey（setVolume 手势）替换栈顶一条，保留原 selectionBefore
 *   与手势起点 prev，past 长度不增长；
 * - dispatch/undo/redo 先纯函数折叠出新文档再提交状态：命令 apply 抛错时
 *   文档/栈/选中均不变（composite 中途失败整体不生效，无半截文档）；
 * - 一次 dispatch/undo/redo 恰通知一次。
 *
 * 会话态（zoom/ratio/activeTab/播放状态）不在本引擎内，历史操作不触碰它们。
 * 内核纯净性：闭包文档变量命名 currentDoc，避免使用被 ESLint 禁用的
 * DOM 全局标识符 document（契约参数统一名 doc）。
 */
import type { ClipId } from '../model/ids';
import type { Project } from '../model/project';
import { isCoalescableCommand } from './settings';
import type { DocumentCommand } from './commands';

export interface HistoryEntry {
  readonly command: DocumentCommand;
  readonly selectionBefore: ClipId | null;
  readonly selectionAfter: ClipId | null;
}

export interface HistoryEngine {
  getState(): Project;
  /** apply；入 past（含 coalesce 替换）；清 future；原子设置选中。 */
  dispatch(command: DocumentCommand, selectionAfter?: ClipId | null): void;
  undo(): void;
  redo(): void;
  readonly canUndo: boolean;
  readonly canRedo: boolean;
  readonly past: readonly HistoryEntry[];
  readonly future: readonly HistoryEntry[];
  subscribe(listener: () => void): () => void;
}

/**
 * 内核组合根使用的扩展历史引擎：额外持有与历史条目同步的选中态，
 * 并允许 EditSession provisional 写入静默替换文档（不入栈）。
 */
export interface KernelHistory extends HistoryEngine {
  getSelection(): ClipId | null;
  /** 静默同步选中（不通知；会话通知由内核 SessionState 通道负责）。 */
  setSelection(clipId: ClipId | null): void;
  /** EditSession change：即时写工作文档并通知，但不产生历史条目、不清 future。 */
  replaceDocument(doc: Project): void;
}

function declaredSelectionAfter(
  command: DocumentCommand,
): ClipId | null | undefined {
  const candidate = command as unknown as {
    selectionAfter?: ClipId | null;
  };
  return candidate.selectionAfter;
}

export function createHistoryEngine(
  initialDoc: Project,
  initialSelection: ClipId | null = null,
): KernelHistory {
  let currentDoc = initialDoc;
  let selection: ClipId | null = initialSelection;
  const past: HistoryEntry[] = [];
  const future: HistoryEntry[] = [];
  const listeners = new Set<() => void>();

  function notify(): void {
    for (const listener of listeners) listener();
  }

  function resolveSelectionAfter(
    command: DocumentCommand,
    explicit: ClipId | null | undefined,
  ): ClipId | null {
    if (explicit !== undefined) return explicit;
    const declared = declaredSelectionAfter(command);
    return declared === undefined ? selection : declared;
  }

  const engine: KernelHistory = {
    getState: () => currentDoc,
    getSelection: () => selection,
    setSelection(clipId) {
      // 静默同步：选中态的订阅通知由内核 SessionState 通道负责，
      // 纯 setSelectedClip 不得触发文档订阅者（契约 §7.6 会话态独立）。
      selection = clipId;
    },
    replaceDocument(doc) {
      currentDoc = doc;
      notify();
    },

    dispatch(command, selectionAfter) {
      // 先折叠新文档：apply 抛错则下方状态变更全部不执行（原子性）。
      const nextDoc = command.apply(currentDoc);
      const after = resolveSelectionAfter(command, selectionAfter);
      const before = selection;

      const top = past[past.length - 1];
      if (
        command.coalesceKey !== null &&
        top !== undefined &&
        top.command.coalesceKey === command.coalesceKey &&
        isCoalescableCommand(top.command)
      ) {
        // 同手势合并：栈长不变；保留栈顶条目的 selectionBefore（手势前选中）。
        const merged = top.command.mergeWith(command);
        past[past.length - 1] = {
          command: merged,
          selectionBefore: top.selectionBefore,
          selectionAfter: after,
        };
      } else {
        past.push({
          command,
          selectionBefore: before,
          selectionAfter: after,
        });
      }

      future.length = 0;
      currentDoc = nextDoc;
      selection = after;
      notify();
    },

    undo() {
      const entry = past.pop();
      if (entry === undefined) return;
      currentDoc = entry.command.undo(currentDoc);
      selection = entry.selectionBefore;
      future.push(entry);
      notify();
    },

    redo() {
      const entry = future.pop();
      if (entry === undefined) return;
      currentDoc = entry.command.apply(currentDoc);
      selection = entry.selectionAfter;
      past.push(entry);
      notify();
    },

    get canUndo() {
      return past.length > 0;
    },
    get canRedo() {
      return future.length > 0;
    },
    get past(): readonly HistoryEntry[] {
      return past;
    },
    get future(): readonly HistoryEntry[] {
      return future;
    },

    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };

  return engine;
}
