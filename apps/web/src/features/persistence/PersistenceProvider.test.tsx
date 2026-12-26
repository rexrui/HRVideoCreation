/**
 * PersistenceProvider + PersistenceLayer 组件测试（Toast 接线/横幅/状态指示/
 * 保存导出动作；TC-PER-004/005/007/008 的 UI 侧）。
 */
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';

import { createEditorKernel } from '@hrvs/core';

import { ToastProvider } from '../../components/ui/Toast';
import { PersistenceLayer } from './PersistenceLayer';
import { PersistenceProvider, usePersistence } from './PersistenceProvider';
import { StorageBannerView } from './StorageBanner';
import { SaveStatusPillView } from './SaveStatusPill';
import { EMPTY_PROJECT_TOAST, SAVE_SUCCESS_TOAST } from './saveProject';
import {
  makeEnvelope,
  makeFakeStorage,
  makeNonEmptyEnvelope,
} from './testHelpers';
import type { EnvelopeBuilder, JsonDownloader } from './types';

function Consumer(): ReactNode {
  const persistence = usePersistence();
  return (
    <div>
      <button type="button" onClick={() => void persistence.save()}>
        trigger-save
      </button>
      <button type="button" onClick={() => void persistence.exportJson()}>
        trigger-export
      </button>
      <button type="button" onClick={() => persistence.retryBanner()}>
        trigger-retry
      </button>
      <PersistenceLayer />
    </div>
  );
}

function renderStudio(
  options: {
    builder?: EnvelopeBuilder;
    storage?: ReturnType<typeof makeFakeStorage>['storage'];
    downloader?: JsonDownloader;
    exportSource?: Parameters<typeof PersistenceProvider>[0]['exportSource'];
    onAvailabilityChange?: (
      cb: (s: 'unknown' | 'available' | 'unavailable') => void,
    ) => () => void;
    initialBanner?: Parameters<typeof PersistenceProvider>[0]['initialBanner'];
  } = {},
) {
  const fake = makeFakeStorage();
  const storage = options.storage ?? fake.storage;
  const builder = options.builder ?? (() => makeNonEmptyEnvelope());
  const kernel = createEditorKernel();
  const exportSource =
    options.exportSource ??
    (() => ({ doc: kernel.getDocument(), media: new Map() }));
  const utils = render(
    <ToastProvider>
      <PersistenceProvider
        storage={
          options.onAvailabilityChange
            ? { ...storage, onAvailabilityChange: options.onAvailabilityChange }
            : storage
        }
        buildEnvelope={builder}
        exportSource={exportSource}
        lifecycle={false}
        {...(options.downloader ? { downloader: options.downloader } : {})}
        {...(options.initialBanner
          ? { initialBanner: options.initialBanner }
          : {})}
      >
        <Consumer />
      </PersistenceProvider>
    </ToastProvider>,
  );
  return { ...utils, fake };
}

describe('PersistenceProvider：保存动作 + Toast（TC-PER-004/005/008）', () => {
  it('非空工程保存成功：快照写入 + 成功 Toast 冻结文案', async () => {
    const { fake } = renderStudio();
    fireEvent.click(screen.getByText('trigger-save'));

    await waitFor(() => {
      expect(fake.saveSnapshot).toHaveBeenCalledTimes(1);
    });
    expect(await screen.findByText(SAVE_SUCCESS_TOAST)).toBeInTheDocument();
  });

  it('空工程：阻止保存并出「请先添加视频」Warning Toast，不写快照', async () => {
    const { fake } = renderStudio({
      builder: () => makeEnvelope({ clips: [] }),
    });
    fireEvent.click(screen.getByText('trigger-save'));
    expect(await screen.findByText(EMPTY_PROJECT_TOAST)).toBeInTheDocument();
    expect(fake.saveSnapshot).not.toHaveBeenCalled();
  });

  it('快照失败：错误 Toast 显示配额文案且不出现成功 Toast', async () => {
    const { fake } = renderStudio();
    const { StorageError } = await import('@hrvs/core');
    fake.saveSnapshot.mockRejectedValueOnce(
      new StorageError('quota', 'QuotaExceededError'),
    );
    fireEvent.click(screen.getByText('trigger-save'));

    // 错误 Toast 精确落在 toast 区域（横幅也含相似文案，故用 within 区分）。
    const toastRegion = await screen.findByTestId('studio-toast-region');
    expect(
      await within(toastRegion).findByText(/保存失败：浏览器本地存储空间不足/),
    ).toBeInTheDocument();
    expect(
      within(toastRegion).queryByText(SAVE_SUCCESS_TOAST),
    ).not.toBeInTheDocument();
    // 同时落下 quota 持久横幅 + 重试按钮（FB-05/06，TC-PER-008）。
    const banner = await screen.findByTestId('studio-storage-banner');
    expect(banner.dataset.state).toBe('quota');
    expect(
      screen.getByTestId('studio-storage-retry-button'),
    ).toBeInTheDocument();
  });
});

describe('PersistenceProvider：导出动作', () => {
  it('exportJson 经注入下载器触发，文件名冻结', async () => {
    const downloadJson = vi.fn<
      (filename: string, text: string) => Promise<void>
    >(async () => undefined);
    renderStudio({
      downloader: { downloadJson },
      builder: () => makeNonEmptyEnvelope(),
    });
    fireEvent.click(screen.getByText('trigger-export'));
    await waitFor(() => expect(downloadJson).toHaveBeenCalledTimes(1));
    expect(downloadJson.mock.calls[0]?.[0]).toBe(
      'AI视频创作工具_编辑方案.json',
    );
  });
});

describe('持久横幅与状态指示（FB-05/06）', () => {
  it('存储不可用健康事件 → unavailable 横幅（内存降级提示）', async () => {
    let emit: (s: 'unknown' | 'available' | 'unavailable') => void = () =>
      undefined;
    renderStudio({
      onAvailabilityChange: (cb) => {
        emit = cb;
        return () => undefined;
      },
    });
    // 初始无横幅。
    expect(
      screen.queryByTestId('studio-storage-banner'),
    ).not.toBeInTheDocument();
    act(() => {
      emit('unavailable');
    });
    const banner = await screen.findByTestId('studio-storage-banner');
    expect(banner.dataset.state).toBe('unavailable');
    expect(banner.getAttribute('role')).toBe('alert');
  });

  it('initialBanner=corrupt 直接渲染（TC-PER-009 损坏降级）', () => {
    renderStudio({
      initialBanner: {
        state: 'corrupt',
        message: '本地工程数据已损坏，已隔离并打开空工程。',
      },
    });
    const banner = screen.getByTestId('studio-storage-banner');
    expect(banner.dataset.state).toBe('corrupt');
    expect(screen.getByText(/已损坏/)).toBeInTheDocument();
  });

  it('StorageBannerView 重试/关闭回调；SaveStatusPillView 状态 data-state', () => {
    const onRetry = vi.fn();
    const onDismiss = vi.fn();
    const { rerender } = render(
      <StorageBannerView
        model={{ state: 'autosave-failed', message: '自动保存失败' }}
        onRetry={onRetry}
        onDismiss={onDismiss}
      />,
    );
    fireEvent.click(screen.getByTestId('studio-storage-retry-button'));
    expect(onRetry).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByLabelText('关闭提示'));
    expect(onDismiss).toHaveBeenCalledTimes(1);

    rerender(<SaveStatusPillView state="saving" />);
    const pill = screen.getByTestId('studio-storage-save-state');
    expect(pill.dataset.state).toBe('saving');
    expect(pill.textContent).toContain('保存中');
    rerender(<SaveStatusPillView state="saved" />);
    expect(pill.dataset.state).toBe('saved');
    expect(pill.textContent).toBe('已保存');
  });

  it('重试按钮触发 retryBanner → autosave.flush（状态回到 saved 后错误横幅移除）', async () => {
    const fake = makeFakeStorage();
    fake.saveCurrent.mockResolvedValue(undefined);
    render(
      <ToastProvider>
        <PersistenceProvider
          storage={fake.storage}
          buildEnvelope={() => makeNonEmptyEnvelope()}
          lifecycle={false}
          initialBanner={{ state: 'autosave-failed', message: '自动保存失败' }}
        >
          <Consumer />
        </PersistenceProvider>
      </ToastProvider>,
    );
    expect(screen.getByTestId('studio-storage-banner')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('studio-storage-retry-button'));
    await waitFor(() => {
      expect(fake.saveCurrent).toHaveBeenCalled();
    });
    await waitFor(() => {
      expect(
        screen.queryByTestId('studio-storage-banner'),
      ).not.toBeInTheDocument();
    });
  });
});
