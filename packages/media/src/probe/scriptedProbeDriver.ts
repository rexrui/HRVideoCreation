/**
 * 五档探测假驱动（契约 §12.3 白名单 normal/infinity/error/slow/never；TSR-1）。
 *
 * 仅用于单测与测试构建的确定性故障注入（ADR-0006 §2.3：媒体探测必须可经接口注入 mock）。
 * 模式名与 bootstrap override 白名单逐字一致；白名单只接受这 5 个字符串名，不接受载荷
 * （载荷/函数经 {@link isProbeDriverOverride} 判别为非法 → 回退真实实现）。
 *
 * 语义：
 * - `normal`：返回脚本化的「原始浮点秒」并经唯一边界 classifyProbeMetadata 取整
 *   （可传 durationSeconds=7.9997 复现 ε 素材 → 8000ms，契约 §5.4-4）；
 * - `infinity`：+Infinity → unknown-duration（可解码但时长未知，非 failed）；
 * - `error`：替换式返回 failed('decode-error')；
 * - `never`：loadedmetadata 永不触发，Promise 不 settle；外部 abort 时以 AbortError 结束
 *   （超时由外层 ProbeMediaDriver 竞态并归类 failed('timeout')，配合 200ms 测试常量）；
 * - `slow`：先产出 normal 脚本结果，再固定延迟 slowDelayMs（默认 2200）后返回，
 *   等价于 {@link SlowProbeDriver} 包一个 normal 驱动；生产 bootstrap 的 slow 则包真实驱动。
 */
import type {
  MediaProbeDriver,
  ProbeDriverOverride,
  ProbeResult,
} from '@hrvs/core';
import { abortableDelay, createAbortError } from './abortError';
import { classifyProbeMetadata } from './classify';
import { SLOW_PROBE_DELAY_MS } from './probeConfig';

export interface ScriptedProbeDriverOptions {
  /** normal/slow 回报的原始秒数（浮点）；默认 8 秒（取整 8000ms）。 */
  readonly durationSeconds?: number;
  readonly width?: number | null;
  readonly height?: number | null;
  /** slow 档固定延迟毫秒；默认 TSR-1 固化 2200，单测可压小或用 fake timers。 */
  readonly slowDelayMs?: number;
}

export class ScriptedProbeDriver implements MediaProbeDriver {
  private readonly durationSeconds: number;
  private readonly width: number | null | undefined;
  private readonly height: number | null | undefined;
  private readonly slowDelayMs: number;

  constructor(
    private readonly mode: ProbeDriverOverride,
    options: ScriptedProbeDriverOptions = {},
  ) {
    this.durationSeconds = options.durationSeconds ?? 8;
    this.width = options.width;
    this.height = options.height;
    this.slowDelayMs = options.slowDelayMs ?? SLOW_PROBE_DELAY_MS;
  }

  async probe(handle: unknown, signal: AbortSignal): Promise<ProbeResult> {
    switch (this.mode) {
      case 'normal':
        return this.normalResult();
      case 'infinity':
        return classifyProbeMetadata({
          durationSeconds: Number.POSITIVE_INFINITY,
          width: this.width ?? null,
          height: this.height ?? null,
        });
      case 'error':
        return { outcome: 'failed', reason: 'decode-error' };
      case 'slow': {
        // 先出（脚本化的）真实结果，再延迟；与生产 SlowProbeDriver(real) 同序。
        const result = this.normalResult();
        await abortableDelay(this.slowDelayMs, signal);
        return result;
      }
      case 'never':
        return this.neverSettles(signal);
    }
  }

  private normalResult(): ProbeResult {
    return classifyProbeMetadata({
      durationSeconds: this.durationSeconds,
      width: this.width ?? null,
      height: this.height ?? null,
    });
  }

  private neverSettles(signal: AbortSignal): Promise<ProbeResult> {
    return new Promise<ProbeResult>((_resolve, reject) => {
      if (signal.aborted) {
        reject(createAbortError(signal.reason));
        return;
      }
      signal.addEventListener(
        'abort',
        () => reject(createAbortError(signal.reason)),
        { once: true },
      );
    });
  }
}
