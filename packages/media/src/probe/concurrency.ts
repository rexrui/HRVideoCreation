/**
 * 探测并发信号量与活跃计数（契约 §5.1 / ADR-0003 §2.7：PROBE_CONCURRENCY=4；TSR-2）。
 *
 * - {@link Semaphore}：FIFO 许可池，保证同时真正执行 inner 探测的任务不超过上限（默认 4）；
 *   许可在任务排队等待时不占用，拿到许可（槽位）才计数活跃。
 * - {@link ProbeActivityCounter}：活跃/峰值只读计数，供 `probeActivity()` 测试钩子
 *   （`{ active, peakActive }`，TSR-2；仅测试构建挂 window，生产保留计数不挂，ADR-0006 §2.6）。
 *
 * 纯 TS、零 DOM、零定时器，单测可确定性地发起 N 个并发探测断言峰值。
 */

/** 释放一次槽位；幂等（重复调用不会多释放许可/多减活跃计数）。 */
export type Releaser = () => void;

export interface ProbeActivity {
  /** 此刻正在执行（已拿到槽位、未 settle）的探测数。 */
  readonly active: number;
  /** 本计数器生命周期内观察到的 active 最大值（20 文件 normal 断言峰值 ≤4 / 恰为 4）。 */
  readonly peakActive: number;
}

/** 活跃/峰值计数器；可由多个 {@link ProbeMediaDriver} 共享以提供聚合 debug 读数。 */
export class ProbeActivityCounter {
  private activeCount = 0;
  private peakCount = 0;

  /** 进入一个活跃槽位，返回幂等的 leave()。 */
  enter(): Releaser {
    this.activeCount += 1;
    if (this.activeCount > this.peakCount) {
      this.peakCount = this.activeCount;
    }
    let left = false;
    return () => {
      if (left) {
        return;
      }
      left = true;
      this.activeCount -= 1;
    };
  }

  snapshot(): ProbeActivity {
    return { active: this.activeCount, peakActive: this.peakCount };
  }

  /** 测试隔离用：清零活跃与峰值（生产路径不调用）。 */
  reset(): void {
    this.activeCount = 0;
    this.peakCount = 0;
  }
}

interface Waiter {
  readonly resolve: (release: Releaser) => void;
}

/**
 * 固定许可信号量（FIFO 交接）。槽位释放时直接把许可移交给队首等待者，
 * active 槽位数在「释放者离开 → 等待者进入」间保持上限不破。
 */
export class Semaphore {
  private activeSlots = 0;
  private readonly waiters: Waiter[] = [];

  constructor(
    private readonly maxPermits: number,
    private readonly activity?: ProbeActivityCounter,
  ) {
    if (!Number.isInteger(maxPermits) || maxPermits < 1) {
      throw new RangeError(
        `Semaphore maxPermits 必须是 ≥1 的整数，收到 ${String(maxPermits)}`,
      );
    }
  }

  /** 当前占用槽位数（含执行中）。 */
  get active(): number {
    return this.activeSlots;
  }

  /** 排队等待槽位的任务数。 */
  get waiting(): number {
    return this.waiters.length;
  }

  /** 获取一个槽位；拿到后才 resolve 释放函数。 */
  acquire(): Promise<Releaser> {
    return new Promise<Releaser>((resolve) => {
      if (this.activeSlots < this.maxPermits) {
        this.activeSlots += 1;
        resolve(this.createReleaser());
      } else {
        this.waiters.push({ resolve });
      }
    });
  }

  private createReleaser(): Releaser {
    const leaveActivity = this.activity?.enter();
    let released = false;
    return () => {
      if (released) {
        return;
      }
      released = true;
      leaveActivity?.();

      const next = this.waiters.shift();
      if (next) {
        // 槽位直接交接给队首：activeSlots 不变（一离一进），活跃计数由新 releaser 重新 enter。
        next.resolve(this.createReleaser());
      } else {
        this.activeSlots -= 1;
      }
    };
  }
}
