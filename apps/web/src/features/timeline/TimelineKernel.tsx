/**
 * TimelineKernel —— 时间轴对 @hrvs/core 内核的工厂/组合适配（DEV2-01/DEV2-02）。
 *
 * DEV5-04 组合根创建 kernel 后只需：
 * ```tsx
 * const labels = createTimelineLabels({ musicTracks: MUSIC_TRACKS, fxStyles: FX_STYLES });
 * <TimelineKernel
 *   kernel={kernel}
 *   labels={labels}
 *   playback={playbackController}
 *   createClipId={idGenerator.next.bind(idGenerator)}
 *   onRequestImport={...}
 *   onOpenTab={...}
 * />
 * ```
 * 本组件不被 bootstrap 直接修改引用；所有内核订阅收敛在本文件，
 * TimelineView/各层保持可脱离内核渲染的纯投影。
 *
 * DEV2-02 命令接线（按钮/拖拽/刻度尺的唯一 dispatch 收口）：
 * - 分割：全局播放头 → 源域毫秒（区间外走中点回退），预分配 left/right id，
 *   一条 createSplitClipCommand，selectionAfter=leftId（选中左段）；
 * - 删除/前移/后移/落点排序：对应 core 工厂，工厂 ok:false（no-op/越界）
 *   一律不 dispatch，故 no-op 不入 undo 栈；
 * - seek：clipAtTime 左闭右开定位并同步选中，再走同一 PlaybackState 缝；
 * - 高频播放头由 KernelPlayhead 独立订阅，播放 tick 不重渲染片段层（F-1）。
 */
import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import type { JSX } from 'react';

import {
  createDeleteClipsCommand,
  createMoveBlockCommand,
  createReorderClipsCommand,
  createResizeBlockCommand,
  createSetAudioBlockMutedCommand,
  createSetBlockVolumeCommand,
  createSplitClipCommand,
  createTrimClipCommand,
} from '@hrvs/core';
import type {
  BlockId,
  BlockTrackKind,
  ClipId,
  EditorKernel,
  KernelInstance,
  MediaId,
  MediaRef,
  ProbeState,
  Project,
  SessionState,
} from '@hrvs/core';

import { TimelineView } from './Timeline';
import type { TimelineCommandSeams, TimelineOpenTab } from './Timeline';
import { useBlockSelectionStore } from './BlockSelectionContext';
import type { BlockSelection } from './blockSelection';
import type { BlockMoveRequest, BlockResizeRequest } from './BlockLayer';
import type { TimelineLabelDictionary } from './labels';
import type { TimelinePlaybackSeam } from './playbackSeam';
import {
  blockSelectionExists,
  deleteBlockSelection,
  seekTimeline,
} from './timelineActions';
import type { DeleteBlockResult } from './timelineActions';
import {
  defaultCreateTimelineClipId,
  resolveSplitRequestedSourceMs,
} from './timelineCommands';

/** 会话态细粒度 selector 订阅（F-1：selector 返回原始值，Object.is equals）。 */
export function useKernelSessionSelector<T>(
  kernel: EditorKernel,
  selector: (session: SessionState) => T,
): T {
  return useSyncExternalStore(
    (listener) => kernel.subscribeSession(listener),
    () => selector(kernel.getSession()),
  );
}

/** 文档态细粒度 selector 订阅；文档引用在无变更时由内核保证稳定。 */
export function useKernelDocumentSelector<T>(
  kernel: EditorKernel,
  selector: (doc: Project) => T,
): T {
  return useSyncExternalStore(
    (listener) => kernel.subscribeDocument(listener),
    () => selector(kernel.getDocument()),
  );
}

export interface TimelineKernelProps extends TimelineCommandSeams {
  /** 工厂态需要 media 诊断通道（KernelInstance 比 EditorKernel 多只读面）。 */
  readonly kernel: KernelInstance;
  /** DEV5-04 以 @hrvs/constants 两表经 createTimelineLabels 构造后注入。 */
  readonly labels?: TimelineLabelDictionary | undefined;
  readonly onRequestImport?: (() => void) | undefined;
  readonly onOpenTab?: ((tab: TimelineOpenTab) => void) | undefined;
  /**
   * DEV2-02：时间轴 seek → DEV3-01 同一 PlaybackState 的结构缝；
   * 缺省时回退 kernel.setPlayhead（无播放器的独立挂载/组件测试）。
   */
  readonly playback?: TimelinePlaybackSeam | null | undefined;
  /** 分割命令的两个新 clip id 生成器；缺省用组件内合法 uuid 兜底。 */
  readonly createClipId?: (() => ClipId) | undefined;
  /** FR-08-6①系统文件拖入（DEV4 导入链/DEV5-04 装配）。 */
  readonly onDropFiles?: ((files: readonly File[]) => void) | undefined;
  /** FR-08-6③素材卡拖入追加（materialId）。 */
  readonly onDropMaterial?: ((materialId: string) => void) | undefined;
  /**
   * TL-11/P1-missing：启动恢复缺失的 mediaId 集合（shell 从
   * BootRestore.missingMediaIds 注入，重导成功后由 shell 移除）。
   */
  readonly missingMediaIds?: ReadonlySet<MediaId> | undefined;
  /**
   * M1.5-A2 B6.4：块删除提交后的副作用口（shell 接 Toast）。
   * linked 音频块删除走 restoreClipAudio composite，result.restoredLinkedAudio
   * 为 true 时 shell 提示「已恢复原视频声音」；组件自身不依赖 ToastProvider。
   */
  readonly onAfterDeleteBlock?:
    ((result: DeleteBlockResult) => void) | undefined;
  /**
   * TL-19 附加副作用：工具条「✂ 分割」在 dispatch 前调用一次（DEV5-04 用它
   * 先切到 `cut` 视频剪辑面板，Q1-03 TL-19/TSR5 §1-5）；不替代命令本身。
   */
  readonly onBeforeSplit?: (() => void) | undefined;
}

export function TimelineKernel({
  kernel,
  labels,
  onRequestImport,
  onOpenTab,
  onSplit,
  onDelete,
  onMovePrev,
  onMoveNext,
  playback,
  createClipId,
  onDropFiles,
  onDropMaterial,
  onBeforeSplit,
  missingMediaIds,
  onAfterDeleteBlock,
}: TimelineKernelProps): JSX.Element {
  const doc = useSyncExternalStore(
    (listener) => kernel.subscribeDocument(listener),
    () => kernel.getDocument(),
  );
  // M1.5-A1：块选中是 app 层会话态（时间轴块层/面板/overlay 共享）。
  const blockSelectionStore = useBlockSelectionStore();
  const selectedBlock = useSyncExternalStore(
    (listener) => blockSelectionStore.subscribe(listener),
    () => blockSelectionStore.getSelection(),
  );
  const zoom = useKernelSessionSelector(kernel, (session) => session.zoom);
  const selectedClipId = useKernelSessionSelector(
    kernel,
    (session) => session.selectedClipId,
  );
  const canUndo = useSyncExternalStore(
    (listener) => kernel.subscribeDocument(listener),
    () => kernel.canUndo(),
  );
  const canRedo = useSyncExternalStore(
    (listener) => kernel.subscribeDocument(listener),
    () => kernel.canRedo(),
  );

  // 探测描述符走内核独立 media 订阅通道（DEV4 探测回写），版本计数触发重算。
  const [mediaVersion, setMediaVersion] = useState(0);
  useEffect(() => {
    const unsubscribe = kernel.subscribeMedia(() => {
      setMediaVersion((version) => version + 1);
    });
    return unsubscribe;
  }, [kernel]);

  const probeStateByClip = useMemo(() => {
    const map = new Map<ClipId, ProbeState>();
    for (const clip of doc.clips) {
      if (clip.mediaId === null) {
        continue;
      }
      const descriptor = kernel.getMediaDescriptor(clip.mediaId);
      if (descriptor !== null) {
        map.set(clip.id, descriptor.probeState);
      }
    }
    return map;
    // mediaVersion 是描述符更新的显式重算信号；doc/kernel 变化同样重算。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doc, kernel, mediaVersion]);

  // ── DEV2-02 命令收口（每次调用现取内核最新快照，避免闭包过期）──────────

  const handleSplit = (): void => {
    onBeforeSplit?.();
    const currentDoc = kernel.getDocument();
    const clipId = kernel.getSession().selectedClipId;
    if (clipId === null) {
      return;
    }
    const requestedSourceMs = resolveSplitRequestedSourceMs(
      currentDoc,
      clipId,
      kernel.getSession().playheadMs,
    );
    const allocateId = createClipId ?? defaultCreateTimelineClipId;
    const leftId = allocateId();
    const rightId = allocateId();
    const result = createSplitClipCommand(
      currentDoc,
      clipId,
      requestedSourceMs,
      leftId,
      rightId,
    );
    // 片段过短/id 冲突等：工厂 ok:false，不 dispatch、不入栈（FR-08-8）。
    if (!result.ok) {
      return;
    }
    // 命令 selectionAfter=leftId：历史引擎原子把选中切到左段（分割后选中 leftId）。
    kernel.dispatch(result.command);
  };

  const handleDelete = (): void => {
    const clipId = kernel.getSession().selectedClipId;
    if (clipId === null) {
      return;
    }
    const result = createDeleteClipsCommand(kernel.getDocument(), [clipId]);
    if (result.ok) {
      kernel.dispatch(result.command);
    }
  };

  const handleMove = (direction: -1 | 1): void => {
    const currentDoc = kernel.getDocument();
    const clipId = kernel.getSession().selectedClipId;
    if (clipId === null) {
      return;
    }
    const index = currentDoc.clips.findIndex((clip) => clip.id === clipId);
    const targetIndex = index + direction;
    const result = createReorderClipsCommand(currentDoc, clipId, targetIndex);
    // 首/尾越界 → reorderClips-index-out-of-bounds；no-op → reorderClips-no-op：
    // 工具条禁用态已投影，这里再挡一层且绝不产生空历史条目。
    if (result.ok) {
      kernel.dispatch(result.command);
    }
  };

  const handleReorder = (clipId: ClipId, toIndex: number): void => {
    const result = createReorderClipsCommand(
      kernel.getDocument(),
      clipId,
      toIndex,
    );
    // 拖到自身（from===to）等 no-op：ok:false，不派发（no-op 不入栈红线）。
    if (result.ok) {
      kernel.dispatch(result.command);
    }
  };

  // 块被删除/undo 消失后，清空悬空的块选中态（纯会话态清理，不派命令）。
  useEffect(() => {
    const selection = blockSelectionStore.getSelection();
    if (selection === null) return;
    if (!blockSelectionExists(kernel, selection)) {
      blockSelectionStore.select(null);
    }
  }, [doc, kernel, blockSelectionStore]);

  // ── M1.5-A1 块命令收口（工厂 ok:false 一律不 dispatch）───────────────

  const muteGestureSeq = useMemo(() => ({ n: 0 }), []);

  const handleSelectBlock = (selection: BlockSelection): void => {
    blockSelectionStore.select(selection);
  };

  /**
   * 片段层选中（clip 点击）：显式清空块选中上下文，使 Inspector 从音频块
   * 上下文切回片段表单（M1.5-A2 TC-M15-032）。块点击的 onSeek 也会同步
   * selectedClipId，但走 handleSelectBlock，不经本口，故不会误清块选中。
   */
  const handleSelectClip = (clipId: ClipId): void => {
    blockSelectionStore.select(null);
    kernel.setSelectedClip(clipId);
  };

  const handleMoveBlock = (request: BlockMoveRequest): void => {
    const result = createMoveBlockCommand(kernel.getDocument(), request);
    if (result.ok) kernel.dispatch(result.command);
  };

  const handleResizeBlock = (request: BlockResizeRequest): void => {
    const result = createResizeBlockCommand(kernel.getDocument(), {
      kind: request.kind,
      blockId: request.blockId,
      edge: request.edge,
      desiredEdgeMs: request.desiredEdgeMs,
      gestureId: request.gestureId,
    });
    if (result.ok) kernel.dispatch(result.command);
  };

  const handleDeleteBlock = (kind: BlockTrackKind, blockId: BlockId): void => {
    // 与全局 Delete 快捷键（features/shell）共用同一条收口（timelineActions）。
    const result = deleteBlockSelection(kernel, { kind, id: blockId });
    if (
      blockSelectionStore.getSelection()?.kind === kind &&
      blockSelectionStore.getSelection()?.id === blockId
    ) {
      blockSelectionStore.select(null);
    }
    if (result.dispatched) onAfterDeleteBlock?.(result);
  };

  const handleToggleBlockMute = (
    kind: BlockTrackKind,
    blockId: BlockId,
    restoredVolume?: number,
  ): void => {
    const current = kernel.getDocument();
    if (kind === 'audio') {
      const block = current.audioBlocks.find((item) => item.id === blockId);
      if (block === undefined) return;
      const result = createSetAudioBlockMutedCommand(current, {
        blockId,
        prev: block.muted,
        next: !block.muted,
      });
      if (result.ok) kernel.dispatch(result.command);
      return;
    }
    if (kind !== 'music') return;
    const block = current.musicBlocks.find((item) => item.id === blockId);
    if (block === undefined) return;
    muteGestureSeq.n += 1;
    const result = createSetBlockVolumeCommand(current, {
      kind: 'music',
      blockId,
      prev: block.volume,
      next: block.volume === 0 ? (restoredVolume ?? 35) : 0,
      gestureId: `blk-mute-${blockId}-${String(muteGestureSeq.n)}`,
    });
    if (result.ok) kernel.dispatch(result.command);
  };

  const handleGetClipAsset = (clipId: ClipId): MediaRef | null => {
    const clip = kernel.getDocument().clips.find((item) => item.id === clipId);
    if (clip === undefined || clip.mediaId === null) return null;
    return kernel.getMediaDescriptor(clip.mediaId);
  };

  const handleTrimClip = (
    clipId: ClipId,
    sourceStartMs: number,
    sourceEndMs: number,
  ): void => {
    const current = kernel.getDocument();
    const clip = current.clips.find((item) => item.id === clipId);
    if (clip === undefined) return;
    const asset =
      clip.mediaId !== null ? kernel.getMediaDescriptor(clip.mediaId) : null;
    const result = createTrimClipCommand(
      current,
      {
        clipId,
        prev: clip.trim,
        next: { sourceStartMs, sourceEndMs },
      },
      asset,
    );
    if (result.ok) kernel.dispatch(result.command);
  };

  const handleSeek = (globalMs: number): void => {
    // 刻度尺点击/双击/方向键/块选中 seek 与壳层快捷键共用同一收口。
    seekTimeline(kernel, playback, globalMs);
  };

  // B7-6：双击刻度尺=seek 并开始播放（单击仍只 seek）。
  const handlePlayFrom = (globalMs: number): void => {
    seekTimeline(kernel, playback, globalMs);
    playback?.requestPlay?.();
  };

  // B7-6：双击视频片段=选中+seek 到全局起点+播放。
  const handleActivateClip = (clipId: ClipId, globalMs: number): void => {
    if (kernel.getSession().selectedClipId !== clipId) {
      kernel.setSelectedClip(clipId);
    }
    seekTimeline(kernel, playback, globalMs);
    playback?.requestPlay?.();
  };

  // B7-6：双击配乐/音频块=选中+seek 到块起点+播放
  // （字幕块双击沿用 A1「打开字幕面板并聚焦输入」，不播放）。
  const handleActivateBlock = (
    selection: BlockSelection,
    globalMs: number,
  ): void => {
    blockSelectionStore.select(selection);
    seekTimeline(kernel, playback, globalMs);
    playback?.requestPlay?.();
  };

  return (
    <TimelineView
      kernel={kernel}
      doc={doc}
      zoom={zoom}
      selectedClipId={selectedClipId}
      labels={labels}
      probeStates={probeStateByClip}
      missingMediaIds={missingMediaIds}
      canUndo={canUndo}
      canRedo={canRedo}
      onZoomChange={(nextZoom) => kernel.setZoom(nextZoom)}
      onUndo={() => kernel.undo()}
      onRedo={() => kernel.redo()}
      onSelectClip={handleSelectClip}
      onRequestImport={onRequestImport}
      onOpenTab={onOpenTab}
      onSplit={onSplit ?? handleSplit}
      onDelete={onDelete ?? handleDelete}
      onMovePrev={onMovePrev ?? (() => handleMove(-1))}
      onMoveNext={onMoveNext ?? (() => handleMove(1))}
      onSeek={handleSeek}
      onPlayFrom={handlePlayFrom}
      onActivateClip={handleActivateClip}
      onActivateBlock={handleActivateBlock}
      onReorder={handleReorder}
      onDropFiles={onDropFiles}
      onDropMaterial={onDropMaterial}
      selectedBlock={selectedBlock}
      getPlayheadMs={() => kernel.getSession().playheadMs}
      onSelectBlock={handleSelectBlock}
      onSeekBlock={handleSeek}
      onMoveBlock={handleMoveBlock}
      onResizeBlock={handleResizeBlock}
      onDeleteBlock={handleDeleteBlock}
      onToggleBlockMute={handleToggleBlockMute}
      mediaName={(mediaId) => kernel.getMediaDescriptor(mediaId)?.name ?? null}
      onTrimClip={handleTrimClip}
      getClipAsset={handleGetClipAsset}
      onCaptionActivate={() => onOpenTab?.('caption')}
    />
  );
}
