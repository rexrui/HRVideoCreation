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
 * 左侧工具轨 6 Tab（FR-02-1/3）：素材/视频剪辑/视频拼接/AI素材/音频/动态字幕。
 * 只负责激活态与切换事件；「视频拼接」打开文件选择器等副作用由 EditorShell 编排。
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
