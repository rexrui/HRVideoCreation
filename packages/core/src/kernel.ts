/**
 * EditorKernel 组合根接口（ADR-0003 §2.9；DEV1-02）。
 * 组合 document/session/history，提供各自 subscribe/getState 与 dispatch。
 */
import { notImplemented } from './not-implemented';
import type { Project, SessionState } from './model/project';
import type { ClipId } from './model/ids';
import type { ContractWarning, WarningSink } from './warnings';
import type { DocumentCommand } from './command/commands';
import type { EditSession, EditSessionKind } from './command/editSession';
import type { TransientAction } from './command/transient';

export interface EditorKernel extends WarningSink {
  getDocument(): Project;
  getSession(): SessionState;

  dispatch(command: DocumentCommand, selectionAfter?: ClipId | null): void;
  undo(): void;
  redo(): void;
  canUndo(): boolean;
  canRedo(): boolean;

  /** 探测回写非历史通道（契约 §7.5）。 */
  dispatchTransient(action: TransientAction): void;

  beginEdit(kind: EditSessionKind): EditSession;
  changeEdit(session: EditSession, next: string): void;
  commitEdit(session: EditSession): void;
  cancelEdit(session: EditSession): void;

  setSelectedClip(clipId: ClipId | null): void;
  setPlayhead(globalMs: number): void;
  setPlaying(playing: boolean): void;
  setZoom(zoom: number): void;
  setRatio(ratio: SessionState['ratio']): void;
  setActiveTab(tab: string | null): void;

  subscribeDocument(listener: () => void): () => void;
  subscribeSession(listener: () => void): () => void;
  onWarning(cb: (warning: ContractWarning) => void): () => void;
}

export function createEditorKernel(): EditorKernel {
  return notImplemented('createEditorKernel', 'DEV1-02');
}
