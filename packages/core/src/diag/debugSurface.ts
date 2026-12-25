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

export interface HrvsBootstrapOverrides {
  readonly probeDriver?: ProbeDriverOverride;
}

/** 测试场景查询参数名（仅测试构建识别）。 */
export const SCENARIO_QUERY_PARAM = 'scenario';
export const TIMELINE_100_SCENARIO = 'timeline-100';
export const BOOTSTRAP_OVERRIDES_GLOBAL_KEY = '__hrvsBootstrapOverrides__';
export const DEBUG_SURFACE_GLOBAL_KEY = '__hrvsDebug';
