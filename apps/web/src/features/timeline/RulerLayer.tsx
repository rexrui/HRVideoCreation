/**
 * 刻度尺层（DEV2-01；Q1-03 TL-05/TL-06；ADR-0004 §2.3）。
 *
 * 刻度集合由 core selectVisibleTicks 按视窗 + overscan 生成（三档密度、
 * ≤3000 硬上限），本组件只做投影：位置 = startMs × pxPerMs(zoom)。
 * 刻度间次级短线由 CSS 渐变绘制（--tick-minor-px 驱动），不进 DOM。
 * 点击/拖动 seek 属 DEV2-02（FR-08-5），本任务不挂事件。
 */
import type { CSSProperties, JSX } from 'react';
import { pxPerMs, tickSpacingMs } from '@hrvs/core';
import type { Tick } from '@hrvs/core';

import { cx } from '../../lib/cx';
import { formatRulerLabel } from './timeFormat';
import styles from './Timeline.module.css';

export interface RulerLayerProps {
  readonly ticks: readonly Tick[];
  readonly zoom: number;
}

export function RulerLayer({ ticks, zoom }: RulerLayerProps): JSX.Element {
  const scale = pxPerMs(zoom);
  // 相邻主密度刻度之间的 CSS 次级细线（5 等分），纯装饰不产生 testid 节点。
  const minorStepPx = (tickSpacingMs(zoom) * scale) / 5;
  const rulerStyle = {
    '--tick-minor-px': `${minorStepPx}px`,
  } as CSSProperties;

  return (
    <div
      className={styles.ruler}
      data-testid="studio-ruler"
      style={rulerStyle}
      aria-label="时间刻度尺"
    >
      {ticks.map((tick) => (
        <span
          key={tick.startMs}
          data-testid="studio-ruler-tick"
          data-time-ms={tick.startMs}
          className={cx(styles.tick, tick.major && styles.tickMajor)}
          style={{ left: `${tick.startMs * scale}px` }}
        >
          {tick.major ? (
            <span className={styles.tickLabel}>
              {formatRulerLabel(tick.startMs)}
            </span>
          ) : null}
        </span>
      ))}
    </div>
  );
}
