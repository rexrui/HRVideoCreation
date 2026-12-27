/**
 * PersistenceLayer —— 可直接放入 EditorShell 的最小持久化 UI 片段
 * （横幅 + 保存状态指示）。保存/导出按钮由 DEV5-04 在 TopBar 经
 * usePersistence().save/exportJson 接线（SHELL-09/10）。
 */
import type { JSX } from 'react';

import { SaveStatusPill } from './SaveStatusPill';
import { StorageBanner } from './StorageBanner';

export function PersistenceLayer(): JSX.Element {
  return (
    <>
      <StorageBanner />
      <SaveStatusPill />
    </>
  );
}
