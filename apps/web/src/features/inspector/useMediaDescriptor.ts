/**
 * 订阅内核媒体描述符（M1.5-A2 从 ClipInspector 抽出共用）：
 * 探测态/素材名/时长上界均走 kernel 独立 media 订阅通道，与文档订阅分离。
 */
import { useSyncExternalStore } from 'react';

import type { KernelInstance, MediaId, MediaRef } from '@hrvs/core';

export function useMediaDescriptor(
  kernel: KernelInstance,
  mediaId: MediaId | null,
): MediaRef | null {
  return useSyncExternalStore(
    (listener) => kernel.subscribeMedia(listener),
    () => (mediaId === null ? null : kernel.getMediaDescriptor(mediaId)),
  );
}
