/**
 * features/library 公共出口（DEV4-02）。
 *
 * DEV5-04 集成期只从本 barrel 引入：
 * - <LibraryPanel kernel services|controller activeTab onRequestImport />
 *   替换 features/shell/LibraryPanel 的 M0 骨架；
 * - createLibraryImportController 与 shell 隐藏 input / 视频轨 drop 共享 facade；
 * - useNativeDropTarget('all') / createStudioDropRouter 供 DEV2-02 视频轨
 *   三类载荷互斥接线（Q1-03 TL-08）；
 * - @hrvs/media 的 ProbeMediaDriver/ObjectUrlRegistry 在 bootstrap 装配后
 *   经 LibraryServices 注入（本特性不直接依赖 @hrvs/media 包，写边界内聚）。
 */

// 接线组件 + 纯视图 + 卡片
export { LibraryPanel } from './LibraryPanel';
export type { LibraryPanelProps } from './LibraryPanel';
export { LibraryView, LIBRARY_EMPTY_TEXT } from './LibraryView';
export type { LibraryViewProps } from './LibraryView';
export { LibraryCard } from './LibraryCard';
export type { LibraryCardProps } from './LibraryCard';

// 内核订阅模型 + 控制器 Hook
export { useLibraryModel, useLibraryImportController } from './useLibraryModel';
export type {
  LibraryModel,
  LibraryCardItem,
  LibraryAssetState,
  UseLibraryModelOptions,
} from './useLibraryModel';

// 导入 facade 工厂（唯一命令/探测编排）
export {
  createLibraryImportController,
  buildProbeAdjustedMessage,
} from './libraryController';
export type {
  LibraryImportController,
  LibraryServices,
  LibraryUrlRegistry,
  LibraryImportSource,
  ImportFilesResult,
  ReimportMediaResult,
  CreateLibraryControllerOptions,
} from './libraryController';

// 三类拖放载荷协议 / 互斥裁决 / 放置 Hook 与路由工厂
export {
  STUDIO_MATERIAL_MIME,
  STUDIO_CLIP_MIME,
  FILES_TYPE,
  readStudioDropPayload,
  writeMaterialDragPayload,
  routeStudioDropPayload,
  createStudioDropRouter,
  useNativeDropTarget,
} from './dropPayload';
export type {
  StudioDropPayload,
  DataTransferLike,
  StudioDropRouterHandlers,
  StudioDropRouter,
  NativeDropAccept,
  NativeDropTargetOptions,
  NativeDropTarget,
} from './dropPayload';

// 纯函数：文件过滤 / 去重键 / MM:SS / 标题映射 / 浏览器 id
export {
  VIDEO_EXTENSIONS,
  PLACEHOLDER_DURATION_MS,
  isMaterialGridTab,
  libraryTitleForTab,
  getFileExtension,
  isVideoFile,
  partitionVideoFiles,
  mediaDedupeKey,
  formatMediaDuration,
  createBrowserIdGenerator,
  defaultClock,
} from './libraryMedia';
export type { PartitionedFiles } from './libraryMedia';
