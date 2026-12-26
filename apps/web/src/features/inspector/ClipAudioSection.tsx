/**
 * ClipAudioSection —— 片段「原声音量」区 + 分离音频入口（M1.5-A2；PRD §B4.1/§B6）。
 *
 * - 滑杆 0–100（一条 setClipVolume，手势 coalesce `clipvol:<gestureId>`）+
 *   数值 + 静音勾选（一条 setClipMuted）；AI 占位片段整区灰显禁用（无音轨概念）。
 * - 「分离音频」按钮可用态矩阵：AI/missing/failed 禁用+title 原因、pending 置忙、
 *   ready/unknown-duration 可用；已存在 linked 块时禁用并显示「已分离（见音频轨）」，
 *   同时渲染 `studio-clip-detached-badge` 标记（片段块上另有同名角标）。
 * - 写路径唯一：core 命令工厂 → kernel.dispatch；工厂 ok:false 不写文档/历史。
 */
import { useMemo, useRef } from 'react';
import type { ChangeEvent, JSX } from 'react';

import {
  createSeparateAudioCommand,
  createSetClipMutedCommand,
  createSetClipVolumeCommand,
  findLinkedAudioBlock,
} from '@hrvs/core';
import type { BlockId, Clip, KernelInstance, MediaId } from '@hrvs/core';

import { Button, Slider, useToast } from '../../components/ui';
import { useKernelDocument } from '../../bootstrap/kernelBinding';
import { createAppUuid } from '../../lib/ids';
import { useMediaDescriptor } from './useMediaDescriptor';
import styles from './ClipInspector.module.css';

export interface ClipAudioSectionProps {
  readonly kernel: KernelInstance;
  readonly clip: Clip;
  /** TL-11 启动恢复缺失的 mediaId 集合（与 TimelineKernel 同一壳状态）。 */
  readonly missingMediaIds?: ReadonlySet<MediaId> | undefined;
}

type DetachState =
  | { readonly kind: 'enabled' }
  | { readonly kind: 'ai' }
  | { readonly kind: 'missing' }
  | { readonly kind: 'failed' }
  | { readonly kind: 'pending' }
  | { readonly kind: 'detached' };

const DETACH_TITLE: Record<
  Exclude<DetachState, { kind: 'enabled' }>['kind'],
  string
> = {
  ai: 'AI 示例片段无音频',
  missing: '素材缺失，不能分离',
  failed: '素材无法解码，不能分离',
  pending: '素材解析中，请稍候',
  detached: '已分离（见音频轨）',
};

export function ClipAudioSection({
  kernel,
  clip,
  missingMediaIds,
}: ClipAudioSectionProps): JSX.Element {
  const toast = useToast();
  const doc = useKernelDocument(kernel);
  const media = useMediaDescriptor(kernel, clip.mediaId);

  const linkedBlock = useMemo(
    () => findLinkedAudioBlock(doc, clip.id),
    [doc, clip.id],
  );

  const isAi = clip.kind === 'ai-placeholder' || clip.mediaId === null;
  const audioDisabled = isAi;

  const detachState: DetachState = useMemo(() => {
    if (linkedBlock !== null) return { kind: 'detached' };
    if (isAi) return { kind: 'ai' };
    if (
      (clip.mediaId !== null && missingMediaIds?.has(clip.mediaId) === true) ||
      media === null
    ) {
      return { kind: 'missing' };
    }
    if (media.probeState === 'failed') return { kind: 'failed' };
    if (media.probeState === 'pending') return { kind: 'pending' };
    // ready | unknown-duration：无音轨素材也不拦截（操作成功、块播放静音）。
    return { kind: 'enabled' };
  }, [linkedBlock, isAi, clip.mediaId, missingMediaIds, media]);

  // ── 音量滑杆手势合并（与 AudioPanel 同模式：pointerdown 武装一条手势）──
  const gestureRef = useRef<{ id: string; start: number } | null>(null);
  const gestureSeq = useRef(0);

  const beginVolumeGesture = (): void => {
    gestureSeq.current += 1;
    gestureRef.current = {
      id: `clipvol-drag-${String(gestureSeq.current)}`,
      start: clip.clipVolume,
    };
  };
  const endVolumeGesture = (): void => {
    gestureRef.current = null;
  };

  const dispatchVolume = (
    next: number,
    prev: number,
    gestureId: string,
  ): void => {
    const result = createSetClipVolumeCommand(kernel.getDocument(), {
      clipId: clip.id,
      prev,
      next,
      gestureId,
    });
    if (result.ok) kernel.dispatch(result.command);
  };

  const handleVolumeChange = (value: number): void => {
    const next = Math.round(value);
    const gesture = gestureRef.current;
    if (gesture !== null) {
      dispatchVolume(next, gesture.start, gesture.id);
      return;
    }
    // 键盘 ←/→/Home/End 步进：每次独立 gestureId，逐条可撤销。
    gestureSeq.current += 1;
    dispatchVolume(
      next,
      clip.clipVolume,
      `clipvol-key-${String(gestureSeq.current)}`,
    );
  };

  const handleMutedChange = (event: ChangeEvent<HTMLInputElement>): void => {
    const next = event.target.checked;
    const result = createSetClipMutedCommand(kernel.getDocument(), {
      clipId: clip.id,
      prev: clip.clipMuted,
      next,
    });
    if (result.ok) kernel.dispatch(result.command);
  };

  const handleDetach = (): void => {
    if (detachState.kind !== 'enabled') return;
    const blockId = `blk_${createAppUuid()}` as BlockId;
    const result = createSeparateAudioCommand(kernel.getDocument(), {
      clipId: clip.id,
      blockId,
    });
    if (!result.ok) {
      toast.error('当前片段无法分离音频');
      return;
    }
    // 一条 composite（addAudioBlock + setClipMuted(true)），historyDepth +1。
    kernel.dispatch(result.command);
  };

  const detachDisabled = detachState.kind !== 'enabled';
  const detachTitle =
    detachState.kind === 'enabled' ? undefined : DETACH_TITLE[detachState.kind];
  const detachLabel =
    detachState.kind === 'pending'
      ? '分离中…'
      : detachState.kind === 'detached'
        ? '已分离（见音频轨）'
        : '分离音频';

  const handleSliderPointerUp = (): void => {
    // 仅在确有武装手势时收尾（键盘步进不经过 pointerdown）；未使用指针捕获，
    // 无需 releasePointerCapture。
    if (gestureRef.current !== null) {
      endVolumeGesture();
    }
  };

  return (
    <section
      className={styles.audioSection}
      data-testid="studio-clip-audio-section"
      data-disabled={audioDisabled ? 'true' : 'false'}
      aria-disabled={audioDisabled}
    >
      <div className={styles.sectionTitle}>
        <span>原声音量</span>
        {linkedBlock !== null ? (
          <span
            className={styles.detachedBadge}
            data-testid="studio-clip-detached-badge"
          >
            原音已分离
          </span>
        ) : null}
      </div>

      <span
        className={styles.volumeRow}
        onPointerDown={beginVolumeGesture}
        onPointerUp={handleSliderPointerUp}
        onPointerCancel={endVolumeGesture}
      >
        <Slider
          value={clip.clipVolume}
          label="原声音量"
          min={0}
          max={100}
          step={1}
          disabled={audioDisabled}
          testId="studio-clip-volume-slider"
          displayValue={`${clip.clipVolume}`}
          onChange={handleVolumeChange}
        />
      </span>

      <label className={styles.muteRow}>
        <input
          type="checkbox"
          data-testid="studio-clip-muted-checkbox"
          checked={clip.clipMuted}
          disabled={audioDisabled}
          onChange={handleMutedChange}
        />
        <span>静音原视频声音</span>
      </label>

      <Button
        type="button"
        variant="secondary"
        block
        data-testid="studio-detach-audio-button"
        disabled={detachDisabled}
        title={detachTitle}
        aria-busy={detachState.kind === 'pending'}
        onClick={handleDetach}
      >
        {detachLabel}
      </Button>

      {isAi ? (
        <p className={styles.audioHint}>
          AI 示例片段无音轨，音量与分离不可用。
        </p>
      ) : null}
    </section>
  );
}
