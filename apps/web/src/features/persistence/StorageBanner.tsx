/**
 * StorageBanner —— 持久化失败/降级持久横幅（Q1-03 FB-05/06；TC-PER-007/009）。
 * testid/属性冻结：
 * - 根 `studio-storage-banner` + `data-state="quota|unavailable|autosave-failed|corrupt"`；
 * - role="alert" 立即播报；
 * - 重试按钮 `studio-storage-retry-button`。
 * 纯展示组件；ConnectedStorageBanner 从 PersistenceProvider 取状态/动作。
 */
import type { JSX } from 'react';

import { usePersistence } from './PersistenceProvider';
import type { StorageBannerModel } from './types';
import styles from './StorageBanner.module.css';

export interface StorageBannerViewProps {
  readonly model: StorageBannerModel;
  readonly onRetry?: () => void;
  readonly onDismiss?: () => void;
}

export function StorageBannerView({
  model,
  onRetry,
  onDismiss,
}: StorageBannerViewProps): JSX.Element {
  return (
    <div
      className={styles.banner}
      data-testid="studio-storage-banner"
      data-state={model.state}
      role="alert"
    >
      <span className={styles.message}>{model.message}</span>
      {onRetry ? (
        <button
          type="button"
          className={styles.retry}
          data-testid="studio-storage-retry-button"
          onClick={onRetry}
        >
          重试
        </button>
      ) : null}
      {onDismiss ? (
        <button
          type="button"
          className={styles.close}
          aria-label="关闭提示"
          onClick={onDismiss}
        >
          ×
        </button>
      ) : null}
    </div>
  );
}

/** 接 PersistenceProvider 的横幅（无 banner 时不渲染）。 */
export function StorageBanner(): JSX.Element | null {
  const { banner, retryBanner, clearBanner } = usePersistence();
  if (banner === null) return null;
  return (
    <StorageBannerView
      model={banner}
      onRetry={retryBanner}
      onDismiss={clearBanner}
    />
  );
}
