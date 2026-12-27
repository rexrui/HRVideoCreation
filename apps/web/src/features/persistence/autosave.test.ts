/**
 * AutosaveController 单测（契约 §11.3：trailing 1000ms 合并、单飞旧值覆盖、
 * flush 立即写、失败状态/回调、dispose 清理）。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { AutosaveController } from './autosave';
import { makeEnvelope, makeFakeStorage } from './testHelpers';

describe('AutosaveController', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('连续 schedule 在 debounce 窗口内合并为一次写（trailing 1000ms）', async () => {
    const fake = makeFakeStorage();
    let name = 'v1';
    const ctrl = new AutosaveController({
      storage: fake.storage,
      buildEnvelope: () => makeEnvelope({ name }),
    });

    ctrl.schedule();
    name = 'v2';
    ctrl.schedule();
    name = 'v3';
    ctrl.schedule();

    await vi.advanceTimersByTimeAsync(999);
    expect(fake.saveCurrent).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(2);
    expect(fake.saveCurrent).toHaveBeenCalledTimes(1);
    // 写的是触发时刻的最新信封（旧值被覆盖）。
    expect(fake.saveCurrent.mock.calls[0]?.[0].name).toBe('v3');
    ctrl.dispose();
  });

  it('flush 立即取消 trailing 等待并写；flush 后推进定时器不再产生额外写', async () => {
    const fake = makeFakeStorage();
    const ctrl = new AutosaveController({
      storage: fake.storage,
      buildEnvelope: () => makeEnvelope(),
    });
    ctrl.schedule();
    await ctrl.flush();
    expect(fake.saveCurrent).toHaveBeenCalledTimes(1);
    // 被取消的 trailing 计时器不得再触发一次写。
    await vi.advanceTimersByTimeAsync(2_000);
    expect(fake.saveCurrent).toHaveBeenCalledTimes(1);
    ctrl.dispose();
  });

  it('写进行中再次 schedule：单飞，落定后用最新值补一次', async () => {
    const fake = makeFakeStorage();
    let resolveWrite: () => void = () => undefined;
    fake.saveCurrent.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          resolveWrite = resolve;
        }),
    );
    let name = 'first';
    const ctrl = new AutosaveController({
      storage: fake.storage,
      buildEnvelope: () => makeEnvelope({ name }),
    });

    const firstFlush = ctrl.flush();
    // 第一次写在途；新变化标脏。
    name = 'second';
    ctrl.schedule();
    expect(fake.saveCurrent).toHaveBeenCalledTimes(1);

    resolveWrite();
    await firstFlush;
    // dirty 补写一次最新值。
    await vi.runAllTimersAsync();
    expect(fake.saveCurrent).toHaveBeenCalledTimes(2);
    expect(fake.saveCurrent.mock.calls[1]?.[0].name).toBe('second');
    ctrl.dispose();
  });

  it('写失败 → failed 状态 + onError；后续 flush 可恢复 saved', async () => {
    const fake = makeFakeStorage();
    const onError = vi.fn();
    const ctrl = new AutosaveController({
      storage: fake.storage,
      buildEnvelope: () => makeEnvelope(),
      onError,
    });
    fake.failNextSaveCurrent?.(new DOMException('quota', 'QuotaExceededError'));
    await ctrl.flush();
    expect(ctrl.getState()).toBe('failed');
    expect(onError).toHaveBeenCalledTimes(1);

    await ctrl.flush();
    expect(ctrl.getState()).toBe('saved');
    const states: string[] = [];
    ctrl.subscribe((s) => states.push(s));
    expect(states).toContain('saved');
    ctrl.dispose();
  });

  it('buildEnvelope 返回 null 时跳过写且保持 idle', async () => {
    const fake = makeFakeStorage();
    const ctrl = new AutosaveController({
      storage: fake.storage,
      buildEnvelope: () => null,
    });
    await ctrl.flush();
    expect(fake.saveCurrent).not.toHaveBeenCalled();
    expect(ctrl.getState()).toBe('idle');
    ctrl.dispose();
  });

  it('dispose 后 schedule/flush 不再写', async () => {
    const fake = makeFakeStorage();
    const ctrl = new AutosaveController({
      storage: fake.storage,
      buildEnvelope: () => makeEnvelope(),
    });
    ctrl.dispose();
    ctrl.schedule();
    await ctrl.flush();
    expect(fake.saveCurrent).not.toHaveBeenCalled();
  });
});
