/**
 * 组合根装配清单（ADR-0011 §4；目录主权：DEV5-03 与 DEV5-04 可改）。
 *
 * 手动装配、无 DI 容器；React 层经 ServicesContext 取服务，
 * 禁止组件内自行 new 基础设施或直接访问 indexedDB（ADR-0011 §4）。
 *
 * DEV5-04 M1 集成期装配状态：
 * - kernel：createEditorKernel 真实内核（历史/选择器/FSM/瞬态通道）；
 * - 素材导入：DEV4-02 features/library 的 createLibraryImportController
 *   作为唯一导入 facade（过滤/会话去重/一条 addClips/探测回写/裁剪提示），
 *   shell 隐藏 input、素材库导入区与后续视频轨拖放共用同一实例；
 * - media 运行时：ObjectUrlRegistry + createBrowserProbeMediaDriver 在
 *   ./bootstrap/studioRuntime 装配；@hrvs/media 的 LocalFileMediaProvider
 *   门面类（ADR-0011 §3.2/契约 §9.2）仍缺，MediaProvider 端口保持 null；
 * - audio：WebAudioPreview 经 AudioPreviewPort 装配（AudioContext 懒创建）；
 * - storage：默认 IdbProjectStorage（#42）；生产启动经 {@link bootDefaultServices}
 *   先 restoreOnBoot 恢复 __current__/重建 Blob URL，IDB 不可用时换
 *   InMemoryProjectStorage 并由 App 挂 StorageBanner；
 * - merchant/navigation/ai/render：DEV5-03 四实现保持不变。
 */
import { createEditorKernel } from '@hrvs/core';
import type {
  AiGenerationPort,
  AudioPreviewPort,
  ClipId,
  IdGenerator,
  KernelInstance,
  MediaId,
  MediaProvider,
  MerchantContextPort,
  NavigationPort,
  ProjectStoragePort,
  RenderPort,
} from '@hrvs/core';
import { ObjectUrlRegistry } from '@hrvs/media';
import { IdbProjectStorage, InMemoryProjectStorage } from '@hrvs/storage';
import type { LibraryImportController } from './features/library';
import {
  CORRUPT_CURRENT_BANNER,
  MEMORY_DEGRADED_BANNER,
} from './features/persistence';
import type { StorageBannerModel } from './features/persistence';
import { restoreOnBoot } from './features/persistence/restore';
import type { BootRestore } from './features/persistence/restore';

import {
  ConstantMerchantContext,
  DisabledWorkbenchNavigation,
  LocalAiGeneration,
  UnsupportedRenderService,
} from './bootstrap/localPorts';
import {
  createCryptoIdGenerator,
  createDefaultProject,
  createStudioRuntime,
} from './bootstrap/studioRuntime';
import type { StudioRuntimeOptions } from './bootstrap/studioRuntime';
import type { StudioCommandResult } from './bootstrap/studioCommands';

export type { StudioCommandResult } from './bootstrap/studioCommands';
export type { StudioRuntimeOptions } from './bootstrap/studioRuntime';

/** shell 隐藏文件输入路径的导入结果 Toast 汇总（适配 DEV4-02 facade）。 */
export interface ImportFilesOutcome {
  /** 实际入工程的文件/片段数。 */
  readonly accepted: number;
  /** 被类型过滤跳过的文件数。 */
  readonly skippedCount: number;
  /** 探测失败数（DEV4-02 facade 以描述符四态承载，当前汇总恒 0，保留字段）。 */
  readonly failedCount: number;
  readonly clipIds: readonly ClipId[];
  /** 探测 ready 后的裁剪自动调整提示（FR-03-4 b 冻结文案）。 */
  readonly adjustedMessages: readonly string[];
}

/**
 * 启动恢复只读快照（Q1-03 v1.1 乙SA 会签裁决④，P1-missing/TC-PER-017）：
 * 恢复在 React 树外由 {@link bootDefaultServices} 经 restoreOnBoot 完成，
 * missingMediaIds（§11.6/§11.8 reconcileMediaSources 产出）以此快照经
 * ServicesContext 供 EditorShell 读取；禁止在 Provider/组件内二次 restore。
 */
export interface AppBootRestoreSnapshot {
  /** 启动双源对账判定缺失的 mediaId 集合；无恢复/空工程为空集。 */
  readonly missingMediaIds: ReadonlySet<MediaId>;
}

/** 同步 createDefaultServices 的可选注入（生产由 bootDefaultServices 填恢复快照）。 */
export interface CreateAppServicesOptions extends StudioRuntimeOptions {
  readonly bootRestore?: AppBootRestoreSnapshot | undefined;
}

const EMPTY_BOOT_RESTORE: AppBootRestoreSnapshot = {
  missingMediaIds: new Set<MediaId>(),
};

export interface AppServices {
  /** 真实编辑器内核（DEV1-02/03；TimelineKernel/ClipInspector 唯一注入面）。 */
  kernel: KernelInstance;
  /** 商家上下文（FR-01-4，ConstantMerchantContext）。 */
  merchant: MerchantContextPort;
  /** 返回工作台接缝（FR-01-2，P1 禁用 no-op）。 */
  navigation: NavigationPort;
  /** AI 占位片段（FR-12，LocalAiGeneration）。 */
  ai: AiGenerationPort;
  /** 渲染端口（P1 UnsupportedRenderService，显式 unsupported）。 */
  render: RenderPort;
  /** ProjectStoragePort：生产 IdbProjectStorage（启动降级时为 InMemoryProjectStorage）。 */
  storage: ProjectStoragePort;
  /**
   * MediaProvider 门面：@hrvs/media LocalFileMediaProvider 缺口期保持 null；
   * 导入/素材卡片当前由 {@link AppServices.library} facade 与
   * {@link AppServices.urlRegistry} 承担。
   */
  media: MediaProvider | null;
  /** AudioPreviewPort：@hrvs/audio WebAudioPreview（手势内懒创建 AudioContext）。 */
  audio: AudioPreviewPort;
  /** M1.5：uuid 生成 seam（面板/块命令在 app 侧分配 blk_ id 用）。 */
  ids: IdGenerator;
  /** ObjectURL 引用计数注册表（红线 #5；retain/release/liveUrlCount 唯一出口）。 */
  urlRegistry: ObjectUrlRegistry;
  /** DEV4-02 共享导入/素材控制器（素材库面板 controller 与 shell 输入共用）。 */
  library: LibraryImportController;
  /** 导入真实视频文件（shell 隐藏 input 入口；内部委托 library facade）。 */
  importFiles(files: readonly File[]): Promise<ImportFilesOutcome>;
  /**
   * 启动恢复只读快照（Q1-03 v1.1 裁决④）：EditorShell 取
   * bootRestore.missingMediaIds 驱动 TL-11/LIB-16；运行时重导恢复由 shell
   * 本地集合维护，不回写本快照。
   */
  readonly bootRestore: AppBootRestoreSnapshot;
  /** 在播放头分割选中片段（core splitClip 命令；拒绝返回 reason）。 */
  splitAtPlayhead(): StudioCommandResult;
  /** 删除选中片段（core deleteClips 命令）。 */
  deleteSelected(): StudioCommandResult;
  /** 选中片段前移/后移一条（core reorderClips 命令；DnD 排序归 DEV2-02）。 */
  moveSelected(delta: -1 | 1): StudioCommandResult;
  /** 释放运行时（在途探测 abort/退订；测试卸载/页面生命周期收口）。 */
  dispose(): void;
}

/**
 * 生产装配唯一入口；测试经 options 注入脚本驱动/fake 服务（ADR-0006），
 * 或经 <ServicesContext.Provider> 整体注入自制 AppServices。
 */
export function createDefaultServices(
  options: CreateAppServicesOptions = {},
): AppServices {
  const runtime = createStudioRuntime(options);

  return {
    kernel: runtime.kernel,
    merchant: new ConstantMerchantContext(),
    navigation: new DisabledWorkbenchNavigation(),
    ai: new LocalAiGeneration(),
    render: new UnsupportedRenderService(),
    storage: runtime.storage,
    media: null,
    audio: runtime.audio,
    ids: runtime.ids,
    urlRegistry: runtime.registry,
    library: runtime.library,
    bootRestore: options.bootRestore ?? EMPTY_BOOT_RESTORE,
    importFiles: async (files) => {
      const result = await runtime.library.importFiles(files, 'file-input');
      return {
        accepted: result.importedCount,
        skippedCount: result.skippedCount,
        failedCount: 0,
        clipIds: result.createdClipIds,
        adjustedMessages: result.adjustedMessages,
      };
    },
    splitAtPlayhead: () => runtime.commands.splitAtPlayhead(),
    deleteSelected: () => runtime.commands.deleteSelected(),
    moveSelected: (delta) => runtime.commands.moveSelected(delta),
    dispose: () => runtime.dispose(),
  };
}

/** 存储实现健康面的结构化最小面（Idb/InMemory 均提供；fake 可缺省）。 */
type AvailabilityStorage = ProjectStoragePort & {
  getAvailability?: () => 'unknown' | 'available' | 'unavailable';
};

export interface BootDefaultServicesResult {
  /** 已完成启动恢复/Blob URL 重建的应用服务（直接交给 <App services>）。 */
  readonly services: AppServices;
  /** 启动期横幅模型（内存降级/损坏隔离）；无则 null，由 PersistenceProvider 挂载。 */
  readonly initialBanner: StorageBannerModel | null;
  readonly restored: BootRestore;
  /** true=IDB 不可用，已切换 InMemoryProjectStorage（刷新丢失模式）。 */
  readonly memoryDegraded: boolean;
}

/**
 * 生产启动唯一异步装配入口（main.tsx）：先恢复后建内核——
 * 1. 打开/探测 IdbProjectStorage 并 restoreOnBoot（startup 对账 + __current__ +
 *    §11.8 双源对账）；IDB 无 factory/打开被拒（availability=unavailable）→
 *    换 InMemoryProjectStorage 并给 unavailable 横幅；
 * 2. 恢复出的 Blob 经 ObjectUrlRegistry.retain(mediaId, blob) 重建 ObjectURL；
 * 3. 以恢复文档建内核，信封 media[] 描述符经 descriptor-updated 灌回内核媒体表
 *    （再保存信封/导出 DTO 需要 MediaRef；缺失资产无 Blob，播放器走占位）；
 * 4. 复用 {@link createDefaultServices} 唯一同步装配（注入 kernel/registry/storage，
 *    不产生第二实例/第二 timer）。
 * 任何存储异常都已在 restoreOnBoot 内收敛为 empty/failure，不阻断应用启动。
 */
export async function bootDefaultServices(
  options: StudioRuntimeOptions = {},
): Promise<BootDefaultServicesResult> {
  const idb: AvailabilityStorage = options.storage ?? new IdbProjectStorage();
  const restored = await restoreOnBoot(idb);
  const memoryDegraded = idb.getAvailability?.() === 'unavailable';
  const storage: ProjectStoragePort = memoryDegraded
    ? new InMemoryProjectStorage()
    : idb;

  const registry = options.registry ?? new ObjectUrlRegistry();
  for (const [mediaId, blob] of restored.blobs) {
    registry.retain(mediaId, blob);
  }

  const ids = options.ids ?? createCryptoIdGenerator();
  const kernel =
    options.kernel ??
    createEditorKernel({
      doc: restored.project ?? createDefaultProject(ids),
      ids,
    });
  for (const media of restored.envelope?.media ?? []) {
    kernel.dispatchTransient({ type: 'descriptor-updated', media });
  }

  const services = createDefaultServices({
    ...options,
    ids,
    kernel,
    registry,
    storage,
    // Q1-03 v1.1 裁决④：唯一 missingMediaIds 启动快照源（reconcile 产物）。
    bootRestore: {
      missingMediaIds: new Set<MediaId>(restored.missingMediaIds),
    },
  });

  const initialBanner: StorageBannerModel | null = memoryDegraded
    ? MEMORY_DEGRADED_BANNER
    : restored.kind === 'failure'
      ? CORRUPT_CURRENT_BANNER
      : null;

  return { services, initialBanner, restored, memoryDegraded };
}
