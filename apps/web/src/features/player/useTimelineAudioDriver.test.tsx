/**
 * useTimelineAudioDriver 生命周期测试（M1.5-A2 G1-3）。
 *
 * 锁定修复：driver 的创建+start 在 useEffect 内（而非 render 阶段 ref 初始化），
 * cleanup dispose 并释放；StrictMode dev 的 setup→cleanup→re-setup 会重建一个
 * 新的活动 driver，而不是留下 render 期创建、cleanup 已 dispose 的死实例。
 * 用 prototype spy 观察真实 TimelineAudioDriver 的 start/dispose 实例归属。
 */
import { StrictMode, useEffect } from 'react';
import { render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createEditorKernel } from '@hrvs/core';
import type { KernelInstance } from '@hrvs/core';
import type { ObjectUrlRegistry } from '@hrvs/media';

import { ToastProvider } from '../../components/ui';
import { TimelineAudioDriver } from './timelineAudioDriver';
import type { TimelineAudioControllerLike } from './timelineAudioDriver';
import { useTimelineAudioDriver } from './useTimelineAudioDriver';

function makeController(): TimelineAudioControllerLike {
  return {
    subscribe: () => () => undefined,
    getSnapshot: () =>
      ({
        state: { phase: 'idle', clipId: null, localMs: 0 },
        globalMs: 0,
      }) as never,
  };
}

const registry = {
  getUrl: () => null,
} as unknown as ObjectUrlRegistry;

function Harness({
  kernel,
  controller,
  onDriver,
}: {
  kernel: KernelInstance;
  controller: TimelineAudioControllerLike;
  onDriver: (driver: TimelineAudioDriver | null) => void;
}) {
  const driver = useTimelineAudioDriver(kernel, controller, registry);
  useEffect(() => {
    onDriver(driver);
  }, [driver, onDriver]);
  return <div data-testid="driver-harness" />;
}

function mount(
  controller: TimelineAudioControllerLike,
  onDriver: (driver: TimelineAudioDriver | null) => void,
  strict: boolean,
) {
  const kernel = createEditorKernel();
  const ui = (
    <ToastProvider>
      <Harness kernel={kernel} controller={controller} onDriver={onDriver} />
    </ToastProvider>
  );
  return render(strict ? <StrictMode>{ui}</StrictMode> : ui);
}

describe('useTimelineAudioDriver 生命周期（G1-3）', () => {
  let startSpy: ReturnType<typeof vi.spyOn>;
  let disposeSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    startSpy = vi.spyOn(TimelineAudioDriver.prototype, 'start');
    disposeSpy = vi.spyOn(TimelineAudioDriver.prototype, 'dispose');
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('普通挂载：effect 内创建并 start 一个 driver，卸载 dispose 同一实例', () => {
    const controller = makeController();
    const onDriver = vi.fn();
    const { unmount } = mount(controller, onDriver, false);

    expect(startSpy).toHaveBeenCalledTimes(1);
    const driver = startSpy.mock.instances[0] as TimelineAudioDriver;
    expect(driver).toBeInstanceOf(TimelineAudioDriver);
    // effect 后 state 回传活动实例。
    expect(onDriver.mock.calls.at(-1)?.[0]).toBe(driver);

    unmount();
    expect(disposeSpy).toHaveBeenCalledTimes(1);
    expect(disposeSpy.mock.instances[0]).toBe(driver);
  });

  it('StrictMode 重挂：首个实例 cleanup dispose，re-setup 重建并启动新的活动 driver', () => {
    const controller = makeController();
    const onDriver = vi.fn();
    const { unmount } = mount(controller, onDriver, true);

    // StrictMode（development React）挂载 effect 序列：setup D1 → cleanup D1
    // （dispose）→ re-setup D2（start）。
    expect(startSpy).toHaveBeenCalledTimes(2);
    expect(disposeSpy).toHaveBeenCalledTimes(1);

    const first = startSpy.mock.instances[0] as TimelineAudioDriver;
    const second = startSpy.mock.instances[1] as TimelineAudioDriver;
    expect(second).not.toBe(first);
    // 被 cleanup 的恰是首个实例。
    expect(disposeSpy.mock.instances[0]).toBe(first);
    // 对外（state/onDriver）最终是第二个、且尚未被 dispose 的活实例。
    const live = onDriver.mock.calls.at(-1)?.[0] as TimelineAudioDriver;
    expect(live).toBe(second);
    expect(disposeSpy.mock.instances).not.toContain(second);
    expect(live.getStatus().degraded).toBe(false);

    // 真实卸载：dispose 活实例（累计 2 次，第二实例在列）。
    unmount();
    expect(disposeSpy).toHaveBeenCalledTimes(2);
    expect(disposeSpy.mock.instances[1]).toBe(second);
  });
});
