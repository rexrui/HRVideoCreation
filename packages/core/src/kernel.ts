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
import {
  CAPTION_DEFAULT_POS_X,
  CAPTION_DEFAULT_POS_Y,
  DEFAULT_CAPTION_DURATION_MS,
} from '@hrvs/constants';
import type { BlockId, ClipId, ProjectId } from './model/ids';
import { createSequentialIdGenerator } from './model/ids';
import type { MediaRef } from './model/media';
import type { CaptionBlock, Project, SessionState } from './model/project';
import { clampMs } from './model/time';
import type { IdGenerator } from './ports/seams';
import type { ContractWarning, WarningSink } from './warnings';
import type { DocumentCommand } from './command/commands';
import { createHistoryEngine, type KernelHistory } from './command/history';
import type { EditSession, EditSessionKind } from './command/editSession';
import type { TransientAction } from './command/transient';
import { createSetProjectNameCommand } from './command/settings';
import {
  createAddCaptionBlockCommand,
  createSetCaptionBlockTextCommand,
} from './command/blocks';
import { revalidateClipAfterProbe } from './probe/revalidate';
import { clampPlayheadMs, totalMs } from './selectors/index';

/** 零参 createEditorKernel 的兜底工程 id（合法 v4 形状；非运行时 uuid 生成）。 */
const FALLBACK_EMPTY_PROJECT_ID =
  'proj_00000000-0000-4000-8000-000000000000' as ProjectId;

export interface KernelOptions {
  /** 初始文档；缺省使用内置空工程（生产新建由 apps/web 注入带 uuid 的工程）。 */
  readonly doc?: Project;
  readonly session?: Partial<SessionState>;
  /**
   * id 生成 seam（契约 §9.7）：字幕 EditSession 在「无块→非空文本」时需静默
   * 预建全宽字幕块，块 id 经此生成器分配。生产注入 crypto 生成器；
   * 缺省为确定性顺序生成器（合法 v4 形状，仅测试/兜底路径使用）。
   */
  readonly ids?: IdGenerator;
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

  beginEdit(kind: EditSessionKind): EditSession;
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
  provisional: boolean;
}

export function createEditorKernel(
  options: KernelOptions = {},
): KernelInstance {
  const initialDoc = options.doc ?? createEmptyDocument();
  const ids = options.ids ?? createSequentialIdGenerator();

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
  /**
   * 字幕 EditSession 在「无块→输入非空文本」时静默预建的全宽块。
   * commit 时物化为 addCaptionBlock 历史；cancel/最终文本清空则静默移除。
   */
  let provisionalCaptionBlockId: BlockId | null = null;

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

  function writeProvisional(kind: EditSessionKind, value: string): void {
    const doc = history.getState();
    if (kind === 'setProjectName') {
      history.replaceDocument({ ...doc, name: value });
      return;
    }
    // 字幕：作用首个 captionBlock；无块且输入非空时静默预建全宽块（M1.5 v2）。
    const first = doc.captionBlocks[0];
    if (first !== undefined) {
      history.replaceDocument({
        ...doc,
        captionBlocks: doc.captionBlocks.map((block, index) =>
          index === 0 ? { ...block, text: value } : block,
        ),
      });
      return;
    }
    if (value.trim() === '') {
      // 无块且空文本：无文档可写（与 M1「空串无字幕」语义一致）。
      return;
    }
    const block: CaptionBlock = {
      id: `blk_${ids.next()}`,
      kind: 'caption',
      text: value,
      styleId: null,
      startMs: 0,
      durationMs: Math.max(totalMs(doc), DEFAULT_CAPTION_DURATION_MS),
      posX: CAPTION_DEFAULT_POS_X,
      posY: CAPTION_DEFAULT_POS_Y,
    };
    provisionalCaptionBlockId = block.id;
    history.replaceDocument({
      ...doc,
      captionBlocks: [...doc.captionBlocks, block],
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
      else writeProvisional(active.kind, active.prev); // 非法提交回退
      return;
    }

    const doc = history.getState();
    const createdId = provisionalCaptionBlockId;
    provisionalCaptionBlockId = null;
    const created =
      createdId !== null
        ? (doc.captionBlocks.find((b) => b.id === createdId) ?? null)
        : null;
    const first = doc.captionBlocks[0] ?? null;

    if (created !== null) {
      if (created.text.trim() === '') {
        // 预建块最终仍是空文本：静默移除，不入历史。
        history.replaceDocument({
          ...doc,
          captionBlocks: doc.captionBlocks.filter((b) => b.id !== created.id),
        });
        return;
      }
      // apply 时块已在文档中（命令去重幂等：本次 apply 为恒等，undo 移除、
      // redo 以最终文本插回）；工厂按「无此块」文档构造以绕开重复 id 拒绝。
      const result = createAddCaptionBlockCommand(
        { ...doc, captionBlocks: [] },
        created,
      );
      if (result.ok) history.dispatch(result.command);
      return;
    }

    if (first === null) return;
    if (first.text === active.prev) return;
    const result = createSetCaptionBlockTextCommand(doc, {
      blockId: first.id,
      prev: active.prev,
      next: first.text,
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

    beginEdit(kind: EditSessionKind): EditSession {
      // 开始新会话语义上提交/丢弃旧会话；字幕会话额外重置预建块追踪。
      commitActiveEdit();
      provisionalCaptionBlockId = null;
      const prev =
        kind === 'setProjectName'
          ? history.getState().name
          : (history.getState().captionBlocks[0]?.text ?? '');
      activeEdit = { kind, prev, provisional: false };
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
      writeProvisional(active.kind, next);
      // 清空预建块文本后立即恢复为空态：移除预建块（commit 前的 Esc 等价语义）。
      if (
        active.kind === 'setCaptionText' &&
        provisionalCaptionBlockId !== null &&
        next.trim() === ''
      ) {
        const createdId = provisionalCaptionBlockId;
        provisionalCaptionBlockId = null;
        const doc = history.getState();
        history.replaceDocument({
          ...doc,
          captionBlocks: doc.captionBlocks.filter((b) => b.id !== createdId),
        });
      }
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
      if (
        active.kind === 'setCaptionText' &&
        provisionalCaptionBlockId !== null
      ) {
        // 预建块取消：静默整块移除（Esc 不留痕）。
        const createdId = provisionalCaptionBlockId;
        provisionalCaptionBlockId = null;
        const doc = history.getState();
        history.replaceDocument({
          ...doc,
          captionBlocks: doc.captionBlocks.filter((b) => b.id !== createdId),
        });
        return;
      }
      provisionalCaptionBlockId = null;
      writeProvisional(active.kind, active.prev);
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
