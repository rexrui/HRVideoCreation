/**
 * 逐片段播放 FSM（数据契约 §8；ADR-0003 §2.5；裁决 3）。
 * 纯逻辑零 DOM：M1 到 sourceEndMs 自动暂停、不自动连播、再播从 start 开始。
 */
import { notImplemented } from '../not-implemented';
import type { ClipId } from '../model/ids';

export type PlaybackPhase = 'idle' | 'playing';

export interface PlaybackState {
  readonly clipId: ClipId | null;
  readonly phase: PlaybackPhase;
  /** 片段内本地毫秒。 */
  readonly localMs: number;
}

export type PlaybackEvent =
  | { readonly type: 'play' }
  | { readonly type: 'pause' }
  | { readonly type: 'seek'; readonly globalMs: number }
  | { readonly type: 'tick'; readonly localMs: number }
  | { readonly type: 'clipEnded' }
  | { readonly type: 'select'; readonly clipId: ClipId | null }
  | { readonly type: 'documentChanged' };

/** 纯函数 FSM 转移；DOM 适配层只负责事件输入与渲染输出。 */
export function playbackTransition(
  state: PlaybackState,
  event: PlaybackEvent,
): PlaybackState {
  return notImplemented('playbackTransition', 'DEV1-03', state, event);
}
