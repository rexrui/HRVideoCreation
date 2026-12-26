/**
 * 导出侧 bootstrap override 白名单与 debug 绑定（契约 §12.3；ADR-0012 §5.3/§C.7）。
 *
 * 与 media 的 probeDriver override 同制：启动时从
 * `window.__hrvsBootstrapOverrides__` 只读消费一次，只认字符串字面量白名单，
 * 不接受远程载荷/函数/对象。白名单**类型**注册在 core/diag/debugSurface
 * （契约 §12.3 单一事实源，与 ProbeDriverOverride 同处），守卫/读取/消费
 * fake 接线点留在 app 层 features/export（甲SA G1 M4：实现不进 core）；
 * 能力覆盖经 {@link detectExportCapabilities} 的 override 入参生效，
 * 失败注入由 C1/C3 渲染器读取。
 */
import { BOOTSTRAP_OVERRIDES_GLOBAL_KEY } from '@hrvs/core';
import type {
  ExportCapabilitiesOverride,
  ExportFailureOverride,
} from '@hrvs/core';

// app 层再导出白名单类型，供 features/export 与 C3 从本模块统一引用。
export type { ExportCapabilitiesOverride, ExportFailureOverride };

export const EXPORT_CAPABILITIES_OVERRIDES: readonly ExportCapabilitiesOverride[] =
  ['auto', 'force-webm', 'force-unsupported'] as const;

export const EXPORT_FAILURE_OVERRIDES: readonly ExportFailureOverride[] = [
  'encoder',
  'seek-timeout',
] as const;

export function isExportCapabilitiesOverride(
  value: unknown,
): value is ExportCapabilitiesOverride {
  return (
    typeof value === 'string' &&
    (EXPORT_CAPABILITIES_OVERRIDES as readonly string[]).includes(value)
  );
}

export function isExportFailureOverride(
  value: unknown,
): value is ExportFailureOverride {
  return (
    typeof value === 'string' &&
    (EXPORT_FAILURE_OVERRIDES as readonly string[]).includes(value)
  );
}

export interface ExportBootstrapOverrides {
  readonly capabilities: ExportCapabilitiesOverride;
  /** 未配置/非法时为 null（不注入失败）。 */
  readonly failure: ExportFailureOverride | null;
}

const AUTO_ONLY: ExportBootstrapOverrides = {
  capabilities: 'auto',
  failure: null,
};

/**
 * 从类 globalThis 对象读导出 override（纯函数，单测传普通对象即可）。
 * 只接受白名单字符串；缺键/非法值/载荷类型不对均按缺省（auto/null）。
 */
export function readExportBootstrapOverrides(
  globalTarget: Readonly<Record<string, unknown>>,
): ExportBootstrapOverrides {
  const bag = globalTarget[BOOTSTRAP_OVERRIDES_GLOBAL_KEY];
  if (typeof bag !== 'object' || bag === null) return AUTO_ONLY;
  const candidate = bag as {
    readonly exportCapabilities?: unknown;
    readonly exportFailure?: unknown;
  };
  return {
    capabilities: isExportCapabilitiesOverride(candidate.exportCapabilities)
      ? candidate.exportCapabilities
      : 'auto',
    failure: isExportFailureOverride(candidate.exportFailure)
      ? candidate.exportFailure
      : null,
  };
}

// ── window.__hrvsDebug.renderJobs 占位（C3 填真实作业注册表）─────────────────
/**
 * 导出作业快照（C3 定稿字段；C0 占位形状为空）。
 * 未来含 id/阶段/进度/能力路由/取消态等，供 TC-M15 E2E 读取。
 */
export type RenderJobSnapshot = Record<string, never>;

export interface ExportDebugBindings {
  /** 当前会话导出任务列表；C0 占位恒返回 []（C3 接渲染器注册表）。 */
  renderJobs(): readonly RenderJobSnapshot[];
}

export interface ExportDebugBindingDeps {
  /** C3 注入真实作业列表；缺省返回空列表。 */
  readonly listJobs?: () => readonly RenderJobSnapshot[];
}

export function createExportDebugBindings(
  deps: ExportDebugBindingDeps = {},
): ExportDebugBindings {
  return {
    renderJobs: () => deps.listJobs?.() ?? EMPTY_JOBS,
  };
}

const EMPTY_JOBS: readonly RenderJobSnapshot[] = [];
