/**
 * ProbeMediaDriver —— 探测子系统的编排驱动（DEV4-01 主类；契约 §5.1/§5.3/§12.3）。
 *
 * 它本身实现 core 冻结 seam {@link MediaProbeDriver}，并以装饰/组合方式包一个**注入的**
 * 真实或五档假驱动，统一补齐三件横切职责（ADR-0003 §2.7、TSR-1/2/12）：
 *
 * 1. 并发上限 {@link PROBE_CONCURRENCY}=4：{@link Semaphore} FIFO 信号量，20 文件峰值断言 ≤4；
 * 2. 单探测超时 {@link PROBE_TIMEOUT_MS}=10000（生产）/ 测试构建注入 200（TSR-12）：
 *    超时触发内部 AbortController.abort() 并归类 `failed('timeout')`，永不无限 pending；
 * 3. {@link ProbeActivityCounter} 活跃/峰值计数：`probeActivity()` 供 TSR-2 测试钩子。
 *
 * 取消语义：外部 `signal`（删除片段/工程关闭，契约 §5.1 边界规则 3）被 abort 时，
 * 联动 abort 传给 inner 的内部信号；inner 以 AbortError 拒绝后，本驱动按标准 AbortError
 * 向上抛（取消是控制流，不是可归类的探测失败）；过期探测结果的丢弃由 core 代际令牌负责。
 * 超时与取消不同：超时是契约明确的 `failed('timeout')` 结果（resolve，不抛）。
 */
import type { MediaProbeDriver, ProbeResult } from '@hrvs/core';
import { createAbortError } from './abortError';
import {
  ProbeActivityCounter,
  Semaphore,
  type ProbeActivity,
} from './concurrency';
import {
  resolveProbeRuntimeConfig,
  type ProbeRuntimeConfig,
  type ResolveProbeTimeoutOptions,
} from './probeConfig';

export interface ProbeMediaDriverOptions extends ResolveProbeTimeoutOptions {
  /** 实际探测实现：生产 BrowserMediaProbeDriver（或其 slow 包装）；单测五档 ScriptedProbeDriver。 */
  readonly inner: MediaProbeDriver;
  /** 并发上限，默认冻结常量 PROBE_CONCURRENCY=4（一般不显式覆盖；测试可压小）。 */
  readonly concurrency?: number;
  /** 可选共享计数器（多个驱动/debug 面聚合时传入）；缺省自建。 */
  readonly activity?: ProbeActivityCounter;
}

export class ProbeMediaDriver implements MediaProbeDriver {
  private readonly inner: MediaProbeDriver;
  private readonly config: ProbeRuntimeConfig;
  private readonly counter: ProbeActivityCounter;
  private readonly semaphore: Semaphore;

  constructor(options: ProbeMediaDriverOptions) {
    if (!options || typeof options.inner?.probe !== 'function') {
      throw new TypeError(
        'ProbeMediaDriver 需要注入一个实现 probe() 的 inner MediaProbeDriver',
      );
    }
    this.inner = options.inner;
    this.config = resolveProbeRuntimeConfig(options);
    this.counter = options.activity ?? new ProbeActivityCounter();
    this.semaphore = new Semaphore(this.config.concurrency, this.counter);
  }

  /** 生效超时（毫秒）：生产 10000；测试构建/注入可为 200（TSR-12 只读断言）。 */
  get timeoutMs(): number {
    return this.config.timeoutMs;
  }

  /** 生效并发上限。 */
  get concurrencyLimit(): number {
    return this.config.concurrency;
  }

  /** 是否测试构建配置（debug 只读区分两构建，TSR-12）。 */
  get isTestBuild(): boolean {
    return this.config.testHooks;
  }

  /** TSR-2 探测活动计数 `{ active, peakActive }`。 */
  probeActivity(): ProbeActivity {
    return this.counter.snapshot();
  }

  /** 测试隔离：清零峰值（生产不调用）。 */
  resetActivityForTest(): void {
    this.counter.reset();
  }

  async probe(handle: unknown, signal: AbortSignal): Promise<ProbeResult> {
    // 排队等待不占活跃槽位；拿到槽位后计数器 +1。
    const releaseSlot = await this.semaphore.acquire();

    const controller = new AbortController();
    const linkExternalAbort = (): void => {
      controller.abort();
    };
    if (signal.aborted) {
      controller.abort();
    } else {
      signal.addEventListener('abort', linkExternalAbort, { once: true });
    }

    let timer: ReturnType<typeof setTimeout> | undefined;
    let timeoutReached = false;
    const timeoutPromise = new Promise<ProbeResult>((resolve) => {
      timer = setTimeout(() => {
        timeoutReached = true;
        controller.abort(); // ADR-0006：超时触发 abort，通知 inner 停止/清理。
        resolve({ outcome: 'failed', reason: 'timeout' });
      }, this.config.timeoutMs);
    });

    const innerPromise = this.inner.probe(handle, controller.signal);
    // 超时胜出后 inner 可能晚到 reject（never 忽略 abort）：挂空反应，杜绝 unhandled rejection。
    innerPromise.catch(() => undefined);

    try {
      return await Promise.race([innerPromise, timeoutPromise]);
    } catch {
      if (timeoutReached) {
        // 竞态已由超时 resolve，此分支为防御性归一。
        return { outcome: 'failed', reason: 'timeout' };
      }
      if (signal.aborted) {
        // 外部取消：标准 AbortError，交由调用方/代际令牌丢弃，不计 failed 探测结果。
        throw createAbortError(signal.reason);
      }
      // 注入驱动自身抛错（非超时/取消）：归一为 failed，保证并发队列与后续探测不被拖垮。
      return { outcome: 'failed', reason: 'unknown' };
    } finally {
      if (timer !== undefined) {
        clearTimeout(timer);
      }
      signal.removeEventListener('abort', linkExternalAbort);
      releaseSlot();
    }
  }
}
