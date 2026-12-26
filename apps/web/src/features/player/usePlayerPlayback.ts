/**
 * React 绑定：PlaybackController 生命周期 + 细粒度订阅（DEV3-01；ADR-0004）。
 *
 * - 控制器在 useState 初始化器中创建一次，卸载时 dispose（StrictMode 双挂载
 *   由控制器 attachHost/dispose 幂等兜底）；
 * - doc 变化 → documentChanged（裁剪/删除/排序/undo 后 FSM 重钳）；
 * - selectedClipId 外部变化（时间轴/上下段/Inspector）→ FSM select 回起点；
 * - 组件不直接订阅整快照，而用 {@link usePlayerSelector} 按原始值选择
 *   playState/globalMs/尺寸等，播放头 60fps 只重渲染时间码/播放头叶子节点。
 */
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';

import type { ClipId, Project } from '@hrvs/core';

import { PlaybackController } from './PlaybackController';
import type { PlaybackSnapshot } from './PlaybackController';
import type {
  PlaybackKernelSink,
  PlaybackVideoFactory,
  PlayerSourceResolver,
  RafDriver,
} from './playerSeams';

export interface UsePlayerPlaybackOptions {
  readonly doc: Project;
  readonly selectedClipId?: ClipId | null | undefined;
  readonly videoFactory: PlaybackVideoFactory;
  readonly resolveSource: PlayerSourceResolver['resolveSource'];
  readonly kernelSink?: PlaybackKernelSink | null | undefined;
  readonly raf?: RafDriver | undefined;
  readonly onUnavailableClip?: ((clipId: ClipId) => void) | undefined;
  readonly onVideoError?: ((clipId: ClipId) => void) | undefined;
  /**
   * M1.5 §C.5：连播自动接续换段时的选中回声（组合根接 kernel.setSelectedClip）。
   * 手动 select/seek 的回流由本 hook 的 selectedClipId 回声防护拦截，不走此口。
   */
  readonly onActiveClipChange?: ((clipId: ClipId) => void) | undefined;
  /**
   * TC-PLY-002：组合根（shell）持有的唯一共享控制器。传入时本 hook 直接复用，
   * 不再新建、卸载时也不 dispose（生命周期归组合根）；缺省保持组件自测的自建模式。
   */
  readonly controller?: PlaybackController | null | undefined;
}

export interface PlayerPlaybackApi {
  readonly controller: PlaybackController;
  /** 直接作为承载 video 的空 div 的 ref 回调（controller.attachHost 稳定引用）。 */
  readonly hostRef: (host: HTMLElement | null) => void;
}

export function usePlayerPlayback(
  options: UsePlayerPlaybackOptions,
): PlayerPlaybackApi {
  // 最新 props 经 ref 读入，控制器构造一次即可，避免闭包捕获旧 doc/resolver。
  const optionsRef = useRef(options);
  optionsRef.current = options;

  const [controller] = useState<PlaybackController>(
    () =>
      options.controller ??
      new PlaybackController({
        getDocument: () => optionsRef.current.doc,
        videoFactory: options.videoFactory,
        resolveSource: (clip) => optionsRef.current.resolveSource(clip),
        initialClipId: options.selectedClipId ?? null,
        kernelSink: options.kernelSink ?? null,
        raf: options.raf,
        onUnavailableClip: (clip) =>
          optionsRef.current.onUnavailableClip?.(clip.id),
        onVideoError: (clip) => optionsRef.current.onVideoError?.(clip.id),
        onActiveClipChange: (clipId) =>
          optionsRef.current.onActiveClipChange?.(clipId),
      }),
  );
  // 外部注入的控制器由组合根负责 dispose；自建控制器仍在卸载时清理。
  const ownsController =
    options.controller === undefined || options.controller === null;

  // 文档态变更（命令/undo/探测回写）→ FSM documentChanged。
  useEffect(() => {
    controller.syncDocument();
  }, [controller, options.doc]);

  // 外部选中变化 → FSM select；初始 id 已在构造器消费，跳过首帧重复 select。
  const lastSelectedRef = useRef<ClipId | null>(options.selectedClipId ?? null);
  useEffect(() => {
    const next = options.selectedClipId ?? null;
    if (next === lastSelectedRef.current) return;
    lastSelectedRef.current = next;
    // TC-PLY-002：刻度尺跨片段 seek 在点击处理中已先行经 seekGlobal 把 FSM
    // 切到目标片段（携带精确 localMs 与 source 域 currentTime）；随后内核
    // selectedClipId 回流若再 selectClip，会按 FR-09-4 把位置重置到片段起点。
    // FSM 当前片段已是目标 id 时，这次回流是 seek 的回声，跳过重置。
    if (controller.getSnapshot().state.clipId === next) return;
    controller.selectClip(next);
  }, [controller, options.selectedClipId]);

  // 卸载清理：停 rAF、移除 video 与全部监听（仅清理本 hook 自建的控制器）。
  useEffect(() => {
    if (!ownsController) return undefined;
    return () => controller.dispose();
  }, [controller, ownsController]);

  return { controller, hostRef: controller.attachHost };
}

/**
 * 细粒度订阅：selector 返回原始值（或稳定引用），仅当选中值变化时重渲染。
 * 播放中 globalMs 每帧变化，只有时间码/播放头叶子订阅它；播放按钮订阅
 * playState，画框订阅尺寸/可用性，互不连累。
 */
export function usePlayerSelector<T>(
  controller: PlaybackController,
  selector: (snapshot: PlaybackSnapshot) => T,
): T {
  return useSyncExternalStore(controller.subscribe, () =>
    selector(controller.getSnapshot()),
  );
}
