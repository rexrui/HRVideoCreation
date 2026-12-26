/**
 * 瞬态动作通道（数据契约 §7.5；ADR-0003 §2.7）。
 * 探测回写经 dispatchTransient：独立 reducer，不写 past/future、不清 future。
 */
import type { MediaRef } from '../model/media';
import type { ClipId } from '../model/ids';

export type TransientAction =
  | { readonly type: 'descriptor-updated'; readonly media: MediaRef }
  | {
      readonly type: 'revalidate-clip';
      readonly clipId: ClipId;
      readonly realDurationMs: number;
      /** 探测代际令牌；过期 action 丢弃。 */
      readonly generation: number;
    };

export interface TransientDispatcher {
  dispatchTransient(action: TransientAction): void;
}
