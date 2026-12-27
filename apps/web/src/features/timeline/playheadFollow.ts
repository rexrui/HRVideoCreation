/**
 * 播放头自动滚动跟随的纯判定（FR-M15-07/B7-7，TC-M15-040）。
 *
 * 语义：播放中播放头越过可视区约 70% 宽度时，自动横滚把播放头保持在视口
 * 30% 处；用户在播放中手动横向滚动后，本次播放暂停跟随，下次播放恢复。
 *
 * 本文件零 React/零 DOM 写：是否跟随、触发阈值、目标 scrollLeft 全部可单测；
 * 挂载/暂停态机与 scrollLeft 回写见 PlayheadFollowScroll。
 */
import { pxPerMs } from '@hrvs/core';

/** 越过视口 70% 触发跟随。 */
export const FOLLOW_TRIGGER_RATIO = 0.7;
/** 跟随后播放头保持在视口 30%。 */
export const FOLLOW_REST_RATIO = 0.3;
/** 程序式滚动与用户滚动判定的像素容差（亚像素/取整误差）。 */
export const FOLLOW_SCROLL_EPSILON_PX = 1;

export interface FollowState {
  /** FSM 是否处于播放中（kernel session.playing）。 */
  readonly playing: boolean;
  /** 本次播放是否已被用户手动横滚暂停跟随。 */
  readonly suspended: boolean;
}

/** 仅「播放中且未被用户暂停跟随」时自动横滚。 */
export function shouldFollowPlayhead(state: FollowState): boolean {
  return state.playing && !state.suspended;
}

/** 播放头相对视口左缘的像素横坐标。 */
export function playheadOffsetPx(input: {
  readonly playheadMs: number;
  readonly zoom: number;
  readonly scrollLeftPx: number;
}): number {
  return input.playheadMs * pxPerMs(input.zoom) - input.scrollLeftPx;
}

/** 播放头是否已越过触发线（视口 70%）。 */
export function isFollowTriggered(input: {
  readonly playheadMs: number;
  readonly zoom: number;
  readonly scrollLeftPx: number;
  readonly viewportWidthPx: number;
}): boolean {
  return playheadOffsetPx(input) > input.viewportWidthPx * FOLLOW_TRIGGER_RATIO;
}

/** 跟随后应回写的 scrollLeftPx：播放头落在视口 30% 处（不小于 0）。 */
export function followScrollLeftPx(input: {
  readonly playheadMs: number;
  readonly zoom: number;
  readonly viewportWidthPx: number;
}): number {
  return Math.max(
    0,
    input.playheadMs * pxPerMs(input.zoom) -
      input.viewportWidthPx * FOLLOW_REST_RATIO,
  );
}

/**
 * 滚动事件是否为用户手动横滚（需要暂停本次播放的跟随）。
 *
 * 自动跟随产生的程序式 scrollLeft 回写会带一个期望值；事件实际位置与期望值
 * 在 1px 容差内即判定为自身回写的回声，不暂停跟随；其余滚动均视为用户手动。
 */
export function isUserScroll(input: {
  readonly playing: boolean;
  readonly suspended: boolean;
  readonly scrollLeftPx: number;
  readonly expectedProgrammaticPx: number | null;
}): boolean {
  if (!input.playing || input.suspended) return false;
  if (input.expectedProgrammaticPx === null) return true;
  return (
    Math.abs(input.scrollLeftPx - input.expectedProgrammaticPx) >
    FOLLOW_SCROLL_EPSILON_PX
  );
}
