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
      }),
  );

  // 文档态变更（命令/undo/探测回写）→ FSM documentChanged。
  useEffect(() => {
    controller.syncDocument();
  }, [controller, options.doc]);

  // 外部选中变化 → FSM select；初始 id 已在构造器消费，跳过首帧重复 select。
  const lastSelectedRef = useRef<ClipId | null>(options.selectedClipId ?? null);
  useEffect(() => {
    const next = options.selectedClipId ?? null;
    if (next !== lastSelectedRef.current) {
      lastSelectedRef.current = next;
      controller.selectClip(next);
    }
  }, [controller, options.selectedClipId]);

  // 卸载清理：停 rAF、移除 video 与全部监听。
  useEffect(() => () => controller.dispose(), [controller]);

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
