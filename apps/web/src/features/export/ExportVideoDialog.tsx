/**
 * 导出视频对话框（M1.5-C3；PRD §B1.2 五态 / §B1.3 预检 / §B1.4 文案 /
 * §B1.5 模态锁定；ADR-0012 §5.3）。
 *
 * 状态全部来自 {@link exportJobReducer} 纯状态机；本组件只做：
 * - 打开时 fresh 复核能力门 + 预检（消费 bootstrap override：force-webm/
 *   force-unsupported/exportFailure），并订阅内核变更实时刷新预检；
 * - 「开始导出」用户手势内发起 showSaveFilePicker（主路径），随后把编排
 *   交给框架无关的 {@link runExportJob}；
 * - S1 设置 / S2 预检 / S3 进度取消 / S4 完成 / S5 失败与显式兼容重试。
 *
 * 模态锁定（编辑面不可操作、停止预览、播放头回 0、快捷键禁用）由 EditorShell
 * 配合 open 状态完成；Modal 本身遮罩拦截指针。
 */
import {
  useCallback,
  useEffect,
  useReducer,
  useRef,
  useSyncExternalStore,
} from 'react';
import type { JSX } from 'react';

import type { KernelInstance, MediaId } from '@hrvs/core';
import type { ObjectUrlRegistry } from '@hrvs/media';

import { Button } from '../../components/ui/Button';
import { Modal } from '../../components/ui/Modal';
import { detectExportCapabilities } from './capabilities';
import { readExportBootstrapOverrides } from './debugOverrides';
import type { ExportCapabilities } from './capabilities';
import {
  createInitialExportState,
  exportJobReducer,
  formatDurationClock,
  isJobActive,
  isStartAllowed,
  resolveExportRouteKind,
} from './exportJobState';
import type { ExportJobState, ExportRouteKind } from './exportJobState';
import {
  chooseSaveFileTarget,
  isLargeBlob,
  isSaveFilePickerSupported,
} from './exportOutput';
import { detectCompatRecorderMime, runExportJob } from './exportJobRunner';
import type { ExportDestination } from './exportJobRunner';
import type { CompatRecorderMime } from './mediaRecorderExport';
import { preflightExport } from './preflight';
import type { PreflightIssue } from './preflight';
import { buildExportSchedule } from './schedule';
import {
  buildExportFileName,
  EXPORT_FPS,
  isResolutionSupported,
  resolveCanvasSize,
} from './settings';
import type { ExportResolution } from './settings';
import { exportJobDebugRegistry } from './debugOverrides';
import type { RenderJobSnapshot } from './debugOverrides';
import styles from './ExportVideoDialog.module.css';

export interface ExportVideoDialogProps {
  readonly open: boolean;
  readonly onClose: () => void;
  readonly kernel: KernelInstance;
  readonly registry: ObjectUrlRegistry;
  /** 启动双源对账缺失集合（EditorShell 的 missingMediaIds）。 */
  readonly missingMediaIds: ReadonlySet<MediaId>;
  /** P9：IDB 降级横幅展示中（放行+警告）。 */
  readonly storageDegraded?: boolean;
  /** 预检问题「去处理」：壳层关闭对话框并选中片段/定位音频块。 */
  readonly onLocateIssue?: (issue: PreflightIssue) => void;
}

const RESOLUTIONS: readonly ExportResolution[] = ['480', '720', '1080'];

function makeJobId(): string {
  return `export-job-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function toDebugSnapshot(
  state: ExportJobState,
  jobId: string,
): RenderJobSnapshot {
  return {
    id: jobId,
    active: isJobActive(state),
    phase:
      state.stage === 'running'
        ? (state.phase ?? 'preparing')
        : state.stage === 'settings'
          ? 'idle'
          : state.stage,
    progressPercent: state.percent,
    renderedMs: state.renderedMs,
    totalMs: state.totalMs,
    // B-1：细粒度路由（webcodecs-mp4/mediarecorder-mp4/mediarecorder-webm/unsupported）。
    route: resolveExportRouteKind(state.capabilities),
    resolution: state.resolution,
    errorCode: state.errorKind,
    updatedAt: Date.now(),
  };
}

/** S3 阶段冻结文案。 */
function phaseText(state: ExportJobState): string {
  switch (state.phase) {
    case 'preparing':
      return '正在准备导出…';
    case 'rendering-video':
      return `正在合成画面 ${state.frameIndex}/${state.totalFrames}…`;
    case 'rendering-audio':
      return '正在合成声音…';
    case 'muxing':
      return '正在封装视频…';
    case 'finalizing':
      return '正在完成文件（moov 前置）…';
    default:
      return '正在导出…';
  }
}

/** 实时兜底预计耗时文案（约等于成片时长）。 */
function compatEtaText(totalMs: number): string {
  const totalSeconds = Math.max(0, Math.round(totalMs / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return minutes > 0
    ? `预计约需 ${minutes} 分 ${seconds} 秒（约等于成片时长），请保持页面在前台`
    : `预计约需 ${seconds} 秒（约等于成片时长），请保持页面在前台`;
}

export function ExportVideoDialog({
  open,
  onClose,
  kernel,
  registry,
  missingMediaIds,
  storageDegraded = false,
  onLocateIssue,
}: ExportVideoDialogProps): JSX.Element {
  const [state, dispatch] = useReducer(exportJobReducer, undefined, () =>
    createInitialExportState(makeJobId()),
  );
  const jobIdRef = useRef(state.jobId);
  const abortRef = useRef<AbortController | null>(null);

  // 订阅 doc 片段数/作品名（模态期间只读；关闭后订阅随 useSyncExternalStore 保留但无害）。
  const doc = useSyncExternalStore(
    (listener) => kernel.subscribeDocument(listener),
    () => kernel.getDocument(),
  );
  const clipCount = doc.clips.length;

  // ── 打开：fresh 能力复核 + 首次预检（S8 override 消费）─────────────────────
  useEffect(() => {
    if (!open) return undefined;
    const jobId = makeJobId();
    jobIdRef.current = jobId;
    dispatch({ type: 'cap-loading', jobId });
    let cancelled = false;

    const bootstrap = readExportBootstrapOverrides(
      window as unknown as Record<string, unknown>,
    );
    void detectExportCapabilities(undefined, {
      fresh: true,
      override: bootstrap.capabilities,
    })
      .then((capabilities: ExportCapabilities) => {
        if (cancelled) return;
        const currentDoc = kernel.getDocument();
        const issues = preflightExport(
          currentDoc,
          kernelLookup(kernel),
          capabilities,
          {
            missingMediaIds,
            storageDegraded,
          },
        );
        const schedule = buildExportSchedule(
          currentDoc,
          kernel.getSession().ratio,
          EXPORT_FPS,
        );
        const ratioLabel =
          kernel.getSession().ratio === 'source'
            ? resolveCanvasSize(
                'source',
                state.resolution,
                firstReadyMediaSize(kernel),
              ).resolvedRatio
            : kernel.getSession().ratio;
        dispatch({
          type: 'cap-ready',
          capabilities,
          issues,
          totalMs: schedule.totalMs,
          frameCount: schedule.frameCount,
          ratioLabel,
        });
      })
      .catch(() => {
        if (!cancelled) dispatch({ type: 'cap-error' });
      });

    const onVisibility = (): void =>
      dispatch({ type: 'visibility', hidden: document.hidden });
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', onVisibility);
      // 关闭/卸载：若仍有活跃作业则中止（正常路径按钮已禁用关闭）。
      abortRef.current?.abort();
      abortRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // ── 预检实时刷新（素材 pending settle / 重导恢复 / 存储横幅变化）────────────
  useEffect(() => {
    if (!open || state.capabilitiesStatus !== 'ready' || !state.capabilities) {
      return undefined;
    }
    const capabilities = state.capabilities;
    const recompute = (): void => {
      const issues = preflightExport(
        kernel.getDocument(),
        kernelLookup(kernel),
        capabilities,
        { missingMediaIds, storageDegraded },
      );
      dispatch({ type: 'preflight-refresh', issues });
    };
    const unsubscribeDoc = kernel.subscribeDocument(recompute);
    const unsubscribeMedia = kernel.subscribeMedia(recompute);
    return () => {
      unsubscribeDoc();
      unsubscribeMedia();
    };
  }, [
    open,
    kernel,
    state.capabilitiesStatus,
    state.capabilities,
    missingMediaIds,
    storageDegraded,
  ]);

  // ── 调试面 renderJobs 同步（C3 真实作业快照替换 C0 占位）────────────────────
  useEffect(() => {
    exportJobDebugRegistry.sync(toDebugSnapshot(state, jobIdRef.current));
  }, [state]);

  useEffect(
    () => () => {
      abortRef.current?.abort();
      exportJobDebugRegistry.clear();
    },
    [],
  );

  // 每次渲染直接计算（廉价纯函数）；doc 订阅驱动重渲，保证取到最新描述符。
  const firstReadySize = firstReadyMediaSize(kernel);
  const canvas = resolveCanvasSize(
    kernel.getSession().ratio,
    state.resolution,
    firstReadySize,
  );

  const start = useCallback(
    async (
      modeOverride?: 'webcodecs' | 'compat',
      compatMimeOverride?: CompatRecorderMime,
    ): Promise<void> => {
      if (!state.capabilities || state.capabilitiesStatus !== 'ready') return;
      if (!isStartAllowed(state) && !modeOverride) {
        // 终态重跑（cancelled/error）允许同设置再开始；设置态必须过守卫。
        if (state.stage === 'settings') return;
      }
      const currentDoc = kernel.getDocument();
      const ratio = kernel.getSession().ratio;
      const schedule = buildExportSchedule(currentDoc, ratio, EXPORT_FPS);

      // 路线选择：能力门 mediarecorder 即兼容路线；S5 显式 compat 覆盖；
      // webcodecs 能力门下默认离线 MP4（绝不因编码器中途失败自动降级）。
      const mode: 'webcodecs' | 'compat' =
        modeOverride ??
        (state.capabilities.route === 'mediarecorder' ? 'compat' : 'webcodecs');
      let compatMime: CompatRecorderMime | undefined = compatMimeOverride;
      if (mode === 'compat' && !compatMime) {
        compatMime =
          state.capabilities.route === 'mediarecorder'
            ? (state.capabilities.mime as CompatRecorderMime)
            : (detectCompatRecorderMime() ?? undefined);
      }

      // 主路径选择器必须在「开始导出」用户手势调用栈内同步发起。
      let destination: ExportDestination = { kind: 'blob' };
      if (mode === 'webcodecs' && isSaveFilePickerSupported()) {
        const choice = await chooseSaveFileTarget(
          // 文件名在 runner 内还会按同一规则生成；选择器 suggestedName 提前给同名。
          buildSuggestedName(currentDoc.name, state.resolution),
          'video/mp4',
          'mp4',
        );
        if (choice.status === 'selected') {
          destination = { kind: 'file', writable: choice.writable };
        }
      }

      const controller = new AbortController();
      abortRef.current = controller;
      dispatch({
        type: 'start',
        mode,
        totalFrames: schedule.frameCount,
        totalMs: schedule.totalMs,
      });

      await runExportJob({
        doc: currentDoc,
        ratio,
        resolution: state.resolution,
        canvas,
        capabilities: state.capabilities,
        mode,
        ...(compatMime ? { compatMime } : {}),
        destination,
        registry,
        signal: controller.signal,
        dispatch,
      });
    },
    [state, kernel, registry, canvas],
  );

  const handleCancelRunning = useCallback((): void => {
    dispatch({ type: 'cancel-requested' });
    abortRef.current?.abort();
  }, []);

  const handleCloseRequest = useCallback((): void => {
    // 作业活跃时 Esc/遮罩/X 均不关闭（取消走显式取消按钮）。
    if (isJobActive(state)) return;
    onClose();
  }, [state, onClose]);

  const startAllowed = isStartAllowed(state);
  const caps = state.capabilities;
  const routeKind: ExportRouteKind | null = resolveExportRouteKind(caps);
  const isWebCodecs = caps?.route === 'webcodecs-mp4';
  const isMediaRecorder = caps?.route === 'mediarecorder';
  const isWebm = isMediaRecorder && caps.mime !== 'video/mp4';
  const isUnsupported = caps?.route === 'unsupported';
  const indeterminate =
    state.phase === 'muxing' || state.phase === 'finalizing';

  return (
    <Modal
      open={open}
      title="导出视频"
      testId="studio-export-dialog"
      onClose={handleCloseRequest}
      closeOnBackdrop={!isJobActive(state)}
      footer={
        state.stage === 'settings' ? (
          <div className={styles.footerActions}>
            <Button variant="secondary" onClick={handleCloseRequest}>
              取消
            </Button>
            <Button
              variant="primary"
              data-testid="studio-export-start-button"
              disabled={!startAllowed}
              aria-busy={state.capabilitiesStatus === 'loading'}
              onClick={() => void start()}
            >
              {state.summary?.pending ? '素材读取中…' : '开始导出'}
            </Button>
          </div>
        ) : null
      }
    >
      {/* ── S1/S2：设置 + 预检 ─────────────────────────────────────────── */}
      {state.stage === 'settings' ? (
        <div
          data-testid="studio-export-settings"
          data-export-route={routeKind ?? ''}
          data-capabilities-status={state.capabilitiesStatus}
        >
          <p className={styles.summary} data-testid="studio-export-summary">
            <span className={styles.summaryItem}>
              <span className={styles.summaryLabel}>时长</span>
              {formatDurationClock(state.totalMs)}
            </span>
            <span className={styles.summaryItem}>
              <span className={styles.summaryLabel}>比例</span>
              {state.ratioLabel}
            </span>
            <span className={styles.summaryItem}>
              <span className={styles.summaryLabel}>片段</span>
              {clipCount} 段
            </span>
          </p>

          <div className={styles.field}>
            <span className={styles.fieldTitle}>分辨率</span>
            <div
              className={styles.radioRow}
              role="radiogroup"
              aria-label="导出分辨率"
              data-testid="studio-export-resolution"
            >
              {RESOLUTIONS.map((value) => {
                const supported = caps
                  ? isResolutionSupported(caps, value)
                  : value === '720';
                const checked = state.resolution === value;
                return (
                  <label
                    key={value}
                    className={styles.radioCard}
                    data-checked={checked}
                    data-disabled={!supported}
                    data-value={value}
                  >
                    <input
                      type="radio"
                      name="export-resolution"
                      value={value}
                      checked={checked}
                      disabled={
                        !supported || state.capabilitiesStatus !== 'ready'
                      }
                      onChange={() =>
                        dispatch({ type: 'set-resolution', resolution: value })
                      }
                    />
                    {value}p
                  </label>
                );
              })}
            </div>
            <p className={styles.fieldHint}>
              竖屏 9:16 输出 {canvas.width}×{canvas.height}
              ；源素材不足时按 contain 黑边呈现，不会放大拉伸。
            </p>
          </div>

          <div className={styles.field}>
            <span className={styles.fieldTitle}>格式</span>
            <div
              className={styles.formatBox}
              data-testid="studio-export-format"
            >
              {state.capabilitiesStatus === 'loading' ? (
                <span>正在检测当前浏览器的导出能力…</span>
              ) : null}
              {isWebCodecs ? (
                <>
                  <span className={styles.formatTitle}>
                    MP4（H.264 + AAC，离线合成，推荐）
                  </span>
                  <span className={styles.fieldHint} style={{ margin: 0 }}>
                    预计约需数十秒（离线合成，不影响画质）；文件 moov
                    前置，可直接发送与播放。
                  </span>
                </>
              ) : null}
              {isMediaRecorder && !isWebm ? (
                <>
                  <span className={styles.formatTitle}>
                    MP4（兼容模式 · 实时录制）
                  </span>
                  <span className={styles.formatWarn}>
                    {compatEtaText(state.totalMs)}
                  </span>
                </>
              ) : null}
              {isWebm ? (
                <>
                  <span className={styles.formatTitle}>
                    WebM（兼容模式 · 实时录制）
                  </span>
                  <span className={styles.formatWarn}>
                    当前浏览器仅支持 WebM
                    录制：部分播放器可能不显示总时长/进度， 建议使用 Chrome/Edge
                    导出 MP4。{compatEtaText(state.totalMs)}。
                  </span>
                </>
              ) : null}
              {isUnsupported ? (
                <span className={styles.formatWarn}>
                  当前浏览器不支持视频合成导出，请使用最新版 Chrome/Edge。
                </span>
              ) : null}
              {state.capabilitiesStatus === 'error' ? (
                <span className={styles.formatWarn}>
                  导出能力检测失败，请关闭后重新打开对话框重试。
                </span>
              ) : null}
            </div>
          </div>

          {/* S2 预检结果区（S6：empty-timeline 只给文案，无「去处理」） */}
          <div
            className={styles.preflight}
            data-testid="studio-export-preflight"
            data-blocked={state.summary?.blocked ? 'true' : 'false'}
            data-pending={state.summary?.pending ? 'true' : 'false'}
          >
            <p className={styles.preflightTitle}>导出检查</p>
            {state.issues.length === 0 ? (
              <p className={styles.fieldHint} style={{ margin: 0 }}>
                检查通过：素材与能力均就绪，可以开始导出。
              </p>
            ) : (
              <ul className={styles.issueList}>
                {state.issues.map((issue, index) => (
                  <IssueRow
                    key={`${issue.code}-${issue.segmentIndex ?? issue.blockId ?? index}`}
                    issue={issue}
                    onLocate={onLocateIssue}
                  />
                ))}
              </ul>
            )}
          </div>
        </div>
      ) : null}

      {/* ── S3：渲染中 ─────────────────────────────────────────────────── */}
      {state.stage === 'running' ? (
        <div
          className={styles.progressWrap}
          data-testid="studio-export-progress"
          data-export-phase={state.phase ?? 'preparing'}
          data-progress-percent={state.percent}
          data-rendered-ms={state.renderedMs}
          data-total-ms={state.totalMs}
          data-export-mode={state.mode}
        >
          <div className={styles.progressPhase}>{phaseText(state)}</div>
          <div
            className={styles.barTrack}
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={state.percent}
          >
            <div
              className={`${styles.barFill} ${indeterminate ? styles.barIndeterminate : ''}`}
              style={indeterminate ? undefined : { width: `${state.percent}%` }}
            />
          </div>
          <div className={styles.progressMeta}>
            <span>
              {formatDurationClock(state.renderedMs)} /{' '}
              {formatDurationClock(state.totalMs)}
            </span>
            <span>{state.percent}%</span>
          </div>
          <p className={styles.fieldHint} style={{ margin: 0 }}>
            导出期间请保持本页面前台；可随时取消，取消后不会下载任何文件。
          </p>
          {/* PRD §B1.5 冻结锁定提示（B-4）。 */}
          <p
            className={styles.fieldHint}
            style={{ margin: 0 }}
            data-testid="studio-export-lock-hint"
          >
            渲染期间不可编辑，取消后即可恢复。
          </p>
          {state.visibilityHidden ? (
            <p className={styles.notice} data-testid="studio-export-bg-warning">
              页面当前处于后台标签，导出可能变慢；请保持本页面前台。
            </p>
          ) : null}
          <div className={styles.footerActions}>
            <Button
              variant="danger"
              data-testid="studio-export-cancel-button"
              disabled={state.cancelBusy}
              onClick={handleCancelRunning}
            >
              {state.cancelBusy ? (
                <>
                  <span className={styles.spinner} aria-hidden="true" />
                  正在停止…
                </>
              ) : (
                '取消导出'
              )}
            </Button>
          </div>
        </div>
      ) : null}

      {/* ── S4：完成 ────────────────────────────────────────────────────── */}
      {state.stage === 'done' && state.output ? (
        <div className={styles.successBox} data-testid="studio-export-success">
          <span className={styles.successTitle}>
            ✓ 视频已生成：{state.output.filename}
          </span>
          <span className={styles.fieldHint} style={{ margin: 0 }}>
            {state.output.savedToDisk
              ? '文件已直接写入你选择的保存位置。'
              : '文件保存位置见浏览器下载栏。'}
          </span>
          {!state.output.savedToDisk && isLargeBlob(state.output.bytes) ? (
            <p className={styles.notice}>
              文件较大（超过 400MB），建议使用 Chrome/Edge
              并选择直接保存到磁盘，避免浏览器 Blob 下载限制。
            </p>
          ) : null}
          {state.resolution === '1080' || state.totalMs >= 600_000 ? (
            <p className={styles.notice}>
              文件可能较大，建议保存本地后再通过聊天工具发送。
            </p>
          ) : null}
          <div className={styles.footerActions}>
            <Button
              variant="secondary"
              data-testid="studio-export-another-button"
              onClick={() => dispatch({ type: 'reset-for-another' })}
            >
              再导一个
            </Button>
            <Button
              variant="primary"
              data-testid="studio-export-done-button"
              onClick={onClose}
            >
              完成
            </Button>
          </div>
        </div>
      ) : null}

      {/* ── 取消轻态 ────────────────────────────────────────────────────── */}
      {state.stage === 'cancelled' ? (
        <div
          className={styles.cancelledBox}
          data-testid="studio-export-cancelled"
        >
          <span>
            已取消导出，未生成或下载任何文件；素材租约与临时 URL 已释放。
          </span>
          <div className={styles.footerActions}>
            <Button variant="secondary" onClick={onClose}>
              关闭
            </Button>
            <Button
              variant="primary"
              data-testid="studio-export-restart-button"
              onClick={() => void start(state.mode)}
            >
              重新开始
            </Button>
          </div>
        </div>
      ) : null}

      {/* ── S5：失败 ────────────────────────────────────────────────────── */}
      {state.stage === 'error' ? (
        <div
          className={styles.errorBox}
          data-testid="studio-export-error"
          role="alert"
        >
          <span className={styles.errorTitle}>{state.errorMessage}</span>
          {state.errorDetail ? (
            <details className={styles.errorDetail}>
              <summary>技术详情</summary>
              {state.errorDetail}
            </details>
          ) : null}
          <div className={styles.footerActions}>
            <Button variant="secondary" onClick={handleCloseRequest}>
              取消
            </Button>
            <Button
              variant="secondary"
              data-testid="studio-export-back-button"
              onClick={() => dispatch({ type: 'back-to-settings' })}
            >
              返回设置
            </Button>
            {state.compatAvailable ? (
              <Button
                variant="secondary"
                data-testid="studio-export-compat-retry-button"
                onClick={() =>
                  void start('compat', detectCompatRecorderMime() ?? undefined)
                }
              >
                使用兼容模式重试（耗时约等于片长）
              </Button>
            ) : null}
            <Button
              variant="primary"
              data-testid="studio-export-retry-button"
              onClick={() => void start(state.mode)}
            >
              重试
            </Button>
          </div>
        </div>
      ) : null}
    </Modal>
  );
}

/** 预检问题行：block/warn 配色 + 可选「去处理」（S6：空时间轴无动作按钮）。 */
function IssueRow({
  issue,
  onLocate,
}: {
  readonly issue: PreflightIssue;
  readonly onLocate?: ((issue: PreflightIssue) => void) | undefined;
}): JSX.Element {
  const locatable =
    (issue.segmentIndex !== undefined || issue.blockId !== undefined) &&
    issue.code !== 'empty-timeline';
  return (
    <li
      className={styles.issue}
      data-issue-code={issue.code}
      data-severity={issue.severity}
    >
      <span
        className={`${styles.issueMessage} ${issue.severity === 'block' ? styles.issueBlock : styles.issueWarn}`}
      >
        {issue.message}
      </span>
      {locatable && onLocate ? (
        <button
          type="button"
          className={styles.issueAction}
          data-testid="studio-export-issue-action"
          onClick={() => onLocate(issue)}
        >
          去处理
        </button>
      ) : null}
    </li>
  );
}

/** preflight 的 PreflightMediaLookup 结构面（kernel 方法名为 getMediaDescriptor）。 */
function kernelLookup(kernel: KernelInstance): {
  getDescriptor(
    mediaId: MediaId,
  ): ReturnType<KernelInstance['getMediaDescriptor']>;
} {
  return { getDescriptor: (mediaId) => kernel.getMediaDescriptor(mediaId) };
}

function firstReadyMediaSize(
  kernel: KernelInstance,
): { readonly width: number | null; readonly height: number | null } | null {
  const doc = kernel.getDocument();
  for (const clip of doc.clips) {
    if (!clip.mediaId) continue;
    const descriptor = kernel.getMediaDescriptor(clip.mediaId);
    if (descriptor && descriptor.width && descriptor.height) {
      return { width: descriptor.width, height: descriptor.height };
    }
  }
  return null;
}

function buildSuggestedName(
  name: string,
  resolution: ExportResolution,
): string {
  // 与 runner 最终定名同一纯函数（选择器建议名）。
  return buildExportFileName(name, resolution, 'mp4');
}
