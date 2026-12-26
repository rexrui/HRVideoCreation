/**
 * 播放头自动滚动跟随（FR-M15-07/B7-7；TC-M15-040）。
 *
 * 叶子组件：细粒度订阅 kernel 会话（playing + playheadMs），60fps 更新只重渲
 * 本组件（与 KernelPlayhead 同级 F-1 口径），片段/块层不跟随重渲。
 *
 * 规则（纯判定见 playheadFollow.ts）：
 * - 播放中且未暂停跟随：播放头越过视口 70% → 横滚使其保持在视口 30%；
 * - 用户播放中手动横滚 → 本次播放 suspended=true，不再自动滚动；
 * - playing 每次 false→true（下次播放）重置 suspended；
 * - 自动滚动自身产生的 scroll 事件按期望值 1px 容差识别，不误判为手动。
 */
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useSyncExternalStore,
} from 'react';
import type { RefObject } from 'react';

import type { EditorKernel } from '@hrvs/core';

import {
  followScrollLeftPx,
  isFollowTriggered,
  isUserScroll,
  shouldFollowPlayhead,
} from './playheadFollow';

export interface PlayheadFollowScrollProps {
  readonly kernel: EditorKernel;
  readonly zoom: number;
  readonly containerRef: RefObject<HTMLDivElement | null>;
  /**
   * 共享的程序式横滚期望值：本组件自动跟随与 Ctrl/Cmd+滚轮锚定缩放回写
   * scrollLeft 时都写入它，使两类程序式 scroll 回声都不被误判为用户手动横滚。
   */
  readonly programmaticScrollRef: RefObject<number | null>;
}

export function PlayheadFollowScroll({
  kernel,
  zoom,
  containerRef,
  programmaticScrollRef,
}: PlayheadFollowScrollProps): null {
  const playing = useSyncExternalStore(
    (listener) => kernel.subscribeSession(listener),
    () => kernel.getSession().playing,
  );
  const playheadMs = useSyncExternalStore(
    (listener) => kernel.subscribeSession(listener),
    () => kernel.getSession().playheadMs,
  );

  const playingRef = useRef(playing);
  const suspendedRef = useRef(false);
  const programmaticLeftRef = programmaticScrollRef;

  // playing false→true（下次播放）恢复跟随；首次以播放态挂载同样视为新播放。
  useEffect(() => {
    playingRef.current = playing;
    if (playing) {
      suspendedRef.current = false;
    }
  }, [playing]);

  // 用户手动横滚识别（程序式回写的回声在容差内忽略）。
  useEffect(() => {
    const element = containerRef.current;
    if (element === null) return undefined;

    const handleScroll = (): void => {
      if (
        isUserScroll({
          playing: playingRef.current,
          suspended: suspendedRef.current,
          scrollLeftPx: element.scrollLeft,
          expectedProgrammaticPx: programmaticLeftRef.current,
        })
      ) {
        suspendedRef.current = true;
      }
    };

    element.addEventListener('scroll', handleScroll, { passive: true });
    return () => element.removeEventListener('scroll', handleScroll);
  }, [containerRef, programmaticLeftRef]);

  // 越过 70% 阈值才回写（保持在 30%）。播放 tick 高频，但仅越线时写一次 DOM。
  useLayoutEffect(() => {
    const element = containerRef.current;
    if (element === null) return;
    const viewportWidthPx = element.clientWidth;
    if (viewportWidthPx === 0) return;
    if (
      !shouldFollowPlayhead({
        playing,
        suspended: suspendedRef.current,
      })
    ) {
      return;
    }
    const scrollLeftPx = element.scrollLeft;
    if (
      !isFollowTriggered({
        playheadMs,
        zoom,
        scrollLeftPx,
        viewportWidthPx,
      })
    ) {
      return;
    }
    const target = followScrollLeftPx({
      playheadMs,
      zoom,
      viewportWidthPx,
    });
    if (Math.abs(target - scrollLeftPx) <= 1) return;
    programmaticLeftRef.current = target;
    element.scrollLeft = target;
  }, [containerRef, playheadMs, playing, programmaticLeftRef, zoom]);

  return null;
}
