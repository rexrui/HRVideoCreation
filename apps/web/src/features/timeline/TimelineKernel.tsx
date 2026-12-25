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
  clipAtTime,
  createDeleteClipsCommand,
  createReorderClipsCommand,
  createSplitClipCommand,
} from '@hrvs/core';
import type {
  ClipId,
  EditorKernel,
  KernelInstance,
  MediaId,
  ProbeState,
  Project,
  SessionState,
} from '@hrvs/core';

import { TimelineView } from './Timeline';
import type { TimelineCommandSeams, TimelineOpenTab } from './Timeline';
import type { TimelineLabelDictionary } from './labels';
import type { TimelinePlaybackSeam } from './playbackSeam';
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
}: TimelineKernelProps): JSX.Element {
  const doc = useSyncExternalStore(
    (listener) => kernel.subscribeDocument(listener),
    () => kernel.getDocument(),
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

  const handleSeek = (globalMs: number): void => {
    const currentDoc = kernel.getDocument();
    // FR-08-5：空工程点击无效（TimelineView 已按 clips 守卫，这里双保险）。
    if (currentDoc.clips.length === 0) {
      return;
    }
    // clipAtTime 左闭右开；终点/越界由 clampPlayheadMs 与 FSM 末段终点语义处理。
    const locatedClipId = clipAtTime(currentDoc, globalMs);
    if (
      locatedClipId !== null &&
      locatedClipId !== kernel.getSession().selectedClipId
    ) {
      // FR-08-5：跨片段 seek 同步切换选中（工具条分割/Inspector 跟随）。
      kernel.setSelectedClip(locatedClipId);
    }
    if (playback !== undefined && playback !== null) {
      // 同一 PlaybackState 入口（DEV3-01 controller → FSM → kernelSink 镜像）。
      playback.seekGlobal(globalMs);
    } else {
      // 无播放适配层的独立挂载：直接写会话镜像，KernelPlayhead 即时移动。
      kernel.setPlayhead(globalMs);
    }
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
      onSelectClip={(clipId) => kernel.setSelectedClip(clipId)}
      onRequestImport={onRequestImport}
      onOpenTab={onOpenTab}
      onSplit={onSplit ?? handleSplit}
      onDelete={onDelete ?? handleDelete}
      onMovePrev={onMovePrev ?? (() => handleMove(-1))}
      onMoveNext={onMoveNext ?? (() => handleMove(1))}
      onSeek={handleSeek}
      onReorder={handleReorder}
      onDropFiles={onDropFiles}
      onDropMaterial={onDropMaterial}
    />
  );
}
