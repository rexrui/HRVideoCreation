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
 * - 片段命令面（./studioCommands）与 ObjectURL 租约对账（./mediaLeaseSync）。
 *
 * 测试构建（VITE_TEST_HOOKS=1，TSR-4 4174 端口）或 dev server 挂
 * window.__hrvsDebug（契约 §12.1）：liveUrlCount/historyDepth 恒在，
 * probeActivity/probeTimeoutMs 来自探测驱动；生产 preview（4173）不挂。
 * DEV4-03 落地后在此追加 storage 端口与 IDB 调试面，装配顺序唯一收口于本文件。
 */
import { createEditorKernel, DEBUG_SURFACE_GLOBAL_KEY } from '@hrvs/core';
import type {
  AudioPreviewPort,
  Clock,
  IdGenerator,
  KernelInstance,
  MediaProbeDriver,
  ProbeDriverOverride,
  Project,
} from '@hrvs/core';
import { WebAudioPreview } from '@hrvs/audio';
import { DEFAULT_VOLUME } from '@hrvs/constants';
import {
  createBrowserProbeMediaDriver,
  createProbeDebugBindings,
  ObjectUrlRegistry,
  ProbeMediaDriver,
  readBootstrapProbeOverride,
} from '@hrvs/media';

import { createLibraryImportController } from '../features/library';
import type { LibraryImportController } from '../features/library';
import { PROJECT_NAME_DEFAULT } from '../features/shell/projectName';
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
    music: { musicId: null, volume: DEFAULT_VOLUME },
    caption: { text: '', styleId: null },
  };
}

export interface StudioRuntimeOptions {
  /** 注入自定义 id 生成器（测试顺序 id）；缺省 crypto.randomUUID。 */
  readonly ids?: IdGenerator | undefined;
  /** 注入时钟（测试确定性）；缺省 Date.now。 */
  readonly clock?: Clock | undefined;
  /** 注入探测驱动（单测脚本驱动）；缺省浏览器真实组合工厂。 */
  readonly driver?: MediaProbeDriver | undefined;
  /** 注入 ObjectURL 注册表（测试计数/隔离）；缺省新建并自动挂 pagehide。 */
  readonly registry?: ObjectUrlRegistry | undefined;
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
  readonly registry: ObjectUrlRegistry;
  readonly driver: MediaProbeDriver;
  readonly audio: AudioPreviewPort;
  /** DEV4-02 共享导入 facade（shell 隐藏 input/素材库/未来拖放同一实例）。 */
  readonly library: LibraryImportController;
  readonly commands: StudioCommands;
  /** 释放运行时资源（在途探测 abort、退订租约对账；注册表 pagehide 清理自持）。 */
  dispose(): void;
}

interface DebugSurfaceBag {
  liveUrlCount(): number;
  historyDepth(): { readonly past: number; readonly future: number };
  probeActivity?: ReturnType<typeof createProbeDebugBindings>['probeActivity'];
  probeTimeoutMs?: ReturnType<
    typeof createProbeDebugBindings
  >['probeTimeoutMs'];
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
}): void {
  const bag: DebugSurfaceBag = {
    liveUrlCount: () => runtime.registry.liveUrlCount(),
    historyDepth: () => runtime.kernel.getHistoryDepth(),
  };
  if (runtime.driver instanceof ProbeMediaDriver) {
    Object.assign(bag, createProbeDebugBindings(runtime.driver));
  }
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
  const kernel = createEditorKernel({ doc: createDefaultProject(ids) });
  const registry = options.registry ?? new ObjectUrlRegistry();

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

  const runtime: StudioRuntime = {
    kernel,
    registry,
    driver,
    audio,
    library,
    commands,
    dispose(): void {
      leaseSync.dispose();
      library.dispose();
    },
  };

  if (options.attachDebugSurface ?? shouldAttachDebugSurface(testHooks)) {
    attachDebugSurface(runtime);
  }

  return runtime;
}
