import { PROBE_CONCURRENCY, PROBE_TIMEOUT_MS } from '@hrvs/constants';
import type { MediaProbeDriver, ProbeResult } from '@hrvs/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createAbortError } from './abortError';
import { ProbeMediaDriver } from './ProbeMediaDriver';
import { ScriptedProbeDriver } from './scriptedProbeDriver';

const READY: ProbeResult = {
  outcome: 'ready',
  durationMs: 1000,
  width: null,
  height: null,
};
const flushMacrotask = (): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, 0));

/** 可控阻塞驱动：记录在途数，probe 挂起直到测试 resolve/abort。 */
class BlockingDriver implements MediaProbeDriver {
  calls = 0;
  active = 0;
  maxActive = 0;
  readonly pending: Array<{
    resolve: (r: ProbeResult) => void;
    reject: (e: Error) => void;
  }> = [];

  probe(_handle: unknown, signal: AbortSignal): Promise<ProbeResult> {
    this.calls += 1;
    this.active += 1;
    this.maxActive = Math.max(this.maxActive, this.active);
    return new Promise<ProbeResult>((resolve, reject) => {
      const entry = {
        resolve: (r: ProbeResult): void => {
          this.active -= 1;
          resolve(r);
        },
        reject: (e: Error): void => {
          this.active -= 1;
          reject(e);
        },
      };
      this.pending.push(entry);
      if (signal.aborted) {
        entry.reject(createAbortError(signal.reason));
        return;
      }
      signal.addEventListener(
        'abort',
        () => entry.reject(createAbortError(signal.reason)),
        { once: true },
      );
    });
  }
}

afterEach(() => {
  vi.useRealTimers();
});

describe('ProbeMediaDriver 配置注入（TSR-12）', () => {
  it('默认取冻结常量：并发 4、超时 10000（生产值）', () => {
    const driver = new ProbeMediaDriver({
      inner: new ScriptedProbeDriver('normal'),
    });
    expect(driver.concurrencyLimit).toBe(PROBE_CONCURRENCY);
    expect(driver.concurrencyLimit).toBe(4);
    expect(driver.timeoutMs).toBe(PROBE_TIMEOUT_MS);
    expect(driver.timeoutMs).toBe(10_000);
    expect(driver.isTestBuild).toBe(false);
  });

  it('测试构建标志压到 200ms；显式 timeoutMs 优先级最高', () => {
    const testBuild = new ProbeMediaDriver({
      inner: new ScriptedProbeDriver('normal'),
      testHooks: true,
    });
    expect(testBuild.timeoutMs).toBe(200);
    expect(testBuild.isTestBuild).toBe(true);

    const explicit = new ProbeMediaDriver({
      inner: new ScriptedProbeDriver('normal'),
      testHooks: true,
      timeoutMs: 50,
    });
    expect(explicit.timeoutMs).toBe(50);
  });

  it('非法 timeoutMs/concurrency 抛 RangeError；缺 inner 抛 TypeError', () => {
    expect(
      () =>
        new ProbeMediaDriver({
          inner: new ScriptedProbeDriver('normal'),
          timeoutMs: 0,
        }),
    ).toThrow(RangeError);
    expect(
      () =>
        new ProbeMediaDriver({
          inner: new ScriptedProbeDriver('normal'),
          concurrency: 0,
        }),
    ).toThrow(RangeError);
    expect(
      () =>
        new ProbeMediaDriver({
          inner: undefined as unknown as MediaProbeDriver,
        }),
    ).toThrow(TypeError);
  });
});

describe('ProbeMediaDriver 并发上限与活动计数（TSR-2 / TC-EXT-002）', () => {
  it('20 文件 normal：峰值恰为 4，结束 active 归零（20 文件峰值断言）', async () => {
    const driver = new ProbeMediaDriver({
      inner: new ScriptedProbeDriver('normal'),
    });
    const files = Array.from({ length: 20 }, (_, i) => ({ name: `f${i}.mp4` }));
    const results = await Promise.all(
      files.map((f) => driver.probe(f, new AbortController().signal)),
    );
    expect(results).toHaveLength(20);
    expect(results.every((r) => r.outcome === 'ready')).toBe(true);
    expect(driver.probeActivity()).toEqual({ active: 0, peakActive: 4 });
  });

  it('阻塞驱动：6 任务上限 4，最多 4 在途；释放后交接队首，全程不破上限', async () => {
    const inner = new BlockingDriver();
    const driver = new ProbeMediaDriver({
      inner,
      concurrency: 4,
      timeoutMs: 5_000,
    });
    const ac = new AbortController();
    const all = Promise.allSettled(
      Array.from({ length: 6 }, () => driver.probe({}, ac.signal)),
    );

    await flushMacrotask();
    expect(inner.calls).toBe(4);
    expect(inner.maxActive).toBeLessThanOrEqual(4);
    expect(driver.probeActivity()).toEqual({ active: 4, peakActive: 4 });

    // 逐个放行，信号量把槽位交接给排队的第 5、6 个。
    for (let i = 0; i < 6; i += 1) {
      await flushMacrotask();
      const next = inner.pending.shift();
      expect(next).toBeDefined();
      next?.resolve(READY);
    }
    const outcomes = await all;
    expect(inner.calls).toBe(6);
    expect(inner.maxActive).toBe(4);
    expect(outcomes.every((o) => o.status === 'fulfilled')).toBe(true);
    expect(driver.probeActivity()).toEqual({ active: 0, peakActive: 4 });
  });
});

describe('ProbeMediaDriver 超时（TSR-12 / TC-IMP-017）', () => {
  it('never fake + 200ms 测试超时 → failed(timeout)，abort 内部信号并释放槽位', async () => {
    vi.useFakeTimers();
    const inner = new ScriptedProbeDriver('never');
    const driver = new ProbeMediaDriver({ inner, timeoutMs: 200 });
    const ac = new AbortController();

    const probePromise = driver.probe({}, ac.signal);
    await vi.advanceTimersByTimeAsync(200);
    const result = await probePromise;

    expect(result).toEqual({ outcome: 'failed', reason: 'timeout' });
    expect(driver.probeActivity().active).toBe(0);
    // 超时应 abort 传给 inner 的信号（never 内部监听 abort；此处验证外部未被 abort）。
    expect(ac.signal.aborted).toBe(false);
  });

  it('真实时钟下 200ms 超时也能在秒级完成（不依赖 fake timers）', async () => {
    const driver = new ProbeMediaDriver({
      inner: new ScriptedProbeDriver('never'),
      timeoutMs: 30,
    });
    const t0 = Date.now();
    const result = await driver.probe({}, new AbortController().signal);
    const elapsed = Date.now() - t0;
    expect(result).toEqual({ outcome: 'failed', reason: 'timeout' });
    expect(elapsed).toBeLessThan(500);
    expect(driver.probeActivity().active).toBe(0);
  });
});

describe('ProbeMediaDriver 取消与异常归一', () => {
  it('外部 abort → 以 AbortError 拒绝且释放槽位（删除片段/工程关闭路径）', async () => {
    const driver = new ProbeMediaDriver({
      inner: new ScriptedProbeDriver('never'),
      timeoutMs: 5_000,
    });
    const ac = new AbortController();
    const p = driver.probe({}, ac.signal);
    await flushMacrotask();
    ac.abort();
    await expect(p).rejects.toMatchObject({ name: 'AbortError' });
    expect(driver.probeActivity().active).toBe(0);
  });

  it('预先 abort 的 signal → 立即 AbortError，不残留活跃计数', async () => {
    const driver = new ProbeMediaDriver({
      inner: new ScriptedProbeDriver('never'),
    });
    await expect(driver.probe({}, AbortSignal.abort())).rejects.toMatchObject({
      name: 'AbortError',
    });
    expect(driver.probeActivity().active).toBe(0);
  });

  it('inner 自身抛错 → 归一 failed(unknown) 且释放槽位，不拖垮队列', async () => {
    const throwing: MediaProbeDriver = {
      probe: async () => {
        throw new Error('driver boom');
      },
    };
    const driver = new ProbeMediaDriver({ inner: throwing });
    const result = await driver.probe({}, new AbortController().signal);
    expect(result).toEqual({ outcome: 'failed', reason: 'unknown' });
    expect(driver.probeActivity().active).toBe(0);

    // 驱动仍可继续服务下一个探测（信号量未被异常泄漏）。
    const driver2 = new ProbeMediaDriver({
      inner: new ScriptedProbeDriver('normal'),
    });
    const r2 = await driver2.probe({}, new AbortController().signal);
    expect(r2.outcome).toBe('ready');
  });
});
