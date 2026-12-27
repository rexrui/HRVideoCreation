/**
 * B7-7/TC-M15-040：播放头自动滚动跟随组件测试。
 * happy-dom 无真实布局，clientWidth/scrollLeft/getBoundingClientRect 全部桩接；
 * 纯判定阈值/回写目标的数值断言在 playheadFollow.test.ts 覆盖。
 */
import { cleanup, render } from '@testing-library/react';
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createEditorKernel } from '@hrvs/core';
import type { ClipId, Project } from '@hrvs/core';

import { PlayheadFollowScroll } from './PlayheadFollowScroll';

function makeDoc(): Project {
  return {
    id: 'p-follow' as Project['id'],
    name: '跟随测试',
    clips: [
      {
        id: 'clip-1' as ClipId,
        kind: 'video',
        name: 'a.mp4',
        trim: { sourceStartMs: 0, sourceEndMs: 600_000 },
        mediaId: null,
        aiPrompt: null,
        trimState: 'confirmed',
        trimAdjustedByProbe: false,
        clipVolume: 100,
        clipMuted: false,
      },
    ],
    musicBlocks: [],
    audioBlocks: [],
    captionBlocks: [],
  };
}

describe('PlayheadFollowScroll（B7-7）', () => {
  let backing: number;

  beforeEach(() => {
    backing = 0;
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(1000);
    vi.spyOn(HTMLElement.prototype, 'scrollLeft', 'get').mockImplementation(
      function mockScrollLeft(this: HTMLElement): number {
        return this.getAttribute('data-role') === 'timeline-body' ? backing : 0;
      },
    );
    vi.spyOn(HTMLElement.prototype, 'scrollLeft', 'set').mockImplementation(
      function mockScrollLeftSet(this: HTMLElement, value: number): void {
        if (this.getAttribute('data-role') === 'timeline-body') {
          backing = value;
        }
      },
    );
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  function mount() {
    const kernel = createEditorKernel({ doc: makeDoc() });
    const body = document.createElement('div');
    body.setAttribute('data-role', 'timeline-body');
    document.body.appendChild(body);
    const containerRef = { current: body };
    const programmaticScrollRef: { current: number | null } = { current: null };
    render(
      <PlayheadFollowScroll
        kernel={kernel}
        zoom={1}
        containerRef={containerRef}
        programmaticScrollRef={programmaticScrollRef}
      />,
    );
    return { kernel, body, containerRef, programmaticScrollRef };
  }

  it('播放中越过 70%：横滚使播放头落到视口 30%', () => {
    const { kernel } = mount();
    // zoom=1 → 0.056px/ms；70% 线在 700px → 12500ms；12501ms 才越过。
    act(() => {
      kernel.setPlaying(true);
      kernel.setPlayhead(12_501);
    });
    // 目标 scrollLeft = 12501×0.056 − 300 = 400.056
    expect(backing).toBeCloseTo(12_501 * 0.056 - 300, 5);

    // 未越线（如 30% 位置附近）不重复写
    const before = backing;
    act(() => {
      kernel.setPlayhead(6000);
    });
    expect(backing).toBe(before);
  });

  it('暂停时不跟随', () => {
    const { kernel } = mount();
    act(() => {
      kernel.setPlaying(false);
      kernel.setPlayhead(20_000);
    });
    expect(backing).toBe(0);
  });

  it('播放中手动横滚 → 本次播放暂停跟随；下次播放恢复', () => {
    const { kernel, body, programmaticScrollRef } = mount();
    act(() => {
      kernel.setPlaying(true);
    });

    // 先触发一次自动跟随，记录程序式期望值
    act(() => {
      kernel.setPlayhead(12_501);
    });
    const autoTarget = backing;
    expect(autoTarget).toBeGreaterThan(0);
    expect(programmaticScrollRef.current).toBeCloseTo(autoTarget, 5);

    // 程序式回写产生的 scroll 回声与期望值一致 → 不暂停跟随；播放头继续右移
    // 到再次越过 70% 线（回位 30% 后需再走 ~400px≈7143ms）→ 继续跟随。
    act(() => {
      body.dispatchEvent(new Event('scroll'));
    });
    act(() => {
      kernel.setPlayhead(20_000);
    });
    expect(backing).toBeCloseTo(20_000 * 0.056 - 300, 5);

    // 用户手动横滚到另一位置（与程序式期望不符）→ suspended
    backing = 900;
    act(() => {
      body.dispatchEvent(new Event('scroll'));
    });
    act(() => {
      kernel.setPlayhead(50_000);
    });
    expect(backing).toBe(900); // 本次播放不再自动滚动

    // 暂停再播放（跨渲染提交，等价用户真实操作）：跟随恢复
    act(() => {
      kernel.setPlaying(false);
    });
    act(() => {
      kernel.setPlaying(true);
    });
    act(() => {
      kernel.setPlayhead(60_000);
    });
    expect(backing).toBeCloseTo(60_000 * 0.056 - 300, 5);
  });
});
