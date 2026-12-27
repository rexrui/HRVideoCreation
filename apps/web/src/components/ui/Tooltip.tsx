import { cloneElement, useId } from 'react';
import type { JSX, ReactElement, ReactNode } from 'react';

import { cx } from '../../lib/cx';
import styles from './Tooltip.module.css';

export interface TooltipProps {
  content: ReactNode;
  children: ReactElement<{ 'aria-describedby'?: string }>;
  side?: 'top' | 'bottom';
  /**
   * 触发器为 disabled 按钮时，按钮本身不进 Tab 序列也不接收焦点；
   * 开启后外层包裹可聚焦，键盘聚焦包裹层同样呈现 tooltip。
   */
  focusableWhenDisabled?: boolean;
}

/**
 * 轻量 Tooltip（DEV5-03）：纯 CSS hover/focus-within 呈现，
 * role="tooltip" + aria-describedby 关联；无浮层库、无 portal。
 */
export function Tooltip({
  content,
  children,
  side = 'top',
  focusableWhenDisabled = false,
}: TooltipProps): JSX.Element {
  const tooltipId = useId();
  const existing = children.props['aria-describedby'];
  const trigger = cloneElement(children, {
    'aria-describedby': existing ? `${existing} ${tooltipId}` : tooltipId,
  });

  return (
    <span
      className={cx(styles.wrapper, focusableWhenDisabled && styles.focusable)}
      tabIndex={focusableWhenDisabled ? 0 : undefined}
    >
      {trigger}
      <span
        role="tooltip"
        id={tooltipId}
        className={cx(styles.bubble, styles[side])}
      >
        {content}
      </span>
    </span>
  );
}
