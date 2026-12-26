import type { JSX } from 'react';

import { cx } from '../../lib/cx';
import { SHELL_TABS } from './shellTabs';
import type { ShellTabId } from './shellTabs';
import styles from './ToolRail.module.css';

export interface ToolRailProps {
  active: ShellTabId;
  onSelect: (id: ShellTabId) => void;
}

/**
 * 左侧工具轨 5 Tab（FR-M15-05/FR-02-1/3，TC-M15-033）：
 * 素材/视频剪辑/AI素材/音频/动态字幕（「视频拼接」M1.5-A3 退役，edTool=1 不复用）。
 * 只负责激活态与切换事件；无切 Tab 副作用。
 */
export function ToolRail({ active, onSelect }: ToolRailProps): JSX.Element {
  return (
    <nav
      className={styles.rail}
      aria-label="编辑工具"
      data-testid="studio-tool-rail"
    >
      {SHELL_TABS.map((tab) => {
        const isActive = tab.id === active;
        return (
          <button
            key={tab.id}
            type="button"
            className={cx(styles.tab, isActive && styles.active)}
            data-studio-tab={tab.id}
            data-edtool={tab.edTool}
            aria-pressed={isActive}
            aria-current={isActive ? 'page' : undefined}
            title={tab.label}
            onClick={() => onSelect(tab.id)}
          >
            {tab.icon}
            <span>{tab.label}</span>
          </button>
        );
      })}
    </nav>
  );
}
