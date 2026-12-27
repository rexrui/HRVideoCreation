/**
 * 导出作业 UI 状态机（M1.5-C3；PRD §B1.2 五态 / ADR-0012 §5.3）。
 *
 * 纯 reducer + 纯派生函数：不触 DOM/React/平台 API，单测覆盖进度单调性、
 * 取消转换、错误分类文案与单槽守卫。React 对话框（ExportVideoDialog.tsx）
 * 与框架无关的作业编排（exportJobRunner.ts）共用同一状态形状。
 *
 * 阶段口径（S3 data-export-phase）：
 * idle/checking/ready 属于 S1/S2；作业运行中为
 * preparing → rendering-video → rendering-audio → muxing → finalizing；
 * 终态 done / cancelled / error 分别对应 S4/取消轻态/S5。
 */
import type { ExportCapabilities } from './capabilities';
import type { ExportError } from './exportError';
import type { PreflightIssue, PreflightSummary } from './preflight';
import { summarizePreflight } from './preflight';
import type { ExportResolution } from './settings';
import { DEFAULT_EXPORT_RESOLUTION, isResolutionSupported } from './settings';

/** S3 渲染中细粒度阶段（写到对话框根 data-export-phase）。 */
export type ExportRenderPhase =
  'preparing' | 'rendering-video' | 'rendering-audio' | 'muxing' | 'finalizing';

/** 对话框五态（PRD §B1.2）。 */
export type ExportDialogStage =
  | 'settings' // S1+S2（预检结果内嵌设置态）
  | 'running' // S3
  | 'done' // S4
  | 'cancelled' // S3 取消轻态（可直接再开始）
  | 'error'; // S5

/** 本次作业走的封装路线（兼容模式为用户显式选择，绝不自动降级）。 */
export type ExportRunMode = 'webcodecs' | 'compat';

/**
 * 只读能力路由的细粒度展示口径（M1.5-C3 B-1）：
 * 对话框 S1 根节点 `data-export-route` 与 renderJobs 快照使用，E2E 据此做
 * 路由感知分层（Linux runner 能力门落 mediarecorder 时跳过 WebCodecs 离线契约）。
 */
export type ExportRouteKind =
  'webcodecs-mp4' | 'mediarecorder-mp4' | 'mediarecorder-webm' | 'unsupported';

/** 能力门结果 → 细粒度路由（未探测为 null，UI 写空串/检查中）。 */
export function resolveExportRouteKind(
  capabilities: ExportCapabilities | null,
): ExportRouteKind | null {
  if (!capabilities) return null;
  if (capabilities.route === 'webcodecs-mp4') return 'webcodecs-mp4';
  if (capabilities.route === 'unsupported') return 'unsupported';
  return capabilities.mime === 'video/mp4'
    ? 'mediarecorder-mp4'
    : 'mediarecorder-webm';
}

export interface ExportOutputInfo {
  readonly filename: string;
  readonly bytes: number;
  /** true=File System Access 直接写盘；false=Blob 锚点下载。 */
  readonly savedToDisk: boolean;
  readonly mimeType: string;
}

export interface ExportJobState {
  readonly stage: ExportDialogStage;
  /** 能力门复核状态（每次打开对话框 fresh）。 */
  readonly capabilitiesStatus: 'idle' | 'loading' | 'ready' | 'error';
  readonly capabilities: ExportCapabilities | null;
  readonly resolution: ExportResolution;
  /** 最近一次预检问题（S2 区渲染）。 */
  readonly issues: readonly PreflightIssue[];
  readonly summary: PreflightSummary | null;
  /** 摘要行：成片总毫秒/帧数/比例（打开时按当前 doc 计算）。 */
  readonly totalMs: number;
  readonly frameCount: number;
  readonly ratioLabel: string;
  // ── S3 进度 ──────────────────────────────────────────────────────────────
  readonly phase: ExportRenderPhase | null;
  /** 0–100 单调整数；视频帧 i/N 为真实值，封装段保持末值不伪造。 */
  readonly percent: number;
  readonly renderedMs: number;
  readonly frameIndex: number;
  readonly totalFrames: number;
  /** 取消点击后置 true，按钮显示「正在停止…」并禁用。 */
  readonly cancelBusy: boolean;
  readonly mode: ExportRunMode;
  /** webcodecs 中途失败且存在 MediaRecorder 兜底时，S5 显示显式兼容选择。 */
  readonly compatAvailable: boolean;
  /** 页面隐藏时的非阻断警告（不取消，ADR §5.3 后台标签）。 */
  readonly visibilityHidden: boolean;
  // ── S4/S5 终态 ───────────────────────────────────────────────────────────
  readonly output: ExportOutputInfo | null;
  readonly errorKind: ExportError['kind'] | null;
  /** 冻结分类文案（PRD §B1.4；UI 禁止另写错误文案）。 */
  readonly errorMessage: string | null;
  /** 诊断详情（折叠/title，不直接作为主文案）。 */
  readonly errorDetail: string | null;
  /** 作业实例 id（renderJobs 快照用；每次打开对话框刷新）。 */
  readonly jobId: string;
}

export type ExportJobAction =
  | { readonly type: 'cap-loading'; readonly jobId: string }
  | {
      readonly type: 'cap-ready';
      readonly capabilities: ExportCapabilities;
      readonly issues: readonly PreflightIssue[];
      readonly totalMs: number;
      readonly frameCount: number;
      readonly ratioLabel: string;
    }
  | { readonly type: 'cap-error' }
  | {
      readonly type: 'preflight-refresh';
      readonly issues: readonly PreflightIssue[];
    }
  | { readonly type: 'set-resolution'; readonly resolution: ExportResolution }
  | {
      readonly type: 'start';
      readonly mode: ExportRunMode;
      readonly totalFrames: number;
      readonly totalMs: number;
    }
  | { readonly type: 'phase'; readonly phase: ExportRenderPhase }
  | {
      readonly type: 'progress';
      readonly frameIndex: number;
      readonly totalFrames: number;
      readonly totalMs: number;
    }
  | { readonly type: 'cancel-requested' }
  | { readonly type: 'cancelled' }
  | {
      readonly type: 'fail';
      readonly kind: ExportError['kind'];
      readonly message: string;
      readonly detail?: string | null;
      readonly compatAvailable: boolean;
    }
  | { readonly type: 'done'; readonly output: ExportOutputInfo }
  | { readonly type: 'back-to-settings' }
  | { readonly type: 'reset-for-another' }
  | { readonly type: 'visibility'; readonly hidden: boolean };

export function createInitialExportState(jobId: string): ExportJobState {
  return {
    stage: 'settings',
    capabilitiesStatus: 'idle',
    capabilities: null,
    resolution: DEFAULT_EXPORT_RESOLUTION,
    issues: [],
    summary: null,
    totalMs: 0,
    frameCount: 0,
    ratioLabel: '9:16',
    phase: null,
    percent: 0,
    renderedMs: 0,
    frameIndex: 0,
    totalFrames: 0,
    cancelBusy: false,
    mode: 'webcodecs',
    compatAvailable: false,
    visibilityHidden: false,
    output: null,
    errorKind: null,
    errorMessage: null,
    errorDetail: null,
    jobId,
  };
}

/** 整数毫秒 → HH:MM:SS（摘要行成片总时长；PRD §B1.2）。 */
export function formatDurationClock(totalMs: number): string {
  const totalSeconds = Math.max(0, Math.round(totalMs / 1000));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  const mm = String(minutes).padStart(2, '0');
  const ss = String(seconds).padStart(2, '0');
  return hours > 0
    ? `${String(hours).padStart(2, '0')}:${mm}:${ss}`
    : `${mm}:${ss}`;
}

/** 0–100 单调整数（向下取整；done 才允许 100）。 */
export function clampPercent(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(99, Math.floor(value)));
}

/**
 * 视频帧进度 → 单调百分比/已渲染毫秒。
 * renderedMs = round(frameIndex/totalFrames × totalMs)，钳 ≤ totalMs+1ms
 * （S3 契约：单调、≤total+1ms）。
 */
export function deriveFrameProgress(input: {
  readonly frameIndex: number;
  readonly totalFrames: number;
  readonly totalMs: number;
  readonly previousPercent: number;
  readonly previousRenderedMs: number;
}): { readonly percent: number; readonly renderedMs: number } {
  const { frameIndex, totalFrames, totalMs } = input;
  const safeFrames = totalFrames > 0 ? totalFrames : 1;
  const ratio = Math.max(0, Math.min(1, frameIndex / safeFrames));
  const nextPercent = clampPercent(ratio * 100);
  const rawRendered = Math.round(ratio * totalMs);
  const nextRendered = Math.max(
    input.previousRenderedMs,
    Math.min(totalMs + 1, rawRendered),
  );
  return {
    percent: Math.max(input.previousPercent, nextPercent),
    renderedMs: nextRendered,
  };
}

/**
 * 开始按钮是否可点（S1/S2）：
 * - 能力门未就绪/探测失败：否；
 * - 存在 block 级预检问题（empty/ai/missing/failed/unsupported）：否；
 * - 存在 pending 软拦截：否（开始按钮置忙至 settle，PRD §B1.3 P5）。
 */
export function isStartAllowed(state: ExportJobState): boolean {
  if (state.stage !== 'settings') return false;
  if (state.capabilitiesStatus !== 'ready' || !state.capabilities) return false;
  if (!state.summary) return false;
  if (state.summary.blocked || state.summary.pending) return false;
  return isResolutionSupported(state.capabilities, state.resolution);
}

/** 单槽守卫：作业活跃（含取消停止中）时禁止第二次导出。 */
export function isJobActive(state: ExportJobState): boolean {
  return state.stage === 'running' || state.cancelBusy;
}

/**
 * PRD §B1.4 冻结错误分类文案（cancelled 不进 S5）。
 * decode/seek-timeout 尽量带片段名与时间点；缺详情用通用句。
 */
export function buildErrorView(error: unknown): {
  readonly kind: ExportError['kind'];
  readonly message: string;
  readonly detail: string | null;
} {
  const candidate = error as Partial<ExportError> | null;
  const kind: ExportError['kind'] = candidate?.kind ?? 'unknown';
  const detail =
    error instanceof Error
      ? error.message
      : error == null
        ? null
        : String(error);
  const details = candidate?.details ?? {};
  const at =
    typeof details.globalMs === 'number'
      ? formatDurationClock(details.globalMs)
      : null;
  const name = typeof details.clipName === 'string' ? details.clipName : null;

  switch (kind) {
    case 'unsupported-codec':
      return {
        kind,
        message: '当前浏览器不支持视频编码，请使用最新版 Chrome/Edge 后重试。',
        detail,
      };
    case 'decode':
    case 'seek-timeout':
      if (at && name) {
        return {
          kind,
          message: `渲染到 ${at} 时「${name}」解码失败；请检查该素材或替换后重试。`,
          detail,
        };
      }
      return {
        kind,
        message: '部分素材解码失败；请检查该素材或替换为 H.264/mp4 后重试。',
        detail,
      };
    case 'encoder':
    case 'mux':
      return {
        kind,
        message: '视频封装失败，请重试；多次失败请降低分辨率或缩短时长。',
        detail,
      };
    case 'memory':
      return {
        kind,
        message: '浏览器内存不足，请关闭其他标签页后重试，或降低分辨率。',
        detail,
      };
    case 'write-quota':
      // PRD §B1.4 冻结文案（File System Access 写盘/配额/下载失败）。
      return {
        kind,
        message: '视频文件写入失败，请检查磁盘空间后重试。',
        detail,
      };
    case 'capability-changed':
      return {
        kind,
        message:
          '浏览器编码能力在导出过程中发生变化，请改用兼容模式重试或更换 Chrome/Edge。',
        detail,
      };
    case 'cancelled':
      return { kind, message: '导出已取消。', detail };
    case 'unknown':
    default:
      return {
        kind: 'unknown',
        message: '渲染未完成，请重试；多次失败请缩短时长或降低分辨率。',
        detail,
      };
  }
}

export function exportJobReducer(
  state: ExportJobState,
  action: ExportJobAction,
): ExportJobState {
  switch (action.type) {
    case 'cap-loading':
      return {
        ...createInitialExportState(action.jobId),
        capabilitiesStatus: 'loading',
        resolution: state.resolution,
      };
    case 'cap-ready': {
      const summary = summarizePreflight(action.issues);
      return {
        ...state,
        capabilitiesStatus: 'ready',
        capabilities: action.capabilities,
        issues: action.issues,
        summary,
        totalMs: action.totalMs,
        frameCount: action.frameCount,
        ratioLabel: action.ratioLabel,
      };
    }
    case 'cap-error':
      return { ...state, capabilitiesStatus: 'error' };
    case 'preflight-refresh':
      return {
        ...state,
        issues: action.issues,
        summary: summarizePreflight(action.issues),
      };
    case 'set-resolution':
      if (state.stage !== 'settings') return state;
      return { ...state, resolution: action.resolution };
    case 'start':
      return {
        ...state,
        stage: 'running',
        phase: 'preparing',
        mode: action.mode,
        percent: 0,
        renderedMs: 0,
        frameIndex: 0,
        totalFrames: action.totalFrames,
        totalMs: action.totalMs,
        cancelBusy: false,
        output: null,
        errorKind: null,
        errorMessage: null,
        errorDetail: null,
        compatAvailable: false,
        visibilityHidden: false,
      };
    case 'phase':
      return { ...state, phase: action.phase };
    case 'progress': {
      const derived = deriveFrameProgress({
        frameIndex: action.frameIndex,
        totalFrames: action.totalFrames,
        totalMs: action.totalMs,
        previousPercent: state.percent,
        previousRenderedMs: state.renderedMs,
      });
      return {
        ...state,
        phase: 'rendering-video',
        frameIndex: action.frameIndex,
        totalFrames: action.totalFrames,
        percent: derived.percent,
        renderedMs: derived.renderedMs,
      };
    }
    case 'cancel-requested':
      if (state.stage !== 'running') return state;
      return { ...state, cancelBusy: true };
    case 'cancelled':
      return {
        ...state,
        stage: 'cancelled',
        phase: null,
        cancelBusy: false,
        visibilityHidden: false,
      };
    case 'fail':
      return {
        ...state,
        stage: 'error',
        phase: null,
        cancelBusy: false,
        errorKind: action.kind,
        errorMessage: action.message,
        errorDetail: action.detail ?? null,
        compatAvailable: action.compatAvailable,
        visibilityHidden: false,
      };
    case 'done':
      return {
        ...state,
        stage: 'done',
        phase: null,
        percent: 100,
        renderedMs: state.totalMs,
        cancelBusy: false,
        output: action.output,
        visibilityHidden: false,
      };
    case 'back-to-settings':
      return {
        ...state,
        stage: 'settings',
        phase: null,
        cancelBusy: false,
        errorKind: null,
        errorMessage: null,
        errorDetail: null,
        compatAvailable: false,
        output: null,
      };
    case 'reset-for-another':
      return {
        ...state,
        stage: 'settings',
        phase: null,
        percent: 0,
        renderedMs: 0,
        frameIndex: 0,
        cancelBusy: false,
        output: null,
        errorKind: null,
        errorMessage: null,
        errorDetail: null,
        compatAvailable: false,
        visibilityHidden: false,
      };
    case 'visibility':
      return { ...state, visibilityHidden: action.hidden };
    default:
      return state;
  }
}
