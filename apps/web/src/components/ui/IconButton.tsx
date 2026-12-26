import type { ButtonHTMLAttributes, JSX, ReactNode } from 'react';

import { Button } from './Button';
import type { ButtonSize, ButtonVariant } from './Button';

export interface IconButtonProps extends Omit<
  ButtonHTMLAttributes<HTMLButtonElement>,
  'children'
> {
  /** 无障碍名称（必填）；同时作为原生 title 的兜底。 */
  label: string;
  icon: ReactNode;
  variant?: ButtonVariant;
  size?: ButtonSize;
}

/**
 * 图标按钮（WBS DEV5-03 公共组件）：强制 aria-label，
 * 供顶栏动作、时间轴条与对话框关闭等场景使用。
 */
export function IconButton({
  label,
  icon,
  variant = 'ghost',
  size = 'md',
  title,
  ...rest
}: IconButtonProps): JSX.Element {
  return (
    <Button
      variant={variant}
      size={size}
      iconOnly
      aria-label={label}
      title={title ?? label}
      {...rest}
    >
      {icon}
    </Button>
  );
}
