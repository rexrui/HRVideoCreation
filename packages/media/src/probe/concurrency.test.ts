import { describe, expect, it } from 'vitest';
import { ProbeActivityCounter, Semaphore } from './concurrency';

/**
 * 信号量与活动计数单测（TSR-2；TC-EXT-002 峰值 ≤4 的原语保证）。
 */
describe('ProbeActivityCounter', () => {
  it('enter/leave 维护 active，peakActive 记录历史最大值', () => {
    const c = new ProbeActivityCounter();
    const leave1 = c.enter();
    const leave2 = c.enter();
    expect(c.snapshot()).toEqual({ active: 2, peakActive: 2 });
    const leave3 = c.enter();
    expect(c.snapshot()).toEqual({ active: 3, peakActive: 3 });
    leave3();
    leave2();
    expect(c.snapshot()).toEqual({ active: 1, peakActive: 3 });
    leave1();
    expect(c.snapshot()).toEqual({ active: 0, peakActive: 3 });
  });

  it('releaser 重复调用幂等（不多减 active）', () => {
    const c = new ProbeActivityCounter();
    const leave = c.enter();
    leave();
    leave();
    leave();
    expect(c.snapshot().active).toBe(0);
  });

  it('reset 清零 active 与 peak', () => {
    const c = new ProbeActivityCounter();
    const leave = c.enter();
    leave();
    c.reset();
    expect(c.snapshot()).toEqual({ active: 0, peakActive: 0 });
  });
});

describe('Semaphore', () => {
  it('构造参数非法时抛 RangeError', () => {
    expect(() => new Semaphore(0)).toThrow(RangeError);
    expect(() => new Semaphore(-2)).toThrow(RangeError);
    expect(() => new Semaphore(1.5)).toThrow(RangeError);
  });

  it('并发不超过上限：6 个获取、上限 2，同时活跃恰为 2，释放后交接队首', async () => {
    const counter = new ProbeActivityCounter();
    const sem = new Semaphore(2, counter);
    let inFlight = 0;
    let maxInFlight = 0;

    const worker = async (): Promise<void> => {
      const release = await sem.acquire();
      inFlight += 1;
      maxInFlight = Math.max(maxInFlight, inFlight);
      // 模拟异步探测窗口。
      await new Promise((r) => setTimeout(r, 5));
      inFlight -= 1;
      release();
    };

    await Promise.all(Array.from({ length: 6 }, () => worker()));
    expect(maxInFlight).toBe(2);
    expect(sem.active).toBe(0);
    expect(sem.waiting).toBe(0);
    expect(counter.snapshot()).toEqual({ active: 0, peakActive: 2 });
  });

  it('FIFO 交接：许可释放后队首获得槽位且不超发', async () => {
    const sem = new Semaphore(1);
    const order: number[] = [];
    const release1 = await sem.acquire();
    const p2 = sem.acquire().then((r) => {
      order.push(2);
      return r;
    });
    const p3 = sem.acquire().then((r) => {
      order.push(3);
      return r;
    });
    // 两个等待者排队（FIFO）。
    expect(sem.active).toBe(1);
    expect(sem.waiting).toBe(2);

    release1();
    const release2 = await p2;
    expect(order).toEqual([2]);
    release2();
    const release3 = await p3;
    expect(order).toEqual([2, 3]);
    release3();
    expect(sem.active).toBe(0);
  });

  it('releaser 幂等：重复释放不会多交接许可', async () => {
    const sem = new Semaphore(1);
    const release = await sem.acquire();
    const next = sem.acquire();
    release();
    release(); // 重复
    const releaseNext = await next;
    expect(sem.active).toBe(1);
    releaseNext();
    expect(sem.active).toBe(0);
  });
});
