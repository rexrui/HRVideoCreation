/**
 * 探测常量注入与双构建区分（契约 §12.3 末条；TSR-12；ADR-0003 §2.7）。
 *
 * - 生产超时固定取冻结常量 `PROBE_TIMEOUT_MS = 10000`（@hrvs/constants，本包不改 constants）；
 * - 测试构建（VITE_TEST_HOOKS=1，由 DEV5-02/DEV5-04 组合根把构建标志传入）可压到
 *   {@link TEST_PROBE_TIMEOUT_MS} = 200ms，使 never fake 的超时用例（TC-IMP-017/TC-EXT-002）
 *   可在秒级完成；
 * - 生产值不可由 UI/URL/override 载荷改变：白名单只接受 5 个驱动名字符串（见 override.ts），
 *   超时只能经构造注入或测试构建标志解析。
 *
 * 两个构建值必须可区分（TSR-12 防止「两个构建都被压到 200」）：本模块导出只读解析结果，
 * 由 debug 只读面（probeDebug.ts）暴露给 E2E 断言生产 preview=10000 / 测试构建=200。
 */
import { PROBE_CONCURRENCY, PROBE_TIMEOUT_MS } from '@hrvs/constants';

/** 测试构建压缩后的探测超时（毫秒）；契约/TSR-12 授权的唯一非生产值。 */
export const TEST_PROBE_TIMEOUT_MS = 200;

/** TSR-1 固化：slow 桩在真实驱动出结果后追加的固定延迟（毫秒，约 2200 > 2s）。 */
export const SLOW_PROBE_DELAY_MS = 2200;

export interface ProbeRuntimeConfig {
  /** 探测并发上限；默认冻结常量 PROBE_CONCURRENCY=4。 */
  readonly concurrency: number;
  /** 单个探测超时毫秒；默认 PROBE_TIMEOUT_MS=10000。 */
  readonly timeoutMs: number;
  /** 该配置是否来自测试构建（仅用于 debug 只读区分，不改变探测行为）。 */
  readonly testHooks: boolean;
}

export interface ResolveProbeTimeoutOptions {
  /** 显式注入超时（单测/组合根最高优先级）；必须为正整数。 */
  readonly timeoutMs?: number;
  /** 测试构建标志（import.meta.env.VITE_TEST_HOOKS 由 apps/web 组合根读入）。 */
  readonly testHooks?: boolean;
}

/**
 * 解析生效超时：显式注入 > 测试构建压缩值 200 > 生产冻结值 10000。
 * 非正整数显式值属于编程错误，直接抛 RangeError（不静默回退掩盖装配错误）。
 */
export function resolveProbeTimeoutMs(
  options: ResolveProbeTimeoutOptions = {},
): number {
  const injected = options.timeoutMs;
  if (injected !== undefined) {
    if (!Number.isInteger(injected) || injected <= 0) {
      throw new RangeError(
        `probe timeoutMs 必须是正整数毫秒，收到 ${String(injected)}`,
      );
    }
    return injected;
  }
  if (options.testHooks === true) {
    return TEST_PROBE_TIMEOUT_MS;
  }
  return PROBE_TIMEOUT_MS;
}

/**
 * 解析整套探测运行时配置（并发取冻结常量；超时按 {@link resolveProbeTimeoutMs}）。
 * 组合根（DEV5-04 bootstrap）与工厂 createBrowserProbeMediaDriver 共用此唯一解析点。
 */
export function resolveProbeRuntimeConfig(
  options: ResolveProbeTimeoutOptions & { readonly concurrency?: number } = {},
): ProbeRuntimeConfig {
  const concurrency = options.concurrency ?? PROBE_CONCURRENCY;
  if (!Number.isInteger(concurrency) || concurrency < 1) {
    throw new RangeError(
      `probe concurrency 必须是 ≥1 的整数，收到 ${String(concurrency)}`,
    );
  }
  return {
    concurrency,
    timeoutMs: resolveProbeTimeoutMs(options),
    testHooks: options.testHooks === true,
  };
}
