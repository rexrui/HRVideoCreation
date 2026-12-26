/**
 * 视频剪辑薄面板（DEV2-02；Q1-03 EDIT-01/02/03；TSR-5 §1-5 裁决归属 timeline）。
 *
 * 「在播放位置分割」是与时间轴工具条 TL-19 `studio-split-button` **同一
 * splitClip 命令的两个入口**（FR-08-7）：本组件只渲染入口与禁用投影，
 * 命令构造/dispatch 由 TimelineKernel 的 onSplit 收口（DEV5-04 把本组件挂进
 * shell 的 `studio-panel-cut` Tab 容器，并在点 TL-19 时先切到本 Tab）。
 *
 * 边界：trim 字段/Inspector（INSP-05～10）归 DEV3-03 features/inspector，
 * 本面板不吸收裁剪表单。
 */
import type { JSX } from 'react';

import { Button } from '../../components/ui/Button';
import styles from './Timeline.module.css';

export interface CutPanelProps {
  /** 无选中片段时 false（与 TL-19 同一选择器派生）。 */
  readonly canSplit: boolean;
  /** 与 TimelineView/TimelineKernel 的 onSplit 同一回调。 */
  readonly onSplit?: (() => void) | undefined;
}

export function CutPanel({ canSplit, onSplit }: CutPanelProps): JSX.Element {
  return (
    <div className={styles.cutPanel} data-testid="studio-edit-panel">
      <p className={styles.editHint} data-testid="studio-edit-hint">
        在当前播放位置分割选中片段；播放头不在片段开区间时，将按片段中点分割。
      </p>
      {/* FR-M15-05/B5.2：拼接心智迁移说明（testid 待 QA-1 契约 v2 冻结）。 */}
      <p className={styles.editHint} data-testid="studio-edit-join-hint">
        导入多段视频即自动首尾相接，拖动片段可调整顺序。
      </p>
      <Button
        variant="primary"
        size="sm"
        data-testid="studio-split-clip-button"
        disabled={!canSplit}
        onClick={onSplit}
      >
        在播放位置分割
      </Button>
    </div>
  );
}
