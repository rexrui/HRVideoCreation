import type { JSX } from 'react';

import { Button } from '../../components/ui/Button';
import { Slider } from '../../components/ui/Slider';
import type { ShellTabId } from './shellTabs';
import styles from './TimelineArea.module.css';

export interface TimelineAreaProps {
  /** 会话态 zoom（[0.5,4]，默认 1）；DEV2-01 时间轴刻度消费。 */
  zoom: number;
  onZoomChange: (zoom: number) => void;
  /** FR-02-4：空配乐/字幕轨点击直接跳到对应 Tab。 */
  onOpenTab: (tab: Extract<ShellTabId, 'music' | 'caption'>) => void;
  /** 空视频轨提示与「＋ 添加」打开文件选择器。 */
  onRequestImport: () => void;
}

/**
 * 底部时间轴区骨架（FR-08 宿主；FR-02-4 导航在本任务落地）。
 * 刻度尺/片段块/DnD/播放头由 DEV2-01/DEV2-02 填充；
 * 条上编辑按钮在片段模型接入前禁用。
 */
export function TimelineArea({
  zoom,
  onZoomChange,
  onOpenTab,
  onRequestImport,
}: TimelineAreaProps): JSX.Element {
  return (
    <section className={styles.timeline} data-testid="studio-timeline">
      <div className={styles.bar} data-testid="studio-timeline-bar">
        <span className={styles.label}>时间轴</span>
        <Button
          variant="ghost"
          size="sm"
          disabled
          title="添加视频（DEV2-02/DEV4-01 接入）"
          onClick={onRequestImport}
        >
          ＋ 添加
        </Button>
        <Button
          variant="ghost"
          size="sm"
          disabled
          title="在播放位置分割（DEV2-02 接入）"
        >
          ✂ 分割
        </Button>
        <Button
          variant="ghost"
          size="sm"
          disabled
          title="删除选中片段（DEV2-02 接入）"
        >
          × 删除
        </Button>
        <Button variant="ghost" size="sm" disabled title="前移片段">
          ←
        </Button>
        <Button variant="ghost" size="sm" disabled title="后移片段">
          →
        </Button>
        <span className={styles.zoom}>
          <Button
            variant="ghost"
            size="sm"
            iconOnly
            disabled
            aria-label="缩小时间轴"
            title="缩小时间轴"
          >
            ⊖
          </Button>
          <Slider
            label="时间轴缩放"
            min={0.5}
            max={4}
            step={0.25}
            value={zoom}
            onChange={onZoomChange}
            testId="studio-zoom-slider"
            className={styles.zoomSlider}
          />
          <Button
            variant="ghost"
            size="sm"
            iconOnly
            disabled
            aria-label="放大时间轴"
            title="放大时间轴"
          >
            ⊕
          </Button>
        </span>
      </div>

      <div className={styles.body} data-testid="studio-timeline-body">
        <div className={styles.grid}>
          <div className={styles.trackLabels} aria-hidden="true">
            <div>轨道</div>
            <div>视频</div>
            <div>配乐</div>
            <div>字幕</div>
          </div>
          <div className={styles.tracks}>
            <div className={styles.ruler} aria-hidden="true" />
            <div className={styles.videoTrack}>
              <button
                type="button"
                className={styles.emptyTrack}
                data-testid="studio-drop-hint"
                onClick={onRequestImport}
              >
                将视频素材拖拽到这里，开启剪辑
              </button>
            </div>
            <div className={styles.audioTrack}>
              <button
                type="button"
                className={styles.trackEmpty}
                data-studio-open="music"
                data-testid="studio-open-music"
                onClick={() => onOpenTab('music')}
              >
                ＋ 添加配乐
              </button>
            </div>
            <div className={styles.captionTrack}>
              <button
                type="button"
                className={styles.trackEmpty}
                data-studio-open="caption"
                data-testid="studio-open-caption"
                onClick={() => onOpenTab('caption')}
              >
                ＋ 添加动态字幕
              </button>
            </div>
          </div>
        </div>
      </div>

      <div className={styles.note}>
        支持片段裁剪、拼接、音乐试听及字幕效果预览；导出为编辑方案
        JSON，非渲染成片。
      </div>
    </section>
  );
}
