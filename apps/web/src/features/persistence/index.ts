/**
 * @features/persistence —— DEV4-03 持久化最小 UI 接线公开面。
 * 组合根（DEV5-04 bootstrap/EditorShell）消费：
 * - PersistenceProvider/usePersistence：自动保存、保存/导出动作、横幅状态；
 * - PersistenceLayer/StorageBanner/SaveStatusPill：最小 UI；
 * - restoreOnBoot：启动恢复（内核创建前）；
 * - createPersistenceDebugBindings/mountPersistenceDebugSurface：§12 调试面；
 * - AutosaveController/attachAutosaveLifecycle/saveCurrentProject/exportProjectJson：
 *   框架无关核心，可供组合根/测试直接使用。
 */
export { AutosaveController } from './autosave';
export type { AutosaveControllerDeps } from './autosave';
export { attachAutosaveLifecycle } from './lifecycle';
export type { PageLifecycleTarget } from './lifecycle';

export {
  saveCurrentProject,
  isEmptyEnvelope,
  saveErrorMessage,
  SAVE_SUCCESS_TOAST,
  EMPTY_PROJECT_TOAST,
  SAVE_QUOTA_ERROR_TOAST,
  SAVE_IO_ERROR_TOAST,
} from './saveProject';
export type { SaveProjectDeps, SaveProjectResult } from './saveProject';

export {
  exportProjectJson,
  buildExportJson,
  createRegistryJsonDownloader,
  EXPORT_JSON_FILENAME,
} from './exportProject';
export type { ExportProjectDeps } from './exportProject';

export { restoreOnBoot } from './restore';
export type { BootRestore, RestorableStorage, RestoreLike } from './restore';

export {
  createPersistenceDebugBindings,
  mountPersistenceDebugSurface,
} from './debugBindings';
export type {
  PersistenceDebugDeps,
  PersistenceDebugBindings,
  StorageDebugExtensions,
} from './debugBindings';

export {
  PersistenceProvider,
  usePersistence,
  usePersistenceOptional,
  MEMORY_DEGRADED_BANNER,
  CORRUPT_CURRENT_BANNER,
} from './PersistenceProvider';
export type {
  PersistenceApi,
  PersistenceProviderProps,
} from './PersistenceProvider';

export { PersistenceLayer } from './PersistenceLayer';
export { StorageBanner, StorageBannerView } from './StorageBanner';
export type { StorageBannerViewProps } from './StorageBanner';
export { SaveStatusPill, SaveStatusPillView } from './SaveStatusPill';
export type { SaveStatusPillViewProps } from './SaveStatusPill';

export type {
  EnvelopeBuilder,
  ExportSource,
  ExportSourceProvider,
  JsonDownloader,
  TempUrlOwner,
  StorageBannerState,
  StorageBannerModel,
} from './types';
