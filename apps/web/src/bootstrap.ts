/**
 * 组合根装配清单（ADR-0011 §4；目录主权：DEV5-03 与 DEV5-04 可改）。
 *
 * 手动装配、无 DI 容器；React 层经 ServicesContext 取服务，
 * 禁止组件内自行 new 基础设施或直接访问 indexedDB（ADR-0011 §4）。
 *
 * DEV5-04 M1 集成期装配状态：
 * - kernel：createEditorKernel 真实内核（历史/选择器/FSM/瞬态通道）；
 * - media 运行时：ObjectUrlRegistry + createBrowserProbeMediaDriver 在
 *   ./bootstrap/studioRuntime 装配，导入编排见 ./bootstrap/importMedia
 *   （@hrvs/media 的 LocalFileMediaProvider 门面在当前基线尚缺——
 *   ADR-0011 §3.2/契约 §9.2 缺口，已登记给 DEV4 owner；就绪后导入面
 *   无缝换为 MediaProvider，kernel 命令/回写顺序不变）；
 * - audio：WebAudioPreview 经 AudioPreviewPort 装配（AudioContext 懒创建）；
 * - storage：仍为 null，DEV4-03 落地后在此替换为 IdbProjectStorage；
 * - merchant/navigation/ai/render：DEV5-03 四实现保持不变。
 */
import type {
  AiGenerationPort,
  AudioPreviewPort,
  KernelInstance,
  MediaProvider,
  MerchantContextPort,
  NavigationPort,
  ProjectStoragePort,
  RenderPort,
} from '@hrvs/core';
import type { ObjectUrlRegistry } from '@hrvs/media';

import {
  ConstantMerchantContext,
  DisabledWorkbenchNavigation,
  LocalAiGeneration,
  UnsupportedRenderService,
} from './bootstrap/localPorts';
import { createStudioRuntime } from './bootstrap/studioRuntime';
import type { StudioRuntimeOptions } from './bootstrap/studioRuntime';
import type { ImportFilesOutcome } from './bootstrap/importMedia';
import type { StudioCommandResult } from './bootstrap/studioCommands';

export type { ImportFilesOutcome } from './bootstrap/importMedia';
export type { StudioCommandResult } from './bootstrap/studioCommands';
export type { StudioRuntimeOptions } from './bootstrap/studioRuntime';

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
   * 导入当前由 {@link AppServices.importFiles} 应用层编排承担。
   * DEV4-02 素材库卡片直接使用 {@link AppServices.urlRegistry} 取播放 URL。
   */
  media: MediaProvider | null;
  /** AudioPreviewPort：@hrvs/audio WebAudioPreview（手势内懒创建 AudioContext）。 */
  audio: AudioPreviewPort;
  /** ObjectURL 引用计数注册表（红线 #5；retain/release/liveUrlCount 唯一出口）。 */
  urlRegistry: ObjectUrlRegistry;
  /** 导入真实视频文件：过滤→addClips→retain→探测回写（返回 Toast 汇总）。 */
  importFiles(files: readonly File[]): Promise<ImportFilesOutcome>;
  /** 在播放头分割选中片段（core splitClip 命令；拒绝返回 reason）。 */
  splitAtPlayhead(): StudioCommandResult;
  /** 删除选中片段（core deleteClips 命令）。 */
  deleteSelected(): StudioCommandResult;
  /** 选中片段前移/后移一条（core reorderClips 命令；DnD 排序归 DEV2-02）。 */
  moveSelected(delta: -1 | 1): StudioCommandResult;
  /** 释放运行时（在途探测 abort；测试卸载/页面生命周期收口）。 */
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
    importFiles: (files) => runtime.importer.importFiles(files),
    splitAtPlayhead: () => runtime.commands.splitAtPlayhead(),
    deleteSelected: () => runtime.commands.deleteSelected(),
    moveSelected: (delta) => runtime.commands.moveSelected(delta),
    dispose: () => runtime.dispose(),
  };
}
