/**
 * 素材库内核订阅适配（DEV4-02；对标 features/timeline/TimelineKernel.tsx）。
 *
 * - 素材池是由文档态 clips 的 mediaId 引用**派生去重**的状态（FR-04-3），
 *   不维护第二份数组：同 mediaId 的多个片段只产一张卡（TC-IMP-003/012）；
 * - 探测四态/时长读内核媒体描述符（subscribeMedia 版本计数触发重算）；
 * - 选中态由会话态 selectedClipId → 其 mediaId 派生（卡片 data-selected）；
 * - ObjectURL 读注入注册表的 getUrl（注册表本身非 React 源，导入/retain 均
 *   与文档/描述符变更同批次，重渲染时取到新 URL）。
 */
import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';

import type { KernelInstance, MediaId, ProbeState } from '@hrvs/core';

import {
  createLibraryImportController,
  type LibraryImportController,
  type LibraryServices,
  type LibraryUrlRegistry,
} from './libraryController';
import { libraryTitleForTab } from './libraryMedia';

export type LibraryAssetState = 'present' | 'missing';

export interface LibraryCardItem {
  readonly mediaId: MediaId;
  readonly name: string;
  readonly probeState: ProbeState;
  /** ready 为正整数毫秒；其余三态恒 null（LIB-10 不渲染伪造时长）。 */
  readonly durationMs: number | null;
  /** 注册表托管的缩略图 ObjectURL；无活跃租约时 undefined（渲染容器占位）。 */
  readonly thumbUrl: string | undefined;
  readonly assetState: LibraryAssetState;
  /** 会话选中片段是否同源（Q1-03 §1.4 data-selected）。 */
  readonly selected: boolean;
  /** 引用该 mediaId 的片段数（TC-IMP-003：连续 + 后仍只有 1 张卡）。 */
  readonly clipCount: number;
}

export interface LibraryModel {
  readonly activeTab: string;
  readonly title: string;
  readonly cards: readonly LibraryCardItem[];
  readonly selectedMediaId: MediaId | null;
}

export interface UseLibraryModelOptions {
  /** 受控 Tab（DEV5-04 接 shell activeTab）；缺省读内核会话 activeTab。 */
  readonly activeTab?: string | null | undefined;
  /** DEV4-03 恢复缺失资产集合（LIB-16 data-asset-state="missing"）。 */
  readonly missingMediaIds?: ReadonlySet<MediaId> | undefined;
}

interface MutableCard {
  mediaId: MediaId;
  name: string;
  probeState: ProbeState;
  durationMs: number | null;
  thumbUrl: string | undefined;
  assetState: LibraryAssetState;
  selected: boolean;
  clipCount: number;
}

export function useLibraryModel(
  kernel: KernelInstance,
  urls: LibraryUrlRegistry,
  options: UseLibraryModelOptions = {},
): LibraryModel {
  const { activeTab: activeTabProp, missingMediaIds } = options;

  const doc = useSyncExternalStore(
    (listener) => kernel.subscribeDocument(listener),
    () => kernel.getDocument(),
  );
  const session = useSyncExternalStore(
    (listener) => kernel.subscribeSession(listener),
    () => kernel.getSession(),
  );

  // 描述符走内核独立 media 订阅通道（与 TimelineKernel 同模式）。
  const [mediaVersion, setMediaVersion] = useState(0);
  useEffect(() => {
    const unsubscribe = kernel.subscribeMedia(() => {
      setMediaVersion((version) => version + 1);
    });
    return unsubscribe;
  }, [kernel]);

  const activeTab = activeTabProp ?? session.activeTab ?? 'materials';
  const selectedClip =
    doc.clips.find((clip) => clip.id === session.selectedClipId) ?? null;
  const selectedMediaId = selectedClip?.mediaId ?? null;

  const cards = useMemo<readonly LibraryCardItem[]>(() => {
    const byMedia = new Map<MediaId, MutableCard>();
    // 首次出现顺序 = 素材入池顺序（稳定 key=mediaId，Q1-03 §1.5）。
    for (const clip of doc.clips) {
      if (clip.mediaId === null) {
        continue;
      }
      const mediaId = clip.mediaId;
      const existing = byMedia.get(mediaId);
      if (existing) {
        existing.clipCount += 1;
        if (mediaId === selectedMediaId) {
          existing.selected = true;
        }
        continue;
      }
      const descriptor = kernel.getMediaDescriptor(mediaId);
      byMedia.set(mediaId, {
        mediaId,
        name: descriptor?.name ?? clip.name,
        probeState: descriptor?.probeState ?? 'pending',
        durationMs: descriptor?.durationMs ?? null,
        thumbUrl: urls.getUrl(mediaId),
        assetState: missingMediaIds?.has(mediaId) ? 'missing' : 'present',
        selected: mediaId === selectedMediaId,
        clipCount: 1,
      });
    }
    return [...byMedia.values()];
    // mediaVersion 是描述符更新的显式重算信号。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doc, kernel, mediaVersion, selectedMediaId, urls, missingMediaIds]);

  return {
    activeTab,
    title: libraryTitleForTab(activeTab),
    cards,
    selectedMediaId,
  };
}

/**
 * 构造并托管导入控制器生命周期（面板自建场景）；DEV5-04 若需让 shell 隐藏
 * input/视频轨与面板共享同一实例，可改用 createLibraryImportController
 * 自行创建并经 controller prop 注入（此时销毁责任在组合根）。
 */
export function useLibraryImportController(
  kernel: KernelInstance,
  services: LibraryServices,
): LibraryImportController {
  const controller = useMemo(
    () => createLibraryImportController({ kernel, services }),
    [kernel, services],
  );
  useEffect(() => () => controller.dispose(), [controller]);
  return controller;
}
