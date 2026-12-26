/**
 * 素材库卡片（DEV4-02；FR-04-2/4；Q1-03 §2.3 LIB-08～16）。
 *
 * 契约要点：
 * - 根节点 studio-media-card 必备 data-media-id（稳定身份，禁下标）与
 *   data-probe-state 四态、data-selected 双值；
 * - 缩略图为本地 `<video preload="metadata" muted playsinline>`（LIB-09），
 *   src 只来自 @hrvs/media 注册表托管 URL（不在 UI createObjectURL）；
 * - 时长仅 ready 渲染 MM:SS（LIB-10）；pending/unknown/failed 各有状态标记
 *   （LIB-13/14/15，冻结中文文案）；缺失资产渲染 LIB-16 重新导入按钮；
 * - 右下角「+」（LIB-12）是独立按钮：stopPropagation，避免触发卡片选中；
 * - 卡片本体可聚焦，Enter/Space 等价点击选中（ADR-0005 §2.2 键盘可达补充；
 *   主键盘追加路径始终是「+」按钮本身）；
 * - dragstart 写入 application/x-studio-material（FR-04-4/TC-IMP-011）。
 */
import type {
  DragEvent as ReactDragEvent,
  JSX,
  KeyboardEvent,
  MouseEvent as ReactMouseEvent,
} from 'react';

import type { MediaId } from '@hrvs/core';

import { cx } from '../../lib/cx';
import { formatMediaDuration } from './libraryMedia';
import { writeMaterialDragPayload } from './dropPayload';
import type { LibraryCardItem } from './useLibraryModel';
import styles from './LibraryPanel.module.css';

/**
 * LIB-16/Q1-03 v1.1 增补 S1 权威缺失句（与 timeline CLIP_MISSING_HINT_TEXT
 * 同源逐字；跨特性不互相 import，各自持有冻结文案）。无句末标点。
 */
export const MATERIAL_MISSING_TEXT = '素材未完成本地保存，请重新导入';

export interface LibraryCardProps {
  readonly card: LibraryCardItem;
  readonly onSelect: (mediaId: MediaId) => void;
  readonly onAdd: (mediaId: MediaId) => void;
  readonly onReimport?: ((mediaId: MediaId) => void) | undefined;
}

export function LibraryCard({
  card,
  onSelect,
  onAdd,
  onReimport,
}: LibraryCardProps): JSX.Element {
  const {
    mediaId,
    name,
    probeState,
    durationMs,
    thumbUrl,
    assetState,
    selected,
  } = card;
  const missing = assetState === 'missing';

  const handleDragStart = (event: ReactDragEvent<HTMLDivElement>): void => {
    writeMaterialDragPayload(event.dataTransfer, mediaId);
    event.dataTransfer.effectAllowed = 'copy';
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.target !== event.currentTarget) {
      return;
    }
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      onSelect(mediaId);
    }
  };

  const handleReimport = (event: ReactMouseEvent<HTMLButtonElement>): void => {
    event.stopPropagation();
    onReimport?.(mediaId);
  };

  return (
    <div
      className={cx(
        styles.card,
        selected && styles.cardSelected,
        missing && styles.cardMissing,
      )}
      data-testid="studio-media-card"
      data-media-id={mediaId}
      data-probe-state={probeState}
      data-asset-state={assetState}
      data-selected={selected ? 'true' : 'false'}
      aria-pressed={selected}
      tabIndex={0}
      role="button"
      aria-label={`素材 ${name}`}
      draggable
      onClick={() => onSelect(mediaId)}
      onKeyDown={handleKeyDown}
      onDragStart={handleDragStart}
    >
      <div className={styles.thumb} data-testid="studio-media-thumb">
        {thumbUrl !== undefined ? (
          <video
            className={styles.thumbVideo}
            src={thumbUrl}
            preload="metadata"
            muted
            playsInline
            aria-hidden="true"
            tabIndex={-1}
          />
        ) : (
          <div className={styles.thumbPlaceholder} aria-hidden="true" />
        )}

        {probeState === 'ready' && durationMs !== null ? (
          <span className={styles.duration} data-testid="studio-media-duration">
            {formatMediaDuration(durationMs)}
          </span>
        ) : null}

        {probeState === 'pending' ? (
          <span
            className={styles.statePending}
            data-testid="studio-media-state-pending"
          >
            读取中
          </span>
        ) : null}

        {probeState === 'unknown-duration' ? (
          <span
            className={styles.stateUnknown}
            data-testid="studio-media-state-unknown"
          >
            时长未知
          </span>
        ) : null}

        {probeState === 'failed' ? (
          <span
            className={styles.stateFailed}
            data-testid="studio-media-state-failed"
          >
            无法预览
          </span>
        ) : null}

        {missing ? (
          // Q1-03 v1.1 §2.2：studio-material-missing 是 S1 说明句 + 重导按钮的
          // 缺失内容容器；卡根 data-asset-state="missing" 为状态主锚点。
          <div
            className={styles.materialMissing}
            data-testid="studio-material-missing"
          >
            <span className={styles.materialMissingText}>
              {MATERIAL_MISSING_TEXT}
            </span>
            <button
              type="button"
              className={styles.reimportButton}
              data-testid="studio-reimport-button"
              data-media-id={mediaId}
              onClick={handleReimport}
            >
              重新导入
            </button>
          </div>
        ) : null}
      </div>

      <div className={styles.cardFooter}>
        <span
          className={styles.name}
          data-testid="studio-media-name"
          title={name}
        >
          {name}
        </span>
        <button
          type="button"
          className={styles.addButton}
          data-testid="studio-media-add-button"
          aria-label={`将 ${name} 添加到时间轴`}
          draggable={false}
          onClick={(event) => {
            event.stopPropagation();
            onAdd(mediaId);
          }}
        >
          +
        </button>
      </div>
    </div>
  );
}
