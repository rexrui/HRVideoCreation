/**
 * Studio 运行时组合（DEV5-04 组合根主权；ADR-0011 §4 手动装配、无 DI 容器）。
 *
 * 一次 createStudioRuntime 装配 M1 已就绪的真实基础设施：
 * - EditorKernel（@hrvs/core，含历史/FSM/瞬态通道）+ 带合法 uuid 的新建工程；
 * - @hrvs/media：ObjectUrlRegistry（红线 #5 唯一 URL 收口）+
 *   createBrowserProbeMediaDriver（真实 loadedmetadata，§12.3 override 白名单）；
 * - @hrvs/audio：WebAudioPreview（AudioContext 懒创建于用户手势，经 factory seam）；
 * - 素材导入 facade：DEV4-02 features/library createLibraryImportController
 *   （过滤/去重/一条 addClips/探测回写，shell 输入与素材库/拖放共用）；
 * - 片段命令面（./studioCommands）与 ObjectURL 租约对账（./mediaLeaseSync）；
 * - 持久化端口：默认 IdbProjectStorage（启动恢复/InMemory 降级选择在
 *   ./bootstrap.ts bootDefaultServices 异步完成），媒体 Blob 经
 *   ./mediaAssetSync 唯一落盘，调试面合并 idbAssetCount/waitForPersisted。
 *
 * 测试构建（VITE_TEST_HOOKS=1，TSR-4 4174 端口）或 dev server 挂
 * window.__hrvsDebug（契约 §12.1）：liveUrlCount/historyDepth 恒在，
 * probeActivity/probeTimeoutMs 来自探测驱动，idbAssetCount/waitForPersisted/
 * projectCount/refCounts/persistState 来自 storage；生产 preview（4173）不挂。
 * 装配顺序唯一收口于本文件。
 */
import { createEditorKernel, DEBUG_SURFACE_GLOBAL_KEY } from '@hrvs/core';
import type {
  AudioPreviewPort,
  BlobStorageState,
  Clock,
  IdGenerator,
  KernelInstance,
  MediaId,
  MediaProbeDriver,
  PersistState,
  Project,
  ProjectCountBreakdown,
  ProjectStoragePort,
  ProbeDriverOverride,
} from '@hrvs/core';
import { WebAudioPreview } from '@hrvs/audio';
import {
  createBrowserProbeMediaDriver,
  createProbeDebugBindings,
  ObjectUrlRegistry,
  ProbeMediaDriver,
  readBootstrapProbeOverride,
} from '@hrvs/media';
import { IdbProjectStorage } from '@hrvs/storage';

import { createLibraryImportController } from '../features/library';
import type { LibraryImportController } from '../features/library';
import { exportJobDebugRegistry } from '../features/export';
import type { RenderJobSnapshot } from '../features/export';
import type { StorageDebugExtensions } from '../features/persistence/debugBindings';
import { PROJECT_NAME_DEFAULT } from '../features/shell/projectName';
import { createMediaAssetSync } from './mediaAssetSync';
import { createMediaLeaseSync } from './mediaLeaseSync';
import { createStudioCommands } from './studioCommands';
import type { StudioCommands } from './studioCommands';

/** 生产新建工程的 uuid 生成器（IdGenerator seam；裸 uuid，前缀由调用方拼）。 */
export function createCryptoIdGenerator(): IdGenerator {
  return {
    next(): string {
      return globalThis.crypto.randomUUID();
    },
  };
}

/** 生产时钟（Clock seam；epoch ms）。 */
export function createSystemClock(): Clock {
  return { now: () => Date.now() };
}

/** 组合根新建工程：合法 proj_ v4 id + 壳默认作品名（FR-01-3 原型回退名）。 */
export function createDefaultProject(ids: IdGenerator): Project {
  return {
    id: `proj_${ids.next()}`,
    name: PROJECT_NAME_DEFAULT,
    clips: [],
    musicBlocks: [],
    audioBlocks: [],
    captionBlocks: [],
  };
}

export interface StudioRuntimeOptions {
  /** 注入自定义 id 生成器（测试顺序 id）；缺省 crypto.randomUUID。 */
  readonly ids?: IdGenerator | undefined;
  /** 注入时钟（测试确定性）；缺省 Date.now。 */
  readonly clock?: Clock | undefined;
  /** 注入探测驱动（单测脚本驱动）；缺省浏览器真实组合工厂。 */
  readonly driver?: MediaProbeDriver | undefined;
  /** 注入 ObjectURL 注册表（测试计数/隔离/启动恢复预填 Blob）；缺省新建并自动挂 pagehide。 */
  readonly registry?: ObjectUrlRegistry | undefined;
  /** 注入已恢复/测试内核（bootDefaultServices 恢复 __current__ 后传入）；缺省新建空工程内核。 */
  readonly kernel?: KernelInstance | undefined;
  /** 注入持久化端口（测试 fake 或启动恢复选定的 IDB/InMemory）；缺省新建 IdbProjectStorage。 */
  readonly storage?: ProjectStoragePort | undefined;
  /** 注入音频端口（测试 fake）；缺省 WebAudioPreview。 */
  readonly audio?: AudioPreviewPort | undefined;
  /** 显式 §12.3 override；缺省读 window.__hrvsBootstrapOverrides__（仅白名单）。 */
  readonly probeOverride?: ProbeDriverOverride | undefined;
  /** 测试构建：探测超时压到 200ms（TSR-12）；缺省取 VITE_TEST_HOOKS。 */
  readonly testHooks?: boolean | undefined;
  /** 是否挂 window.__hrvsDebug；缺省 dev/test-hooks 构建挂、生产不挂。 */
  readonly attachDebugSurface?: boolean | undefined;
}

export interface StudioRuntime {
  readonly kernel: KernelInstance;
  /** 本运行时的 uuid 生成 seam（M1.5 块命令工厂在 app 侧分配 blk_ id 用）。 */
  readonly ids: IdGenerator;
  readonly registry: ObjectUrlRegistry;
  readonly driver: MediaProbeDriver;
  readonly audio: AudioPreviewPort;
  /** 持久化端口（生产 IdbProjectStorage；IDB 不可用时由 boot 层换 InMemoryProjectStorage）。 */
  readonly storage: ProjectStoragePort;
  /** DEV4-02 共享导入 facade（shell 隐藏 input/素材库/未来拖放同一实例）。 */
  readonly library: LibraryImportController;
  readonly commands: StudioCommands;
  /** 释放运行时资源（在途探测 abort、退订租约/资产对账；注册表 pagehide 清理自持）。 */
  dispose(): void;
}

interface DebugSurfaceBag {
  liveUrlCount(): number;
  /**
   * M1.5-C3 B-2：ObjectUrlRegistry 内存租约的逐 mediaId 引用计数快照
   * （区别于下方 storage 扩展的 IDB 持久化 refCounts）。
   */
  urlLeaseRefCounts?(): Record<string, number>;
  historyDepth(): { readonly past: number; readonly future: number };
  idbAssetCount?(): Promise<number>;
  waitForPersisted?(): Promise<void>;
  projectCount?(): Promise<ProjectCountBreakdown>;
  refCounts?(): Promise<Readonly<Record<string, number>>>;
  blobStorageState?(mediaId: MediaId): BlobStorageState | 'unknown';
  persistState?(): PersistState;
  deleteProject?(id: string): Promise<void>;
  probeActivity?: ReturnType<typeof createProbeDebugBindings>['probeActivity'];
  probeTimeoutMs?: ReturnType<
    typeof createProbeDebugBindings
  >['probeTimeoutMs'];
  /**
   * M1.5-C0 占位（ADR-0012 §C.7/契约 §12）：会话态导出任务列表；
   * C3 接渲染器注册表，当前恒返回 []。类型为 app 层扩展，待下次契约
   * 小改并入 core HrvsDebugSurface（同 persistence deleteProject 口径）。
   */
  renderJobs?(): readonly RenderJobSnapshot[];
}

function shouldAttachDebugSurface(testHooks: boolean): boolean {
  if (typeof window === 'undefined') {
    return false;
  }
  if (testHooks) {
    return true;
  }
  // vite dev server 与 vitest（MODE=test/DEV=true）挂诊断面；生产 build 不挂。
  return import.meta.env?.DEV === true;
}

function attachDebugSurface(runtime: {
  kernel: KernelInstance;
  registry: ObjectUrlRegistry;
  driver: MediaProbeDriver;
  storage: ProjectStoragePort;
  getPersistState: () => PersistState;
}): void {
  const bag: DebugSurfaceBag = {
    liveUrlCount: () => runtime.registry.liveUrlCount(),
    // B-2：ObjectURL 租约层逐 id 引用计数（导出 retain/release 配对的 E2E 证据）。
    urlLeaseRefCounts: () => runtime.registry.leaseRefCounts(),
    historyDepth: () => runtime.kernel.getHistoryDepth(),
    // ADR-0012 §C.7：C3 真实单槽作业注册表（phase/progress/error 快照）。
    renderJobs: () => exportJobDebugRegistry.list(),
  };
  if (runtime.driver instanceof ProbeMediaDriver) {
    Object.assign(bag, createProbeDebugBindings(runtime.driver));
  }

  // §12.1 持久化侧调试面与 probe/liveUrlCount 合并进同一个 window.__hrvsDebug
  // （DEV5-04 最终装配；Idb/InMemory 均提供扩展，缺失时给安全缺省）。
  const debugStorage = runtime.storage as ProjectStoragePort &
    StorageDebugExtensions;
  Object.assign(bag, {
    idbAssetCount: () => debugStorage.idbAssetCount?.() ?? Promise.resolve(0),
    waitForPersisted: () =>
      debugStorage.waitForPersisted?.() ?? Promise.resolve(),
    projectCount: () =>
      debugStorage.projectCount?.() ??
      Promise.resolve({ current: 0, snapshots: 0, quarantined: 0 }),
    refCounts: () => debugStorage.refCounts?.() ?? Promise.resolve({}),
    blobStorageState: (mediaId: MediaId) =>
      debugStorage.blobStorageState?.(mediaId) ?? 'unknown',
    persistState: () => runtime.getPersistState(),
    deleteProject: (id: string) => runtime.storage.deleteProject(id),
  } satisfies Partial<DebugSurfaceBag>);
  const w = window as unknown as Record<string, unknown>;
  // 保留 storage 等后续任务已挂的字段（DEV4-03 将合并同一全局面）。
  const existing = w[DEBUG_SURFACE_GLOBAL_KEY];
  w[DEBUG_SURFACE_GLOBAL_KEY] =
    typeof existing === 'object' && existing !== null
      ? { ...(existing as object), ...bag }
      : bag;
}

/** 生产/测试唯一运行时组合工厂；main.tsx 与测试装配都经此入口。 */
export function createStudioRuntime(
  options: StudioRuntimeOptions = {},
): StudioRuntime {
  const ids = options.ids ?? createCryptoIdGenerator();
  const clock = options.clock ?? createSystemClock();
  const kernel =
    options.kernel ?? createEditorKernel({ doc: createDefaultProject(ids) });
  const registry = options.registry ?? new ObjectUrlRegistry();
  // 持久化端口：同步工厂默认直接构造 IDB（构造期不开库，单测/SSR 安全）；
  // 生产启动的可用性检测/恢复/InMemory 降级在 bootstrap.bootDefaultServices 异步先行。
  const storage = options.storage ?? new IdbProjectStorage();
  let storagePersistState: PersistState = 'idle';
  storage.onPersistState((state) => {
    storagePersistState = state;
  });

  const testHooks =
    options.testHooks ?? import.meta.env?.VITE_TEST_HOOKS === '1';
  const probeOverride =
    options.probeOverride ??
    readBootstrapProbeOverride(
      globalThis as unknown as Record<string, unknown>,
    );
  const driver =
    options.driver ??
    createBrowserProbeMediaDriver({
      testHooks,
      ...(probeOverride !== undefined ? { override: probeOverride } : {}),
    });

  const audio = options.audio ?? new WebAudioPreview();

  // DEV4-02 共享导入 facade：shell 隐藏 input、素材库导入区与后续视频轨拖放
  // 共用同一控制器（会话去重索引/探测代际在实例内闭环）。
  const library = createLibraryImportController({
    kernel,
    services: { probe: driver, urls: registry, ids, clock },
  });
  const commands = createStudioCommands({ kernel, ids });
  // 文档片段引用数 ↔ ObjectURL 租约自动对账（split/删除/undo/redo 生命周期）。
  const leaseSync = createMediaLeaseSync({ kernel, registry });
  // 媒体 Blob/描述符 → assets store 唯一落盘对账（刷新恢复可播放的前置写路径）。
  const assetSync = createMediaAssetSync({ kernel, registry, storage });

  const runtime: StudioRuntime = {
    kernel,
    ids,
    registry,
    driver,
    audio,
    storage,
    library,
    commands,
    dispose(): void {
      assetSync.dispose();
      leaseSync.dispose();
      library.dispose();
    },
  };

  if (options.attachDebugSurface ?? shouldAttachDebugSurface(testHooks)) {
    attachDebugSurface({
      kernel,
      registry,
      driver,
      storage,
      getPersistState: () => storagePersistState,
    });
  }

  return runtime;
}
