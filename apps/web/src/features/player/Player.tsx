/**
 * Player —— features/player 对外主组件（DEV3-01；FR-05/FR-09；Q1-03 §2.6）。
 *
 * 纯受控组合：文档态/选中/比例与全部外部副作用由 props 注入，DEV5-04 组合根
 * 用 useKernelDocument/useKernelSession + EditorKernel 接线（见 PR 描述片段）；
 * 组件测试可直接传 Project/useState 而不挂 bootstrap。
 *
 * 播放真相在 PlaybackController 内的 core FSM（R-P1-001/F-1）；本组件只做
 * 事件分派与叶子订阅。video 元素由控制器经注入工厂创建（生产适配
 * @hrvs/media DomVideoElementFactory），本文件不创建 video、不碰 ObjectURL。
 */
import { useCallback, useMemo, useRef } from 'react';
import type { JSX, ReactNode } from 'react';

import type { ClipId, Project, RatioId } from '@hrvs/core';

import { useToast } from '../../components/ui/Toast';
import { PlayerStage } from './PlayerStage';
import { PlayerTransport } from './PlayerTransport';
import { selectPlayerNavBounds } from './PlaybackController';
import type { PlaybackController } from './PlaybackController';
import type {
  PlaybackKernelSink,
  PlaybackVideoFactory,
  PlayerSourceResolver,
  RafDriver,
} from './playerSeams';
import { useFullscreen } from './useFullscreen';
import { usePlayerPlayback } from './usePlayerPlayback';
import styles from './Player.module.css';

/** FR-05-5 冻结文案（FB-03）：无 src 的 AI 示例片段点击播放。 */
export const AI_CLIP_UNAVAILABLE_TOAST = '示例片段无实际视频，无法播放。';

export interface PlayerProps {
  readonly doc: Project;
  readonly selectedClipId?: ClipId | null | undefined;
  readonly ratio: RatioId;
  readonly onRatioChange: (ratio: RatioId) => void;
  readonly onRequestImport: () => void;
  readonly videoFactory: PlaybackVideoFactory;
  readonly resolveSource: PlayerSourceResolver['resolveSource'];
  /** 上一段/下一段回流内核选中（DEV5-04 传 kernel.setSelectedClip）；缺省直驱 FSM。 */
  readonly onSelectClip?: ((clipId: ClipId) => void) | undefined;
  /** FSM 派生 playing/playhead 镜像到 kernel 会话态；DEV5-04 传 kernel。 */
  readonly kernelSink?: PlaybackKernelSink | null | undefined;
  readonly raf?: RafDriver | undefined;
  readonly className?: string | undefined;
  /** 花字叠加层（features/overlay 唯一正式件；由 PlayerKernelHost 注入）。 */
  readonly overlay?: ReactNode | undefined;
  /**
   * TC-PLY-002：组合根共享的唯一 PlaybackController（与时间轴 playback 缝同一
   * 实例）；缺省时 Player 经 usePlayerPlayback 自建（组件测试独立挂载）。
   */
  readonly controller?: PlaybackController | null | undefined;
}

export function Player({
  doc,
  selectedClipId = null,
  ratio,
  onRatioChange,
  onRequestImport,
  videoFactory,
  resolveSource,
  onSelectClip,
  kernelSink = null,
  raf,
  className,
  overlay,
  controller: controllerProp = null,
}: PlayerProps): JSX.Element {
  const toast = useToast();
  const stageRef = useRef<HTMLDivElement | null>(null);
  const { isFullscreen, toggleFullscreen } = useFullscreen(stageRef);

  const handleUnavailable = useCallback((): void => {
    toast.warning(AI_CLIP_UNAVAILABLE_TOAST);
  }, [toast]);

  const { controller, hostRef } = usePlayerPlayback({
    doc,
    selectedClipId,
    videoFactory,
    resolveSource,
    kernelSink,
    raf,
    onUnavailableClip: handleUnavailable,
    controller: controllerProp,
  });

  const clip = useMemo(
    () => doc.clips.find((item) => item.id === selectedClipId) ?? null,
    [doc, selectedClipId],
  );
  const bounds = selectPlayerNavBounds(doc, selectedClipId);

  const handlePrev = useCallback((): void => {
    if (bounds.prevClipId === null) return;
    if (onSelectClip) onSelectClip(bounds.prevClipId);
    else controller.selectClip(bounds.prevClipId);
  }, [bounds.prevClipId, controller, onSelectClip]);

  const handleNext = useCallback((): void => {
    if (bounds.nextClipId === null) return;
    if (onSelectClip) onSelectClip(bounds.nextClipId);
    else controller.selectClip(bounds.nextClipId);
  }, [bounds.nextClipId, controller, onSelectClip]);

  const handleStageClick = useCallback((): void => {
    controller.toggle();
  }, [controller]);

  return (
    <section
      className={className ? `${styles.player} ${className}` : styles.player}
      data-testid="studio-player"
    >
      <PlayerStage
        controller={controller}
        clip={clip}
        hasClips={doc.clips.length > 0}
        ratio={ratio}
        isFullscreen={isFullscreen}
        stageRef={stageRef}
        hostRef={hostRef}
        onStageClick={handleStageClick}
        onRequestImport={onRequestImport}
        overlay={overlay}
      />
      <PlayerTransport
        controller={controller}
        totalMs={doc.clips.reduce(
          (sum, item) => sum + item.trim.sourceEndMs - item.trim.sourceStartMs,
          0,
        )}
        canPrev={bounds.canPrev}
        canNext={bounds.canNext}
        canPlay={doc.clips.length > 0}
        ratio={ratio}
        onRatioChange={onRatioChange}
        onPrev={handlePrev}
        onNext={handleNext}
        onTogglePlay={handleStageClick}
        onToggleFullscreen={toggleFullscreen}
      />
    </section>
  );
}
