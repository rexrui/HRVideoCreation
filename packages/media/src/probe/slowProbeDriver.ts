/**
 * slow 探测桩（TSR-1 定稿语义；契约 §12.3 白名单名 `slow`）。
 *
 * `slow` 不是替换式假驱动，而是包在**真实驱动之外**的延迟装饰器：
 * 先 `await inner.probe(handle)` 拿到真实结果（时长取自所选真实文件，使
 * F-L=12000 / F-M=3000 / 8000 素材可与桩共存，TC-IMP-004/007/013~016、TC-BAT-004），
 * 再固定延迟 {@link SLOW_PROBE_DELAY_MS}=2200ms 才把同一结果返回。
 *
 * 其余三档 infinity/error/never 与 normal 的确定性脚本由 {@link ScriptedProbeDriver}
 * 与 {@link createProbeDriverForOverride} 承担；白名单仍仅 5 个字符串名，不接受载荷。
 */
import type { MediaProbeDriver, ProbeResult } from '@hrvs/core';
import { abortableDelay } from './abortError';
import { SLOW_PROBE_DELAY_MS } from './probeConfig';

export class SlowProbeDriver implements MediaProbeDriver {
  constructor(
    private readonly inner: MediaProbeDriver,
    private readonly delayMs: number = SLOW_PROBE_DELAY_MS,
  ) {
    if (!Number.isInteger(delayMs) || delayMs < 0) {
      throw new RangeError(
        `slow delayMs 必须是 ≥0 的整数，收到 ${String(delayMs)}`,
      );
    }
  }

  async probe(handle: unknown, signal: AbortSignal): Promise<ProbeResult> {
    // 真实驱动先出结果（不伪造时长）；随后追加固定延迟模拟 >2s 慢 metadata。
    const result = await this.inner.probe(handle, signal);
    await abortableDelay(this.delayMs, signal);
    return result;
  }
}
