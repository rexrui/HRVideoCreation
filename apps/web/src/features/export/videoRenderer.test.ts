import { afterEach, describe, expect, it, vi } from 'vitest';

import type { MediaId } from '@hrvs/core';

import type { ExportCapabilitiesWebCodecs } from './capabilities';
import { ExportError } from './exportError';
import { buildExportSchedule } from './schedule';
import type { ExportSchedule } from './schedule';
import { makeClip, makeProject } from './testFixtures';
import { renderVideo } from './videoRenderer';
import type {
  RendererDeps,
  RenderVideoOptions,
  VideoEncoderLike,
  VideoFrameLike,
} from './videoRenderer';
import type {
  EncodedChunkMetadataShape,
  EncodedChunkShape,
  ExportMuxer,
  MuxerFactory,
  MuxerHandle,
} from './mp4MuxerAdapter';
import type { ExportVideoElement, SeekClock } from './videoSource';

// ── Fakes ──────────────────────────────────────────────────────────────────

type Handler = (event?: unknown) => void;

class FakeVideo implements ExportVideoElement {
  private srcValue = '';
  /** 每次绑定的非空 URL 历史（dispose 会清空当前 src，断言看历史）。 */
  readonly srcHistory: string[] = [];
  get src(): string {
    return this.srcValue;
  }
  set src(value: string) {
    this.srcValue = value;
    if (value) this.srcHistory.push(value);
  }
  private current = 0;
  seeking = false;
  readyState = 4;
  videoWidth = 1280;
  videoHeight = 720;
  muted = false;
  playsInline = false;
  preload = '';
  crossOrigin: string | null = null;
  autoSeek = true;
  private listeners = new Map<string, Set<Handler>>();

  get currentTime(): number {
    return this.current;
  }
  set currentTime(value: number) {
    this.current = value;
    if (this.autoSeek) {
      this.seeking = true;
      queueMicrotask(() => {
        this.seeking = false;
        this.dispatch('seeked');
      });
    }
  }
  addEventListener(type: string, listener: Handler): void {
    let set = this.listeners.get(type);
    if (!set) {
      set = new Set();
      this.listeners.set(type, set);
    }
    set.add(listener);
  }
  removeEventListener(type: string, listener: Handler): void {
    this.listeners.get(type)?.delete(listener);
  }
  dispatch(type: string): void {
    for (const handler of [...(this.listeners.get(type) ?? [])]) handler();
  }
  load(): void {
    queueMicrotask(() => this.dispatch('loadeddata'));
  }
  pause(): void {}
  removeAttribute(name: string): void {
    if (name === 'src') this.src = '';
  }
}

class FakeCtx {
  fillStyle = '';
  strokeStyle = '';
  lineWidth = 1;
  font = '';
  textAlign = '';
  textBaseline = '';
  lineJoin = '';
  shadowColor = '';
  shadowBlur = 0;
  shadowOffsetX = 0;
  shadowOffsetY = 0;
  readonly fillRect = vi.fn();
  readonly drawImage = vi.fn();
  readonly fillText = vi.fn();
  readonly strokeText = vi.fn();
  readonly save = vi.fn();
  readonly restore = vi.fn();
  readonly beginPath = vi.fn();
  readonly moveTo = vi.fn();
  readonly arcTo = vi.fn();
  readonly closePath = vi.fn();
  readonly fill = vi.fn();
  readonly stroke = vi.fn();
  readonly measureText = vi.fn((text: string) => ({ width: text.length * 8 }));
}

class FakeCanvas {
  width: number;
  height: number;
  readonly ctx = new FakeCtx();
  getContext = vi.fn(
    (): CanvasRenderingContext2D =>
      this.ctx as unknown as CanvasRenderingContext2D,
  );
  constructor(width: number, height: number) {
    this.width = width;
    this.height = height;
  }
}

class FakeFrame implements VideoFrameLike {
  readonly init: { timestamp: number; duration: number };
  closed = false;
  constructor(_canvas: unknown, init: { timestamp: number; duration: number }) {
    this.init = init;
  }
  close(): void {
    this.closed = true;
  }
}

interface EncoderCall {
  readonly frame: FakeFrame;
  readonly keyFrame: boolean | undefined;
}

class FakeEncoder implements VideoEncoderLike {
  readonly configs: unknown[] = [];
  readonly calls: EncoderCall[] = [];
  closed = false;
  flushed = false;
  queueSize = 0;
  /** true = encode 后队列堆积，由测试 drain() 释放。 */
  holdQueue = false;
  /** N2：true = flush 返回永不 resolve 的 Promise（测 abort 竞速）。 */
  holdFlush = false;
  ondequeue: (() => void) | null = null;
  constructor(
    private readonly callbacks: {
      output: (
        chunk: EncodedChunkShape,
        meta?: EncodedChunkMetadataShape,
      ) => void;
      error: (error: Error) => void;
    },
  ) {}
  get encodeQueueSize(): number {
    return this.queueSize;
  }
  configure(config: unknown): void {
    this.configs.push(config);
  }
  encode(frame: VideoFrameLike, options?: { keyFrame?: boolean }): void {
    const fakeFrame = frame as FakeFrame;
    this.calls.push({ frame: fakeFrame, keyFrame: options?.keyFrame });
    if (this.holdQueue) this.queueSize += 1;
    this.callbacks.output(
      {
        type: 'key',
        timestamp: fakeFrame.init.timestamp,
        duration: fakeFrame.init.duration,
        byteLength: 10,
      },
      { decoderConfig: { codec: 'avc1.640028' } },
    );
  }
  async flush(): Promise<void> {
    if (this.holdFlush) return new Promise<void>(() => undefined);
    this.flushed = true;
    this.queueSize = 0;
  }
  close(): void {
    this.closed = true;
  }
  emitError(error: Error): void {
    this.callbacks.error(error);
  }
  drain(): void {
    this.queueSize = 0;
    // 测试释放后恢复「即时出队」语义，避免后续帧再次堆积挂起。
    this.holdQueue = false;
    this.ondequeue?.();
  }
}

const syncClock: SeekClock = {
  raf: (cb) => {
    cb(0);
    return 0;
  },
  cancelRaf: () => undefined,
  setTimeout: (cb, ms) => setTimeout(cb, ms),
  clearTimeout: (handle) =>
    clearTimeout(handle as ReturnType<typeof setTimeout>),
};

function caps(): ExportCapabilitiesWebCodecs {
  return {
    route: 'webcodecs-mp4',
    levels: ['720', '1080'],
    configs: {
      '720': {
        codec: 'avc1.640028',
        width: 720,
        height: 1280,
        bitrate: 4_000_000,
        framerate: 30,
        avcFormat: 'avc',
      },
      '1080': {
        codec: 'avc1.640028',
        width: 1080,
        height: 1920,
        bitrate: 8_000_000,
        framerate: 30,
        avcFormat: 'avc',
      },
    },
    aac: {
      codec: 'mp4a.40.2',
      sampleRate: 48000,
      numberOfChannels: 2,
      bitrate: 128_000,
    },
  };
}

interface Harness {
  options: RenderVideoOptions;
  deps: RendererDeps;
  encoder: FakeEncoder;
  muxer: ExportMuxer & {
    readonly chunks: unknown[];
    readonly audioCalls: unknown[][];
    finalized: boolean;
    addVideoChunk: ReturnType<typeof vi.fn>;
    addAudioChunk: ReturnType<typeof vi.fn>;
    finalize: ReturnType<typeof vi.fn>;
  };
  videos: FakeVideo[];
  release: ReturnType<typeof vi.fn>;
  progress: ReturnType<typeof vi.fn>;
  phases: string[];
}

function buildHarness(
  overrides: {
    readonly clipCount?: number;
    readonly sourceUrls?: Record<string, string>;
    readonly schedule?: ExportSchedule;
    readonly autoSeek?: boolean;
    readonly seekTimeoutMs?: number;
    readonly muxerFactory?: MuxerFactory;
    readonly failureOverride?: RenderVideoOptions['failureOverride'];
    readonly readOverrides?: RendererDeps['readOverrides'];
    readonly holdQueue?: boolean;
    readonly pendingFlush?: boolean;
    readonly signal?: AbortSignal;
    readonly encoderError?: Error;
  } = {},
): Harness {
  const clips = Array.from({ length: overrides.clipCount ?? 1 }, () =>
    makeClip({
      sourceStartMs: 0,
      sourceEndMs: overrides.clipCount === 2 ? 500 : 1000,
    }),
  );
  const project = makeProject({ clips });
  const schedule =
    overrides.schedule ?? buildExportSchedule(project, '9:16', 30);
  const mediaIds = clips.map((clip) => clip.mediaId as MediaId);
  const sourceUrls =
    overrides.sourceUrls ??
    Object.fromEntries(mediaIds.map((id, i) => [id, `blob:clip-${i}`]));

  const videos: FakeVideo[] = [];
  let encoder!: FakeEncoder;
  const chunks: unknown[] = [];
  const audioCalls: unknown[][] = [];
  const muxer = {
    chunks,
    audioCalls,
    finalized: false,
    addVideoChunk: vi.fn((chunk: unknown) => {
      chunks.push(chunk);
    }),
    addAudioChunk: vi.fn((...args: unknown[]) => {
      audioCalls.push(args);
    }),
    finalize: vi.fn(() => {
      muxer.finalized = true;
    }),
  };
  const muxerFactoryMock = vi.fn(async (): Promise<MuxerHandle> => ({
    muxer,
    getBuffer: () => new ArrayBuffer(128),
  }));
  const muxerFactory: MuxerFactory = overrides.muxerFactory ?? muxerFactoryMock;

  const release = vi.fn();
  const progress = vi.fn();
  const phases: string[] = [];

  const deps: RendererDeps = {
    clock: syncClock,
    createCanvas: (w, h) => new FakeCanvas(w, h),
    createVideoElement: () => {
      const video = new FakeVideo();
      if (overrides.autoSeek === false) video.autoSeek = false;
      videos.push(video);
      return video;
    },
    createEncoder: (callbacks) => {
      encoder = new FakeEncoder(callbacks);
      if (overrides.holdQueue) encoder.holdQueue = true;
      if (overrides.pendingFlush) encoder.holdFlush = true;
      if (overrides.encoderError) {
        const pendingError = overrides.encoderError;
        queueMicrotask(() => encoder.emitError(pendingError));
      }
      return encoder;
    },
    createVideoFrame: (canvas, init) => new FakeFrame(canvas, init),
    muxerFactory,
    ...(overrides.seekTimeoutMs === undefined
      ? {}
      : { seekTimeoutMs: overrides.seekTimeoutMs }),
    ...(overrides.readOverrides
      ? { readOverrides: overrides.readOverrides }
      : {}),
  };

  const options: RenderVideoOptions = {
    project,
    schedule,
    canvas: { width: 720, height: 1280 },
    resolution: '720',
    capabilities: caps(),
    sourceUrls,
    onSourcesRelease: release,
    onProgress: progress,
    onPhase: (phase) => phases.push(phase),
    deps,
    ...(overrides.failureOverride === undefined
      ? {}
      : { failureOverride: overrides.failureOverride }),
    ...(overrides.signal ? { signal: overrides.signal } : {}),
  };

  return {
    options,
    deps,
    get encoder() {
      return encoder;
    },
    muxer,
    videos,
    release,
    progress,
    phases,
  };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('renderVideo 快乐路径（fake 全管线）', () => {
  it('30 帧：编码命令/PTS/关键帧/帧 close/muxer/进度/清理全正确', async () => {
    const h = buildHarness();
    const result = await renderVideo(h.options);

    expect(result.frameCount).toBe(30);
    expect(result.bytes).toBe(128);
    expect(result.mimeType).toBe('video/mp4');
    expect(h.encoder.calls).toHaveLength(30);

    // PTS/duration 与关键帧节奏（第 0 帧关键帧；30 帧内无第 60 帧）。
    expect(h.encoder.calls[0]!.frame.init).toEqual({
      timestamp: 0,
      duration: 33333,
    });
    expect(h.encoder.calls[1]!.frame.init.timestamp).toBe(33333);
    expect(h.encoder.calls[0]!.keyFrame).toBe(true);
    expect(h.encoder.calls[1]!.keyFrame).toBe(false);

    // 每帧 VideoFrame 都 close。
    expect(h.encoder.calls.every((c) => c.frame.closed)).toBe(true);

    // 编码器输出 → muxer 30 chunk；finalize 一次。
    expect(h.muxer.addVideoChunk).toHaveBeenCalledTimes(30);
    expect(h.muxer.finalize).toHaveBeenCalledTimes(1);
    expect(h.muxer.finalized).toBe(true);

    // 进度真实递增，末帧 frameIndex=30。
    const lastProgress = h.progress.mock.calls.at(-1)![0] as {
      frameIndex: number;
      totalFrames: number;
      encodedBytes: number;
    };
    expect(lastProgress.frameIndex).toBe(30);
    expect(lastProgress.totalFrames).toBe(30);
    expect(lastProgress.encodedBytes).toBe(300); // 每 chunk byteLength=10

    expect(h.phases).toContain('preparing');
    expect(h.phases).toContain('rendering-video');
    expect(h.phases).toContain('finalizing');
    expect(h.phases.at(-1)).toBe('done');

    // 清理：编码器 close、两个 video src 清空、release 恰好一次。
    expect(h.encoder.closed).toBe(true);
    expect(h.videos.every((v) => v.src === '')).toBe(true);
    expect(h.release).toHaveBeenCalledTimes(1);
  });

  it('configure 收到 limited BT.709 colorSpace、avc format 与画布/码率', async () => {
    const h = buildHarness();
    await renderVideo(h.options);
    const config = h.encoder.configs[0] as Record<string, unknown>;
    expect(config).toMatchObject({
      codec: 'avc1.640028',
      width: 720,
      height: 1280,
      bitrate: 4_000_000,
      framerate: 30,
      avc: { format: 'avc' },
      colorSpace: {
        primaries: 'bt709',
        transfer: 'bt709',
        matrix: 'bt709',
        range: 'limited',
      },
    });
  });

  it('每帧触发 onAfterPaint 钩子（harness 帧指纹/像素比对 seam）', async () => {
    const onAfterPaint = vi.fn();
    const h = buildHarness();
    await renderVideo({ ...h.options, onAfterPaint });
    expect(onAfterPaint).toHaveBeenCalledTimes(30);
    expect(onAfterPaint.mock.calls[0]![0].frame.index).toBe(0);
  });

  it('多片段乒乓：两个 clip 各 15 帧，两个 video 都绑定过对应 URL，30 帧不丢', async () => {
    const h = buildHarness({ clipCount: 2 });
    await renderVideo(h.options);
    expect(h.encoder.calls).toHaveLength(30);
    const srcs = h.videos.flatMap((v) => v.srcHistory).sort();
    expect(srcs.some((s) => s.startsWith('blob:clip-0'))).toBe(true);
    expect(srcs.some((s) => s.startsWith('blob:clip-1'))).toBe(true);
  });
});

describe('renderVideo 背压', () => {
  it('encodeQueueSize>8 时等 ondequeue，drain 后完成', async () => {
    const h = buildHarness({ holdQueue: true });
    const rendered = renderVideo(h.options);
    // 第 9 帧后队列=9，渲染器挂起等 ondequeue；10ms 后测试释放。
    await vi.waitFor(() => expect(h.encoder.calls.length).toBe(9));
    setTimeout(() => h.encoder.drain(), 10);
    const result = await rendered;
    expect(result.frameCount).toBe(30);
    expect(h.encoder.calls).toHaveLength(30);
  });
});

describe('renderVideo 失败/取消映射与资源释放', () => {
  it('能力门非 webcodecs-mp4 → unsupported-codec', async () => {
    const h = buildHarness();
    const options = {
      ...h.options,
      capabilities: { route: 'mediarecorder', mime: 'video/mp4' },
    } as unknown as RenderVideoOptions;
    const error = await renderVideo(options).then(
      () => null,
      (e: unknown) => e as ExportError,
    );
    expect(error?.kind).toBe('unsupported-codec');
    expect(h.release).toHaveBeenCalledTimes(1);
  });

  it('空调度 → unknown 错误', async () => {
    const h = buildHarness();
    const emptySchedule: ExportSchedule = {
      ...h.options.schedule,
      frameCount: 0,
      frames: [],
    };
    const error = await renderVideo({
      ...h.options,
      schedule: emptySchedule,
    }).then(
      () => null,
      (e: unknown) => e as ExportError,
    );
    expect(error?.kind).toBe('unknown');
  });

  it('signal 预 abort → cancelled 且 release/清理执行', async () => {
    const controller = new AbortController();
    controller.abort();
    const h = buildHarness({ signal: controller.signal });
    const error = await renderVideo(h.options).then(
      () => null,
      (e: unknown) => e as ExportError,
    );
    expect(error?.kind).toBe('cancelled');
    expect(h.release).toHaveBeenCalledTimes(1);
  });

  it('seek 永不落定 + 30ms 超时 → seek-timeout（含 globalMs/clip name）', async () => {
    const h = buildHarness({ autoSeek: false, seekTimeoutMs: 30 });
    const error = await renderVideo(h.options).then(
      () => null,
      (e: unknown) => e as ExportError,
    );
    expect(error?.kind).toBe('seek-timeout');
    // 首帧若恰在源 0ms 走 alreadyAtTarget 快路径，超时落在后续帧（globalMs≥0）。
    expect(error?.details.globalMs ?? -1).toBeGreaterThanOrEqual(0);
    expect(error?.details.clipName).toContain('片段');
    expect(error?.message).toContain('超时');
    expect(h.encoder.closed).toBe(true);
    expect(h.release).toHaveBeenCalledTimes(1);
  });

  it('seek 中 abort → cancelled（不等 8s 超时）', async () => {
    const controller = new AbortController();
    const h = buildHarness({
      autoSeek: false,
      seekTimeoutMs: 8000,
      signal: controller.signal,
    });
    const rendered = renderVideo(h.options);
    await new Promise((r) => setTimeout(r, 20));
    controller.abort();
    const error = await rendered.then(
      () => null,
      (e: unknown) => e as ExportError,
    );
    expect(error?.kind).toBe('cancelled');
    expect(h.release).toHaveBeenCalledTimes(1);
  });

  it('编码器 error 事件 → encoder 分类', async () => {
    const h = buildHarness({ encoderError: new Error('GPU encoder lost') });
    const error = await renderVideo(h.options).then(
      () => null,
      (e: unknown) => e as ExportError,
    );
    expect(error?.kind).toBe('encoder');
    expect(error?.message).toContain('GPU encoder lost');
    expect(h.release).toHaveBeenCalledTimes(1);
  });

  it('S8 failureOverride=encoder 注入 → encoder；seek-timeout 注入 → seek-timeout', async () => {
    const h1 = buildHarness({ failureOverride: 'encoder' });
    const e1 = await renderVideo(h1.options).then(
      () => null,
      (e: unknown) => e as ExportError,
    );
    expect(e1?.kind).toBe('encoder');
    expect(e1?.message).toContain('注入');

    const h2 = buildHarness({ failureOverride: 'seek-timeout' });
    const e2 = await renderVideo(h2.options).then(
      () => null,
      (e: unknown) => e as ExportError,
    );
    expect(e2?.kind).toBe('seek-timeout');
    expect(e2?.details.globalMs).toBe(0);
  });

  it('S8 默认经 readOverrides 消费 bootstrap exportFailure=encoder', async () => {
    const h = buildHarness({
      readOverrides: () => ({ capabilities: 'auto', failure: 'encoder' }),
    });
    const error = await renderVideo(h.options).then(
      () => null,
      (e: unknown) => e as ExportError,
    );
    expect(error?.kind).toBe('encoder');
  });

  it('mediaId 无 URL → decode；muxer 工厂抛错 → mux', async () => {
    const h1 = buildHarness({ sourceUrls: {} });
    const e1 = await renderVideo(h1.options).then(
      () => null,
      (e: unknown) => e as ExportError,
    );
    expect(e1?.kind).toBe('decode');

    const h2 = buildHarness({
      muxerFactory: async () => {
        throw new Error('mux boom');
      },
    });
    const e2 = await renderVideo(h2.options).then(
      () => null,
      (e: unknown) => e as ExportError,
    );
    expect(e2?.kind).toBe('mux');
    expect(h2.release).toHaveBeenCalledTimes(1);
  });
});

describe('renderVideo C3 音频总装缝（甲SA G1 §二-7）', () => {
  it('audio.config 传 muxer 工厂；音频块在 finalize 前按第三参写入；ready/beforeFinalize 钩子顺序正确', async () => {
    const h = buildHarness();
    const ready = vi.fn();
    const beforeFinalize = vi.fn();
    const audioChunks = [
      {
        chunk: {
          type: 'key',
          timestamp: 0,
          duration: 1024,
          byteLength: 5,
        } as EncodedChunkShape,
        meta: { decoderConfig: { codec: 'mp4a.40.2' } },
        timestampUs: 2112,
      },
      {
        chunk: {
          type: 'delta',
          timestamp: 1024,
          duration: 1024,
          byteLength: 7,
        } as EncodedChunkShape,
        timestampUs: 3136,
      },
    ];
    await renderVideo({
      ...h.options,
      audio: {
        config: { codec: 'aac', sampleRate: 48000, numberOfChannels: 2 },
        chunks: audioChunks,
      },
      onMuxerReady: ready,
      beforeFinalize,
    });

    // 工厂收到音频轨配置（mp4-muxer 建轨必须在构造期）。
    const factory = h.deps.muxerFactory as ReturnType<typeof vi.fn>;
    expect(factory).toHaveBeenCalledOnce();
    expect(factory.mock.calls[0]![0]).toMatchObject({
      width: 720,
      height: 1280,
      audio: { codec: 'aac', sampleRate: 48000, numberOfChannels: 2 },
    });

    // 两个音频块原样 + priming 第三参写入。
    expect(h.muxer.addAudioChunk).toHaveBeenCalledTimes(2);
    expect(h.muxer.audioCalls[0]).toEqual([
      audioChunks[0]!.chunk,
      audioChunks[0]!.meta,
      2112,
    ]);
    expect(h.muxer.audioCalls[1]).toEqual([
      audioChunks[1]!.chunk,
      undefined,
      3136,
    ]);

    // 顺序：onMuxerReady 早于视频块；音频与 beforeFinalize 早于 finalize。
    expect(ready).toHaveBeenCalledOnce();
    expect(ready.mock.invocationCallOrder[0]).toBeLessThan(
      h.muxer.addVideoChunk.mock.invocationCallOrder[0]!,
    );
    const lastAudioOrder = h.muxer.addAudioChunk.mock.invocationCallOrder[1]!;
    const beforeFinalizeOrder = beforeFinalize.mock.invocationCallOrder[0]!;
    const finalizeOrder = h.muxer.finalize.mock.invocationCallOrder[0]!;
    expect(lastAudioOrder).toBeLessThan(beforeFinalizeOrder);
    expect(beforeFinalizeOrder).toBeLessThan(finalizeOrder);
  });

  it('chunks 支持 Thenable/异步可迭代；无 audio 选项时不调 addAudioChunk（video-only harness 路径）', async () => {
    const h = buildHarness();
    const asyncChunks = (async function* () {
      yield {
        chunk: {
          type: 'key',
          timestamp: 0,
          duration: 1024,
          byteLength: 1,
        } as EncodedChunkShape,
      };
    })();
    await renderVideo({
      ...h.options,
      audio: {
        config: { codec: 'aac', sampleRate: 48000, numberOfChannels: 2 },
        chunks: Promise.resolve(asyncChunks),
      },
    });
    expect(h.muxer.addAudioChunk).toHaveBeenCalledTimes(1);

    const h2 = buildHarness();
    await renderVideo(h2.options);
    expect(h2.muxer.addAudioChunk).not.toHaveBeenCalled();
  });
});

describe('renderVideo N2 取消/失败竞速（甲SA G1 N2）', () => {
  it('背压等待中 encoder fatal → 1s 内 reject encoder，不干等 ondequeue', async () => {
    const h = buildHarness({ holdQueue: true });
    const rendered = renderVideo(h.options);
    await vi.waitFor(() => expect(h.encoder.calls.length).toBe(9));
    const started = Date.now();
    h.encoder.emitError(new Error('fatal while queue drained'));
    const error = await rendered.then(
      () => null,
      (e: unknown) => e as ExportError,
    );
    expect(Date.now() - started).toBeLessThan(1000);
    expect(error?.kind).toBe('encoder');
    expect(error?.message).toContain('fatal while queue drained');
    expect(h.release).toHaveBeenCalledTimes(1);
    expect(h.encoder.closed).toBe(true);
  });

  it('flush 挂起期间 abort → 1s 内 cancelled，encoder.close 与 release 执行', async () => {
    const controller = new AbortController();
    const h = buildHarness({
      signal: controller.signal,
      pendingFlush: true,
    });
    const rendered = renderVideo(h.options);
    await vi.waitFor(() => expect(h.encoder.calls.length).toBe(30));
    const started = Date.now();
    controller.abort();
    const error = await rendered.then(
      () => null,
      (e: unknown) => e as ExportError,
    );
    expect(Date.now() - started).toBeLessThan(1000);
    expect(error?.kind).toBe('cancelled');
    expect(h.encoder.closed).toBe(true);
    expect(h.release).toHaveBeenCalledTimes(1);
  });
});
