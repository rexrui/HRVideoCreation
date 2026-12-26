/**
 * 导出作业编排（M1.5-C3；PRD §B1.2/B1.5/B1.8；ADR-0012 §5.1–5.4）。
 *
 * 框架无关的 async 编排（React 对话框只负责手势/状态订阅）：
 * 1. 启动瞬间深拷贝 doc 为不可变快照并构建 schedule（渲染器不持有活动 doc）；
 * 2. 收集 schedule 引用的全部 mediaId，经 ObjectUrlRegistry.retain 取租约，
 *    成功/取消/失败三路径 finally 恰好 release（E2E 断言无孤儿 URL）；
 * 3. WebCodecs 主路线：renderVideo（C1）+ C2 音频 onChunk 流式 mux（N5 单通路：
 *    只走 onChunk→addAudioChunk，返回的 chunks 数组不再 mux），
 *    onMuxerReady 启动混音/编码，beforeFinalize 排空并在 await 后复查 signal（N2）；
 * 4. 出口：File System Access 流式写盘（手势在 UI 层完成选择）或 Blob 短租约下载；
 * 5. 兼容路线：runMediaRecorderExport（实时录制，显式选择才进入）；
 * 6. 取消/错误统一收敛为 ExportJobAction 喂给纯 reducer，单槽由 UI 守卫。
 */
import type { MediaId, Project, RatioId } from '@hrvs/core';
import type { ObjectUrlRegistry } from '@hrvs/media';

import { encodeAudioToAac, renderAudioMix } from './audioMixer';
import type { EncodedAacChunk, OfflineContextFactory } from './audioMixer';
import type { ExportCapabilities } from './capabilities';
import { ExportError, isAbortError, toExportError } from './exportError';
import { createResilientExportAudioContext } from './exportAudioContext';
import {
  closeExportWritable,
  downloadBlobWithRegistry,
  fileStreamMuxerFactory,
} from './exportOutput';
import type { ExportWritableFileStream } from './exportOutput';
import {
  collectExportMediaIds,
  createExportProjectSnapshot,
} from './exportSnapshot';
import type {
  CompatExportOptions,
  CompatExportResult,
  CompatRecorderMime,
} from './mediaRecorderExport';
import { runMediaRecorderExport } from './mediaRecorderExport';
import type {
  EncodedChunkMetadataShape,
  EncodedChunkShape,
  MuxerHandle,
} from './mp4MuxerAdapter';
import { MEDIARECORDER_MIME_CANDIDATES } from './capabilities';
import type { ExportSchedule } from './schedule';
import { buildExportSchedule } from './schedule';
import type { CanvasSize, ExportResolution } from './settings';
import {
  AUDIO_CHANNELS,
  AUDIO_SAMPLE_RATE,
  buildExportFileName,
} from './settings';
import type { RenderVideoOptions, RenderVideoResult } from './videoRenderer';
import { renderVideo } from './videoRenderer';
import type { ExportJobAction, ExportOutputInfo } from './exportJobState';
import { buildErrorView } from './exportJobState';

/** 作业产物出口（选择器在 React 点击手势内完成；runner 只消费结果）。 */
export type ExportDestination =
  | { readonly kind: 'blob' }
  | { readonly kind: 'file'; readonly writable: ExportWritableFileStream };

export type RunExportJobResult =
  | { readonly outcome: 'done'; readonly output: ExportOutputInfo }
  | { readonly outcome: 'cancelled' }
  | {
      readonly outcome: 'failed';
      readonly error: ExportError;
      readonly compatAvailable: boolean;
    };

/** 可注入缝（单测 fake；生产缺省走真实 C1/C2/下载实现）。 */
export interface ExportJobDeps {
  readonly renderVideoImpl?: (
    options: RenderVideoOptions,
  ) => Promise<RenderVideoResult>;
  readonly mixAudio?: typeof renderAudioMix;
  readonly encodeAac?: typeof encodeAudioToAac;
  readonly runCompat?: (
    options: CompatExportOptions,
  ) => Promise<CompatExportResult>;
  readonly saveBlob?: (
    registry: ObjectUrlRegistry,
    blob: Blob,
    filename: string,
  ) => Promise<void>;
  /** 注入 OfflineAudioContext 工厂（单测 fake；生产默认容错无音轨素材）。 */
  readonly createAudioContext?: OfflineContextFactory;
}

export interface RunExportJobParams {
  readonly doc: Project;
  readonly ratio: RatioId;
  readonly resolution: ExportResolution;
  readonly canvas: CanvasSize;
  readonly capabilities: ExportCapabilities;
  /** webcodecs=离线 MP4 主路线；compat=MediaRecorder 实时兜底（显式选择）。 */
  readonly mode: 'webcodecs' | 'compat';
  /** mode=compat 时的录制 mime（能力门 mediarecorder 或 S5 探测到的兜底）。 */
  readonly compatMime?: CompatRecorderMime;
  readonly destination: ExportDestination;
  readonly registry: ObjectUrlRegistry;
  readonly signal: AbortSignal;
  readonly dispatch: (action: ExportJobAction) => void;
  readonly deps?: ExportJobDeps;
}

/** 探测当前浏览器可用的 MediaRecorder 兜底 mime（S5 兼容按钮可见性）。 */
export function detectCompatRecorderMime(): CompatRecorderMime | null {
  if (typeof MediaRecorder === 'undefined') return null;
  for (const mime of MEDIARECORDER_MIME_CANDIDATES) {
    try {
      if (MediaRecorder.isTypeSupported(mime)) {
        return mime as CompatRecorderMime;
      }
    } catch {
      // 个别浏览器对部分 mime 抛错：继续下一个候选
    }
  }
  return null;
}

/** 把 C2 的 EncodedAacChunk 写入 muxer（N5 唯一 mux 入口；N2 取消守卫）。 */
function feedAudioChunk(
  handle: MuxerHandle,
  item: EncodedAacChunk,
  signal: AbortSignal,
): void {
  if (signal.aborted) return; // cancelled 不再 mux（N2 onChunk 守卫）
  if (!handle.muxer.addAudioChunk) {
    throw new ExportError('mux', '当前 muxer 不支持音频轨写入。');
  }
  // N5：透传真实 EncodedAudioChunk，禁止复制/重新包装；生产环境 instanceof 守卫。
  const globalAudioChunk = (
    globalThis as unknown as {
      EncodedAudioChunk?: new (...args: never[]) => unknown;
    }
  ).EncodedAudioChunk;
  if (globalAudioChunk && !(item.chunk instanceof globalAudioChunk)) {
    throw new ExportError('mux', '音频块不是原生 EncodedAudioChunk 实例。');
  }
  handle.muxer.addAudioChunk(
    item.chunk as unknown as EncodedChunkShape,
    item.meta as unknown as EncodedChunkMetadataShape,
    item.muxTimestampUs,
  );
}

/**
 * 执行一次导出作业（单槽由 UI/reducer 保证；本函数不做并发互斥）。
 * 永远 resolve 为 RunExportJobResult（取消/失败经 dispatch 进状态机），
 * 仅在编程错误（快照/调度失败）时可能 reject——调用方也应 catch 兜底。
 */
export async function runExportJob(
  params: RunExportJobParams,
): Promise<RunExportJobResult> {
  const {
    doc,
    ratio,
    resolution,
    canvas,
    capabilities,
    mode,
    destination,
    registry,
    signal,
    dispatch,
  } = params;
  const deps = params.deps ?? {};
  const renderVideoImpl = deps.renderVideoImpl ?? renderVideo;
  const mixAudio = deps.mixAudio ?? renderAudioMix;
  const encodeAac = deps.encodeAac ?? encodeAudioToAac;
  const runCompat = deps.runCompat ?? runMediaRecorderExport;
  const saveBlob = deps.saveBlob ?? downloadBlobWithRegistry;
  const createAudioContext =
    deps.createAudioContext ?? createResilientExportAudioContext;

  // ── 1. 不可变快照 + 调度（作业输入不随后续编辑变化）──────────────────────
  const snapshot = createExportProjectSnapshot(doc);
  const schedule: ExportSchedule = buildExportSchedule(snapshot, ratio, 30);
  if (schedule.frameCount === 0 || schedule.frames.length === 0) {
    const error = new ExportError(
      'unknown',
      '导出调度为空：时间轴没有可渲染的帧。',
    );
    dispatch({
      type: 'fail',
      kind: error.kind,
      message: buildErrorView(error).message,
      detail: error.message,
      compatAvailable: false,
    });
    return { outcome: 'failed', error, compatAvailable: false };
  }

  const compatExt =
    params.compatMime === 'video/mp4'
      ? 'mp4'
      : mode === 'compat'
        ? 'webm'
        : 'mp4';
  const filename = buildExportFileName(snapshot.name, resolution, compatExt);

  // ── 2. 租约：collect → retain；finally 逐个 release（成功/取消/失败）──────
  const mediaIds = collectExportMediaIds(snapshot, schedule);
  const leased: MediaId[] = [];
  const releaseLeases = (): void => {
    while (leased.length > 0) {
      const id = leased.pop();
      if (!id) continue;
      try {
        registry.release(id);
      } catch {
        // 重复/未知释放幂等；清理路径不得再抛
      }
    }
  };

  try {
    for (const mediaId of mediaIds) {
      // 预检已拦截 missing；此处无 Blob 会抛 TypeError，收敛为 decode 错误。
      registry.retain(mediaId);
      leased.push(mediaId);
    }

    const resolveMediaUrl = (mediaId: MediaId): string | undefined =>
      registry.getUrl(mediaId);

    // ── 3a. 兼容模式（MediaRecorder 实时录制；用户显式选择）─────────────────
    if (mode === 'compat') {
      const mime =
        params.compatMime ??
        (capabilities.route === 'mediarecorder'
          ? (capabilities.mime as CompatRecorderMime)
          : detectCompatRecorderMime());
      if (!mime) {
        const error = new ExportError(
          'unsupported-codec',
          '当前浏览器没有可用的兼容录制格式（MediaRecorder）。',
        );
        dispatch({
          type: 'fail',
          kind: error.kind,
          message: buildErrorView(error).message,
          detail: error.message,
          compatAvailable: false,
        });
        return { outcome: 'failed', error, compatAvailable: false };
      }
      dispatch({ type: 'phase', phase: 'rendering-video' });
      const result: CompatExportResult = await runCompat({
        snapshot,
        schedule,
        canvas,
        mime,
        registry,
        signal,
        onPhase: (phase) => dispatch({ type: 'phase', phase }),
        onProgress: (renderedMs, totalMs) =>
          dispatch({
            type: 'progress',
            frameIndex: Math.round(
              (renderedMs / totalMs) * schedule.frameCount,
            ),
            totalFrames: schedule.frameCount,
            totalMs: schedule.totalMs,
          }),
      });
      if (signal.aborted) throw new ExportError('cancelled', '导出已取消。');
      await saveBlob(registry, result.blob, filename);
      const output: ExportOutputInfo = {
        filename,
        bytes: result.bytes,
        savedToDisk: false,
        mimeType: result.mimeType,
      };
      dispatch({ type: 'done', output });
      return { outcome: 'done', output };
    }

    // ── 3b. WebCodecs 主路线（离线 MP4 + C2 音频总装）──────────────────────
    if (capabilities.route !== 'webcodecs-mp4') {
      const error = new ExportError(
        'unsupported-codec',
        `WebCodecs 导出需要 webcodecs-mp4 能力门结果（收到 ${capabilities.route}）。`,
      );
      dispatch({
        type: 'fail',
        kind: error.kind,
        message: buildErrorView(error).message,
        detail: error.message,
        compatAvailable: detectCompatRecorderMime() !== null,
      });
      return {
        outcome: 'failed',
        error,
        compatAvailable: detectCompatRecorderMime() !== null,
      };
    }

    // 音频轨配置（mp4-muxer 口径 codec:'aac'；编码配置走 C2 AAC_PROBE_CONFIG）。
    const audioTrackConfig = {
      codec: 'aac' as const,
      sampleRate: AUDIO_SAMPLE_RATE,
      numberOfChannels: AUDIO_CHANNELS,
    };
    // N5 单通路：音频只经 onChunk→mux；audio.chunks 传空迭代仅用于让
    // renderVideo 创建 AAC 音轨（其内置 chunks 排空循环零迭代，不重复 mux）。
    const emptyAudioChunks: readonly never[] = [];

    let audioPromise: Promise<void> | null = null;
    let audioMuxError: ExportError | null = null;

    const onMuxerReady = (handle: MuxerHandle): void => {
      // 不 return Promise：不得阻塞视频编码启动；promise 由 beforeFinalize 排空。
      audioPromise = (async (): Promise<void> => {
        const mixed = await mixAudio({
          segments: schedule.audioSegments,
          totalSeconds: schedule.totalMs / 1000,
          resolveMediaUrl: (mediaId) => {
            const url = resolveMediaUrl(mediaId);
            if (!url) {
              throw new ExportError(
                'decode',
                `音频素材 ObjectURL 未就绪（mediaId=${mediaId}）。`,
                { mediaId },
              );
            }
            return url;
          },
          signal,
          createContext: createAudioContext,
        });
        try {
          await encodeAac({
            buffer: mixed.buffer,
            signal,
            onChunk: (item: EncodedAacChunk) => {
              // N2：cancelled 后 onChunk 不再 mux；mux 异常收口到 audioMuxError。
              if (signal.aborted || audioMuxError) return;
              try {
                feedAudioChunk(handle, item, signal);
              } catch (error) {
                audioMuxError = toExportError(error, 'mux');
              }
            },
          });
          if (audioMuxError) throw audioMuxError;
          // N2：await encode resolve（含 flush 额外块）后复查 abort。
          if (signal.aborted) {
            throw new ExportError(
              'cancelled',
              '导出已取消（音频编码结束后）。',
            );
          }
        } finally {
          mixed.dispose();
        }
      })();
      // 防止 beforeFinalize 之外的未处理 rejection（beforeFinalize 会 await 同一 promise）。
      audioPromise.catch(() => undefined);
    };

    const beforeFinalize = async (): Promise<void> => {
      if (audioPromise) {
        dispatch({ type: 'phase', phase: 'rendering-audio' });
        await audioPromise;
      }
      if (signal.aborted) {
        throw new ExportError('cancelled', '导出已取消（音频排空后）。');
      }
      dispatch({ type: 'phase', phase: 'muxing' });
    };

    dispatch({ type: 'phase', phase: 'rendering-video' });
    const result: RenderVideoResult = await renderVideoImpl({
      project: snapshot,
      schedule,
      canvas,
      resolution,
      capabilities,
      sourceUrls: resolveMediaUrl,
      signal,
      onPhase: (phase) => {
        if (phase === 'preparing')
          dispatch({ type: 'phase', phase: 'preparing' });
        else if (phase === 'rendering-video')
          dispatch({ type: 'phase', phase: 'rendering-video' });
        else if (phase === 'finalizing')
          dispatch({ type: 'phase', phase: 'finalizing' });
      },
      onProgress: (progress) =>
        dispatch({
          type: 'progress',
          frameIndex: progress.frameIndex,
          totalFrames: progress.totalFrames,
          totalMs: schedule.totalMs,
        }),
      audio: { config: audioTrackConfig, chunks: emptyAudioChunks },
      onMuxerReady,
      beforeFinalize,
      ...(destination.kind === 'file'
        ? {
            deps: {
              muxerFactory: fileStreamMuxerFactory(destination.writable),
            },
          }
        : {}),
    });

    if (signal.aborted) throw new ExportError('cancelled', '导出已取消。');

    let output: ExportOutputInfo;
    if (destination.kind === 'file') {
      // 流式 target：mp4-muxer finalize 已写完；守卫关闭文件流落盘
      // （B-4：close/配额失败归 write-quota 冻结文案）。
      await closeExportWritable(destination.writable);
      output = {
        filename,
        bytes: result.bytes,
        savedToDisk: true,
        mimeType: 'video/mp4',
      };
    } else {
      await saveBlob(registry, result.blob, filename);
      output = {
        filename,
        bytes: result.bytes || result.blob.size,
        savedToDisk: false,
        mimeType: result.mimeType,
      };
    }
    dispatch({ type: 'done', output });
    return { outcome: 'done', output };
  } catch (error) {
    const aborted = signal.aborted || isAbortError(error);
    if (aborted) {
      dispatch({ type: 'cancelled' });
      return { outcome: 'cancelled' };
    }
    const exportError =
      error instanceof ExportError ? error : toExportError(error, 'unknown');
    const compatAvailable =
      mode === 'webcodecs' && detectCompatRecorderMime() !== null;
    const view = buildErrorView(exportError);
    dispatch({
      type: 'fail',
      kind: exportError.kind,
      message: view.message,
      detail: exportError.message,
      compatAvailable,
    });
    return { outcome: 'failed', error: exportError, compatAvailable };
  } finally {
    releaseLeases();
  }
}
