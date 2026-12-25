/**
 * 片段层（DEV2-01；Q1-03 TL-09/TL-10；ADR-0004 §2.4）。
 *
 * 挂载集合来自 core selectVisibleClips（相交片段 + 两侧 overscan 2 个），
 * 视口外片段不创建 DOM；位置/宽度全部取选择器投影（offsetMs/durationMs ×
 * pxPerMs），组件不私算坐标。稳定 key = clip.id（Q1-03 §1.5，禁止下标）。
 *
 * 本任务只渲染与点击选中（selectedClipId 经内核会话态）；拖拽排序/分割/
 * drop 载荷在 DEV2-02 接入（data-dnd-state/studio-drop-indicator 同批补）。
 */
import { memo } from 'react';
import type { CSSProperties, JSX, MouseEvent } from 'react';

import { pxPerMs, selectVisibleClips } from '@hrvs/core';
import type { Clip, ClipId, ProbeState, Project } from '@hrvs/core';

import { cx } from '../../lib/cx';
import { formatClipDuration } from './timeFormat';
import styles from './Timeline.module.css';

/** TL-10：AI 片段显示 aiPrompt trim 后名称，空串回退「AI生成示例」。 */
export function clipDisplayName(clip: Clip): string {
  if (clip.kind === 'ai-placeholder') {
    const promptName = clip.aiPrompt?.trim();
    return promptName !== undefined && promptName !== ''
      ? promptName
      : 'AI生成示例';
  }
  return clip.name;
}

export interface ClipBlockProps {
  readonly clip: Clip;
  readonly offsetMs: number;
  readonly durationMs: number;
  readonly zoom: number;
  readonly selected: boolean;
  readonly probeState?: ProbeState | undefined;
  readonly onSelect?: ((clipId: ClipId) => void) | undefined;
}

/**
 * 单片段块。memo：探测回写/播放头高频更新只影响对应片段或播放头层，
 * 父层同值 props 时跳过本块 reconcile（ADR-0004 §2.4/§2.5 细粒度渲染）。
 */
export const ClipBlock = memo(function ClipBlock({
  clip,
  offsetMs,
  durationMs,
  zoom,
  selected,
  probeState,
  onSelect,
}: ClipBlockProps): JSX.Element {
  const scale = pxPerMs(zoom);
  // FR-08-4：宽度 = 时长 × pxPerMs，最小 2px。
  const widthPx = Math.max(2, durationMs * scale);
  const blockStyle = {
    left: `${offsetMs * scale}px`,
    width: `${widthPx}px`,
  } as CSSProperties;

  const handleClick = (event: MouseEvent<HTMLButtonElement>): void => {
    // DEV2-02 将在此叠加拖拽激活阈值；本任务点击即选中。
    event.stopPropagation();
    onSelect?.(clip.id);
  };

  return (
    <button
      type="button"
      data-testid="studio-clip"
      data-clip-id={clip.id}
      data-selected={selected ? 'true' : 'false'}
      data-kind={clip.kind}
      data-start-ms={clip.trim.sourceStartMs}
      data-end-ms={clip.trim.sourceEndMs}
      data-trim-state={clip.trimState}
      data-trim-adjusted={clip.trimAdjustedByProbe ? 'true' : 'false'}
      {...(probeState !== undefined ? { 'data-probe-state': probeState } : {})}
      aria-pressed={selected}
      className={cx(
        styles.clip,
        selected && styles.clipSelected,
        clip.kind === 'ai-placeholder' && styles.clipAi,
      )}
      style={blockStyle}
      onClick={handleClick}
    >
      <span className={styles.clipName} data-testid="studio-clip-name">
        {clipDisplayName(clip)}
      </span>
      <span className={styles.clipDuration} data-testid="studio-clip-duration">
        {formatClipDuration(durationMs)}
      </span>
    </button>
  );
});

export interface ClipLayerProps {
  readonly doc: Project;
  readonly zoom: number;
  readonly scrollLeftMs: number;
  readonly viewportWidthMs: number;
  readonly selectedClipId: ClipId | null;
  readonly probeStateByClip?: ReadonlyMap<ClipId, ProbeState> | undefined;
  readonly onSelectClip?: ((clipId: ClipId) => void) | undefined;
}

export function ClipLayer({
  doc,
  zoom,
  scrollLeftMs,
  viewportWidthMs,
  selectedClipId,
  probeStateByClip,
  onSelectClip,
}: ClipLayerProps): JSX.Element {
  const visibleClips = selectVisibleClips(doc, scrollLeftMs, viewportWidthMs);

  return (
    <div className={styles.clipLayer}>
      {visibleClips.map((visible) => {
        // 选择器返回的 index 来自当前 doc.clips；防御 noUncheckedIndexedAccess。
        const clip = doc.clips[visible.index];
        if (clip === undefined) {
          return null;
        }
        return (
          <ClipBlock
            key={clip.id}
            clip={clip}
            offsetMs={visible.offsetMs}
            durationMs={visible.durationMs}
            zoom={zoom}
            selected={clip.id === selectedClipId}
            probeState={probeStateByClip?.get(clip.id)}
            onSelect={onSelectClip}
          />
        );
      })}
    </div>
  );
}
