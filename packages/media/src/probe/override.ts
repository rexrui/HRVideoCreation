/**
 * bootstrap override 白名单（契约 §12.3；TSR-1）。
 *
 * `window.__hrvsBootstrapOverrides__.probeDriver` 启动时只消费一次，且只认
 * `normal | infinity | error | slow | never` 五个**字符串字面量**；不接受远程载荷、
 * 函数或对象（即使带 `mode`/`delay` 字段）。未配置/非法值 → undefined → 走真实实现。
 *
 * 本模块不直接访问 window（core 纪律延伸到包内业务层；挂载/消费由 apps/web 组合根
 * DEV5-04 在测试构建完成），只提供纯判别/解析与「白名单名 → 驱动组合」工厂，便于单测。
 */
import {
  BOOTSTRAP_OVERRIDES_GLOBAL_KEY,
  type MediaProbeDriver,
  type ProbeDriverOverride,
} from '@hrvs/core';
import { ScriptedProbeDriver } from './scriptedProbeDriver';
import { SlowProbeDriver } from './slowProbeDriver';
import { SLOW_PROBE_DELAY_MS } from './probeConfig';

/** 白名单 5 名（逐字对齐 core ProbeDriverOverride 与 e2e/qa2/bootstrap.ts）。 */
export const PROBE_DRIVER_OVERRIDES: readonly ProbeDriverOverride[] = [
  'normal',
  'infinity',
  'error',
  'slow',
  'never',
] as const;

/** 类型守卫：仅 5 个白名单字符串为真；对象/函数/载荷/未知字符串均为假。 */
export function isProbeDriverOverride(
  value: unknown,
): value is ProbeDriverOverride {
  return (
    typeof value === 'string' &&
    (PROBE_DRIVER_OVERRIDES as readonly string[]).includes(value)
  );
}

export interface CreateOverrideDriverOptions {
  /** 真实浏览器探测驱动（normal 直接用；slow 被包在 SlowProbeDriver 内）。 */
  readonly real: MediaProbeDriver;
  /** slow 追加延迟，默认 TSR-1 固化 2200ms（测试可压小）。 */
  readonly slowDelayMs?: number;
}

/**
 * 白名单名 → 驱动组合（契约 §12.3 + TSR-1 语义）：
 * - normal：真实驱动（无 override 时组合根也装配它，冒烟断言真实路径生效）；
 * - slow：SlowProbeDriver 包真实驱动（真实结果 + 固定 2200ms）；
 * - infinity/error/never：替换式五档 fake 中对应档。
 */
export function createProbeDriverForOverride(
  name: ProbeDriverOverride,
  options: CreateOverrideDriverOptions,
): MediaProbeDriver {
  switch (name) {
    case 'normal':
      return options.real;
    case 'slow':
      return new SlowProbeDriver(
        options.real,
        options.slowDelayMs ?? SLOW_PROBE_DELAY_MS,
      );
    case 'infinity':
    case 'error':
    case 'never':
      return new ScriptedProbeDriver(name);
  }
}

/**
 * 从一个类 globalThis 的对象读取启动 override（纯函数，单测传普通对象即可）。
 * 只接受 `{ probeDriver: <5 字符串之一> }`；任何载荷/函数/未知名/缺键 → undefined。
 */
export function readBootstrapProbeOverride(
  globalTarget: Readonly<Record<string, unknown>>,
): ProbeDriverOverride | undefined {
  const bag = globalTarget[BOOTSTRAP_OVERRIDES_GLOBAL_KEY];
  if (typeof bag !== 'object' || bag === null) {
    return undefined;
  }
  const candidate = (bag as { readonly probeDriver?: unknown }).probeDriver;
  return isProbeDriverOverride(candidate) ? candidate : undefined;
}
