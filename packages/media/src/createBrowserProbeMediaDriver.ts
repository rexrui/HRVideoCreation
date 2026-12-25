/**
 * 浏览器探测运行时默认组合工厂（DEV4-01「到包 + 工厂」；供 DEV5-04 bootstrap 一行装配）。
 *
 * 装配链：BrowserObjectUrlFactory（红线 #5 唯一 URL 收口）→ BrowserMediaProbeDriver
 * （真实 loadedmetadata）→ 可选 §12.3 override 组合（slow 包真实 +2200 / 其余 fake）
 * → ProbeMediaDriver（并发 4 + 超时注入 + 活动计数）。
 *
 * apps/web 组合根用法（接线归 DEV5-04，本 PR 不改 apps）：
 * ```ts
 * const driver = createBrowserProbeMediaDriver({
 *   testHooks: import.meta.env.VITE_TEST_HOOKS === '1', // 测试构建超时压 200（TSR-12）
 *   override: readBootstrapProbeOverride(window as ...),  // §12.3 白名单，仅测试构建
 * });
 * const registry = new ObjectUrlRegistry();             // 播放 URL 引用计数 + liveUrlCount
 * // 测试构建：Object.assign(window.__hrvsDebug, createProbeDebugBindings(driver),
 * //           { liveUrlCount: () => registry.liveUrlCount() });
 * ```
 */
import type { ObjectUrlFactory, ProbeDriverOverride } from '@hrvs/core';
import { BrowserMediaProbeDriver } from './probe/browserMediaProbeDriver';
import { ProbeActivityCounter } from './probe/concurrency';
import { createProbeDriverForOverride } from './probe/override';
import { ProbeMediaDriver } from './probe/ProbeMediaDriver';
import type { VideoElementFactory } from './probe/videoElement';
import { BrowserObjectUrlFactory } from './object-url-registry';

export interface CreateBrowserProbeOptions {
  /** 覆盖默认 URL 工厂（单测注入计数 fake）。 */
  readonly urls?: ObjectUrlFactory;
  /** 覆盖默认 video 元素工厂（单测注入脚本元素）。 */
  readonly elements?: VideoElementFactory;
  /** 并发上限，默认 PROBE_CONCURRENCY=4。 */
  readonly concurrency?: number;
  /** 显式超时毫秒（最高优先级；生产留空走 10000）。 */
  readonly timeoutMs?: number;
  /** 测试构建标志：true 时超时取 TEST_PROBE_TIMEOUT_MS=200（TSR-12）。 */
  readonly testHooks?: boolean;
  /** 共享活动计数器（debug 单例读取）。 */
  readonly activity?: ProbeActivityCounter;
  /** §12.3 bootstrap override 白名单名；缺省走真实驱动。 */
  readonly override?: ProbeDriverOverride;
  /** slow override 的追加延迟（默认 2200ms，测试可压）。 */
  readonly slowDelayMs?: number;
}

export function createBrowserProbeMediaDriver(
  options: CreateBrowserProbeOptions = {},
): ProbeMediaDriver {
  const urls = options.urls ?? new BrowserObjectUrlFactory();
  const real = new BrowserMediaProbeDriver({
    urls,
    ...(options.elements !== undefined ? { elements: options.elements } : {}),
  });

  const inner = options.override
    ? createProbeDriverForOverride(options.override, {
        real,
        ...(options.slowDelayMs !== undefined
          ? { slowDelayMs: options.slowDelayMs }
          : {}),
      })
    : real;

  return new ProbeMediaDriver({
    inner,
    ...(options.concurrency !== undefined
      ? { concurrency: options.concurrency }
      : {}),
    ...(options.timeoutMs !== undefined
      ? { timeoutMs: options.timeoutMs }
      : {}),
    ...(options.testHooks !== undefined
      ? { testHooks: options.testHooks }
      : {}),
    ...(options.activity !== undefined ? { activity: options.activity } : {}),
  });
}
