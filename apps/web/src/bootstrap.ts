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
 * - storage：仍为 null，DEV4-03 落地后在此替换为 IdbProjectStorage；
 * - merchant/navigation/ai/render：DEV5-03 四实现保持不变。
 */
import type {
  AiGenerationPort,
  AudioPreviewPort,
  ClipId,
  KernelInstance,
  MediaProvider,
  MerchantContextPort,
  NavigationPort,
  ProjectStoragePort,
  RenderPort,
} from '@hrvs/core';
import type { ObjectUrlRegistry } from '@hrvs/media';
import type { LibraryImportController } from './features/library';

import {
  ConstantMerchantContext,
  DisabledWorkbenchNavigation,
  LocalAiGeneration,
  UnsupportedRenderService,
} from './bootstrap/localPorts';
import { createStudioRuntime } from './bootstrap/studioRuntime';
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
  /** ProjectStoragePort：DEV4-03 装配 @hrvs/storage 的 IdbProjectStorage。 */
  storage: ProjectStoragePort | null;
  /**
   * MediaProvider 门面：@hrvs/media LocalFileMediaProvider 缺口期保持 null；
   * 导入/素材卡片当前由 {@link AppServices.library} facade 与
   * {@link AppServices.urlRegistry} 承担。
   */
  media: MediaProvider | null;
  /** AudioPreviewPort：@hrvs/audio WebAudioPreview（手势内懒创建 AudioContext）。 */
  audio: AudioPreviewPort;
  /** ObjectURL 引用计数注册表（红线 #5；retain/release/liveUrlCount 唯一出口）。 */
  urlRegistry: ObjectUrlRegistry;
  /** DEV4-02 共享导入/素材控制器（素材库面板 controller 与 shell 输入共用）。 */
  library: LibraryImportController;
  /** 导入真实视频文件（shell 隐藏 input 入口；内部委托 library facade）。 */
  importFiles(files: readonly File[]): Promise<ImportFilesOutcome>;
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
  options: StudioRuntimeOptions = {},
): AppServices {
  const runtime = createStudioRuntime(options);

  return {
    kernel: runtime.kernel,
    merchant: new ConstantMerchantContext(),
    navigation: new DisabledWorkbenchNavigation(),
    ai: new LocalAiGeneration(),
    render: new UnsupportedRenderService(),
    storage: null,
    media: null,
    audio: runtime.audio,
    urlRegistry: runtime.registry,
    library: runtime.library,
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
