/**
 * 探测测试钩子绑定（TSR-2 / TSR-12；契约 §12.1 debug 面）。
 *
 * core 的 HrvsDebugSurface 冻结面尚未包含 probeActivity（TSR-2 为新增计数点，core 不可改），
 * 故 media 包提供可展开进 `window.__hrvsDebug` 的绑定工厂；apps/web 组合根（DEV5-04）在
 * **测试构建**把 `...createProbeDebugBindings(driver)` 挂到 debug 面，生产构建保留计数但不挂
 * window（ADR-0006 §2.6）。本包不自行访问 window。
 */
import type { ProbeActivity } from './concurrency';
import type { ProbeMediaDriver } from './ProbeMediaDriver';

export interface ProbeDebugBindings {
  /** TSR-2：当前活跃探测数与历史峰值 `{ active, peakActive }`。 */
  probeActivity(): ProbeActivity;
  /** TSR-12：只读暴露生效超时，E2E 断言生产 preview=10000 / 测试构建=200。 */
  probeTimeoutMs(): number;
}

/** 绑定到具体单例 ProbeMediaDriver；方法 this 已固定，可直接展开/赋值给 debug 面对象。 */
export function createProbeDebugBindings(
  driver: ProbeMediaDriver,
): ProbeDebugBindings {
  return {
    probeActivity: () => driver.probeActivity(),
    probeTimeoutMs: () => driver.timeoutMs,
  };
}
