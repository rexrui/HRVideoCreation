/**
 * window.__hrvsDebug 的浏览器内调用包装（HOOK-01~05/09）。
 *
 * 关键：page.evaluate 跨进程返回值经结构化/JSON 序列化，**函数属性会被剥掉**，
 * 因此不能把 __hrvsDebug 对象取回 Node 再调用（会得到 undefined）。
 * 本文件每个助手都在页面上下文内执行方法并只回传可序列化结果。
 *
 * 门控：debug 面仅 dev / VITE_TEST_HOOKS=1（4174）挂载；4173 生产构建无此面。
 */
import type { Page } from '@playwright/test';

export interface ProjectCountBreakdown {
  current: number;
  snapshots: number;
  quarantined: number;
}
export interface HistoryDepth {
  past: number;
  future: number;
}
export interface ProbeActivity {
  active: number;
  peakActive: number;
}

type DebugMethodName =
  | 'liveUrlCount'
  | 'idbAssetCount'
  | 'projectCount'
  | 'refCounts'
  | 'urlLeaseRefCounts'
  | 'historyDepth'
  | 'persistState'
  | 'blobStorageState'
  | 'waitForPersisted'
  | 'deleteProject'
  | 'probeActivity'
  | 'probeTimeoutMs'
  | 'timelineAudio'
  | 'renderJobs';

/** M1.5-A2 TimelineAudioDriver 调试状态（window.__hrvsDebug.timelineAudio）。 */
export interface TimelineAudioDebug {
  degraded: boolean;
  contextState: string | null;
  activeMusicBlockIds: string[];
  activeAudioBlockIds: string[];
  scheduledNoteCount: number;
  mediaElementCount: number;
}

async function callDebug(
  page: Page,
  method: DebugMethodName,
  args: Array<unknown> = [],
): Promise<unknown> {
  return page.evaluate(
    async ({ method, args }) => {
      const d = (
        window as unknown as {
          __hrvsDebug?: Record<string, (...a: unknown[]) => unknown>;
        }
      ).__hrvsDebug;
      if (!d) {
        throw new Error(
          'window.__hrvsDebug 未挂载：该用例必须 test.use baseURL=PREVIEW_TEST_URL（4174 testhooks）',
        );
      }
      const fn = d[method];
      if (typeof fn !== 'function') {
        throw new Error(
          `__hrvsDebug.${method} 不是函数（最终装配是否挂载该钩子？）`,
        );
      }
      return fn.apply(d, args);
    },
    { method, args },
  );
}

export const debugHistoryDepth = (page: Page): Promise<HistoryDepth> =>
  callDebug(page, 'historyDepth') as Promise<HistoryDepth>;

export const debugProjectCount = (page: Page): Promise<ProjectCountBreakdown> =>
  callDebug(page, 'projectCount') as Promise<ProjectCountBreakdown>;

export const debugRefCounts = (page: Page): Promise<Record<string, number>> =>
  callDebug(page, 'refCounts') as Promise<Record<string, number>>;

export const debugIdbAssetCount = (page: Page): Promise<number> =>
  callDebug(page, 'idbAssetCount') as Promise<number>;

export const debugLiveUrlCount = (page: Page): Promise<number> =>
  callDebug(page, 'liveUrlCount') as Promise<number>;

/**
 * M1.5-C3 B-2：ObjectUrlRegistry 内存租约的逐 mediaId 引用计数
 * （`__hrvsDebug.urlLeaseRefCounts`）。注意与 {@link debugRefCounts} 区分：
 * 后者是 IDB 持久化引用计数（IdbProjectStorage 扫描工程信封）。
 */
export const debugUrlLeaseRefCounts = (
  page: Page,
): Promise<Record<string, number>> =>
  callDebug(page, 'urlLeaseRefCounts') as Promise<Record<string, number>>;

export const debugPersistState = (page: Page): Promise<string> =>
  callDebug(page, 'persistState') as Promise<string>;

export const debugWaitForPersisted = (page: Page): Promise<void> =>
  callDebug(page, 'waitForPersisted') as Promise<void>;

export const debugDeleteProject = (page: Page, id: string): Promise<void> =>
  callDebug(page, 'deleteProject', [id]) as Promise<void>;

export const debugProbeTimeoutMs = (page: Page): Promise<number> =>
  callDebug(page, 'probeTimeoutMs') as Promise<number>;

export const debugProbeActivity = (page: Page): Promise<ProbeActivity> =>
  callDebug(page, 'probeActivity') as Promise<ProbeActivity>;

export const debugTimelineAudio = (page: Page): Promise<TimelineAudioDebug> =>
  callDebug(page, 'timelineAudio') as Promise<TimelineAudioDebug>;

/** M1.5-C3 导出作业快照（window.__hrvsDebug.renderJobs）。 */
export interface RenderJobDebug {
  id: string;
  active: boolean;
  phase: string;
  progressPercent: number;
  renderedMs: number;
  totalMs: number;
  route: string | null;
  resolution: string | null;
  errorCode: string | null;
  updatedAt: number;
}

export const debugRenderJobs = (page: Page): Promise<RenderJobDebug[]> =>
  callDebug(page, 'renderJobs') as Promise<RenderJobDebug[]>;
