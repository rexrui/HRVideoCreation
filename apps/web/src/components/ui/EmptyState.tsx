import type { JSX, ReactNode } from 'react';

import { cx } from '../../lib/cx';
import styles from './EmptyState.module.css';

export interface EmptyStateProps {
  title: string;
  description?: string;
  icon?: ReactNode;
  action?: ReactNode;
  testId?: string;
  titleAs?: 'h1' | 'h2' | 'h3' | 'p';
  className?: string | undefined;
}

/**
 * 公共空态（WBS DEV5-03）：素材库空引导、播放器空工程、
 * 功能面板占位等统一结构；testId 由调用方按选择器契约指定。
 */
export function EmptyState({
  title,
  description,
  icon,
  action,
  testId,
  titleAs: TitleTag = 'h2',
  className,
}: EmptyStateProps): JSX.Element {
  return (
    <div className={cx(styles.empty, className)} data-testid={testId}>
      {icon ? (
        <span className={styles.icon} aria-hidden="true">
          {icon}
        </span>
      ) : null}
      <TitleTag className={styles.title}>{title}</TitleTag>
      {description ? <p className={styles.description}>{description}</p> : null}
      {action ? <div className={styles.action}>{action}</div> : null}
    </div>
  );
}
