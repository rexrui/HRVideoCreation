/**
 * 测试钩子契约（数据契约 §12；ADR-0006/0008）。
 * 本模块只定义类型与白名单，core 不访问 window（挂载由 apps/web 完成）：
 * dev/test 构建挂 window.__hrvsDebug；生产构建保留计数但默认不挂 window。
 */
import type { PersistState } from '../dto/types';
import type { BlobStorageState } from '../model/media';
import type { MediaId } from '../model/ids';

export interface ProjectCountBreakdown {
  readonly current: number;
  readonly snapshots: number;
  readonly quarantined: number;
}

export interface HrvsDebugSurface {
  /** 当前未释放 ObjectURL 数（G2 举证）。 */
  liveUrlCount(): number;
  idbAssetCount(): Promise<number>;
  projectCount(): Promise<ProjectCountBreakdown>;
  /** mediaId → 持久化引用计数。 */
  refCounts(): Promise<Readonly<Record<string, number>>>;
  historyDepth(): { readonly past: number; readonly future: number };
  persistState(): PersistState;
  blobStorageState(mediaId: MediaId): BlobStorageState | 'unknown';
  /** E2E 显式等待全部资产落盘（禁止 sleep）。 */
  waitForPersisted(): Promise<void>;
  /** 100 片段压力场景；仅测试构建可用（生产构建工厂不打包）。 */
  loadScenario(name: 'timeline-100'): Promise<void>;
}

/** bootstrap override 白名单（E2E addInitScript 预置；不接受远程载荷）。 */
export type ProbeDriverOverride =
  'normal' | 'infinity' | 'error' | 'slow' | 'never';

/**
 * 导出能力门覆盖（M1.5-C0；ADR-0012 §4/§5.4，契约 §12.3）：
 * auto=真实探测；force-webm=摘空 WebCodecs/MP4 强制走 WebM 兜底；
 * force-unsupported=强制全不可用（验 P10/失败态）。消费与守卫在
 * apps/web/src/features/export/debugOverrides.ts（app 层，不激活 RenderPort）。
 */
export type ExportCapabilitiesOverride =
  'auto' | 'force-webm' | 'force-unsupported';

/**
 * 导出渲染失败注入（M1.5-C0 仅注册键/类型；C1/C3 渲染器消费）：
 * encoder=编码中途 error；seek-timeout=seek 8s 超时（ADR-0012 §5.3 失败矩阵）。
 */
export type ExportFailureOverride = 'encoder' | 'seek-timeout';

export interface HrvsBootstrapOverrides {
  readonly probeDriver?: ProbeDriverOverride;
  /** M1.5-C0 导出能力门覆盖（白名单字符串；缺省 'auto'）。 */
  readonly exportCapabilities?: ExportCapabilitiesOverride;
  /** M1.5-C0 导出失败注入（白名单字符串；缺省不注入）。 */
  readonly exportFailure?: ExportFailureOverride;
}

/** 测试场景查询参数名（仅测试构建识别）。 */
export const SCENARIO_QUERY_PARAM = 'scenario';
export const TIMELINE_100_SCENARIO = 'timeline-100';
export const BOOTSTRAP_OVERRIDES_GLOBAL_KEY = '__hrvsBootstrapOverrides__';
export const DEBUG_SURFACE_GLOBAL_KEY = '__hrvsDebug';
