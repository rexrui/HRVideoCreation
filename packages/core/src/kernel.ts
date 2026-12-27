/**
 * EditorKernel 组合根（ADR-0003 §2.9；DEV1-02）。
 * 组合 document（HistoryEngine）/ session（会话态）/ EditSession /
 * dispatchTransient（探测回写独立通道）/ WarningSink，提供唯一订阅面。
 *
 * 边界（契约 §7.5/§7.6）：
 * - 会话态 selectedClipId/playheadMs/playing/zoom/ratio/activeTab 永不进
 *   Project/DTO/历史；历史操作只原子写 selectedClipId 与钳制 playhead；
 * - dispatchTransient 不写 past/future、不清 future；过期 generation 丢弃；
 * - 内核零 DOM/零平台 API：id 由调用方在载荷中预分配，默认空工程使用固定
 *   合法占位 id（生产新建工程由 apps/web 经 IdGenerator 注入文档）。
 */
import type { BlockId, ClipId, ProjectId } from './model/ids';
import type { MediaRef } from './model/media';
import type { Project, SessionState } from './model/project';
import { clampMs } from './model/time';
import type { ContractWarning, WarningSink } from './warnings';
import type { DocumentCommand } from './command/commands';
import { createHistoryEngine, type KernelHistory } from './command/history';
import type {
  EditSession,
  EditSessionKind,
  EditSessionTarget,
} from './command/editSession';
import type { TransientAction } from './command/transient';
import { createSetProjectNameCommand } from './command/settings';
import { createSetCaptionBlockTextCommand } from './command/blocks';
import { revalidateClipAfterProbe } from './probe/revalidate';
import { clampPlayheadMs } from './selectors/index';

/** 零参 createEditorKernel 的兜底工程 id（合法 v4 形状；非运行时 uuid 生成）。 */
const FALLBACK_EMPTY_PROJECT_ID =
  'proj_00000000-0000-4000-8000-000000000000' as ProjectId;

export interface KernelOptions {
  /** 初始文档；缺省使用内置空工程（生产新建由 apps/web 注入带 uuid 的工程）。 */
  readonly doc?: Project;
  readonly session?: Partial<SessionState>;
}

export interface HistoryDepth {
  readonly past: number;
  readonly future: number;
}

/** 组合根具体类型：在 EditorKernel 契约面之外补充内核集成测试/诊断只读面。 */
export interface KernelInstance extends EditorKernel {
  getHistoryDepth(): HistoryDepth;
  getMediaDescriptor(mediaId: string): MediaRef | null;
  subscribeMedia(listener: () => void): () => void;
}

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

  beginEdit(kind: EditSessionKind, target?: EditSessionTarget): EditSession;
  changeEdit(session: EditSession, next: string): EditSession;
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

function createEmptyDocument(): Project {
  return {
    id: FALLBACK_EMPTY_PROJECT_ID,
    name: '未命名作品',
    clips: [],
    musicBlocks: [],
    audioBlocks: [],
    captionBlocks: [],
  };
}

interface ActiveEditSession {
  readonly kind: EditSessionKind;
  readonly prev: string;
  /** setCaptionBlockText 会话的目标块；setProjectName 恒 null。 */
  readonly blockId: BlockId | null;
  provisional: boolean;
}

export function createEditorKernel(
  options: KernelOptions = {},
): KernelInstance {
  const initialDoc = options.doc ?? createEmptyDocument();

  let session: SessionState = {
    selectedClipId:
      options.session?.selectedClipId !== undefined
        ? options.session.selectedClipId
        : (initialDoc.clips[0]?.id ?? null),
    playheadMs: options.session?.playheadMs ?? 0,
    playing: options.session?.playing ?? false,
    zoom: options.session?.zoom ?? 1,
    ratio: options.session?.ratio ?? '9:16',
    activeTab: options.session?.activeTab ?? null,
  };

  const history: KernelHistory = createHistoryEngine(
    initialDoc,
    session.selectedClipId,
  );

  const documentListeners = new Set<() => void>();
  const sessionListeners = new Set<() => void>();
  const warningListeners = new Set<(warning: ContractWarning) => void>();
  const mediaListeners = new Set<() => void>();

  // 瞬态通道运行时状态（不进 Project/DTO/历史）。
  const mediaDescriptors = new Map<string, MediaRef>();
  const generationByClip = new Map<ClipId, number>();

  let activeEdit: ActiveEditSession | null = null;

  function patchSession(patch: Partial<SessionState>): void {
    let changed = false;
    for (const key of Object.keys(patch) as (keyof SessionState)[]) {
      if (session[key] !== patch[key]) {
        changed = true;
        break;
      }
    }
    if (!changed) return;
    session = { ...session, ...patch };
    for (const listener of sessionListeners) listener();
  }

  function clampPlayheadProjection(): number | null {
    const clamped = clampPlayheadMs(history.getState(), session.playheadMs);
    if (clamped === session.playheadMs) return null;
    return clamped;
  }

  // 历史引擎任何提交（dispatch/undo/redo/provisional replace）后：
  // 原子同步选中与播放头投影，并通知文档订阅者。
  history.subscribe(() => {
    const patch: Partial<SessionState> = {};
    const historySelection = history.getSelection();
    if (session.selectedClipId !== historySelection) {
      patch.selectedClipId = historySelection;
    }
    const clamped = clampPlayheadProjection();
    if (clamped !== null) patch.playheadMs = clamped;
    if (Object.keys(patch).length > 0) patchSession(patch);
    for (const listener of documentListeners) listener();
  });

  function writeProvisional(active: ActiveEditSession, value: string): void {
    const doc = history.getState();
    if (active.kind === 'setProjectName') {
      history.replaceDocument({ ...doc, name: value });
      return;
    }
    // 字幕：只写会话目标块（块不存在则无文档可写——添加块是显式 addCaptionBlock）。
    if (active.blockId === null) return;
    const blockId = active.blockId;
    history.replaceDocument({
      ...doc,
      captionBlocks: doc.captionBlocks.map((block) =>
        block.id === blockId ? { ...block, text: value } : block,
      ),
    });
  }

  /** 隐式 commit：未 commit 即派发其他命令时，先按序物化编辑会话（§7.4）。 */
  function commitActiveEdit(): void {
    const active = activeEdit;
    if (active === null) return;
    activeEdit = null;

    if (active.kind === 'setProjectName') {
      const current = history.getState().name;
      if (current === active.prev) return;
      const result = createSetProjectNameCommand({
        next: current,
        prev: active.prev,
      });
      if (result.ok) history.dispatch(result.command);
      else writeProvisional(active, active.prev); // 非法提交回退
      return;
    }

    if (active.blockId === null) return;
    const block =
      history.getState().captionBlocks.find((b) => b.id === active.blockId) ??
      null;
    if (block === null || block.text === active.prev) return;
    const result = createSetCaptionBlockTextCommand(history.getState(), {
      blockId: block.id,
      prev: active.prev,
      next: block.text,
    });
    if (result.ok) history.dispatch(result.command);
  }

  const kernel: KernelInstance = {
    getDocument: () => history.getState(),
    getSession: () => session,

    dispatch(command, selectionAfter) {
      commitActiveEdit();
      history.dispatch(command, selectionAfter);
    },
    undo() {
      history.undo();
    },
    redo() {
      history.redo();
    },
    canUndo: () => history.canUndo,
    canRedo: () => history.canRedo,

    dispatchTransient(action: TransientAction) {
      if (action.type === 'descriptor-updated') {
        // 第一步：描述符无条件更新；不触碰 past/future，不清 future。
        mediaDescriptors.set(action.media.mediaId, action.media);
        for (const listener of mediaListeners) listener();
        return;
      }

      // 第二步：过期代际令牌丢弃（ADR-0003 §2.7-5）。
      const lastGeneration = generationByClip.get(action.clipId);
      if (lastGeneration !== undefined && action.generation < lastGeneration) {
        return;
      }
      generationByClip.set(action.clipId, action.generation);

      // 契约 §5.3 行5：unknown-duration/failed 不触发裁剪再校验（防御）。
      const clip = history
        .getState()
        .clips.find((item) => item.id === action.clipId);
      if (clip !== undefined && clip.mediaId !== null) {
        const descriptor = mediaDescriptors.get(clip.mediaId);
        if (
          descriptor !== undefined &&
          (descriptor.probeState === 'unknown-duration' ||
            descriptor.probeState === 'failed')
        ) {
          return;
        }
      }

      const result = revalidateClipAfterProbe(
        history.getState(),
        action.clipId,
        action.realDurationMs,
      );
      if (result.clip === null) return;
      const current = history.getState();
      const existing = current.clips.find((item) => item.id === action.clipId);
      // 无变化时纯函数返回原 clip 引用 → 不写文档、不通知。
      if (existing === result.clip) return;

      const nextDocument: Project = {
        ...current,
        clips: current.clips.map((item) =>
          item.id === action.clipId
            ? (result.clip as NonNullable<typeof result.clip>)
            : item,
        ),
      };
      // 瞬态写入：replaceDocument 只通知文档订阅者，不入栈、不清 future。
      history.replaceDocument(nextDocument);
    },

    beginEdit(kind: EditSessionKind, target?: EditSessionTarget): EditSession {
      // 开始新会话语义上提交/丢弃旧会话。
      commitActiveEdit();
      const blockId =
        kind === 'setCaptionBlockText' ? (target?.blockId ?? null) : null;
      const prev =
        kind === 'setProjectName'
          ? history.getState().name
          : (history
              .getState()
              .captionBlocks.find((block) => block.id === blockId)?.text ?? '');
      activeEdit = { kind, prev, blockId, provisional: false };
      return { kind, prev, provisional: false };
    },

    changeEdit(sessionHandle: EditSession, next: string): EditSession {
      const active = activeEdit;
      if (
        active === null ||
        active.kind !== sessionHandle.kind ||
        active.prev !== sessionHandle.prev
      ) {
        // 过期/非当前会话句柄：不写入。
        return sessionHandle;
      }
      active.provisional = true;
      writeProvisional(active, next);
      return { kind: active.kind, prev: active.prev, provisional: true };
    },

    commitEdit(sessionHandle: EditSession): void {
      const active = activeEdit;
      if (
        active === null ||
        active.kind !== sessionHandle.kind ||
        active.prev !== sessionHandle.prev
      ) {
        return;
      }
      commitActiveEdit();
    },

    cancelEdit(sessionHandle: EditSession): void {
      const active = activeEdit;
      if (
        active === null ||
        active.kind !== sessionHandle.kind ||
        active.prev !== sessionHandle.prev
      ) {
        return;
      }
      activeEdit = null;
      // Esc：工作文档回到会话起点（块保留、文本回退，全程未入栈）。
      writeProvisional(active, active.prev);
    },

    setSelectedClip(clipId) {
      history.setSelection(clipId);
      patchSession({ selectedClipId: clipId });
    },
    setPlayhead(globalMs) {
      const value = clampPlayheadMs(history.getState(), globalMs);
      patchSession({ playheadMs: value });
    },
    setPlaying(playing) {
      patchSession({ playing });
    },
    setZoom(zoom) {
      patchSession({ zoom: clampMs(zoom, 0.5, 4) });
    },
    setRatio(ratio) {
      patchSession({ ratio });
    },
    setActiveTab(tab) {
      patchSession({ activeTab: tab });
    },

    subscribeDocument(listener) {
      documentListeners.add(listener);
      return () => {
        documentListeners.delete(listener);
      };
    },
    subscribeSession(listener) {
      sessionListeners.add(listener);
      return () => {
        sessionListeners.delete(listener);
      };
    },
    onWarning(cb) {
      warningListeners.add(cb);
      return () => {
        warningListeners.delete(cb);
      };
    },
    emit(warning: ContractWarning) {
      for (const listener of warningListeners) listener(warning);
    },

    getHistoryDepth() {
      return { past: history.past.length, future: history.future.length };
    },
    getMediaDescriptor(mediaId) {
      return mediaDescriptors.get(mediaId) ?? null;
    },
    subscribeMedia(listener) {
      mediaListeners.add(listener);
      return () => {
        mediaListeners.delete(listener);
      };
    },
  };

  return kernel;
}
