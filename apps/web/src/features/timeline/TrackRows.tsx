/**
 * 三轨行（DEV2-01；Q1-03 TL-08/TL-12～TL-17；FR-08-9/8-10/FR-02-4）。
 *
 * - 视频轨：空态大按钮（TL-12，打开文件选择器）；有片段时挂 ClipLayer；
 *   data-drop-active 预留给 DEV2-02 dragover 高亮（本任务不实现 DnD）。
 * - 配乐/字幕轨：P1 仅状态展示与跳转，不可直接编辑；空态按钮切对应 Tab，
 *   有内容时渲染 studio-track-summary，宽度 = 总时长 × pxPerMs（TL-17）。
 */
import { useRef, useState } from 'react';
import type { DragEvent, JSX } from 'react';

import {
  getLegacyCaption,
  getLegacyMusicSelection,
  pxPerMs,
  totalMs,
} from '@hrvs/core';
import type { ClipId, MediaId, ProbeState, Project } from '@hrvs/core';

import { ClipLayer } from './ClipLayer';
import {
  STUDIO_CLIP_MIME,
  STUDIO_MATERIAL_MIME,
  classifyTrackDrop,
  resolveInsertIndexByX,
} from './dndModel';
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
  /** TL-11：启动恢复缺失的 mediaId 集合（透传 ClipLayer）。 */
  readonly missingMediaIds?: ReadonlySet<MediaId> | undefined;
  readonly onSelectClip?: ((clipId: ClipId) => void) | undefined;
  readonly onRequestImport?: (() => void) | undefined;
  /** DEV2-02 外部 dragover 高亮投影（DEV4 素材卡宿主）；与内部原生拖入态取或。 */
  readonly dropActive?: boolean | undefined;
  /** dnd-kit 落点排序（与 ClipLayer.onReorder 同一命令入口）。 */
  readonly onReorder?: ((clipId: ClipId, toIndex: number) => void) | undefined;
  /** FR-08-6 ①系统文件拖入 → FR-03 导入（DEV5-04/DEV4 装配）。 */
  readonly onDropFiles?: ((files: readonly File[]) => void) | undefined;
  /** FR-08-6 ③素材池卡片拖入：载荷为 materialId。 */
  readonly onDropMaterial?: ((materialId: string) => void) | undefined;
}

export function VideoTrack({
  doc,
  zoom,
  scrollLeftMs,
  viewportWidthMs,
  selectedClipId,
  probeStateByClip,
  missingMediaIds,
  onSelectClip,
  onRequestImport,
  dropActive = false,
  onReorder,
  onDropFiles,
  onDropMaterial,
}: VideoTrackProps): JSX.Element {
  // 原生 HTML5 拖入（系统文件/素材卡/合成 clip MIME）的内部高亮态。
  const [nativeDropActive, setNativeDropActive] = useState(false);
  // dragenter/dragleave 在子节点间冒泡会抖动，用深度计数收敛高亮。
  const dragDepthRef = useRef(0);

  const classifyEvent = (event: DragEvent<HTMLDivElement>) =>
    classifyTrackDrop(
      Array.from(event.dataTransfer.types),
      event.dataTransfer.files?.length ?? 0,
    );

  const resetNativeDrop = (): void => {
    dragDepthRef.current = 0;
    setNativeDropActive(false);
  };

  const handleDragEnter = (event: DragEvent<HTMLDivElement>): void => {
    if (classifyEvent(event) === null) {
      return;
    }
    event.preventDefault();
    dragDepthRef.current += 1;
    setNativeDropActive(true);
  };

  const handleDragOver = (event: DragEvent<HTMLDivElement>): void => {
    const kind = classifyEvent(event);
    if (kind === null) {
      return;
    }
    // 必须 preventDefault 才允许 drop；copy 光标对应追加/导入语义。
    event.preventDefault();
    event.dataTransfer.dropEffect = kind === 'clip' ? 'move' : 'copy';
  };

  const handleDragLeave = (event: DragEvent<HTMLDivElement>): void => {
    if (classifyEvent(event) === null) {
      return;
    }
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (dragDepthRef.current === 0) {
      setNativeDropActive(false);
    }
  };

  const handleDrop = (event: DragEvent<HTMLDivElement>): void => {
    const kind = classifyEvent(event);
    if (kind === null) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    resetNativeDrop();

    if (kind === 'file') {
      onDropFiles?.(Array.from(event.dataTransfer.files));
      return;
    }
    if (kind === 'material') {
      const materialId = event.dataTransfer.getData(STUDIO_MATERIAL_MIME);
      if (materialId !== '') {
        onDropMaterial?.(materialId);
      }
      return;
    }
    // application/x-studio-clip：按落点横坐标解析目标下标后走同一条 reorder。
    const rawClipId = event.dataTransfer.getData(STUDIO_CLIP_MIME);
    if (rawClipId === '') {
      return;
    }
    const clipId = rawClipId as ClipId;
    const clipNodes = Array.from(
      event.currentTarget.querySelectorAll<HTMLElement>(
        '[data-testid="studio-clip"]',
      ),
    );
    const toIndex = resolveInsertIndexByX(
      clipNodes.map((node) => {
        const rect = node.getBoundingClientRect();
        return { left: rect.left, width: rect.width };
      }),
      event.clientX,
    );
    onReorder?.(clipId, toIndex);
  };

  const active = dropActive || nativeDropActive;

  return (
    <div
      className={styles.videoTrack}
      data-testid="studio-video-track"
      {...(active ? { 'data-drop-active': 'true' } : {})}
      onDragEnter={handleDragEnter}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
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
          missingMediaIds={missingMediaIds}
          onSelectClip={onSelectClip}
          onReorder={onReorder}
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
  // M1.5 A0 兼容投影：summary 取首个配乐块（数组序，迁移/单例命令落首块）。
  const legacyMusic = getLegacyMusicSelection(doc);
  const musicId = legacyMusic.musicId;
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
          text={`♫ ${labels.musicLabel(musicId)} · ${legacyMusic.volume}%`}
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
  // M1.5 A0 兼容投影：summary 取首个字幕块。
  const legacyCaption = getLegacyCaption(doc);
  const text = legacyCaption.text.trim();
  const styleId = legacyCaption.styleId;
  const hasCaption = text !== '';
  const styleLabel = styleId !== null ? labels.fxLabel(styleId) : '';
  const summaryText =
    styleLabel !== ''
      ? `${legacyCaption.text} · ${styleLabel}`
      : legacyCaption.text;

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
