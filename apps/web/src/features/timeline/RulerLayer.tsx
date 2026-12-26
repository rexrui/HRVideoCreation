/**
 * 刻度尺层（DEV2-01；DEV2-02 点击 seek；Q1-03 TL-05/TL-06；FR-08-2/FR-08-5；ADR-0004 §2.3）。
 *
 * 刻度集合由 core selectVisibleTicks 按视窗 + overscan 生成（三档密度、
 * ≤3000 硬上限），本组件只做投影：位置 = startMs × pxPerMs(zoom)。
 * 刻度间次级短线由 CSS 渐变绘制（--tick-minor-px 驱动），不进 DOM。
 *
 * DEV2-02：点击横坐标经 rulerClientXToMs 换算为全局整数毫秒后交 onSeekMs；
 * 空工程/无回调时不挂点击行为（FR-08-5「空工程点击无效」由宿主守卫）。
 */
import type { CSSProperties, JSX, MouseEvent } from 'react';

import { pxPerMs, tickSpacingMs } from '@hrvs/core';
import type { Tick } from '@hrvs/core';

import { cx } from '../../lib/cx';
import { rulerClientXToMs } from './dndModel';
import { formatRulerLabel } from './timeFormat';
import styles from './Timeline.module.css';

export interface RulerLayerProps {
  readonly ticks: readonly Tick[];
  readonly zoom: number;
  /** 点击刻度尺回调，参数为换算后的全局整数毫秒；缺省 = 纯展示。 */
  readonly onSeekMs?: ((globalMs: number) => void) | undefined;
  /**
   * B7-6 双击刻度尺：seek 到该点并开始播放。浏览器先派两次 click（单击只 seek
   * 已由 onClick 完成）再派 dblclick，这里保证精确 seek 后通知播放。
   */
  readonly onPlayMs?: ((globalMs: number) => void) | undefined;
}

export function RulerLayer({
  ticks,
  zoom,
  onSeekMs,
  onPlayMs,
}: RulerLayerProps): JSX.Element {
  const scale = pxPerMs(zoom);
  // 相邻主密度刻度之间的 CSS 次级细线（5 等分），纯装饰不产生 testid 节点。
  const minorStepPx = (tickSpacingMs(zoom) * scale) / 5;
  const rulerStyle = {
    '--tick-minor-px': `${minorStepPx}px`,
  } as CSSProperties;

  const resolveMs = (event: MouseEvent<HTMLDivElement>): number => {
    const rect = event.currentTarget.getBoundingClientRect();
    return rulerClientXToMs(event.clientX, rect.left, scale);
  };

  const handleClick = (event: MouseEvent<HTMLDivElement>): void => {
    if (onSeekMs === undefined) {
      return;
    }
    onSeekMs(resolveMs(event));
  };

  const handleDoubleClick = (event: MouseEvent<HTMLDivElement>): void => {
    if (onPlayMs === undefined) {
      return;
    }
    const globalMs = resolveMs(event);
    onSeekMs?.(globalMs);
    onPlayMs(globalMs);
  };

  return (
    <div
      className={cx(
        styles.ruler,
        onSeekMs !== undefined && styles.rulerSeekable,
      )}
      data-testid="studio-ruler"
      style={rulerStyle}
      aria-label="时间刻度尺"
      onClick={handleClick}
      onDoubleClick={handleDoubleClick}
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
