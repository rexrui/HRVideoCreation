/**
 * 时间轴主体（DEV2-01；FR-08-1/2/7/11；Q1-03 §2.4）。
 *
 * 本组件是无框架状态的纯投影：文档态/会话态与全部命令回调均由 props 注入。
 * DEV5-04 组合根用同目录 TimelineKernel 工厂接 @hrvs/core 内核；组件测试
 * 直接构造 Project/会话切片即可渲染，不依赖 bootstrap。
 *
 * PR-A（刻度尺切片）：工具条 + 68px 粘性标签列 + 横向滚动主体 + 虚拟刻度尺。
 * 片段块/三轨内容/播放头在 PR-B 同目录追加（ADR-0004 三层独立结构）。
 */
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
import type { ClipId, Project } from '@hrvs/core';

import { RulerLayer } from './RulerLayer';
import { TimelineToolbar } from './TimelineToolbar';
import { useTimelineViewport } from './useTimelineViewport';
import styles from './Timeline.module.css';

export type TimelineOpenTab = 'music' | 'caption';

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
  readonly onZoomChange?: ((zoom: number) => void) | undefined;
  readonly onUndo?: (() => void) | undefined;
  readonly onRedo?: (() => void) | undefined;
  readonly canUndo?: boolean | undefined;
  readonly canRedo?: boolean | undefined;
  /** 「＋ 添加」/空视频轨大按钮打开文件选择器（FR-08-10）。 */
  readonly onRequestImport?: (() => void) | undefined;
  /** 空配乐/字幕轨按钮切到对应 Tab（FR-02-4/FR-08-9）。 */
  readonly onOpenTab?: ((tab: TimelineOpenTab) => void) | undefined;
}

export function TimelineView({
  doc,
  zoom,
  selectedClipId = null,
  onZoomChange,
  onUndo,
  onRedo,
  canUndo = false,
  canRedo = false,
  onSplit,
  onDelete,
  onMovePrev,
  onMoveNext,
  onRequestImport,
}: TimelineViewProps): JSX.Element {
  const { containerRef, viewport } = useTimelineViewport();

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
            <div className={styles.labelMusic}>配乐</div>
            <div className={styles.labelCaption}>字幕</div>
          </div>

          <div
            className={styles.main}
            style={{ width: `${contentWidthMs * scale}px` }}
          >
            <RulerLayer ticks={ticks} zoom={zoom} />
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
