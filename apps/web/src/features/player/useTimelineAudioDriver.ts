/**
 * useTimelineAudioDriver —— TimelineAudioDriver 的 React 生命周期绑定（M1.5-A2；
 * G1-3 修正：创建/start 移入 effect）。
 *
 * 组合根（EditorShell）持有的唯一 PlaybackController 与 ObjectUrlRegistry 注入；
 * driver 在 effect 内创建并 start（订阅控制器/定时器/pagehide），cleanup 时
 * dispose 并把 driver state 置 null。**不能在 render 阶段的 ref 初始化里
 * start()**：main.tsx 包了 StrictMode，dev 首次挂载走 setup→cleanup(dispose)
 * →re-setup，render 期创建的单例不会重建，会导致 StrictMode 重挂后 driver
 * 停在 disposed（interval/订阅已拆，配乐/分离声消失）。effect 模型下 cleanup
 * 拆掉首个实例，re-setup 创建并启动新实例，生产无 StrictMode 双调用时仅一次。
 * Toast 走 useToast（EditorShell 在 ToastProvider 内）。
 */
import { useEffect, useRef, useState } from 'react';

import type { KernelInstance, MediaId } from '@hrvs/core';
import type { ObjectUrlRegistry } from '@hrvs/media';

import { useToast } from '../../components/ui';
import {
  TimelineAudioDriver,
  TIMELINE_AUDIO_UNAVAILABLE_TOAST,
  type TimelineAudioControllerLike,
} from './timelineAudioDriver';

export function useTimelineAudioDriver(
  kernel: KernelInstance,
  controller: TimelineAudioControllerLike | null | undefined,
  urlRegistry: ObjectUrlRegistry,
): TimelineAudioDriver | null {
  const toast = useToast();
  const toastRef = useRef(toast);
  toastRef.current = toast;
  // 用 state 而非 ref：effect 内创建后触发一次重渲，让返回值/测试观察到活动
  // 实例；cleanup 置 null，StrictMode 重挂后对外始终是当前存活的 driver。
  const [driver, setDriver] = useState<TimelineAudioDriver | null>(null);

  useEffect(() => {
    if (controller === null || controller === undefined) {
      return undefined;
    }
    const instance = new TimelineAudioDriver({
      kernel,
      controller,
      resolveMediaUrl: (mediaId: MediaId) =>
        urlRegistry.getUrl(mediaId) ?? null,
      onUnavailable: () =>
        toastRef.current.warning(TIMELINE_AUDIO_UNAVAILABLE_TOAST),
    });
    instance.start();
    setDriver(instance);
    return () => {
      instance.dispose();
      setDriver(null);
    };
  }, [kernel, controller, urlRegistry]);

  return driver;
}
