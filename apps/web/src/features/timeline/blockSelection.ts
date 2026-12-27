/**
 * 时间轴块选中态（M1.5-A1；PRD §B2.5/§B2.6）。
 *
 * 块选中是**会话态**：不进 Project/DTO、不入 undo 栈（与 selectedClipId 同性质，
 * 但 core SessionState 仅承载片段选中），故在 app 层以框架无关的小 store 承载，
 * 经 React context 在时间轴块层/配乐/字幕面板/花字 overlay 间共享。
 */
import type { BlockId } from '@hrvs/core';
import type { BlockTrackKind } from '@hrvs/core';

export interface BlockSelection {
  readonly kind: BlockTrackKind;
  readonly id: BlockId;
}

/** 块选中 store（无框架；React 绑定见 BlockSelectionContext）。 */
export class BlockSelectionStore {
  private current: BlockSelection | null = null;
  private readonly listeners = new Set<() => void>();

  getSelection(): BlockSelection | null {
    return this.current;
  }

  select(selection: BlockSelection | null): void {
    const prev = this.current;
    if (prev === selection) return;
    if (
      selection !== null &&
      prev !== null &&
      prev.kind === selection.kind &&
      prev.id === selection.id
    ) {
      return;
    }
    this.current = selection;
    for (const listener of this.listeners) listener();
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }
}
