/**
 * TimelineKernel —— 时间轴对 @hrvs/core 内核的工厂/组合适配（DEV2-01）。
 *
 * DEV5-04 组合根创建 kernel 后只需：
 * ```tsx
 * const labels = createTimelineLabels({ musicTracks: MUSIC_TRACKS, fxStyles: FX_STYLES });
 * <TimelineKernel kernel={kernel} labels={labels} onRequestImport={...} onOpenTab={...} />
 * ```
 * 本组件不被 bootstrap 直接修改引用；所有内核订阅收敛在本文件，
 * TimelineView/各层保持可脱离内核渲染的纯投影。
 *
 * 高频隔离（ADR-0004 §2.5 / G1 挂账 F-1）：
 * - doc 引用订阅驱动片段/轨道；zoom、selectedClipId 各自原始值 selector 订阅；
 * - playheadMs 由 KernelPlayhead 内部独立订阅，60fps 更新不重渲染片段层；
 * - 原始值快照经 useSyncExternalStore 的 Object.is 比较，无变更同引用不重渲。
 */
import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import type { JSX } from 'react';

import type {
  ClipId,
  EditorKernel,
  KernelInstance,
  ProbeState,
  Project,
  SessionState,
} from '@hrvs/core';

import { TimelineView } from './Timeline';
import type { TimelineCommandSeams, TimelineOpenTab } from './Timeline';
import type { TimelineLabelDictionary } from './labels';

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

  return (
    <TimelineView
      kernel={kernel}
      doc={doc}
      zoom={zoom}
      selectedClipId={selectedClipId}
      labels={labels}
      probeStates={probeStateByClip}
      canUndo={canUndo}
      canRedo={canRedo}
      onZoomChange={(nextZoom) => kernel.setZoom(nextZoom)}
      onUndo={() => kernel.undo()}
      onRedo={() => kernel.redo()}
      onSelectClip={(clipId) => kernel.setSelectedClip(clipId)}
      onRequestImport={onRequestImport}
      onOpenTab={onOpenTab}
      onSplit={onSplit}
      onDelete={onDelete}
      onMovePrev={onMovePrev}
      onMoveNext={onMoveNext}
    />
  );
}
