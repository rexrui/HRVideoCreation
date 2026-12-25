/**
 * window.__hrvsDebug 持久化侧绑定（契约 §12.1；HOOK-01/02/04/05/09）。
 *
 * 只生产绑定对象，挂载/门控（dev/test 挂 window、生产保留计数不挂）归
 * apps/web 组合根（DEV5-04/bootstrap 主权）。组合根把 media 的 liveUrlCount、
 * 内核的 historyDepth 与本绑定合并为完整 HrvsDebugSurface。
 */
import type {
  BlobStorageState,
  HrvsDebugSurface,
  MediaId,
  PersistState,
  ProjectCountBreakdown,
  ProjectStoragePort,
} from '@hrvs/core';

/**
 * 持久化调试绑定形状（契约 §12.1 + TSR5 会签冻结的 HOOK-09 deleteProject；
 * deleteProject 待乙SA 下次契约小改并入 core HrvsDebugSurface 类型，故此处
 * 先显式声明，结构与未来表面兼容）。
 */
export interface PersistenceDebugBindings {
  idbAssetCount(): Promise<number>;
  projectCount(): Promise<ProjectCountBreakdown>;
  refCounts(): Promise<Readonly<Record<string, number>>>;
  /** HOOK-09：透传 ProjectStoragePort.deleteProject（TC-PER-011/016）。 */
  deleteProject(id: string): Promise<void>;
  persistState(): PersistState;
  blobStorageState(mediaId: MediaId): BlobStorageState | 'unknown';
  waitForPersisted(): Promise<void>;
  /** HOOK-01（组合根注入 media 注册表后存在）。 */
  liveUrlCount?(): number;
  /** HOOK-03（组合根注入内核后存在）。 */
  historyDepth?(): { readonly past: number; readonly future: number };
}

/** 存储实现的调试计数扩展（IdbProjectStorage/InMemoryProjectStorage 均提供）。 */
export interface StorageDebugExtensions {
  idbAssetCount?(): Promise<number>;
  projectCount?(): Promise<ProjectCountBreakdown>;
  refCounts?(): Promise<Readonly<Record<string, number>>>;
  blobStorageState?(mediaId: MediaId): BlobStorageState | 'unknown';
  waitForPersisted?(): Promise<void>;
}

export interface PersistenceDebugDeps {
  readonly storage: ProjectStoragePort & StorageDebugExtensions;
  readonly getPersistState: () => PersistState;
  /** HOOK-01：ObjectUrlRegistry.liveUrlCount（组合根注入）。 */
  readonly liveUrlCount?: () => number;
  /** HOOK-03：内核 historyDepth（组合根注入）。 */
  readonly historyDepth?: () => {
    readonly past: number;
    readonly future: number;
  };
}

/** 构造持久化调试绑定；缺失扩展时给安全缺省（不抛到 QA 调用）。 */
export function createPersistenceDebugBindings(
  deps: PersistenceDebugDeps,
): PersistenceDebugBindings {
  const { storage } = deps;
  return {
    idbAssetCount: () => storage.idbAssetCount?.() ?? Promise.resolve(0),
    projectCount: () =>
      storage.projectCount?.() ??
      Promise.resolve({ current: 0, snapshots: 0, quarantined: 0 }),
    refCounts: () => storage.refCounts?.() ?? Promise.resolve({}),
    deleteProject: (id: string) => storage.deleteProject(id),
    persistState: () => deps.getPersistState(),
    blobStorageState: (mediaId: MediaId) =>
      storage.blobStorageState?.(mediaId) ?? 'unknown',
    waitForPersisted: () => storage.waitForPersisted?.() ?? Promise.resolve(),
    ...(deps.liveUrlCount ? { liveUrlCount: deps.liveUrlCount } : {}),
    ...(deps.historyDepth ? { historyDepth: deps.historyDepth } : {}),
  };
}

/**
 * 合并挂载到 window.__hrvsDebug（组合根在 dev/test 构建调用一次）。
 * 已存在表面（其他任务先挂）时做方法级合并，不覆盖既有非持久化方法。
 */
export function mountPersistenceDebugSurface(
  bindings: Partial<HrvsDebugSurface> | PersistenceDebugBindings,
): void {
  const g = globalThis as unknown as {
    window?: { __hrvsDebug?: Partial<HrvsDebugSurface> };
  };
  if (!g.window) return;
  g.window.__hrvsDebug = {
    ...(g.window.__hrvsDebug ?? {}),
    ...(bindings as Partial<HrvsDebugSurface>),
  };
}
