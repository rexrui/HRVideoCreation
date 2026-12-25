/**
 * 素材库面板（DEV4-02 接线组件；FR-03/FR-04；Q1-03 §2.3）。
 *
 * 组合方式（对标 features/inspector/ClipInspector.tsx）：
 * - 唯一写路径经 LibraryImportController → core addClips 命令 / 瞬态探测通道，
 *   组件不直接改 kernel 文档态、不直接 new ObjectURL/探测 video；
 * - kernel 必传（DEV1-02 KernelInstance）；媒体运行时二选一注入：
 *   1) services：面板自建控制器并在卸载时 dispose（组件测试/独立挂载）；
 *   2) controller：DEV5-04 组合根创建的共享实例（shell 隐藏 input、视频轨
 *      drop 与面板共用同一导入 facade，ADR-0005 §4），销毁归组合根；
 * - 隐藏文件输入 studio-file-input 归 features/shell/EditorShell（SHELL-15
 *   全页唯一），导入按钮仅经 onRequestImport 打开它；多选属性由该 input 保证；
 * - 视频轨 studio-video-track 的放置接线在 DEV2-02/DEV5-04（本目录提供
 *   useNativeDropTarget('all')/createStudioDropRouter 工厂，不改 features/timeline）。
 */
import { useEffect, useMemo } from 'react';
import type { JSX, ReactNode } from 'react';

import type { MediaId } from '@hrvs/core';

import { useToast } from '../../components/ui';
import type { ToastApi } from '../../components/ui/Toast';
import { LibraryView } from './LibraryView';
import { useNativeDropTarget } from './dropPayload';
import {
  createLibraryImportController,
  type ImportFilesResult,
  type LibraryImportController,
  type LibraryServices,
} from './libraryController';
import { useLibraryModel } from './useLibraryModel';

export interface LibraryPanelProps {
  readonly kernel: Parameters<typeof useLibraryModel>[0];
  /** 媒体端口（@hrvs/media 组合由 DEV5-04 注入）；与 controller 二选一。 */
  readonly services?: LibraryServices | undefined;
  /** 共享导入控制器（DEV5-04 组合根创建；传入后面板不负责 dispose）。 */
  readonly controller?: LibraryImportController | undefined;
  /** 受控激活 Tab（shell activeTab）；缺省读内核会话 activeTab。 */
  readonly activeTab?: string | null | undefined;
  /** DEV4-03 缺失资产集合（LIB-16）。 */
  readonly missingMediaIds?: ReadonlySet<MediaId> | undefined;
  /** 打开全局 SHELL-15 隐藏文件选择器（LIB-04 点击）。 */
  readonly onRequestImport?: (() => void) | undefined;
  /** LIB-16 重新导入；缺省回退 onRequestImport（打开同一文件选择器）。 */
  readonly onReimportMedia?: ((mediaId: MediaId) => void) | undefined;
  /** 非素材 Tab 的功能面板（DEV3-04/DEV5-04 注入 studio-panel-<id> 内容）。 */
  readonly functionPanel?: ReactNode | undefined;
  readonly className?: string | undefined;
}

/** FR-03-3/D-2 与 FR-03-4 b 的冻结 Toast 文案收口（FB-03）。 */
function reportImportResult(result: ImportFilesResult, toast: ToastApi): void {
  if (result.skippedCount > 0) {
    toast.warning(`已跳过 ${result.skippedCount} 个非视频文件`);
  }
  for (const message of result.adjustedMessages) {
    toast.warning(message);
  }
}

export function LibraryPanel({
  kernel,
  services,
  controller: externalController,
  ...rest
}: LibraryPanelProps): JSX.Element {
  // 所有 Hook 在提前 throw 之前无条件执行（rules-of-hooks）。
  const ownController = useMemo<LibraryImportController | null>(
    () =>
      externalController === undefined && services !== undefined
        ? createLibraryImportController({ kernel, services })
        : null,
    [externalController, services, kernel],
  );
  useEffect(() => {
    return () => {
      ownController?.dispose();
    };
  }, [ownController]);

  const controller = externalController ?? ownController;
  if (controller === null) {
    throw new Error(
      'LibraryPanel 需要注入 controller 或 services（媒体运行时端口，DEV5-04 装配 @hrvs/media）',
    );
  }

  return (
    <LibraryPanelConnected kernel={kernel} controller={controller} {...rest} />
  );
}

interface ConnectedProps {
  readonly kernel: LibraryPanelProps['kernel'];
  readonly controller: LibraryImportController;
  readonly activeTab?: string | null | undefined;
  readonly missingMediaIds?: ReadonlySet<MediaId> | undefined;
  readonly onRequestImport?: (() => void) | undefined;
  readonly onReimportMedia?: ((mediaId: MediaId) => void) | undefined;
  readonly functionPanel?: ReactNode | undefined;
  readonly className?: string | undefined;
}

function LibraryPanelConnected({
  kernel,
  controller,
  activeTab,
  missingMediaIds,
  onRequestImport,
  onReimportMedia,
  functionPanel,
  className,
}: ConnectedProps): JSX.Element {
  const toast = useToast();
  const model = useLibraryModel(kernel, controller.urls, {
    activeTab,
    ...(missingMediaIds !== undefined ? { missingMediaIds } : {}),
  });

  // LIB-05：导入区仅接受 OS 文件；内部 material/clip 载荷互斥忽略。
  const { dropActive, dragHandlers } = useNativeDropTarget({
    accept: 'files-only',
    onDropPayload: (payload) => {
      if (payload.kind !== 'os-files') {
        return;
      }
      void controller
        .importFiles(payload.files, 'import-zone')
        .then((result) => reportImportResult(result, toast));
    },
  });

  const handleReimport = (mediaId: MediaId): void => {
    if (onReimportMedia) {
      onReimportMedia(mediaId);
    } else {
      onRequestImport?.();
    }
  };

  return (
    <LibraryView
      title={model.title}
      activeTab={model.activeTab}
      cards={model.cards}
      dropActive={dropActive}
      onImportClick={onRequestImport}
      onCardSelect={(mediaId) => controller.selectMediaCard(mediaId)}
      onCardAdd={(mediaId) => controller.addMediaToTimeline(mediaId)}
      onCardReimport={handleReimport}
      zoneDragHandlers={dragHandlers}
      functionPanel={functionPanel}
      className={className}
    />
  );
}
