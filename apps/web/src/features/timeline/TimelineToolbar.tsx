/**
 * 时间轴工具条（DEV2-01；Q1-03 TL-02/TL-18～TL-23 + SHELL-16 乙SA 会签 §1-1）。
 *
 * 本组件是纯 DOM 投影：testid/禁用态/文案全部来自 props，不直接 dispatch
 * 内核命令。zoom 是会话态（本任务接线）；分割/删除/前后移的命令交互在
 * DEV2-02 经 onSplit/onDelete/onMove 注入；撤销/重做由 Timeline 工厂接内核。
 * 全树仅允许挂载一个撤销/重做实例（乙SA 会签 §1-1）。
 */
import type { JSX } from 'react';

import { Button } from '../../components/ui/Button';
import { Slider } from '../../components/ui/Slider';
import styles from './Timeline.module.css';

/** FR-08-7 / TL-23：缩放滑杆 0.5–4、step 0.25；加减按钮同步进并在边界禁用。 */
export const TIMELINE_ZOOM_MIN = 0.5;
export const TIMELINE_ZOOM_MAX = 4;
export const TIMELINE_ZOOM_STEP = 0.25;

export interface TimelineToolbarProps {
  readonly zoom: number;
  readonly onZoomChange: (zoom: number) => void;
  readonly canUndo: boolean;
  readonly canRedo: boolean;
  readonly onUndo?: (() => void) | undefined;
  readonly onRedo?: (() => void) | undefined;
  /** 无选中或播放头不在有效区间时 false（FR-08-8 回退由 DEV2-02 实现）。 */
  readonly canSplit: boolean;
  readonly onSplit?: (() => void) | undefined;
  readonly canDelete: boolean;
  readonly onDelete?: (() => void) | undefined;
  readonly canMovePrev: boolean;
  readonly canMoveNext: boolean;
  readonly onMovePrev?: (() => void) | undefined;
  readonly onMoveNext?: (() => void) | undefined;
  /** 「＋ 添加」与空视频轨大按钮共用同一文件选择入口（FR-08-7/FR-08-10）。 */
  readonly onRequestImport?: (() => void) | undefined;
}

function stepZoom(zoom: number, delta: number): number {
  const next = Math.round((zoom + delta) * 100) / 100;
  return Math.min(TIMELINE_ZOOM_MAX, Math.max(TIMELINE_ZOOM_MIN, next));
}

export function TimelineToolbar({
  zoom,
  onZoomChange,
  canUndo,
  canRedo,
  onUndo,
  onRedo,
  canSplit,
  onSplit,
  canDelete,
  onDelete,
  canMovePrev,
  canMoveNext,
  onMovePrev,
  onMoveNext,
  onRequestImport,
}: TimelineToolbarProps): JSX.Element {
  const zoomAtMin = zoom <= TIMELINE_ZOOM_MIN;
  const zoomAtMax = zoom >= TIMELINE_ZOOM_MAX;

  return (
    <div className={styles.bar} data-testid="studio-timeline-bar">
      <span className={styles.barLabel}>时间轴</span>

      <Button
        variant="ghost"
        size="sm"
        data-testid="studio-add-button"
        onClick={onRequestImport}
      >
        ＋ 添加
      </Button>
      <Button
        variant="ghost"
        size="sm"
        data-testid="studio-split-button"
        disabled={!canSplit}
        title="在播放位置分割（DEV2-02 接入命令）"
        onClick={onSplit}
      >
        ✂ 分割
      </Button>
      <Button
        variant="ghost"
        size="sm"
        data-testid="studio-delete-button"
        disabled={!canDelete}
        title="删除选中片段"
        onClick={onDelete}
      >
        × 删除
      </Button>
      <Button
        variant="ghost"
        size="sm"
        iconOnly
        data-testid="studio-move-prev-button"
        aria-label="前移片段"
        title="前移片段"
        disabled={!canMovePrev}
        onClick={onMovePrev}
      >
        ←
      </Button>
      <Button
        variant="ghost"
        size="sm"
        iconOnly
        data-testid="studio-move-next-button"
        aria-label="后移片段"
        title="后移片段"
        disabled={!canMoveNext}
        onClick={onMoveNext}
      >
        →
      </Button>

      <span className={styles.zoomGroup}>
        <Button
          variant="ghost"
          size="sm"
          iconOnly
          data-testid="studio-zoom-out-button"
          aria-label="缩小时间轴"
          title="缩小时间轴"
          disabled={zoomAtMin}
          onClick={() => onZoomChange(stepZoom(zoom, -TIMELINE_ZOOM_STEP))}
        >
          ⊖
        </Button>
        <Slider
          label="时间轴缩放"
          min={TIMELINE_ZOOM_MIN}
          max={TIMELINE_ZOOM_MAX}
          step={TIMELINE_ZOOM_STEP}
          value={zoom}
          onChange={onZoomChange}
          testId="studio-zoom-slider"
          className={styles.zoomSlider}
        />
        <Button
          variant="ghost"
          size="sm"
          iconOnly
          data-testid="studio-zoom-in-button"
          aria-label="放大时间轴"
          title="放大时间轴"
          disabled={zoomAtMax}
          onClick={() => onZoomChange(stepZoom(zoom, TIMELINE_ZOOM_STEP))}
        >
          ⊕
        </Button>
      </span>

      <span className={styles.historyGroup}>
        <Button
          variant="ghost"
          size="sm"
          iconOnly
          data-testid="studio-undo-button"
          aria-label="撤销"
          title="撤销"
          disabled={!canUndo}
          onClick={onUndo}
        >
          ↶
        </Button>
        <Button
          variant="ghost"
          size="sm"
          iconOnly
          data-testid="studio-redo-button"
          aria-label="重做"
          title="重做"
          disabled={!canRedo}
          onClick={onRedo}
        >
          ↷
        </Button>
      </span>
    </div>
  );
}
