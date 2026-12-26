/**
 * useTimelineAudioDriver —— TimelineAudioDriver 的 React 生命周期绑定（M1.5-A2）。
 *
 * 组合根（EditorShell）持有的唯一 PlaybackController 与 ObjectUrlRegistry 注入；
 * driver 在首次渲染创建并 start（订阅控制器/定时器/pagehide），真实卸载 dispose。
 * 与 useStudioPlayback 同模式：ref 持有一次性有状态对象，StrictMode 重挂由
 * 各资源幂等/重建兜底。Toast 走 useToast（EditorShell 在 ToastProvider 内）。
 */
import { useEffect, useRef } from 'react';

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
  const driverRef = useRef<TimelineAudioDriver | null>(null);

  if (
    driverRef.current === null &&
    controller !== null &&
    controller !== undefined
  ) {
    driverRef.current = new TimelineAudioDriver({
      kernel,
      controller,
      resolveMediaUrl: (mediaId: MediaId) =>
        urlRegistry.getUrl(mediaId) ?? null,
      onUnavailable: () =>
        toastRef.current.warning(TIMELINE_AUDIO_UNAVAILABLE_TOAST),
    }).start();
  }

  useEffect(
    () => () => {
      driverRef.current?.dispose();
    },
    [],
  );

  return driverRef.current;
}
