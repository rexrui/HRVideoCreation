/**
 * 花字位置命令收口（M1.5-B1；PRD §B3.3/§C.3）。
 *
 * KernelCaptionOverlay 经本 hook 把 CaptionOverlay（纯投影组件，零 dispatch）
 * 的松手/双击/键盘提交对到 core `createMoveCaptionPositionCommand`：
 * - 拖拽整条手势一个 gestureId（coalesce `capos:${gestureId}`，历史恰一条）；
 * - 双击重置/键盘微调每次独立 gestureId，各自一条历史（键盘不 coalesce）；
 * - 工厂 ok:false（块消失/坐标非法）一律不 dispatch；next≈prev 由调用方先挡。
 */
import { useCallback } from 'react';

import { createMoveCaptionPositionCommand } from '@hrvs/core';
import type { BlockId, KernelInstance } from '@hrvs/core';

export interface CaptionPositionCommitRequest {
  readonly blockId: BlockId;
  readonly prev: { readonly posX: number; readonly posY: number };
  readonly next: { readonly posX: number; readonly posY: number };
  readonly gestureId: string;
}

export type CommitCaptionPosition = (
  request: CaptionPositionCommitRequest,
) => void;

export function useCaptionPositionCommit(
  kernel: KernelInstance,
): CommitCaptionPosition {
  return useCallback(
    (request: CaptionPositionCommitRequest): void => {
      const result = createMoveCaptionPositionCommand(
        kernel.getDocument(),
        request,
      );
      if (result.ok) kernel.dispatch(result.command);
    },
    [kernel],
  );
}
