import type { JSX } from 'react';

import { Button } from '../../components/ui/Button';
import { EmptyState } from '../../components/ui/EmptyState';
import { IconButton } from '../../components/ui/IconButton';
import styles from './PlayerArea.module.css';

export interface PlayerAreaProps {
  onRequestImport: () => void;
}

/**
 * 右侧播放器区骨架（FR-05 宿主）：画布空态 + 传输条占位。
 * 视频元素/播放语义/比例画框由 DEV3-01 接入；当前控件禁用，时间显示初始零值。
 * data-testid="editor-empty-state" 与 h1「空项目」延续 M0 冒烟契约（e2e smoke）。
 */
export function PlayerArea({ onRequestImport }: PlayerAreaProps): JSX.Element {
  return (
    <section className={styles.player} data-testid="studio-player">
      <div className={styles.canvas}>
        <EmptyState
          testId="editor-empty-state"
          titleAs="h1"
          title="空项目"
          description="点击导入素材，开启剪辑"
          action={
            <Button
              variant="secondary"
              size="sm"
              className={styles.importAction}
              data-testid="studio-preview-import"
              onClick={onRequestImport}
            >
              <span aria-hidden="true">＋</span> 导入
            </Button>
          }
        />
      </div>

      <div className={styles.transport} data-testid="studio-transport">
        <span className={styles.time} data-testid="studio-time">
          00:00:00 / 00:00:00
        </span>
        <div className={styles.play}>
          <IconButton label="上一段" icon="|◀" size="sm" disabled />
          <IconButton
            label="播放 / 暂停"
            icon="▶"
            size="md"
            disabled
            data-testid="studio-play-button"
          />
          <IconButton label="下一段" icon="▶|" size="sm" disabled />
        </div>
        <div className={styles.view}>
          <IconButton label="全屏预览" icon="⛶" size="sm" disabled />
          <select
            className={styles.ratioSelect}
            aria-label="画面比例"
            data-testid="studio-ratio-select"
            defaultValue="9:16"
            disabled
          >
            <option value="9:16">画面比例 9:16</option>
            <option value="16:9">16:9</option>
            <option value="1:1">1:1</option>
            <option value="source">原画比例</option>
          </select>
        </div>
      </div>
    </section>
  );
}
