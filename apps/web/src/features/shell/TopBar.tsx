import type { JSX, ReactNode } from 'react';

import { Button } from '../../components/ui/Button';
import { Tooltip } from '../../components/ui/Tooltip';
import { InlineProjectName } from './InlineProjectName';
import styles from './TopBar.module.css';

export interface TopBarProps {
  projectName: string;
  merchantName: string;
  onCommitName: (validName: string) => void;
  onBack: () => void;
  onBatch: () => void;
  onSave: () => void;
  onExport: () => void;
  /** M1.5-C3：打开「导出视频」对话框（主操作）。 */
  onExportVideo: () => void;
  /** 保存状态指示槽（SaveStatusPill 四态；DEV5-04 持久化接线）。 */
  statusSlot?: ReactNode;
}

/**
 * Studio 顶栏（FR-01-1）：‹ 返回工作台（禁用+Tooltip，OQ-1）｜分隔线｜
 * 作品名内联编辑（D-3）｜商家上下文（MerchantContextPort）｜右侧三动作。
 */
export function TopBar({
  projectName,
  merchantName,
  onCommitName,
  onBack,
  onBatch,
  onSave,
  onExport,
  onExportVideo,
  statusSlot = null,
}: TopBarProps): JSX.Element {
  return (
    <header className={styles.topbar} data-testid="studio-topbar">
      <Tooltip content="工作台将在后续阶段开放" focusableWhenDisabled>
        <button
          type="button"
          className={styles.back}
          data-testid="studio-back-button"
          disabled
          aria-disabled="true"
          onClick={onBack}
        >
          <span aria-hidden="true">‹</span>
          返回工作台
        </button>
      </Tooltip>

      <span className={styles.sep} aria-hidden="true" />

      <InlineProjectName name={projectName} onCommit={onCommitName} />

      <span className={styles.context} data-testid="studio-merchant-context">
        视频编辑 · {merchantName}
      </span>

      <div className={styles.actions}>
        {statusSlot}
        <Button
          variant="secondary"
          data-testid="studio-batch-button"
          onClick={onBatch}
        >
          ▦ 批量操作
        </Button>
        <Button
          variant="secondary"
          data-testid="studio-save-button"
          onClick={onSave}
        >
          保存作品
        </Button>
        <Button
          variant="ghost"
          data-testid="studio-export-button"
          title="导出编辑方案（JSON 参数文件，非视频）"
          onClick={onExport}
        >
          导出 JSON
        </Button>
        <Button
          variant="primary"
          data-testid="studio-export-video-button"
          onClick={onExportVideo}
        >
          ⬇ 导出视频
        </Button>
      </div>
    </header>
  );
}
