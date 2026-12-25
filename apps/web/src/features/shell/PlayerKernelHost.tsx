/**
 * PlayerKernelHost —— DEV5-04 组合根对 DEV3-01 Player（#28/#30）的壳装配。
 *
 * 装配约束（G1 红线 msg_9f0d25cd181a / R-P1-001 / PR#23 集成约束）：
 * - 播放真相在 features/player 的 PlaybackController（core FSM 单源）；
 *   本宿主只把 kernel 作为 `kernelSink` 单向镜像口传入（FSM →
 *   setPlaying/setPlayhead 去重派生），**壳/本组件不写 setPlaying/setPlayhead**，
 *   全应用不存在第二条播放态写路径；
 * - 唯一播放 `<video>` 经注入的 PlaybackVideoFactory 创建，生产适配
 *   @hrvs/media DomVideoElementFactory（全包唯一 createElement('video') 收口）；
 * - 播放 URL 只从 ObjectUrlRegistry.getUrl 取（导入时 retain 的租约），
 *   本组件不创建/撤销 ObjectURL（红线 #5）；
 * - doc/ratio/selectedClipId 经内核细粒度 selector 订阅，60fps globalMs
 *   高频态由 Player 内部 usePlayerSelector 叶子订阅，不回流壳层。
 *
 * 字幕叠加层不在本宿主挂 PR#34 的临时 KernelCaptionOverlay：全页唯一的
 * caption overlay 以 PR#41 features/overlay（createCaptionOverlay）为准，
 * 待 #41 合入后由 DEV5-04 在 PlayerStage `.edframe` videoHost 之后挂载。
 */
import { useCallback, useMemo } from 'react';
import type { JSX } from 'react';

import { DomVideoElementFactory } from '@hrvs/media';
import type { ObjectUrlRegistry } from '@hrvs/media';
import type { Clip, ClipId, KernelInstance, RatioId } from '@hrvs/core';

import { Player } from '../player';
import type { PlaybackVideoElement, PlaybackVideoFactory } from '../player';
import {
  useKernelDocumentSelector,
  useKernelSessionSelector,
} from '../timeline';

/** 无状态 video 元素工厂（每次 create 新建元素；工厂自身无可变状态）。 */
const domVideoElements = new DomVideoElementFactory();

export interface PlayerKernelHostProps {
  readonly kernel: KernelInstance;
  readonly urlRegistry: ObjectUrlRegistry;
  /** 空态/舞台导入按钮复用壳的隐藏文件选择器。 */
  readonly onRequestImport: () => void;
}

export function PlayerKernelHost({
  kernel,
  urlRegistry,
  onRequestImport,
}: PlayerKernelHostProps): JSX.Element {
  // doc 引用由内核保证无变更即稳定；selector 原样返回 doc 走 Object.is 快照。
  const doc = useKernelDocumentSelector(kernel, (project) => project);
  const ratio = useKernelSessionSelector(kernel, (session) => session.ratio);
  const selectedClipId = useKernelSessionSelector(
    kernel,
    (session) => session.selectedClipId,
  );

  const videoFactory = useMemo<PlaybackVideoFactory>(
    () => ({
      create: () =>
        domVideoElements.create() as unknown as PlaybackVideoElement,
    }),
    [],
  );

  // 同步投影：video src 来自注册表租约；AI 占位片段（mediaId=null）/
  // 租约缺失（DEV4-03 资产缺失）返回 null，Player 渲染不可播放占位。
  const resolveSource = useCallback(
    (clip: Clip): string | null => {
      if (clip.mediaId === null) {
        return null;
      }
      return urlRegistry.getUrl(clip.mediaId) ?? null;
    },
    [urlRegistry],
  );

  const handleRatioChange = useCallback(
    (next: RatioId): void => {
      kernel.setRatio(next);
    },
    [kernel],
  );

  const handleSelectClip = useCallback(
    (clipId: ClipId): void => {
      kernel.setSelectedClip(clipId);
    },
    [kernel],
  );

  return (
    <Player
      doc={doc}
      selectedClipId={selectedClipId}
      ratio={ratio}
      onRatioChange={handleRatioChange}
      onRequestImport={onRequestImport}
      videoFactory={videoFactory}
      resolveSource={resolveSource}
      onSelectClip={handleSelectClip}
      kernelSink={kernel}
    />
  );
}
