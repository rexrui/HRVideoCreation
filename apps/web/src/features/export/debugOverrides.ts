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

// ── window.__hrvsDebug.renderJobs（C3 真实作业注册表）────────────────────────
/**
 * 导出作业快照（M1.5-C3 定稿；TC-M15-007/008/009 与取消清理断言读取）。
 * 字段全部为原始值，禁止把 Project/AbortController 等运行时对象挂进调试面。
 */
export interface RenderJobSnapshot {
  /** 作业实例 id（每次打开对话框生成）。 */
  readonly id: string;
  /** running=true 表示作业活跃（含取消停止中）；终态为 false。 */
  readonly active: boolean;
  /**
   * 作业阶段：preparing/rendering-video/rendering-audio/muxing/finalizing/
   * done/cancelled/error；设置态为 idle。
   */
  readonly phase: string;
  /** 0–100 单调整数。 */
  readonly progressPercent: number;
  readonly renderedMs: number;
  readonly totalMs: number;
  /** 细粒度能力路由（B-1）：webcodecs-mp4/mediarecorder-mp4/mediarecorder-webm/unsupported；未探测为 null。 */
  readonly route: string | null;
  /** 分辨率档 480/720/1080；未选择为 null。 */
  readonly resolution: string | null;
  /** 失败分类（ExportError.kind）；无错误为 null。 */
  readonly errorCode: string | null;
  /** 最近一次状态更新 epoch ms。 */
  readonly updatedAt: number;
}

export interface ExportDebugBindings {
  /** 当前会话导出任务列表（C3 单槽：活跃/最近一次作业，无作业为 []）。 */
  renderJobs(): readonly RenderJobSnapshot[];
}

export interface ExportDebugBindingDeps {
  /** 注入真实作业列表；缺省返回空列表（C0 占位行为，单测保留）。 */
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

/**
 * C3 单槽作业调试注册表（模块单例；studioRuntime 装配 window.__hrvsDebug
 * 与 ExportVideoDialog 共用同一实例）。只保存最近一个作业的不可变快照，
 * 不持有控制器/AbortSignal/Blob，避免调试面延长资源生命周期。
 */
class ExportJobDebugRegistry {
  private current: RenderJobSnapshot | null = null;

  sync(snapshot: RenderJobSnapshot | null): void {
    this.current = snapshot;
  }

  clear(): void {
    this.current = null;
  }

  list(): readonly RenderJobSnapshot[] {
    return this.current ? [this.current] : EMPTY_JOBS;
  }
}

export const exportJobDebugRegistry = new ExportJobDebugRegistry();
