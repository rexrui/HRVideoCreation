/**
 * @hrvs/storage —— IndexedDB v1 持久化实现（DEV4-03；数据契约 §9.1/§11/§12）。
 *
 * 公开面：
 * - {@link IdbProjectStorage}：ProjectStoragePort 的 IDB 实现（组合根装配）；
 * - {@link InMemoryProjectStorage}：IDB 不可用时的内存降级 + 特性层测试假实现；
 * - 纯函数/类型：键空间判定、引用计数、隔离记录构造、错误分类（单测与调试复用）。
 *
 * 边界：本包不 import React、不访问 window（IDBFactory 经选项注入或取 globalThis）；
 * 不实现 ProjectStoragePort 之外的写业务流程（自动保存节流/Toast/导出归
 * apps/web/src/features/persistence）。
 */
export {
  IdbProjectStorage,
  type IdbProjectStorageOptions,
  type StoredAssetRecord,
  type StorageAvailability,
  type StartupReconcileReport,
  type RestoreCurrentResult,
} from './IdbProjectStorage';

export {
  InMemoryProjectStorage,
  type InMemoryProjectStorageOptions,
} from './InMemoryProjectStorage';

export {
  CURRENT_SLOT_LOGICAL_PROJECT_ID,
  isSnapshotKey,
  isQuarantineRow,
  isEditorRow,
  normalizeCurrentRowForParse,
  collectEnvelopeMediaIds,
  computePersistedRefCounts,
  compareSnapshotRows,
  type ProjectsRow,
} from './projectKeys';

export {
  buildQuarantineRecord,
  detectSchemaVersion,
  type BuildQuarantineInput,
} from './quarantine';

export { toStorageError, isQuotaError } from './errors';

export { getGlobalIdbFactory, type StorageIdbFactory } from './idbHelpers';
