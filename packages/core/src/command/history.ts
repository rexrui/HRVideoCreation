/**
 * 历史引擎接口（数据契约 §7.1；ADR-0003 §2.3）。
 * 历史不跨刷新、不进 DTO（FR-16-7）；M1 无步数上限、无历史面板。
 */
import type { ClipId } from '../model/ids';
import type { Project } from '../model/project';
import type { DocumentCommand } from './commands';

export interface HistoryEntry {
  readonly command: DocumentCommand;
  readonly selectionBefore: ClipId | null;
  readonly selectionAfter: ClipId | null;
}

export interface HistoryEngine {
  getState(): Project;
  /** apply；入 past（含 coalesce 替换）；清 future；原子设置选中。 */
  dispatch(command: DocumentCommand, selectionAfter: ClipId | null): void;
  undo(): void;
  redo(): void;
  readonly canUndo: boolean;
  readonly canRedo: boolean;
  readonly past: readonly HistoryEntry[];
  readonly future: readonly HistoryEntry[];
  subscribe(listener: () => void): () => void;
}
