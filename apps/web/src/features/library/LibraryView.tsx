/**
 * 素材库纯投影视图（DEV4-02；对标 timeline/Timeline.tsx 的「无内核状态视图」）。
 *
 * 所有数据与回调由 props 注入；本组件不直接接触 kernel/媒体端口，可独立渲染
 * 做四态/拖放/空态组件测试。接线版见 ./LibraryPanel.tsx（kernel + 控制器）。
 *
 * testid 严格对应 Q1-03 §2.3：
 * LIB-01 studio-library / LIB-02 studio-material-view / LIB-03 studio-library-title /
 * LIB-04 studio-import-button / LIB-05 studio-import-zone(data-drop-active) /
 * LIB-06 studio-material-grid / LIB-07 studio-library-empty。
 */
import type { JSX, ReactNode } from 'react';

import type { MediaId } from '@hrvs/core';

import { cx } from '../../lib/cx';
import { LibraryCard } from './LibraryCard';
import type { NativeDropTarget } from './dropPayload';
import { isMaterialGridTab } from './libraryMedia';
import type { LibraryCardItem } from './useLibraryModel';
import styles from './LibraryPanel.module.css';

/** LIB-07 冻结空池文案（无句号版本，变更须走 Q1-03 清单流程）。 */
export const LIBRARY_EMPTY_TEXT = '导入视频后，可预览、剪辑或拼接素材';

export interface LibraryViewProps {
  /** LIB-03 标题（由 useLibraryModel.libraryTitleForTab 派生）。 */
  readonly title: string;
  readonly activeTab: string;
  readonly cards: readonly LibraryCardItem[];
  /** LIB-05 导入区 dragover 高亮（同时镜像到导入按钮 data-drop-active）。 */
  readonly dropActive?: boolean | undefined;
  readonly onImportClick?: (() => void) | undefined;
  readonly onCardSelect: (mediaId: MediaId) => void;
  readonly onCardAdd: (mediaId: MediaId) => void;
  readonly onCardReimport?: ((mediaId: MediaId) => void) | undefined;
  /** useNativeDropTarget 返回的放置处理器（挂在 studio-import-zone）。 */
  readonly zoneDragHandlers?: NativeDropTarget['dragHandlers'] | undefined;
  /** 非素材网格 Tab（cut/ai/music/caption）的功能面板内容（DEV3-04/DEV5-04 注入）。 */
  readonly functionPanel?: ReactNode | undefined;
  readonly className?: string | undefined;
}

export function LibraryView({
  title,
  activeTab,
  cards,
  dropActive = false,
  onImportClick,
  onCardSelect,
  onCardAdd,
  onCardReimport,
  zoneDragHandlers,
  functionPanel,
  className,
}: LibraryViewProps): JSX.Element {
  const materialGrid = isMaterialGridTab(activeTab);

  return (
    <section
      className={cx(styles.library, className)}
      data-testid="studio-library"
      aria-label="素材库"
    >
      <div className={styles.head}>
        <span className={styles.headTitle} data-testid="studio-library-title">
          {title}
        </span>
      </div>

      <div className={styles.body}>
        {materialGrid ? (
          <div
            data-testid="studio-material-view"
            className={styles.materialView}
          >
            {/*
              LIB-05：导入区宿主。data-drop-active 挂在 zone（Q1-03 §1.4 点名），
              同时镜像到 LIB-04 按钮（LIB-05 允许以 studio-import-button 为根）。
              拖放处理器挂 zone：按钮是其子节点，事件冒泡统一收口。
            */}
            <div
              className={cx(
                styles.importZone,
                dropActive && styles.importZoneActive,
              )}
              data-testid="studio-import-zone"
              {...(dropActive ? { 'data-drop-active': 'true' } : {})}
              {...zoneDragHandlers}
            >
              <button
                type="button"
                className={cx(
                  styles.importButton,
                  dropActive && styles.importButtonActive,
                )}
                data-testid="studio-import-button"
                {...(dropActive ? { 'data-drop-active': 'true' } : {})}
                onClick={onImportClick}
              >
                <span className={styles.importMain}>
                  <i className={styles.plus} aria-hidden="true">
                    +
                  </i>
                  导入
                </span>
                <small className={styles.importHint}>视频，支持拖动导入</small>
              </button>
            </div>

            <div
              className={styles.materialGrid}
              data-testid="studio-material-grid"
            >
              {cards.map((card) => (
                <LibraryCard
                  key={card.mediaId}
                  card={card}
                  onSelect={onCardSelect}
                  onAdd={onCardAdd}
                  {...(onCardReimport !== undefined
                    ? { onReimport: onCardReimport }
                    : {})}
                />
              ))}
            </div>

            {cards.length === 0 ? (
              <p
                className={styles.noMaterial}
                data-testid="studio-library-empty"
              >
                {LIBRARY_EMPTY_TEXT}
              </p>
            ) : null}
          </div>
        ) : (
          <div
            className={styles.functionPanel}
            data-testid={`studio-panel-${activeTab}`}
          >
            {functionPanel ?? null}
          </div>
        )}
      </div>
    </section>
  );
}
