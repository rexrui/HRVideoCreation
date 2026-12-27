import { describe, expect, it } from 'vitest';

import { pxPerMs } from '@hrvs/core';

import {
  FOLLOW_REST_RATIO,
  FOLLOW_TRIGGER_RATIO,
  followScrollLeftPx,
  isFollowTriggered,
  isUserScroll,
  playheadOffsetPx,
  shouldFollowPlayhead,
} from './playheadFollow';

describe('播放头跟随纯逻辑（B7-7/TC-M15-040）', () => {
  it('shouldFollowPlayhead：仅播放中且未被手动横滚暂停时跟随', () => {
    expect(shouldFollowPlayhead({ playing: true, suspended: false })).toBe(
      true,
    );
    expect(shouldFollowPlayhead({ playing: true, suspended: true })).toBe(
      false,
    );
    expect(shouldFollowPlayhead({ playing: false, suspended: false })).toBe(
      false,
    );
  });

  it('越过视口 70% 才触发；30%~70% 之间不触发', () => {
    const zoom = 1;
    const viewportWidthPx = 1000;
    const scale = pxPerMs(zoom);
    // 播放头在 300px（30%）：不触发
    expect(
      isFollowTriggered({
        playheadMs: 300 / scale,
        zoom,
        scrollLeftPx: 0,
        viewportWidthPx,
      }),
    ).toBe(false);
    // 播放头恰在 700px（70% 边界）：不触发（严格大于）
    expect(
      isFollowTriggered({
        playheadMs: 700 / scale,
        zoom,
        scrollLeftPx: 0,
        viewportWidthPx,
      }),
    ).toBe(false);
    // 701px：触发
    expect(
      isFollowTriggered({
        playheadMs: 701 / scale,
        zoom,
        scrollLeftPx: 0,
        viewportWidthPx,
      }),
    ).toBe(true);
    expect(FOLLOW_TRIGGER_RATIO).toBe(0.7);
    expect(FOLLOW_REST_RATIO).toBe(0.3);
  });

  it('followScrollLeftPx：回写后播放头落在视口 30%', () => {
    const zoom = 1;
    const viewportWidthPx = 1000;
    const scale = pxPerMs(zoom);
    // 取足够靠右的播放头（>30% 视口宽），避免左缘 0 钳制。
    const playheadMs = 12_000;
    const target = followScrollLeftPx({
      playheadMs,
      zoom,
      viewportWidthPx,
    });
    expect(target).toBeCloseTo(playheadMs * scale - 300, 6);
    const afterOffset = playheadOffsetPx({
      playheadMs,
      zoom,
      scrollLeftPx: target,
    });
    expect(afterOffset).toBeCloseTo(300, 6);
  });

  it('isUserScroll：暂停/已暂停跟随时不视为用户滚动', () => {
    expect(
      isUserScroll({
        playing: false,
        suspended: false,
        scrollLeftPx: 500,
        expectedProgrammaticPx: null,
      }),
    ).toBe(false);
    expect(
      isUserScroll({
        playing: true,
        suspended: true,
        scrollLeftPx: 500,
        expectedProgrammaticPx: null,
      }),
    ).toBe(false);
  });

  it('isUserScroll：无程序式期望值的任意滚动=手动；期望值 1px 容差内=回声', () => {
    expect(
      isUserScroll({
        playing: true,
        suspended: false,
        scrollLeftPx: 432,
        expectedProgrammaticPx: null,
      }),
    ).toBe(true);
    expect(
      isUserScroll({
        playing: true,
        suspended: false,
        scrollLeftPx: 432.5,
        expectedProgrammaticPx: 432,
      }),
    ).toBe(false);
    expect(
      isUserScroll({
        playing: true,
        suspended: false,
        scrollLeftPx: 500,
        expectedProgrammaticPx: 432,
      }),
    ).toBe(true);
  });
});
