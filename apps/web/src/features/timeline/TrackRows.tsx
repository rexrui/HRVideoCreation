/**
 * 三轨行（DEV2-01；Q1-03 TL-08/TL-12～TL-17；FR-08-9/8-10/FR-02-4）。
 *
 * - 视频轨：空态大按钮（TL-12，打开文件选择器）；有片段时挂 ClipLayer；
 *   data-drop-active 预留给 DEV2-02 dragover 高亮（本任务不实现 DnD）。
 * - 配乐/字幕轨：P1 仅状态展示与跳转，不可直接编辑；空态按钮切对应 Tab，
 *   有内容时渲染 studio-track-summary，宽度 = 总时长 × pxPerMs（TL-17）。
 */
import type { JSX } from 'react';

import { pxPerMs, totalMs } from '@hrvs/core';
import type { ClipId, ProbeState, Project } from '@hrvs/core';

import { ClipLayer } from './ClipLayer';
import type { TimelineLabelDictionary } from './labels';
import { IDENTITY_TIMELINE_LABELS } from './labels';
import type { TimelineOpenTab } from './types';
import styles from './Timeline.module.css';

export interface VideoTrackProps {
  readonly doc: Project;
  readonly zoom: number;
  readonly scrollLeftMs: number;
  readonly viewportWidthMs: number;
  readonly selectedClipId: ClipId | null;
  readonly probeStateByClip?: ReadonlyMap<ClipId, ProbeState> | undefined;
  readonly onSelectClip?: ((clipId: ClipId) => void) | undefined;
  readonly onRequestImport?: (() => void) | undefined;
  /** DEV2-02 dragover 高亮投影；true 时挂 data-drop-active="true"。 */
  readonly dropActive?: boolean | undefined;
}

export function VideoTrack({
  doc,
  zoom,
  scrollLeftMs,
  viewportWidthMs,
  selectedClipId,
  probeStateByClip,
  onSelectClip,
  onRequestImport,
  dropActive = false,
}: VideoTrackProps): JSX.Element {
  return (
    <div
      className={styles.videoTrack}
      data-testid="studio-video-track"
      {...(dropActive ? { 'data-drop-active': 'true' } : {})}
    >
      {doc.clips.length === 0 ? (
        <button
          type="button"
          className={styles.emptyTrackBig}
          data-testid="studio-drop-hint"
          onClick={onRequestImport}
        >
          将视频素材拖拽到这里，开启剪辑
        </button>
      ) : (
        <ClipLayer
          doc={doc}
          zoom={zoom}
          scrollLeftMs={scrollLeftMs}
          viewportWidthMs={viewportWidthMs}
          selectedClipId={selectedClipId}
          probeStateByClip={probeStateByClip}
          onSelectClip={onSelectClip}
        />
      )}
    </div>
  );
}

interface TrackSummaryProps {
  readonly trackKind: 'music' | 'caption';
  readonly text: string;
  readonly widthMs: number;
  readonly zoom: number;
  readonly musicId?: string | null | undefined;
}

function TrackSummary({
  trackKind,
  text,
  widthMs,
  zoom,
  musicId,
}: TrackSummaryProps): JSX.Element {
  return (
    <div
      className={styles.trackSummary}
      data-testid="studio-track-summary"
      data-track-kind={trackKind}
      {...(musicId !== undefined && musicId !== null
        ? { 'data-music-id': musicId }
        : {})}
      style={{ width: `${widthMs * pxPerMs(zoom)}px` }}
      title={text}
    >
      <span className={styles.trackSummaryText}>{text}</span>
    </div>
  );
}

export interface SideTrackProps {
  readonly doc: Project;
  readonly zoom: number;
  readonly labels?: TimelineLabelDictionary | undefined;
  readonly onOpenTab?: ((tab: TimelineOpenTab) => void) | undefined;
}

export function MusicTrack({
  doc,
  zoom,
  labels = IDENTITY_TIMELINE_LABELS,
  onOpenTab,
}: SideTrackProps): JSX.Element {
  const musicId = doc.music.musicId;
  const hasMusic = musicId !== null;

  return (
    <div
      className={styles.musicTrack}
      data-testid="studio-music-track"
      {...(hasMusic ? { 'data-music-id': musicId } : {})}
    >
      {hasMusic ? (
        <TrackSummary
          trackKind="music"
          widthMs={totalMs(doc)}
          zoom={zoom}
          musicId={musicId}
          text={`♫ ${labels.musicLabel(musicId)} · ${doc.music.volume}%`}
        />
      ) : (
        <button
          type="button"
          className={styles.trackEmpty}
          data-testid="studio-open-music"
          data-studio-open="music"
          onClick={() => onOpenTab?.('music')}
        >
          ＋ 添加配乐
        </button>
      )}
    </div>
  );
}

export function CaptionTrack({
  doc,
  zoom,
  labels = IDENTITY_TIMELINE_LABELS,
  onOpenTab,
}: SideTrackProps): JSX.Element {
  const text = doc.caption.text.trim();
  const styleId = doc.caption.styleId;
  const hasCaption = text !== '';
  const styleLabel = styleId !== null ? labels.fxLabel(styleId) : '';
  const summaryText =
    styleLabel !== ''
      ? `${doc.caption.text} · ${styleLabel}`
      : doc.caption.text;

  return (
    <div className={styles.captionTrack} data-testid="studio-caption-track">
      {hasCaption ? (
        <TrackSummary
          trackKind="caption"
          widthMs={totalMs(doc)}
          zoom={zoom}
          text={summaryText}
        />
      ) : (
        <button
          type="button"
          className={styles.trackEmpty}
          data-testid="studio-open-caption"
          data-studio-open="caption"
          onClick={() => onOpenTab?.('caption')}
        >
          ＋ 添加动态字幕
        </button>
      )}
    </div>
  );
}
