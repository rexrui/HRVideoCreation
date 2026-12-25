import type { JSX } from 'react';

import type { ShellTabMeta } from './shellTabs';
import styles from './LibraryPanel.module.css';

export interface LibraryPanelProps {
  tab: ShellTabMeta;
  /** 打开本地文件选择器（导入按钮与空轨道入口共用）。 */
  onRequestImport: () => void;
}

/**
 * 左侧素材库区（FR-02-2）：
 * - 素材/视频拼接：导入入口 + 素材卡网格（卡片由 DEV4-02 填充）+ 空态引导；
 * - 其余 4 Tab：功能面板占位（AI/音频/字幕/剪辑面板由 DEV3-04/DEV2 填充）。
 * 面板标题随 Tab 切换（原型 tab() 标题映射）。
 */
export function LibraryPanel({
  tab,
  onRequestImport,
}: LibraryPanelProps): JSX.Element {
  return (
    <section className={styles.library} data-testid="studio-library">
      <div className={styles.head}>
        <span className={styles.headTitle} data-testid="studio-library-title">
          {tab.libraryTitle}
        </span>
      </div>

      <div className={styles.body}>
        {tab.panel === 'material-grid' ? (
          <div data-testid="studio-material-view">
            <button
              type="button"
              className={styles.importButton}
              data-testid="studio-import-button"
              onClick={onRequestImport}
            >
              <span className={styles.importMain}>
                <i className={styles.plus} aria-hidden="true">
                  +
                </i>
                导入
              </span>
              <small className={styles.importHint}>视频，支持拖动导入</small>
            </button>

            {/* DEV4-02：素材卡片（缩略图/时长/名称/+按钮）渲染于此网格 */}
            <div
              className={styles.materialGrid}
              data-testid="studio-material-grid"
            />

            <p className={styles.noMaterial} data-testid="studio-library-empty">
              导入视频后，可预览、剪辑或拼接素材
            </p>
          </div>
        ) : (
          <div
            className={styles.functionPanel}
            data-testid={`studio-panel-${tab.id}`}
          >
            <span className={styles.functionIcon} aria-hidden="true">
              {tab.icon}
            </span>
            <p className={styles.functionDescription}>{tab.placeholder}</p>
            <span className={styles.placeholderTag}>
              DEV5-03 骨架占位 · 后续任务填充
            </span>
          </div>
        )}
      </div>
    </section>
  );
}
