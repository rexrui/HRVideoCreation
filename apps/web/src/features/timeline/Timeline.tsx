/**
 * 时间轴主体（DEV2-01；FR-08-1/2/3/4/7/9/10/11；Q1-03 §2.4）。
 *
 * 本组件是无框架状态的纯投影：文档态/会话态与全部命令回调均由 props 注入。
 * DEV5-04 组合根用同目录 TimelineKernel 工厂接 @hrvs/core 内核；组件测试
 * 直接构造 Project/会话切片即可渲染，不依赖 bootstrap。
 *
 * 结构（ADR-0004 §2.2 三层互相独立）：68px 粘性标签列 + 右侧主区，主区内
 * 刻度尺层 / 片段层（视频轨内窗口化）/ 播放头层顺序挂载；配乐、字幕为
 * 整宽摘要行。高频播放头在传 kernel 时由 KernelPlayhead 独立订阅。
 */
import { useEffect, useLayoutEffect, useRef } from 'react';
import type { JSX } from 'react';

import {
  computeContentWidthMs,
  pxPerMs,
  pxToMs,
  selectCanDelete,
  selectMoveBounds,
  selectVisibleTicks,
  totalMs,
} from '@hrvs/core';
import type {
  ClipId,
  EditorKernel,
  MediaId,
  ProbeState,
  Project,
} from '@hrvs/core';

import { KernelPlayhead, PlayheadLayer } from './PlayheadLayer';
import { PlayheadFollowScroll } from './PlayheadFollowScroll';
import { RulerLayer } from './RulerLayer';
import { AudioTrack, CaptionTrack, MusicTrack, VideoTrack } from './TrackRows';
import type { BlockMoveRequest, BlockResizeRequest } from './BlockLayer';
import { TimelineToolbar } from './TimelineToolbar';
import { zoomAtTime } from './timelineZoom';
import { useTimelineViewport } from './useTimelineViewport';
import type { BlockSelection } from './blockSelection';
import type { TimelineLabelDictionary } from './labels';
import type { TimelineOpenTab } from './types';
import styles from './Timeline.module.css';

// 公共类型从 ./types 透出，保持 barrel 与既有引用路径稳定。
export type { TimelineOpenTab };
export type { BlockSelection };

/** DEV2-02 注入的片段命令交互（分割/删除/移动）；本任务只渲染入口与禁用投影。 */
export interface TimelineCommandSeams {
  onSplit?: (() => void) | undefined;
  onDelete?: (() => void) | undefined;
  onMovePrev?: (() => void) | undefined;
  onMoveNext?: (() => void) | undefined;
}

export interface TimelineViewProps extends TimelineCommandSeams {
  readonly doc: Project;
  /** 会话态 zoom，[0.5,4]（内核 setZoom 已夹紧）。 */
  readonly zoom: number;
  readonly selectedClipId?: ClipId | null | undefined;
  /** 受控播放头毫秒（纯组件测试用）；传 kernel 时本字段不参与播放头订阅。 */
  readonly playheadMs?: number | undefined;
  /** 组合根工厂注入；存在时播放头走细粒度内核订阅（F-1）。 */
  readonly kernel?: EditorKernel | undefined;
  /** 配乐/字幕枚举 id → 中文名；缺省恒等字典。 */
  readonly labels?: TimelineLabelDictionary | undefined;
  /** 片段探测态只读投影（clipId → probeState），由工厂经 media 通道构造。 */
  readonly probeStates?: ReadonlyMap<ClipId, ProbeState> | undefined;
  /** TL-11：启动恢复缺失的 mediaId 集合（restore.missingMediaIds 同源）。 */
  readonly missingMediaIds?: ReadonlySet<MediaId> | undefined;
  /** DEV2-02 视频轨 dragover 高亮（data-drop-active）。 */
  readonly videoDropActive?: boolean | undefined;
  readonly onZoomChange?: ((zoom: number) => void) | undefined;
  readonly onSelectClip?: ((clipId: ClipId) => void) | undefined;
  readonly onUndo?: (() => void) | undefined;
  readonly onRedo?: (() => void) | undefined;
  readonly canUndo?: boolean | undefined;
  readonly canRedo?: boolean | undefined;
  /** 「＋ 添加」/空视频轨大按钮打开文件选择器（FR-08-10）。 */
  readonly onRequestImport?: (() => void) | undefined;
  /** 空配乐/字幕轨按钮切到对应 Tab（FR-02-4/FR-08-9）。 */
  readonly onOpenTab?: ((tab: TimelineOpenTab) => void) | undefined;
  /** DEV2-02 刻度尺点击 seek（全局整数毫秒；工厂接 PlaybackState/内核）。 */
  readonly onSeek?: ((globalMs: number) => void) | undefined;
  /** B7-6 双击刻度尺/双击片段块后的「seek 并播放」统一播放入口。 */
  readonly onPlayFrom?: ((globalMs: number) => void) | undefined;
  /** B7-6 双击视频片段：选中 + seek 全局起点 + 播放。 */
  readonly onActivateClip?:
    ((clipId: ClipId, globalStartMs: number) => void) | undefined;
  /** B7-6 双击配乐/音频块：选中 + seek 起点 + 播放（字幕块双击=编辑）。 */
  readonly onActivateBlock?:
    ((selection: BlockSelection, globalStartMs: number) => void) | undefined;
  /** DEV2-02 片段落点排序（clipId + 目标下标，一条 reorderClips）。 */
  readonly onReorder?: ((clipId: ClipId, toIndex: number) => void) | undefined;
  /** FR-08-6① 系统文件拖入视频轨。 */
  readonly onDropFiles?: ((files: readonly File[]) => void) | undefined;
  /** FR-08-6③ 素材池卡片拖入视频轨（materialId）。 */
  readonly onDropMaterial?: ((materialId: string) => void) | undefined;
  // ── M1.5-A1 四轨块编辑（PRD §B2.4/§B2.5/§B2.6）──────────────────────
  /** 当前选中块（会话态，由工厂订阅 app 层 BlockSelectionStore）。 */
  readonly selectedBlock?: BlockSelection | null | undefined;
  /** 手势期读取播放头（磁吸候选）；缺省恒 0。 */
  readonly getPlayheadMs?: (() => number) | undefined;
  readonly onSelectBlock?: ((selection: BlockSelection) => void) | undefined;
  /** 单击块后 seek 到块起点（与刻度尺同一播放缝）。 */
  readonly onSeekBlock?: ((globalMs: number) => void) | undefined;
  readonly onMoveBlock?: ((request: BlockMoveRequest) => void) | undefined;
  readonly onResizeBlock?: ((request: BlockResizeRequest) => void) | undefined;
  readonly onDeleteBlock?:
    | ((kind: BlockSelection['kind'], blockId: BlockSelection['id']) => void)
    | undefined;
  readonly onToggleBlockMute?:
    | ((
        kind: BlockSelection['kind'],
        blockId: BlockSelection['id'],
        restoredVolume?: number,
      ) => void)
    | undefined;
  /** 音频块摘要文件名解析（mediaId → 描述符名，缺省「分离音频」）。 */
  readonly mediaName?: ((mediaId: MediaId) => string | null) | undefined;
  /** 视频片段边缘修剪（一条 trimClip）。 */
  readonly onTrimClip?:
    | ((
        clipId: ClipId,
        nextSourceStartMs: number,
        nextSourceEndMs: number,
      ) => void)
    | undefined;
  /** 边缘修剪手势期读取片段资产描述符（ready 上界/占位 5000ms）。 */
  readonly getClipAsset?:
    ((clipId: ClipId) => import('@hrvs/core').MediaRef | null) | undefined;
  /** caption 块双击 → 打开字幕面板并聚焦输入。 */
  readonly onCaptionActivate?: (() => void) | undefined;
}

export function TimelineView({
  doc,
  zoom,
  selectedClipId = null,
  playheadMs = 0,
  kernel,
  labels,
  probeStates,
  missingMediaIds,
  videoDropActive = false,
  onZoomChange,
  onSelectClip,
  onUndo,
  onRedo,
  canUndo = false,
  canRedo = false,
  onSplit,
  onDelete,
  onMovePrev,
  onMoveNext,
  onRequestImport,
  onOpenTab,
  onSeek,
  onPlayFrom,
  onActivateClip,
  onActivateBlock,
  onReorder,
  onDropFiles,
  onDropMaterial,
  selectedBlock = null,
  getPlayheadMs,
  onSelectBlock,
  onSeekBlock,
  onMoveBlock,
  onResizeBlock,
  onDeleteBlock,
  onToggleBlockMute,
  mediaName,
  onTrimClip,
  getClipAsset,
  onCaptionActivate,
}: TimelineViewProps): JSX.Element {
  const { containerRef, viewport } = useTimelineViewport();

  // B7-7：自动跟随与 B7-5 锚定缩放回写 scrollLeft 共享的「程序式横滚期望值」，
  // 二者产生的 scroll 事件不被跟随逻辑误判为用户手动横滚。
  const programmaticScrollRef = useRef<number | null>(null);
  // B7-5：Ctrl/Cmd+滚轮以指针横坐标为锚缩放（非 passive 才能阻止浏览器缩放）。
  const pendingZoomScrollRef = useRef<number | null>(null);

  useEffect(() => {
    const element = containerRef.current;
    if (element === null || onZoomChange === undefined) return undefined;

    const handleWheel = (event: WheelEvent): void => {
      if (!event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      const rect = element.getBoundingClientRect();
      const result = zoomAtTime({
        zoom,
        deltaY: event.deltaY,
        pointerOffsetPx: event.clientX - rect.left,
        scrollLeftPx: element.scrollLeft,
      });
      if (!result.changed) return;
      // zoom 应用后内容宽度在下一渲染帧改变；记录目标 scrollLeft，
      // useLayoutEffect 在 DOM 更新后回写（指针下时间点不动）。
      pendingZoomScrollRef.current = result.scrollLeftPx;
      programmaticScrollRef.current = result.scrollLeftPx;
      onZoomChange(result.zoom);
    };

    element.addEventListener('wheel', handleWheel, { passive: false });
    return () => element.removeEventListener('wheel', handleWheel);
  }, [containerRef, zoom, onZoomChange]);

  // zoom 应用后的布局帧回写（此时内容宽度已按新 zoom 渲染）。
  useLayoutEffect(() => {
    const target = pendingZoomScrollRef.current;
    if (target === null) return;
    pendingZoomScrollRef.current = null;
    const element = containerRef.current;
    if (element !== null) {
      element.scrollLeft = target;
    }
  }, [containerRef, zoom]);

  // 一帧一次投影入参：像素视口 → 毫秒视口（换算函数全部来自 core）。
  const scale = pxPerMs(zoom);
  const scrollLeftMs = pxToMs(viewport.scrollLeftPx, zoom);
  const viewportWidthMs = pxToMs(viewport.viewportWidthPx, zoom);
  const contentWidthMs = computeContentWidthMs(totalMs(doc), viewportWidthMs);
  const ticks = selectVisibleTicks(doc, zoom, scrollLeftMs, viewportWidthMs);

  // 工具条禁用态是选择器派生的数据投影（ADR-0004 §2.7），不在事件里 return。
  const canDelete = selectCanDelete(doc, selectedClipId);
  const moveBounds = selectMoveBounds(doc, selectedClipId);
  const canSplit = selectedClipId !== null && canDelete;

  // FR-08-5：空工程点击刻度尺无效（无片段/无全局时间可定位）。
  const handleRulerSeek =
    onSeek === undefined || doc.clips.length === 0
      ? undefined
      : (globalMs: number): void => onSeek(globalMs);

  return (
    <section className={styles.timeline} data-testid="studio-timeline">
      <TimelineToolbar
        zoom={zoom}
        onZoomChange={onZoomChange ?? (() => undefined)}
        canUndo={canUndo}
        canRedo={canRedo}
        onUndo={onUndo}
        onRedo={onRedo}
        canSplit={canSplit}
        onSplit={onSplit}
        canDelete={canDelete}
        onDelete={onDelete}
        canMovePrev={moveBounds.canMoveLeft}
        canMoveNext={moveBounds.canMoveRight}
        onMovePrev={onMovePrev}
        onMoveNext={onMoveNext}
        onRequestImport={onRequestImport}
      />

      <div
        ref={containerRef}
        className={styles.body}
        data-testid="studio-timeline-body"
      >
        <div className={styles.grid}>
          <div className={styles.labels} aria-hidden="true">
            <div>轨道</div>
            <div className={styles.labelVideo}>视频</div>
            <div className={styles.labelAudio}>音频</div>
            <div className={styles.labelMusic}>配乐</div>
            <div className={styles.labelCaption}>字幕</div>
          </div>

          <div
            className={styles.main}
            style={{ width: `${contentWidthMs * scale}px` }}
          >
            <RulerLayer
              ticks={ticks}
              zoom={zoom}
              onSeekMs={handleRulerSeek}
              onPlayMs={
                onSeek === undefined || doc.clips.length === 0
                  ? undefined
                  : onPlayFrom
              }
            />

            <VideoTrack
              doc={doc}
              zoom={zoom}
              scrollLeftMs={scrollLeftMs}
              viewportWidthMs={viewportWidthMs}
              selectedClipId={selectedClipId}
              probeStateByClip={probeStates}
              missingMediaIds={missingMediaIds}
              onSelectClip={onSelectClip}
              onRequestImport={onRequestImport}
              dropActive={videoDropActive}
              onReorder={onReorder}
              onTrimClip={onTrimClip}
              getClipAsset={getClipAsset}
              onDropFiles={onDropFiles}
              onDropMaterial={onDropMaterial}
              onActivateClip={onActivateClip}
            />
            <AudioTrack
              doc={doc}
              zoom={zoom}
              selection={selectedBlock}
              labels={labels}
              getPlayheadMs={getPlayheadMs ?? (() => 0)}
              mediaName={mediaName}
              onSelectBlock={onSelectBlock ?? (() => undefined)}
              onSeekBlock={onSeekBlock ?? onSeek ?? (() => undefined)}
              onMoveBlock={onMoveBlock ?? (() => undefined)}
              onResizeBlock={onResizeBlock ?? (() => undefined)}
              onDeleteBlock={onDeleteBlock ?? (() => undefined)}
              onToggleMute={onToggleBlockMute ?? (() => undefined)}
              onActivateBlock={onActivateBlock}
            />
            <MusicTrack
              doc={doc}
              zoom={zoom}
              selection={selectedBlock}
              labels={labels}
              getPlayheadMs={getPlayheadMs ?? (() => 0)}
              mediaName={mediaName}
              onOpenTab={onOpenTab}
              onSelectBlock={onSelectBlock ?? (() => undefined)}
              onSeekBlock={onSeekBlock ?? onSeek ?? (() => undefined)}
              onMoveBlock={onMoveBlock ?? (() => undefined)}
              onResizeBlock={onResizeBlock ?? (() => undefined)}
              onDeleteBlock={onDeleteBlock ?? (() => undefined)}
              onToggleMute={onToggleBlockMute ?? (() => undefined)}
              onActivateBlock={onActivateBlock}
            />
            <CaptionTrack
              doc={doc}
              zoom={zoom}
              selection={selectedBlock}
              labels={labels}
              getPlayheadMs={getPlayheadMs ?? (() => 0)}
              onOpenTab={onOpenTab}
              onSelectBlock={onSelectBlock ?? (() => undefined)}
              onSeekBlock={onSeekBlock ?? onSeek ?? (() => undefined)}
              onMoveBlock={onMoveBlock ?? (() => undefined)}
              onResizeBlock={onResizeBlock ?? (() => undefined)}
              onDeleteBlock={onDeleteBlock ?? (() => undefined)}
              onToggleMute={onToggleBlockMute ?? (() => undefined)}
              onCaptionActivate={onCaptionActivate}
            />

            {kernel !== undefined ? (
              <>
                <KernelPlayhead kernel={kernel} zoom={zoom} />
                {/* B7-7 播放头自动滚动跟随（纯逻辑见 playheadFollow.ts）。 */}
                <PlayheadFollowScroll
                  kernel={kernel}
                  zoom={zoom}
                  containerRef={containerRef}
                  programmaticScrollRef={programmaticScrollRef}
                />
              </>
            ) : (
              <PlayheadLayer playheadMs={playheadMs} zoom={zoom} />
            )}
          </div>
        </div>
      </div>

      <div className={styles.note} data-testid="studio-timeline-note">
        支持片段裁剪、拼接、音乐试听及字幕效果预览；导出为编辑方案
        JSON，非渲染成片。
      </div>
    </section>
  );
}
