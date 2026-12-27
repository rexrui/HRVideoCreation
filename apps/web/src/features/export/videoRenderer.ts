/**
 * WebCodecs 离线视频合成内核（M1.5-C1；ADR-0012 §3.3 路线 C、§5.1/§5.3、§8）。
 *
 * 职责边界（本任务**不含 UI**）：
 * - 输入：不可变 Project 快照 + {@link ExportSchedule}（C0 纯函数产出）+
 *   目标画布 + 已过能力门的 webcodecs-mp4 capabilities + mediaId→ObjectURL
 *   解析面（C3 接 ObjectUrlRegistry retain/release 租约，结束回调 release）；
 * - 管线：双 video 乒乓预绑 → 逐帧顺序 seek（8s 超时/两 rAF 稳画）→
 *   Canvas contain+花字静态绘制 → VideoFrame(pts/duration) →
 *   VideoEncoder(AVC/avc format/limited BT.709，背压>8，每 60 帧关键帧) →
 *   mp4-muxer（动态 chunk，fastStart in-memory）→ video-only MP4 Blob；
 * - C2 音频：muxer 工厂已支持 audio 轨与 addAudioChunk，本文件当前只写视频；
 * - 取消：AbortSignal 贯穿 seek/背压，取消/失败/成功 finally 关编码器、
 *   关帧、dispose video 池并回调 releaseSources（C3 租约释放）；
 * - 进度：onPhase 阶段机 + onProgress(frameIndex,totalFrames,encodedBytes)，
 *   数字全部真实（encodedBytes 为编码器输出 chunk 累计字节），无假百分比。
 */
import type { MediaId, Project } from '@hrvs/core';

import { detectExportCapabilities } from './capabilities';
import type {
  ExportCapabilities,
  ExportCapabilitiesWebCodecs,
} from './capabilities';
import { readExportBootstrapOverrides } from './debugOverrides';
import type {
  ExportBootstrapOverrides,
  ExportFailureOverride,
} from './debugOverrides';
import { ExportError, toExportError } from './exportError';
import {
  buildFrameEncodeCommands,
  frameSeekSeconds,
  planClipSwitches,
  resolveVideoEncoderConfig,
} from './framePlan';
import type { ResolvedVideoEncoderConfig } from './framePlan';
import { paintExportFrame } from './framePainter';
import type { PaintFrameInput } from './framePainter';
import { arrayBufferMuxerFactory } from './mp4MuxerAdapter';
import type {
  EncodedChunkMetadataShape,
  EncodedChunkShape,
  MuxerCreateOptions,
  MuxerFactory,
  MuxerHandle,
} from './mp4MuxerAdapter';
import type { ExportSchedule } from './schedule';
import type { CanvasSize, ExportResolution } from './settings';
import { defaultSeekClock, PingPongSourcePool } from './videoSource';
import type { ExportVideoElement, SeekClock, SeekLabel } from './videoSource';

export type RenderPhase =
  | 'preparing'
  | 'rendering-video'
  | 'finalizing'
  | 'done'
  | 'cancelled'
  | 'failed';

export interface RenderProgress {
  readonly phase: RenderPhase;
  /** 已完成（已编码）帧数；首帧前为 0。 */
  readonly frameIndex: number;
  readonly totalFrames: number;
  /** 编码器输出 chunk 累计字节（真实编码字节，非百分比）。 */
  readonly encodedBytes: number;
}

/** 可注入的 VideoEncoder 结构面（单测 fake；生产由 globalThis.VideoEncoder 实现）。 */
export interface VideoEncoderLike {
  configure(config: ResolvedVideoEncoderConfig | Record<string, unknown>): void;
  encode(
    frame: VideoFrameLike,
    options?: { readonly keyFrame?: boolean },
  ): void;
  flush(): Promise<void>;
  close(): void;
  readonly encodeQueueSize: number;
  ondequeue: (() => void) | null;
}

export interface VideoFrameLike {
  close(): void;
}

export interface RenderCanvas {
  width: number;
  height: number;
  getContext(
    contextId: '2d',
    options?: { readonly alpha?: boolean },
  ): CanvasRenderingContext2D | null;
}

export interface RendererDeps {
  createCanvas?: (width: number, height: number) => RenderCanvas;
  createVideoElement?: () => ExportVideoElement;
  createEncoder?: (callbacks: {
    readonly output: (
      chunk: EncodedChunkShape,
      meta?: EncodedChunkMetadataShape,
    ) => void;
    readonly error: (error: Error) => void;
  }) => VideoEncoderLike;
  createVideoFrame?: (
    canvas: RenderCanvas,
    init: { readonly timestamp: number; readonly duration: number },
  ) => VideoFrameLike;
  muxerFactory?: MuxerFactory;
  clock?: SeekClock;
  seekTimeoutMs?: number;
  /** 覆盖 bootstrap override 读取（单测/手跑）；默认读 globalThis 白名单。 */
  readOverrides?: () => ExportBootstrapOverrides;
}

export interface RenderVideoOptions {
  /** 不可变工程快照（clipId→mediaId/name 映射；C3 传启动时刻 DTO 同款对象）。 */
  readonly project: Project;
  readonly schedule: ExportSchedule;
  readonly canvas: CanvasSize;
  readonly resolution: ExportResolution;
  /** 能力门结果；必须为 webcodecs-mp4（C3 先过 resolveExportFormat）。 */
  readonly capabilities: ExportCapabilitiesWebCodecs;
  /** mediaId → 已 retain 的 ObjectURL（与预览同一 registry 来源）。 */
  readonly sourceUrls:
    | Readonly<Record<string, string>>
    | ((mediaId: MediaId) => string | undefined);
  readonly signal?: AbortSignal;
  readonly onPhase?: (phase: RenderPhase) => void;
  readonly onProgress?: (progress: RenderProgress) => void;
  /** 作业结束（成功/失败/取消）恰好回调一次：C3 在此 release 租约。 */
  readonly onSourcesRelease?: () => void;
  /**
   * 失败注入（S8）。不传（undefined）= 经 readExportBootstrapOverrides
   * 消费 window.__hrvsBootstrapOverrides__.exportFailure；显式 null = 关闭。
   */
  readonly failureOverride?: ExportFailureOverride | null;
  readonly deps?: RendererDeps;
  /** 每帧绘制完成钩子（harness 源帧指纹/像素比对；C3 一般不用）。 */
  readonly onAfterPaint?: PaintFrameInput['onAfterPaint'];
  /**
   * C3 音频总装缝（甲SA G1 C1-G1-2/§二-7）：提供后 muxer 创建时带 AAC
   * 音轨，视频 flush 后、finalize 前 await 排空 chunks 并逐块
   * `addAudioChunk`，保证「音频全部写入后再 finalize」。C3 产品路径必须
   * 提供音频（全程无声也喂 C2 静音 AAC 立体声床）；video-only 当前仅
   * export-harness 工具页使用，不得触达用户下载入口。
   */
  readonly audio?: RenderAudioOptions;
  /** muxer 创建后、任何 chunk 写入前 await（C3 取句柄做流式音频/自定义封装）。 */
  readonly onMuxerReady?: (handle: MuxerHandle) => void | Promise<void>;
  /** finalize 前 await：C3 可在此经 handle.muxer.addAudioChunk 总装；resolve 后才 finalize。 */
  readonly beforeFinalize?: (handle: MuxerHandle) => void | Promise<void>;
}

/** C2 编码音频块的最小写入面（与 audioMixer 的 EncodedAacChunk 结构兼容）。 */
export interface RenderAudioChunk {
  readonly chunk: EncodedChunkShape;
  readonly meta?: EncodedChunkMetadataShape;
  /** C2 priming 补偿后的第三参时间戳（mp4-muxer 要求非负有限）；缺省透传 undefined。 */
  readonly timestampUs?: number;
}

/** 音频注入选项（见 {@link RenderVideoOptions.audio}）。 */
export interface RenderAudioOptions {
  readonly config: NonNullable<MuxerCreateOptions['audio']>;
  /** C2 renderAudioMix resolve 的块列表；支持数组/同步可迭代/异步可迭代/Thenable。 */
  readonly chunks:
    | Iterable<RenderAudioChunk>
    | AsyncIterable<RenderAudioChunk>
    | Promise<Iterable<RenderAudioChunk> | AsyncIterable<RenderAudioChunk>>;
}

export interface RenderVideoResult {
  readonly blob: Blob;
  readonly mimeType: 'video/mp4';
  readonly bytes: number;
  readonly frameCount: number;
  readonly width: number;
  readonly height: number;
}

function resolveUrl(
  sourceUrls: RenderVideoOptions['sourceUrls'],
  mediaId: MediaId,
): string | undefined {
  return typeof sourceUrls === 'function'
    ? sourceUrls(mediaId)
    : sourceUrls[mediaId as string];
}

function defaultCreateCanvas(width: number, height: number): RenderCanvas {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return canvas as unknown as RenderCanvas;
}

function defaultCreateVideo(): ExportVideoElement {
  return document.createElement('video') as unknown as ExportVideoElement;
}

function defaultCreateEncoder(callbacks: {
  output: (chunk: EncodedChunkShape, meta?: EncodedChunkMetadataShape) => void;
  error: (error: Error) => void;
}): VideoEncoderLike {
  const EncoderCtor = globalThis.VideoEncoder;
  if (!EncoderCtor) {
    throw new ExportError(
      'unsupported-codec',
      '当前浏览器不支持 VideoEncoder（WebCodecs）。',
    );
  }
  const encoder = new EncoderCtor({
    output: (chunk, meta) =>
      callbacks.output(
        chunk as unknown as EncodedChunkShape,
        meta as unknown as EncodedChunkMetadataShape,
      ),
    error: (error) => callbacks.error(error as Error),
  });
  return encoder as unknown as VideoEncoderLike;
}

function defaultCreateVideoFrame(
  canvas: RenderCanvas,
  init: { timestamp: number; duration: number },
): VideoFrameLike {
  const FrameCtor = globalThis.VideoFrame;
  if (!FrameCtor) {
    throw new ExportError('unsupported-codec', '当前浏览器不支持 VideoFrame。');
  }
  return new FrameCtor(
    canvas as unknown as CanvasImageSource,
    init,
  ) as unknown as VideoFrameLike;
}

function waitForDrain(
  encoder: VideoEncoderLike,
  signal: AbortSignal | undefined,
  clock: SeekClock,
  // N2：encoder fatal 的 rejection 作为竞速输入；失败时走同一 finish 清理
  // （清轮询 timer/abort 监听），避免 ondequeue 永不触发且轮询泄漏。
  encoderFailure?: Promise<never>,
): Promise<void> {
  if (encoder.encodeQueueSize <= 8) return Promise.resolve();
  return new Promise((resolve, reject) => {
    let settled = false;
    let poll: unknown = null;
    const onAbort = (): void =>
      finish(new ExportError('cancelled', '导出已取消。'));
    const finish = (error: ExportError | null): void => {
      if (settled) return;
      settled = true;
      encoder.ondequeue = null;
      if (poll !== null) clock.clearTimeout(poll);
      signal?.removeEventListener('abort', onAbort);
      if (error) reject(error);
      else resolve();
    };
    encoder.ondequeue = (): void => {
      if (encoder.encodeQueueSize <= 8) finish(null);
    };
    signal?.addEventListener('abort', onAbort, { once: true });
    encoderFailure?.then(undefined, (error: unknown) => {
      finish(
        error instanceof ExportError
          ? error
          : new ExportError('encoder', '编码器失败导致背压等待中止。', {
              cause: error,
            }),
      );
    });
    // 兜底轮询：某些 fake/实现 ondequeue 语义不完整（生产不触发，200ms 粒度）。
    const tick = (): void => {
      if (settled) return;
      if (encoder.encodeQueueSize <= 8) finish(null);
      else poll = clock.setTimeout(tick, 200);
    };
    poll = clock.setTimeout(tick, 200);
  });
}

/**
 * C3/QA 统一能力探测入口（S8）：fresh 复核并消费
 * `window.__hrvsBootstrapOverrides__.exportCapabilities`
 * （force-webm / force-unsupported 预置由此生效）。失败注入
 * `exportFailure` 由 {@link renderVideo} 默认经同一 override 读取。
 */
export function detectRenderCapabilities(
  signal?: AbortSignal,
): Promise<ExportCapabilities> {
  const overrides = readExportBootstrapOverrides(
    globalThis as unknown as Record<string, unknown>,
  );
  return detectExportCapabilities(signal, {
    fresh: true,
    override: overrides.capabilities,
  });
}

/**
 * 离线渲染视频轨（video-only MP4；C2 前可独立验收）。
 * 失败一律 reject {@link ExportError}；资源在 finally 全量释放。
 */
export async function renderVideo(
  options: RenderVideoOptions,
): Promise<RenderVideoResult> {
  const {
    project,
    schedule,
    canvas,
    resolution,
    capabilities,
    signal,
    onPhase,
    onProgress,
    onSourcesRelease,
    onAfterPaint,
    audio,
    onMuxerReady,
    beforeFinalize,
  } = options;

  const deps = options.deps ?? {};
  const clock = deps.clock ?? defaultSeekClock;
  const muxerFactory = deps.muxerFactory ?? arrayBufferMuxerFactory;
  const createCanvas = deps.createCanvas ?? defaultCreateCanvas;
  const createVideoElement = deps.createVideoElement ?? defaultCreateVideo;
  const createEncoder = deps.createEncoder ?? defaultCreateEncoder;
  const createVideoFrame = deps.createVideoFrame ?? defaultCreateVideoFrame;

  // S8：未显式传 failureOverride 时，消费 bootstrap 白名单 override
  // （window.__hrvsBootstrapOverrides__.exportFailure），QA 预置据此生效。
  let failureOverride: ExportFailureOverride | null;
  if (options.failureOverride !== undefined) {
    failureOverride = options.failureOverride;
  } else {
    const readOverrides =
      deps.readOverrides ??
      (() =>
        readExportBootstrapOverrides(
          globalThis as unknown as Record<string, unknown>,
        ));
    failureOverride = readOverrides().failure;
  }

  let pool: PingPongSourcePool | null = null;
  let encoder: VideoEncoderLike | null = null;
  let released = false;
  const releaseSourcesOnce = (): void => {
    if (released) return;
    released = true;
    try {
      onSourcesRelease?.();
    } catch {
      // 租约释放回调不得影响渲染器清理。
    }
  };

  try {
    if (capabilities.route !== 'webcodecs-mp4') {
      throw new ExportError(
        'unsupported-codec',
        `renderVideo 仅接受 webcodecs-mp4 能力门结果（收到 ${capabilities.route}）；MediaRecorder 兼容模式由 C3 另走实时管线。`,
      );
    }
    if (schedule.frames.length === 0 || schedule.frameCount === 0) {
      throw new ExportError('unknown', '导出调度为空：时间轴没有可渲染的帧。');
    }
    if (signal?.aborted) throw new ExportError('cancelled', '导出已取消。');

    onPhase?.('preparing');
    const encoderConfig = resolveVideoEncoderConfig(
      capabilities,
      canvas,
      resolution,
      schedule.fps,
    );

    const clipById = new Map(
      project.clips.map((clip) => [clip.id, clip] as const),
    );
    const clipNameById = new Map(
      project.clips.map((clip) => [clip.id, clip.name] as const),
    );
    const mediaIdByClip = new Map(
      project.clips.map((clip) => [clip.id, clip.mediaId] as const),
    );
    const switches = planClipSwitches(schedule.frames, mediaIdByClip);
    const switchByFirstFrame = new Map(
      switches.map((item) => [item.firstFrameIndex, item]),
    );

    // ── 画布 ──────────────────────────────────────────────────────────────
    const renderCanvas = createCanvas(canvas.width, canvas.height);
    renderCanvas.width = canvas.width;
    renderCanvas.height = canvas.height;
    const ctx = renderCanvas.getContext('2d', { alpha: false });
    if (!ctx) {
      throw new ExportError('unknown', '无法获取 2D Canvas 上下文。');
    }

    // ── 封装器（动态 import mp4-muxer 的唯一传递路径）──────────────────────
    let muxerHandle: Awaited<ReturnType<MuxerFactory>>;
    try {
      muxerHandle = await muxerFactory({
        width: canvas.width,
        height: canvas.height,
        ...(audio ? { audio: audio.config } : {}),
      });
    } catch (error) {
      throw toExportError(error, 'mux');
    }
    await onMuxerReady?.(muxerHandle);

    // ── 编码器（输出直连 muxer；错误事件收口为 ExportError）────────────────
    // N2（甲SA G1）：encoder 致命错误除写变量外还要 reject 一个 deferred，
    // 让背压排空/flush 的 await 立即竞速退出，不在 ondequeue 永不触发时干等。
    let encoderFailure: ExportError | null = null;
    let rejectEncoderFailure!: (error: ExportError) => void;
    const encoderFailurePromise = new Promise<never>((_resolve, reject) => {
      rejectEncoderFailure = reject;
    });
    // 失败可能在循环顶部被 encoderFailure 变量先行消费（未到 drain/flush
    // 竞速点），挂一个 no-op 避免 deferred rejection 成为 unhandledRejection。
    encoderFailurePromise.catch(() => undefined);
    const raiseEncoderFailure = (error: ExportError): void => {
      if (encoderFailure) return;
      encoderFailure = error;
      rejectEncoderFailure(error);
    };
    let encodedBytes = 0;
    encoder = createEncoder({
      output: (chunk, meta) => {
        encodedBytes += chunk.byteLength;
        try {
          muxerHandle.muxer.addVideoChunk(chunk, meta);
        } catch (error) {
          raiseEncoderFailure(toExportError(error, 'mux'));
        }
      },
      error: (error) => {
        raiseEncoderFailure(
          new ExportError(
            'encoder',
            `VideoEncoder 中途失败：${error?.message ?? String(error)}`,
            { cause: error },
          ),
        );
      },
    });

    try {
      encoder.configure(encoderConfig);
    } catch (error) {
      throw new ExportError(
        'encoder',
        `VideoEncoder.configure 被拒绝：${error instanceof Error ? error.message : String(error)}`,
        { cause: error },
      );
    }

    pool = new PingPongSourcePool({
      createVideoElement,
      clock,
      ...(deps.seekTimeoutMs === undefined
        ? {}
        : { seekTimeoutMs: deps.seekTimeoutMs }),
    });

    // ── 逐帧：seek → 绘制 → VideoFrame → encode ───────────────────────────
    onPhase?.('rendering-video');
    const commands = buildFrameEncodeCommands(schedule.frames, schedule.fps);
    let currentRunStart = 0;

    for (const command of commands) {
      if (signal?.aborted) throw new ExportError('cancelled', '导出已取消。');
      if (encoderFailure) throw encoderFailure;

      const { frame } = command;
      const clipName = clipNameById.get(frame.clipId) ?? frame.clipId;
      const label: SeekLabel = {
        globalMs: frame.globalMs,
        clipName,
        clipId: frame.clipId,
      };

      // S8 失败注入：seek-timeout（确定性分类错误，QA 预置 exportFailure 生效）。
      if (failureOverride === 'seek-timeout' && command.frame.index === 0) {
        throw new ExportError(
          'seek-timeout',
          `注入失败：seek 超时（exportFailure=seek-timeout）；globalMs=${frame.globalMs}ms，片段「${clipName}」。`,
          { globalMs: frame.globalMs, clipName, clipId: frame.clipId },
        );
      }
      // S8 失败注入：encoder（首帧编码前）。
      if (failureOverride === 'encoder' && command.frame.index === 0) {
        throw new ExportError(
          'encoder',
          '注入失败：编码器错误（exportFailure=encoder）。',
          { clipId: frame.clipId },
        );
      }

      const mediaId = mediaIdByClip.get(frame.clipId) ?? null;
      if (!mediaId) {
        throw new ExportError(
          'decode',
          `片段「${clipName}」没有可导出的素材（ai-placeholder 应被预检拦截）。`,
          { clipId: frame.clipId, clipName },
        );
      }
      const url = resolveUrl(options.sourceUrls, mediaId);
      if (!url) {
        throw new ExportError(
          'decode',
          `片段「${clipName}」的 ObjectURL 未就绪（mediaId=${mediaId}；预检/租约应在导出前拦截）。`,
          { clipId: frame.clipId, clipName, mediaId },
        );
      }

      // 先确保活动槽持有当前帧 clip：切换点翻转到预绑槽（无预绑则现场加载），
      // 同 clip 连续帧仅做防御性 src 核对。
      const isSwitchFrame = switchByFirstFrame.has(command.frame.index);
      if (isSwitchFrame) currentRunStart = command.frame.index;
      const activeVideoBefore = pool.activeVideo();
      if (isSwitchFrame || activeVideoBefore.src !== url) {
        await pool.activate(url, signal);
      }

      // 当前 clip 已在活动槽后，再把**下一** clip 预绑到非活动槽（乒乓）。
      const upcomingSwitch = switches.find(
        (item) => item.firstFrameIndex > command.frame.index,
      );
      if (upcomingSwitch?.mediaId) {
        const nextUrl = resolveUrl(options.sourceUrls, upcomingSwitch.mediaId);
        if (nextUrl) void pool.prime(nextUrl).catch(() => undefined);
      }

      // 精确帧时间 seek（避免整数 ms 取整在帧边界回退造成重复帧，R1）。
      const clip = clipById.get(frame.clipId);
      const sourceSeconds = frameSeekSeconds({
        frameIndex: frame.index,
        clipFirstFrameIndex: currentRunStart,
        sourceStartMs: clip?.trim.sourceStartMs ?? 0,
        fps: schedule.fps,
      });
      await pool.seek(sourceSeconds, label, signal);
      if (encoderFailure) throw encoderFailure;

      const sourceVideo = pool.activeVideo();
      paintExportFrame({
        ctx,
        width: canvas.width,
        height: canvas.height,
        video: sourceVideo as unknown as PaintFrameInput['video'],
        frame,
        ...(onAfterPaint ? { onAfterPaint } : {}),
      });

      const videoFrame = createVideoFrame(renderCanvas, {
        timestamp: command.timestampUs,
        duration: command.durationUs,
      });
      try {
        encoder.encode(videoFrame, { keyFrame: command.keyFrame });
      } catch (error) {
        throw new ExportError(
          'encoder',
          `VideoEncoder.encode 失败：${error instanceof Error ? error.message : String(error)}`,
          { cause: error },
        );
      } finally {
        videoFrame.close();
      }

      if (encoder.encodeQueueSize > 8) {
        // N2：encoder fatal 时 ondequeue 可能永不触发，failure 竞速进同一清理。
        await waitForDrain(encoder, signal, clock, encoderFailurePromise);
      }
      if (encoderFailure) throw encoderFailure;

      onProgress?.({
        phase: 'rendering-video',
        frameIndex: command.frame.index + 1,
        totalFrames: schedule.frameCount,
        encodedBytes,
      });
    }

    // ── flush（响应 abort/encoder failure，N2）+ 音频总装 + 封装 ───────────
    onPhase?.('finalizing');
    if (signal?.aborted) throw new ExportError('cancelled', '导出已取消。');
    const activeEncoder = encoder;
    if (!activeEncoder) {
      throw new ExportError('encoder', '编码器未初始化。');
    }
    await new Promise<void>((resolve, reject) => {
      const onAbort = (): void =>
        reject(new ExportError('cancelled', '导出已取消。'));
      signal?.addEventListener('abort', onAbort, { once: true });
      Promise.race([activeEncoder.flush(), encoderFailurePromise]).then(
        () => {
          signal?.removeEventListener('abort', onAbort);
          resolve();
        },
        (error: unknown) => {
          signal?.removeEventListener('abort', onAbort);
          reject(error);
        },
      );
    });
    if (signal?.aborted) throw new ExportError('cancelled', '导出已取消。');
    if (encoderFailure) throw encoderFailure;

    // C3 音频缝（甲SA G1 §二-7）：C2 的全部 AAC 块在 finalize 前写入同一 muxer。
    if (audio) {
      const audioChunks = await audio.chunks;
      for await (const item of audioChunks) {
        if (signal?.aborted) {
          throw new ExportError('cancelled', '导出已取消。');
        }
        if (!muxerHandle.muxer.addAudioChunk) {
          throw new ExportError(
            'mux',
            '当前 muxer 不支持 addAudioChunk；音频总装需要 mp4-muxer 工厂。',
          );
        }
        muxerHandle.muxer.addAudioChunk(
          item.chunk,
          item.meta,
          item.timestampUs,
        );
      }
    }
    // C3 备选收尾缝：钩子 resolve 后才 finalize（也可在此自行 addAudioChunk）。
    await beforeFinalize?.(muxerHandle);
    if (signal?.aborted) throw new ExportError('cancelled', '导出已取消。');
    muxerHandle.muxer.finalize();
    const buffer = muxerHandle.getBuffer();
    const blob = new Blob([buffer], { type: 'video/mp4' });

    onPhase?.('done');
    return {
      blob,
      mimeType: 'video/mp4',
      bytes: buffer.byteLength,
      frameCount: schedule.frameCount,
      width: canvas.width,
      height: canvas.height,
    };
  } catch (error) {
    onPhase?.(signal?.aborted ? 'cancelled' : 'failed');
    throw toExportError(error);
  } finally {
    // 取消路径不 flush/finalize；close 对未 flush 编码器可能 reject，吞掉。
    if (encoder) {
      try {
        encoder.close();
      } catch {
        // 已 closed/flush 中：幂等忽略。
      }
    }
    pool?.dispose();
    releaseSourcesOnce();
  }
}
