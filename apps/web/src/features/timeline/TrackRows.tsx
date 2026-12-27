/**
 * 四轨行（M1.5-A1；PRD §B2.1）：视频 / 音频 / 配乐 / 字幕。
 *
 * - 视频轨：空态大按钮（TL-12，打开文件选择器）；有片段时挂 ClipLayer
 *   （M1.5-A1 新增左右缘 8px 热区边缘修剪，与 dnd-kit 排序命中优先级互斥）。
 * - 音频轨：分离音频块（M1.5-A2 分离按钮在 Inspector 接入，本任务只渲染
 *   空态文案「分离的音频将显示在这里」，无按钮）。
 * - 配乐/字幕轨：空态按钮切对应 Tab；有块挂 BlockLayer（真实块渲染/手势）。
 */
import { useRef, useState } from 'react';
import type { DragEvent, JSX } from 'react';

import { pxPerMs } from '@hrvs/core';
import type {
  BlockId,
  BlockTrackKind,
  ClipId,
  MediaId,
  ProbeState,
  Project,
} from '@hrvs/core';

import { ClipLayer } from './ClipLayer';
import {
  BlockLayer,
  type BlockMoveRequest,
  type BlockResizeRequest,
} from './BlockLayer';
import {
  STUDIO_CLIP_MIME,
  STUDIO_MATERIAL_MIME,
  classifyTrackDrop,
  resolveInsertIndexByX,
} from './dndModel';
import type { BlockSelection } from './blockSelection';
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
  /** 视频片段边缘修剪（一条 trimClip；M1.5-A1）。 */
  readonly onTrimClip?:
    | ((
        clipId: ClipId,
        nextSourceStartMs: number,
        nextSourceEndMs: number,
      ) => void)
    | undefined;
  /** 修剪手势期读取片段资产（ready 上界/占位 5000ms）。 */
  readonly getClipAsset?:
    ((clipId: ClipId) => import('@hrvs/core').MediaRef | null) | undefined;
  /** FR-08-6 ①系统文件拖入 → FR-03 导入（DEV5-04/DEV4 装配）。 */
  readonly onDropFiles?: ((files: readonly File[]) => void) | undefined;
  /** FR-08-6 ③素材池卡片拖入：载荷为 materialId。 */
  readonly onDropMaterial?: ((materialId: string) => void) | undefined;
  /** B7-6 双击片段：选中 + seek 全局起点 + 播放。 */
  readonly onActivateClip?:
    ((clipId: ClipId, globalStartMs: number) => void) | undefined;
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
  onTrimClip,
  getClipAsset,
  onDropFiles,
  onDropMaterial,
  onActivateClip,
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
      data-track-kind="video"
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
          onTrimClip={onTrimClip}
          getClipAsset={getClipAsset}
          onActivateClip={onActivateClip}
        />
      )}
    </div>
  );
}

export interface BlockTrackProps {
  readonly kind: BlockTrackKind;
  readonly doc: Project;
  readonly zoom: number;
  readonly selection: BlockSelection | null;
  readonly labels?: TimelineLabelDictionary | undefined;
  readonly getPlayheadMs: () => number;
  readonly mediaName?: ((mediaId: MediaId) => string | null) | undefined;
  readonly onOpenTab?: ((tab: TimelineOpenTab) => void) | undefined;
  readonly onSelectBlock: (selection: BlockSelection) => void;
  readonly onSeekBlock: (globalMs: number) => void;
  readonly onMoveBlock: (request: BlockMoveRequest) => void;
  readonly onResizeBlock: (request: BlockResizeRequest) => void;
  readonly onDeleteBlock: (kind: BlockTrackKind, blockId: BlockId) => void;
  readonly onToggleMute: (
    kind: BlockTrackKind,
    blockId: BlockId,
    restoredVolume?: number,
  ) => void;
  readonly onCaptionActivate?: (() => void) | undefined;
  /** B7-6 配乐/音频块双击：选中 + seek 起点 + 播放。 */
  readonly onActivateBlock?:
    ((selection: BlockSelection, globalStartMs: number) => void) | undefined;
}

function BlockTrack({
  kind,
  doc,
  zoom,
  selection,
  labels = IDENTITY_TIMELINE_LABELS,
  getPlayheadMs,
  mediaName,
  onOpenTab,
  onSelectBlock,
  onSeekBlock,
  onMoveBlock,
  onResizeBlock,
  onDeleteBlock,
  onToggleMute,
  onCaptionActivate,
  onActivateBlock,
}: BlockTrackProps): JSX.Element {
  const blocks =
    kind === 'music'
      ? doc.musicBlocks
      : kind === 'audio'
        ? doc.audioBlocks
        : doc.captionBlocks;

  const testid =
    kind === 'music'
      ? 'studio-music-track'
      : kind === 'audio'
        ? 'studio-audio-track'
        : 'studio-caption-track';
  const rowClass =
    kind === 'music'
      ? styles.musicTrack
      : kind === 'audio'
        ? styles.audioTrack
        : styles.captionTrack;

  if (blocks.length === 0) {
    if (kind === 'audio') {
      return (
        <div
          className={rowClass}
          data-testid={testid}
          data-track-kind={kind}
          aria-hidden="true"
        >
          <span className={styles.trackEmptyHint}>分离的音频将显示在这里</span>
        </div>
      );
    }
    const tab: TimelineOpenTab = kind === 'music' ? 'music' : 'caption';
    return (
      <div className={rowClass} data-testid={testid} data-track-kind={kind}>
        <button
          type="button"
          className={styles.trackEmpty}
          data-testid={
            kind === 'music' ? 'studio-open-music' : 'studio-open-caption'
          }
          data-studio-open={tab}
          onClick={() => onOpenTab?.(tab)}
        >
          {kind === 'music' ? '＋ 添加配乐' : '＋ 添加动态字幕'}
        </button>
      </div>
    );
  }

  return (
    <div className={rowClass} data-testid={testid} data-track-kind={kind}>
      <BlockLayer
        kind={kind}
        doc={doc}
        scale={pxPerMs(zoom)}
        getPlayheadMs={getPlayheadMs}
        selection={selection}
        labels={labels}
        mediaName={mediaName}
        onSelect={onSelectBlock}
        onSeek={onSeekBlock}
        onMove={onMoveBlock}
        onResize={onResizeBlock}
        onDelete={onDeleteBlock}
        onToggleMute={onToggleMute}
        onCaptionActivate={onCaptionActivate}
        onActivate={onActivateBlock}
      />
    </div>
  );
}

export type AudioTrackProps = Omit<BlockTrackProps, 'kind' | 'onOpenTab'>;

export function AudioTrack(props: AudioTrackProps): JSX.Element {
  return <BlockTrack {...props} kind="audio" onOpenTab={undefined} />;
}

export function MusicTrack(props: Omit<BlockTrackProps, 'kind'>): JSX.Element {
  return <BlockTrack {...props} kind="music" />;
}

export function CaptionTrack(
  props: Omit<BlockTrackProps, 'kind'>,
): JSX.Element {
  return <BlockTrack {...props} kind="caption" />;
}
