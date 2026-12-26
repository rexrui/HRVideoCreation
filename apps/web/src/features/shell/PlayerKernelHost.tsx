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
 * 花字叠加层（G1 P1 门①）：本宿主是全 App 唯一挂载点——使用 PR#41 正式件
 * `features/overlay` 的 KernelCaptionOverlay（FX_STYLES 注入），经 Player 的
 * overlay 槽渲染进 PlayerStage `.edframe` 内 videoHost 之后；PR#34 的临时
 * panels/caption/CaptionOverlay 已删除，禁止第二处 studio-caption-overlay。
 */
import { useCallback, useEffect, useMemo, useRef } from 'react';
import type { JSX } from 'react';

import { FX_STYLES } from '@hrvs/constants';
import { DomVideoElementFactory } from '@hrvs/media';
import type { ObjectUrlRegistry } from '@hrvs/media';
import type { Clip, ClipId, KernelInstance, RatioId } from '@hrvs/core';

import { useToast } from '../../components/ui/Toast';
import { KernelCaptionOverlay } from '../overlay';
import {
  AI_CLIP_UNAVAILABLE_TOAST,
  PlaybackController,
  Player,
} from '../player';
import type { PlaybackVideoElement, PlaybackVideoFactory } from '../player';
import {
  useKernelDocumentSelector,
  useKernelSessionSelector,
} from '../timeline';

/** 无状态 video 元素工厂（每次 create 新建元素；工厂自身无可变状态）。 */
const domVideoElements = new DomVideoElementFactory();

/**
 * TC-PLY-002：shell 组合根持有全应用唯一 PlaybackController，EditorShell 把
 * 同一实例分别注入 Player（controller）与 TimelineKernel（playback seam）。
 * 此前控制器在 Player/usePlayerPlayback 内部自建，TimelineKernel 缺省 playback
 * 只写 kernel.setPlayhead 镜像，刻度尺 seek 不驱动真实 video.currentTime。
 * FSM 单源、FSM→kernelSink 单向镜像方向不变；本 hook 不写任何播放态。
 */
export function useStudioPlayback(
  kernel: KernelInstance,
  urlRegistry: ObjectUrlRegistry,
): PlaybackController {
  const toast = useToast();
  const toastRef = useRef(toast);
  toastRef.current = toast;
  const controllerRef = useRef<PlaybackController | null>(null);
  if (controllerRef.current === null) {
    const videoFactory: PlaybackVideoFactory = {
      create: () =>
        domVideoElements.create() as unknown as PlaybackVideoElement,
    };
    controllerRef.current = new PlaybackController({
      getDocument: () => kernel.getDocument(),
      videoFactory,
      resolveSource: (clip) =>
        clip.mediaId === null
          ? null
          : (urlRegistry.getUrl(clip.mediaId) ?? null),
      initialClipId: kernel.getSession().selectedClipId,
      kernelSink: kernel,
      onUnavailableClip: () =>
        toastRef.current.warning(AI_CLIP_UNAVAILABLE_TOAST),
      // M1.5 §C.5：连播跨段回声内核选中（时间轴高亮/Inspector/音量随段切换）。
      // usePlayerPlayback 的 selectedClipId 回流防护会跳过 FSM 已是该 id 的
      // selectClip，故回声不会把播放位置重置到片段起点（PR#46 防护延续）。
      onActiveClipChange: (clipId) => kernel.setSelectedClip(clipId),
    });
  }
  // 真实卸载时释放唯一 video/rAF（StrictMode 重挂由 attachHost 幂等重建）。
  useEffect(() => () => controllerRef.current?.dispose(), []);
  return controllerRef.current;
}

export interface PlayerKernelHostProps {
  readonly kernel: KernelInstance;
  readonly urlRegistry: ObjectUrlRegistry;
  /** 空态/舞台导入按钮复用壳的隐藏文件选择器。 */
  readonly onRequestImport: () => void;
  /** TC-PLY-002：组合根共享控制器；由 EditorShell 经 useStudioPlayback 注入。 */
  readonly controller?: PlaybackController | null | undefined;
}

export function PlayerKernelHost({
  kernel,
  urlRegistry,
  onRequestImport,
  controller = null,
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

  // 唯一花字 overlay 元素（空文本时正式件自身返回 null，节点移出 DOM）。
  const captionOverlay = useMemo(
    () => <KernelCaptionOverlay kernel={kernel} fxStyles={FX_STYLES} />,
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
      overlay={captionOverlay}
      controller={controller}
    />
  );
}
