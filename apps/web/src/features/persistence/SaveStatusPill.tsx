/**
 * SaveStatusPill —— 自动保存状态指示（契约 §11.3：不弹 Toast，仅状态区显示
 * 保存中/已保存/保存失败）。testid `studio-storage-save-state`（storage 命名空间，
 * 已登记前缀；Q1-03 增补项提请 QA/SA 回写清单），data-state 取 PersistState。
 */
import type { JSX } from 'react';

import type { PersistState } from '@hrvs/core';

import { usePersistence } from './PersistenceProvider';
import styles from './SaveStatusPill.module.css';

const LABELS: Record<PersistState, string> = {
  idle: '',
  saving: '保存中…',
  saved: '已保存',
  failed: '保存失败',
};

export interface SaveStatusPillViewProps {
  readonly state: PersistState;
}

export function SaveStatusPillView({
  state,
}: SaveStatusPillViewProps): JSX.Element {
  return (
    <span
      className={styles.pill}
      data-testid="studio-storage-save-state"
      data-state={state}
      role="status"
      aria-live="polite"
    >
      {LABELS[state]}
    </span>
  );
}

export function SaveStatusPill(): JSX.Element {
  const { persistState } = usePersistence();
  return <SaveStatusPillView state={persistState} />;
}
