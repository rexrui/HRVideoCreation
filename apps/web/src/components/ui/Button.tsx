import type { ButtonHTMLAttributes, JSX } from 'react';

import { cx } from '../../lib/cx';
import styles from './Button.module.css';

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger';
export type ButtonSize = 'sm' | 'md' | 'lg';

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  /** 撑满父容器宽度。 */
  block?: boolean;
  /** 仅图标按钮（方形留白）；无障碍名称请用 aria-label。 */
  iconOnly?: boolean;
}

/**
 * 公共按钮（DEV5-03）：token 化样式，variant/size 满足顶栏、对话框、
 * 面板与时间轴条后续任务复用；不引组件库（ADR-0002）。
 */
export function Button({
  variant = 'secondary',
  size = 'md',
  block = false,
  iconOnly = false,
  className,
  type = 'button',
  ...rest
}: ButtonProps): JSX.Element {
  return (
    <button
      type={type}
      className={cx(
        styles.button,
        styles[variant],
        styles[size],
        block && styles.block,
        iconOnly && styles.iconOnly,
        className,
      )}
      {...rest}
    />
  );
}
