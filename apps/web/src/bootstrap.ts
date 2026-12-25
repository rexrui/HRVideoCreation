/**
 * 组合根装配清单（ADR-0011 §4；目录主权：DEV5-03 与 DEV5-04 可改）。
 *
 * 手动装配、无 DI 容器；React 层经 ServicesContext 取服务，
 * 禁止组件内自行 new 基础设施或直接访问 indexedDB（ADR-0011 §4）。
 *
 * DEV5-03 阶段：六个业务端口 + NavigationPort 接缝的类型面齐备；
 * apps/web 所属四个最小实现已就位，storage/media/audio 三个端口为 null
 * 留位，由后续任务在各自包落地后于 createDefaultServices 内替换。
 */
import type {
  AiGenerationPort,
  AudioPreviewPort,
  MediaProvider,
  MerchantContextPort,
  NavigationPort,
  ProjectStoragePort,
  RenderPort,
} from '@hrvs/core';

import {
  ConstantMerchantContext,
  DisabledWorkbenchNavigation,
  LocalAiGeneration,
  UnsupportedRenderService,
} from './bootstrap/localPorts';

export interface AppServices {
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
  /** MediaProvider：DEV4-01/02 装配 @hrvs/media 的 LocalFileMediaProvider。 */
  media: MediaProvider | null;
  /** AudioPreviewPort：DEV3 音频任务装配 @hrvs/audio 的 WebAudioPreview。 */
  audio: AudioPreviewPort | null;
}

/** 生产装配唯一入口；测试经 <ServicesContext.Provider> 注入 fakes（ADR-0006）。 */
export function createDefaultServices(): AppServices {
  return {
    merchant: new ConstantMerchantContext(),
    navigation: new DisabledWorkbenchNavigation(),
    ai: new LocalAiGeneration(),
    render: new UnsupportedRenderService(),
    storage: null,
    media: null,
    audio: null,
  };
}
