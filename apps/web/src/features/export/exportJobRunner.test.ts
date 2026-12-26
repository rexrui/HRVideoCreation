/**
 * M1.5-C3 作业编排单测（任务书门禁）：
 * - 不可变快照：渲染中活动 doc 被后续编辑污染不影响作业输入；
 * - 租约 retain/release 配对：成功/取消/失败三路径结束后 refCount/liveUrlCount
 *   回到作业前基线（导出自身不泄漏 URL）；
 * - N5 单通路：音频只经 onChunk→addAudioChunk，renderVideo 的 audio.chunks 为空；
 * - 取消/失败状态转换经 dispatch 进纯 reducer 同形状 action。
 *
 * 全部 WebCodecs/WebAudio/锚点下载均注入 fake（不加载真实 mp4-muxer）。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { MediaId } from '@hrvs/core';
import { ObjectUrlRegistry } from '@hrvs/media';

import type {
  AacEncodeResult,
  EncodedAacChunk,
  RenderedAudioMix,
} from './audioMixer';
import type { ExportCapabilities } from './capabilities';
import { exportJobReducer, createInitialExportState } from './exportJobState';
import type { ExportJobAction } from './exportJobState';
import {
  collectExportMediaIds,
  createExportProjectSnapshot,
} from './exportSnapshot';
import { buildExportSchedule } from './schedule';
import { runExportJob } from './exportJobRunner';
import type { RunExportJobParams } from './exportJobRunner';
import type { MuxerHandle } from './mp4MuxerAdapter';
import type { RenderVideoOptions, RenderVideoResult } from './videoRenderer';
import { makeAudioBlock, makeClip, makeProject } from './testFixtures';

const caps: ExportCapabilities = {
  route: 'webcodecs-mp4',
  levels: ['720'],
  configs: {
    '720': {
      codec: 'avc1.640028',
      width: 720,
      height: 1280,
      bitrate: 4_000_000,
      framerate: 30,
      avcFormat: 'avc',
    },
    '1080': null,
  },
  aac: {
    codec: 'mp4a.40.2',
    sampleRate: 48000,
    numberOfChannels: 2,
    bitrate: 128_000,
  },
};

const canvas = { width: 720, height: 1280 } as const;

let urlSeq = 0;
function createRegistry(): ObjectUrlRegistry {
  urlSeq = 0;
  return new ObjectUrlRegistry({
    unloadTarget: null,
    urls: {
      create: () => `blob:fake-registry/${++urlSeq}`,
      revoke: vi.fn(),
    },
  });
}

function fakeMix(): RenderedAudioMix {
  return {
    buffer: {
      length: 3000 * 48,
      duration: 3,
      sampleRate: 48_000,
      numberOfChannels: 2,
      getChannelData: () => new Float32Array(3000 * 48),
    },
    plan: {
      totalSeconds: 3,
      sampleRate: 48_000,
      channels: 2,
      voices: [],
      hasAudibleVoice: false,
      needsSilenceBed: true,
      compressor: {
        threshold: -14,
        knee: 20,
        ratio: 8,
        attack: 0.003,
        release: 0.25,
      },
    },
    decodeCount: 0,
    decodedMediaIds: [],
    needsSilenceBed: true,
    dispose: vi.fn(),
  };
}

function fakeAacChunk(index: number): EncodedAacChunk {
  return {
    index,
    chunk: {
      type: 'key',
      timestamp: index * 21_333,
      duration: 21_333,
      byteLength: 128,
    },
    meta: {},
    inputTimestampUs: 0,
    durationUs: 21_333,
    muxTimestampUs: index === 0 ? 0 : undefined,
  } as unknown as EncodedAacChunk;
}

interface Harness {
  registry: ObjectUrlRegistry;
  mediaIds: MediaId[];
  dispatch: (action: ExportJobAction) => void;
  actions: ExportJobAction[];
  muxer: {
    addVideoChunk: ReturnType<typeof vi.fn>;
    addAudioChunk: ReturnType<typeof vi.fn>;
    finalize: ReturnType<typeof vi.fn>;
  };
  handle: MuxerHandle;
  saveBlob: ReturnType<typeof vi.fn>;
  renderImpl: (options: RenderVideoOptions) => Promise<RenderVideoResult>;
  renderCalls: RenderVideoOptions[];
}

function setupHarness(): Harness {
  const registry = createRegistry();
  const mediaA = 'media_a' as MediaId;
  const mediaB = 'media_b' as MediaId;
  const mediaC = 'media_c' as MediaId;
  const mediaIds = [mediaA, mediaB, mediaC];
  // 模拟导入/启动恢复已持有基础租约（refCount=1）。
  for (const id of mediaIds) registry.retain(id, new Blob([`blob-${id}`]));

  const actions: ExportJobAction[] = [];
  const dispatch = (action: ExportJobAction): void => {
    actions.push(action);
  };

  const muxer = {
    addVideoChunk: vi.fn(),
    addAudioChunk: vi.fn(),
    finalize: vi.fn(),
  };
  const handle: MuxerHandle = {
    muxer: {
      addVideoChunk: muxer.addVideoChunk,
      addAudioChunk: muxer.addAudioChunk,
      finalize: muxer.finalize,
    },
    getBuffer: () => new ArrayBuffer(16),
  };
  const saveBlob = vi.fn(async () => undefined);
  const renderCalls: RenderVideoOptions[] = [];

  const renderImpl = async (
    options: RenderVideoOptions,
  ): Promise<RenderVideoResult> => {
    renderCalls.push(options);
    await options.onMuxerReady?.(handle);
    options.onProgress?.({
      phase: 'rendering-video',
      frameIndex: 90,
      totalFrames: 90,
      encodedBytes: 1024,
    });
    await options.beforeFinalize?.(handle);
    return {
      blob: new Blob(['fake-mp4']),
      mimeType: 'video/mp4',
      bytes: 8,
      frameCount: 90,
      width: 720,
      height: 1280,
    };
  };

  return {
    registry,
    mediaIds,
    dispatch,
    actions,
    muxer,
    handle,
    saveBlob,
    renderImpl,
    renderCalls,
  };
}

function baseParams(h: Harness, signal: AbortSignal): RunExportJobParams {
  const mediaA = h.mediaIds[0] as MediaId;
  const mediaB = h.mediaIds[1] as MediaId;
  const mediaC = h.mediaIds[2] as MediaId;
  const doc = makeProject({
    name: '租约测试',
    clips: [
      makeClip({ name: '第一段', mediaId: mediaA, sourceEndMs: 3000 }),
      makeClip({
        name: '第二段',
        mediaId: mediaB,
        sourceStartMs: 0,
        sourceEndMs: 3000,
      }),
    ],
    audioBlocks: [makeAudioBlock(mediaC, 0, 3000)],
  });
  return {
    doc,
    ratio: '9:16',
    resolution: '720',
    canvas,
    capabilities: caps,
    mode: 'webcodecs',
    destination: { kind: 'blob' },
    registry: h.registry,
    signal,
    dispatch: h.dispatch,
    deps: {
      renderVideoImpl: h.renderImpl,
      mixAudio: async () => fakeMix(),
      encodeAac: vi.fn(async (options) => {
        options.onChunk?.(fakeAacChunk(0));
        options.onChunk?.(fakeAacChunk(1));
        return {} as unknown as AacEncodeResult;
      }),
      saveBlob: h.saveBlob,
    },
  };
}

describe('createExportProjectSnapshot / collectExportMediaIds', () => {
  it('结构化深拷贝：后续编辑（含嵌套数组）不污染快照', () => {
    const doc = makeProject({
      clips: [makeClip({ name: '原名称' })],
      captionBlocks: [],
    });
    const snapshot = createExportProjectSnapshot(doc);
    expect(snapshot).not.toBe(doc);
    expect(snapshot.clips[0]).not.toBe(doc.clips[0]);
    expect(snapshot.name).toBe(doc.name);

    (doc as { name: string }).name = '编辑后名称';
    (doc.clips[0] as { name: string }).name = '被污染片段';
    (doc.clips[0] as { clipVolume: number }).clipVolume = 0;
    expect(snapshot.name).toBe('测试作品');
    expect(snapshot.clips[0]!.name).toBe('原名称');
    expect(snapshot.clips[0]!.clipVolume).toBe(100);
  });

  it('collectExportMediaIds：帧片段 + 音频段去重收集（配乐无 mediaId）', () => {
    const a = 'media_a' as MediaId;
    const b = 'media_b' as MediaId;
    const doc = makeProject({
      clips: [
        makeClip({ mediaId: a }),
        makeClip({ mediaId: a }), // 同素材两段共享
        makeClip({ mediaId: b }),
      ],
      audioBlocks: [makeAudioBlock(a, 0, 3000)],
    });
    // 直接用真实 schedule 验证（3 段 ×3s = 9s → 270 帧）。
    const schedule = buildExportSchedule(doc, '9:16', 30);
    const ids = collectExportMediaIds(doc, schedule);
    expect(ids.sort()).toEqual([a, b].sort());
  });
});

describe('runExportJob 租约配对与音频单通路', () => {
  let mediaRecorderDesc: PropertyDescriptor | undefined;

  beforeEach(() => {
    // 失败路径的兼容按钮探测需要 MediaRecorder；统一桩成支持 WebM。
    mediaRecorderDesc = Object.getOwnPropertyDescriptor(
      globalThis,
      'MediaRecorder',
    );
    Object.defineProperty(globalThis, 'MediaRecorder', {
      configurable: true,
      writable: true,
      value: class {
        static isTypeSupported(): boolean {
          return true;
        }
      },
    });
  });

  afterEach(() => {
    if (mediaRecorderDesc)
      Object.defineProperty(globalThis, 'MediaRecorder', mediaRecorderDesc);
    else delete (globalThis as { MediaRecorder?: unknown }).MediaRecorder;
  });

  it('成功：作业中 retain +1，结束 release 回基线；音频 onChunk 单通路 mux', async () => {
    const h = setupHarness();
    const baseline = h.mediaIds.map((id) => h.registry.refCount(id));
    expect(baseline).toEqual([1, 1, 1]);
    const signal = new AbortController().signal;

    // 在 render fake 内断言作业持有额外租约。
    const originalRender = h.renderImpl;
    h.renderImpl = async (options) => {
      for (const id of h.mediaIds) expect(h.registry.refCount(id)).toBe(2);
      return originalRender(options);
    };

    const result = await runExportJob(baseParams(h, signal));
    expect(result.outcome).toBe('done');
    if (result.outcome === 'done') {
      expect(result.output.filename).toMatch(/_720p\.mp4$/);
      expect(result.output.savedToDisk).toBe(false);
    }

    // 租约全部回基线，liveUrlCount 不增长（导出自身零泄漏）。
    expect(h.mediaIds.map((id) => h.registry.refCount(id))).toEqual([1, 1, 1]);
    expect(h.registry.liveUrlCount()).toBe(h.mediaIds.length);

    // Blob 经注入的 saveBlob 下载一次。
    expect(h.saveBlob).toHaveBeenCalledTimes(1);

    // N5：renderVideo 收到的 audio.chunks 为空数组（不重复 mux），但带 aac 音轨配置。
    expect(h.renderCalls[0]?.audio?.config.codec).toBe('aac');
    expect(
      Array.from(h.renderCalls[0]?.audio?.chunks as Iterable<unknown>),
    ).toEqual([]);
    // 两个 C2 onChunk 块（含模拟 flush 块）恰好写入 muxer 两次。
    expect(h.muxer.addAudioChunk).toHaveBeenCalledTimes(2);

    // dispatch 序列含 progress 与 done（经 reducer 可归约）。
    const state = h.actions.reduce(
      exportJobReducer,
      createInitialExportState('j'),
    );
    expect(state.stage).toBe('done');
    expect(state.percent).toBe(100);
  });

  it('取消：abort 后 outcome=cancelled，租约仍全部释放', async () => {
    const h = setupHarness();
    const controller = new AbortController();
    h.renderImpl = async () => {
      controller.abort();
      throw new Error('aborted by test');
    };
    const result = await runExportJob(baseParams(h, controller.signal));
    expect(result.outcome).toBe('cancelled');
    expect(h.mediaIds.map((id) => h.registry.refCount(id))).toEqual([1, 1, 1]);
    expect(h.registry.liveUrlCount()).toBe(h.mediaIds.length);
    const last = h.actions[h.actions.length - 1];
    expect(last?.type).toBe('cancelled');
  });

  it('失败（encoder）：dispatch fail 带分类与兼容重试标志，租约释放', async () => {
    const h = setupHarness();
    const controller = new AbortController();
    h.renderImpl = async () => {
      const { ExportError } = await import('./exportError');
      throw new ExportError('encoder', '注入编码器失败');
    };
    const result = await runExportJob(baseParams(h, controller.signal));
    expect(result.outcome).toBe('failed');
    if (result.outcome === 'failed') {
      expect(result.error.kind).toBe('encoder');
      expect(result.compatAvailable).toBe(true); // MediaRecorder 桩支持
    }
    expect(h.mediaIds.map((id) => h.registry.refCount(id))).toEqual([1, 1, 1]);
    const failAction = h.actions.find((a) => a.type === 'fail');
    expect(failAction?.type).toBe('fail');
    if (failAction?.type === 'fail') {
      expect(failAction.kind).toBe('encoder');
      expect(failAction.compatAvailable).toBe(true);
    }
  });
});
