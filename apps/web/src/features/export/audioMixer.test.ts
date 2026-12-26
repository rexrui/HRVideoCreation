import { describe, expect, it, vi } from 'vitest';

import { MASTER_BUS_SPEC } from '@hrvs/audio';

import { buildExportSchedule } from './schedule';
import type {
  ClipOriginalAudioSegment,
  DetachedAudioSegment,
  MusicAudioSegment,
} from './schedule';
import { makeMusicBlock, makeProject } from './testFixtures';
import {
  AAC_PRIMING_FRAMES,
  AudioMixerError,
  buildAudioMixPlan,
  classifyAudioError,
  encodeAudioToAac,
  expandMusicNotes,
  renderAudioMix,
  resolveAudioChunkMuxTimestamp,
} from './audioMixer';
import type {
  AacEncoderDrivers,
  AudioEncoderHandlers,
  AudioEncoderLike,
  AudioEncoderMetadataLike,
  EncodedAudioChunkLike,
  MixerAudioBuffer,
  MixerAudioParam,
  MixerBufferSourceNode,
  MixerCompressorNode,
  MixerGainNode,
  MixerNode,
  MixerOfflineContext,
  MixerOscillatorNode,
} from './audioMixer';
import type { MediaId } from '@hrvs/core';

// ── Fake WebAudio 节点 ──────────────────────────────────────────────────────

class FakeParam implements MixerAudioParam {
  value: number;
  readonly events: Array<{
    type: 'set' | 'linear' | 'exp';
    value: number;
    time: number;
  }> = [];

  constructor(initial = 0) {
    this.value = initial;
  }

  setValueAtTime(value: number, startTime: number): this {
    this.value = value;
    this.events.push({ type: 'set', value, time: startTime });
    return this;
  }

  linearRampToValueAtTime(value: number, endTime: number): this {
    this.value = value;
    this.events.push({ type: 'linear', value, time: endTime });
    return this;
  }

  exponentialRampToValueAtTime(value: number, endTime: number): this {
    this.value = value;
    this.events.push({ type: 'exp', value, time: endTime });
    return this;
  }
}

class FakeNode implements MixerNode {
  readonly connections: FakeNode[] = [];
  disconnected = false;

  connect(destination: MixerNode): MixerNode {
    this.connections.push(destination as FakeNode);
    return destination;
  }

  disconnect(): void {
    this.disconnected = true;
    this.connections.length = 0;
  }
}

class FakeGain extends FakeNode implements MixerGainNode {
  readonly gain = new FakeParam();
}

class FakeCompressor extends FakeNode implements MixerCompressorNode {
  readonly threshold = new FakeParam();
  readonly knee = new FakeParam();
  readonly ratio = new FakeParam();
  readonly attack = new FakeParam();
  readonly release = new FakeParam();
}

class FakeBufferSource extends FakeNode implements MixerBufferSourceNode {
  buffer: MixerAudioBuffer | null = null;
  readonly starts: Array<{
    when?: number | undefined;
    offset?: number | undefined;
    duration?: number | undefined;
  }> = [];

  start(when?: number, offset?: number, duration?: number): void {
    this.starts.push({ when, offset, duration });
  }
}

class FakeOscillator extends FakeNode implements MixerOscillatorNode {
  type = 'sine';
  readonly frequency = new FakeParam();
  readonly starts: number[] = [];
  readonly stops: number[] = [];

  start(when?: number): void {
    this.starts.push(when ?? 0);
  }

  stop(when?: number): void {
    this.stops.push(when ?? 0);
  }
}

class FakeAudioBuffer implements MixerAudioBuffer {
  readonly length: number;
  readonly duration: number;
  readonly sampleRate: number;
  readonly numberOfChannels: number;
  private readonly channels: Float32Array[];

  constructor(options: {
    length: number;
    sampleRate?: number;
    numberOfChannels?: number;
    fill?: (channel: number, index: number) => number;
  }) {
    this.length = options.length;
    this.sampleRate = options.sampleRate ?? 48_000;
    this.numberOfChannels = options.numberOfChannels ?? 2;
    this.duration = this.length / this.sampleRate;
    this.channels = Array.from(
      { length: this.numberOfChannels },
      (_, channel) => {
        const data = new Float32Array(this.length);
        if (options.fill) {
          for (let i = 0; i < this.length; i += 1) {
            data[i] = options.fill(channel, i);
          }
        }
        return data;
      },
    );
  }

  getChannelData(channel: number): Float32Array {
    return this.channels[channel] as Float32Array;
  }
}

interface DecodeCall {
  readonly data: ArrayBuffer;
  resolve?: (buffer: MixerAudioBuffer) => void;
  reject?: (error: unknown) => void;
}

class FakeOfflineContext implements MixerOfflineContext {
  readonly sampleRate: number;
  readonly length: number;
  readonly numberOfChannels: number;
  readonly destination = new FakeNode();
  readonly gains: FakeGain[] = [];
  readonly sources: FakeBufferSource[] = [];
  readonly oscillators: FakeOscillator[] = [];
  readonly compressors: FakeCompressor[] = [];
  readonly decodeCalls: DecodeCall[] = [];
  startRendering = vi.fn(async (): Promise<MixerAudioBuffer> => {
    return (
      this.renderedBuffer ??
      new FakeAudioBuffer({
        length: this.length,
        sampleRate: this.sampleRate,
        numberOfChannels: this.numberOfChannels,
      })
    );
  });
  renderedBuffer: MixerAudioBuffer | null = null;
  /** 测试可覆盖的 decode 实现；缺省返回 3s 假 buffer 并记录调用。 */
  decodeImpl: ((call: DecodeCall) => Promise<MixerAudioBuffer>) | null = null;

  constructor(channels: number, length: number, sampleRate: number) {
    this.numberOfChannels = channels;
    this.length = length;
    this.sampleRate = sampleRate;
  }

  createGain(): MixerGainNode {
    const node = new FakeGain();
    this.gains.push(node);
    return node;
  }

  createBufferSource(): MixerBufferSourceNode {
    const node = new FakeBufferSource();
    this.sources.push(node);
    return node;
  }

  createOscillator(): MixerOscillatorNode {
    const node = new FakeOscillator();
    this.oscillators.push(node);
    return node;
  }

  createDynamicsCompressor(): MixerCompressorNode {
    const node = new FakeCompressor();
    this.compressors.push(node);
    return node;
  }

  async decodeAudioData(data: ArrayBuffer): Promise<MixerAudioBuffer> {
    const call: DecodeCall = { data };
    this.decodeCalls.push(call);
    if (this.decodeImpl) return this.decodeImpl(call);
    return new FakeAudioBuffer({
      length: Math.round(3 * this.sampleRate),
      sampleRate: this.sampleRate,
      numberOfChannels: this.numberOfChannels,
    });
  }
}

function fakeContextDriver(context: FakeOfflineContext) {
  return (
    channels: number,
    length: number,
    sampleRate: number,
  ): MixerOfflineContext => {
    // 测试通常断言同一实例；若工厂被多次调用则返回新实例由用例自行扩展。
    if (
      context.length === length &&
      context.sampleRate === sampleRate &&
      context.numberOfChannels === channels
    ) {
      return context;
    }
    return new FakeOfflineContext(channels, length, sampleRate);
  };
}

// ── 段工厂 ──────────────────────────────────────────────────────────────────

function clipSegment(
  overrides: Partial<ClipOriginalAudioSegment> = {},
): ClipOriginalAudioSegment {
  return {
    kind: 'clip-original',
    clipId: 'clip_1' as ClipOriginalAudioSegment['clipId'],
    mediaId: 'media_1' as MediaId,
    startMs: 0,
    durationMs: 3000,
    sourceStartMs: 0,
    sourceEndMs: 3000,
    volume: 100,
    muted: false,
    ...overrides,
  };
}

function detachedSegment(
  overrides: Partial<DetachedAudioSegment> = {},
): DetachedAudioSegment {
  return {
    kind: 'detached-audio',
    blockId: 'ablk_1',
    mediaId: 'media_1' as MediaId,
    startMs: 0,
    durationMs: 2000,
    sourceStartMs: 1000,
    sourceEndMs: 3000,
    volume: 100,
    muted: false,
    ...overrides,
  };
}

// ── 纯计划层 ────────────────────────────────────────────────────────────────

describe('buildAudioMixPlan — 增益与四声音形态描述', () => {
  it('增益换算：原音 100→1.0、原音 35→0.35、配乐 35→0.042、静音→0', () => {
    const plan = buildAudioMixPlan(
      [
        clipSegment({ volume: 100 }),
        clipSegment({
          clipId: 'clip_2' as ClipOriginalAudioSegment['clipId'],
          mediaId: 'media_2' as MediaId,
          startMs: 3000,
          volume: 35,
        }),
        clipSegment({
          clipId: 'clip_3' as ClipOriginalAudioSegment['clipId'],
          mediaId: 'media_3' as MediaId,
          startMs: 6000,
          muted: true,
        }),
      ],
      9,
    );
    const gains = plan.voices.map((v) =>
      v.kind === 'music' ? v.gain : v.gain,
    );
    expect(gains[0]).toBe(1);
    expect(gains[1]).toBeCloseTo(0.35, 10);
    expect(gains[2]).toBe(0);
    expect(plan.voices[2]).toMatchObject({ audible: false, muted: true });
  });

  it('配乐 35 → toMasterGain=0.042（v/100×0.12），压缩器规格来自 MASTER_BUS_SPEC', () => {
    const doc = makeProject({
      musicBlocks: [makeMusicBlock('music-upbeat-commerce', 0, 3000, 35)],
    });
    const schedule = buildExportSchedule(doc, '9:16');
    const plan = buildAudioMixPlan(schedule.audioSegments, 3);
    const music = plan.voices.find((v) => v.kind === 'music');
    expect(music?.gain).toBeCloseTo(0.042, 10);
    expect(plan.compressor).toEqual(MASTER_BUS_SPEC.compressor);
    expect(plan.hasAudibleVoice).toBe(true);
    expect(plan.needsSilenceBed).toBe(false);
  });

  it('形态①：原音+配乐共存，voices 与 segment 一一对应', () => {
    const doc = makeProject({
      clips: [],
      musicBlocks: [makeMusicBlock('music-brand-prelude', 500, 2000, 35)],
    });
    // 直接构造原音段 + 由 schedule 产配乐段。
    const schedule = buildExportSchedule(doc, '9:16');
    const plan = buildAudioMixPlan(
      [
        clipSegment({ startMs: 0, durationMs: 3000 }),
        ...schedule.audioSegments,
      ],
      3,
    );
    expect(plan.voices.map((v) => v.kind)).toEqual(['clip-original', 'music']);
  });

  it('形态②：分离音频块映射 start/source 区间/增益', () => {
    const plan = buildAudioMixPlan(
      [
        detachedSegment({
          startMs: 2000,
          sourceStartMs: 1000,
          sourceEndMs: 3500,
          durationMs: 2500,
          volume: 80,
        }),
      ],
      5,
    );
    const voice = plan.voices[0];
    expect(voice).toMatchObject({
      kind: 'detached-audio',
      startSeconds: 2,
      sourceOffsetSeconds: 1,
      durationSeconds: 2.5,
      gain: 0.8,
      audible: true,
    });
  });

  it('形态③：全静音片段 → needsSilenceBed=true（静音床）且声部 audible=false', () => {
    const plan = buildAudioMixPlan(
      [clipSegment({ muted: true }), detachedSegment({ muted: true })],
      3,
    );
    expect(plan.needsSilenceBed).toBe(true);
    expect(plan.hasAudibleVoice).toBe(false);
    expect(plan.voices.every((v) => v.audible === false)).toBe(true);
  });

  it('形态④：全程无音频段（空工程音频轨）→ 仍给 3s 计划并标记静音床', () => {
    const plan = buildAudioMixPlan([], 3);
    expect(plan.voices).toEqual([]);
    expect(plan.needsSilenceBed).toBe(true);
    expect(plan.totalSeconds).toBe(3);
    expect(plan.sampleRate).toBe(48_000);
    expect(plan.channels).toBe(2);
  });

  it('非法 totalSeconds/sampleRate 抛错', () => {
    expect(() => buildAudioMixPlan([], 0)).toThrow(AudioMixerError);
    expect(() => buildAudioMixPlan([], -2)).toThrow(AudioMixerError);
    expect(() =>
      buildAudioMixPlan([], 3, { sampleRate: 44_100 }),
    ).not.toThrow();
    expect(() => buildAudioMixPlan([], 3, { sampleRate: 0 })).toThrow(
      AudioMixerError,
    );
  });
});

describe('expandMusicNotes — 循环铺开与余数截断', () => {
  function musicSegment(durationMs: number): MusicAudioSegment {
    const doc = makeProject({
      musicBlocks: [
        makeMusicBlock('music-upbeat-commerce', 0, durationMs, 35), // bpm110
      ],
    });
    const schedule = buildExportSchedule(doc, '9:16');
    const segment = schedule.audioSegments.find(
      (s): s is MusicAudioSegment => s.kind === 'music',
    );
    if (!segment) throw new Error('缺少 music segment');
    return segment;
  }

  it('片长 > 单曲周期：cycleCount=3、fullCycles=2、余数≈2545ms，音符按周期偏移且末遍截断', () => {
    const segment = musicSegment(20_000);
    expect(segment.cycleCount).toBe(3);
    expect(segment.fullCycles).toBe(2);
    expect(segment.remainderMs).toBe(2545);

    const notes = expandMusicNotes(segment);
    // 前两遍各 16 个完整音符；第三遍仅 start<20s 的 5 个（j=0..4）。
    expect(notes).toHaveLength(37);
    const cycle2First = notes[32];
    expect(cycle2First?.startSeconds).toBeCloseTo(2 * segment.cycleSeconds, 6);
    for (const note of notes) {
      expect(note.startSeconds).toBeGreaterThanOrEqual(0);
      expect(note.startSeconds).toBeLessThan(20);
      expect(note.stopSeconds).toBeLessThanOrEqual(20 + 1e-9);
      expect(note.releaseSeconds).toBeLessThanOrEqual(note.stopSeconds + 1e-9);
      expect(note.attackSeconds).toBeLessThanOrEqual(note.stopSeconds + 1e-9);
    }
    const last = notes[notes.length - 1];
    expect(last?.stopSeconds).toBeCloseTo(20, 6); // 余数截断到块尾
  });

  it('片长 < 单曲周期：cycleCount=1，仅 3s 内 6 个音符，末音 stop 截到 3s', () => {
    const segment = musicSegment(3000);
    expect(segment.cycleCount).toBe(1);
    const notes = expandMusicNotes(segment);
    expect(notes).toHaveLength(6);
    expect(notes[0]?.freq).toBeGreaterThan(0);
    expect(notes[0]?.waveform).toBe('sine');
    const last = notes[notes.length - 1];
    expect(last?.startSeconds).toBeCloseTo((5 * 60) / 110, 6);
    expect(last?.stopSeconds).toBeCloseTo(3, 6);
  });

  it('配乐块带 startMs 偏移：所有音符整体平移到块起点', () => {
    const doc = makeProject({
      musicBlocks: [makeMusicBlock('music-upbeat-commerce', 1500, 2000, 35)],
    });
    const segment = buildExportSchedule(doc, '9:16').audioSegments.find(
      (s): s is MusicAudioSegment => s.kind === 'music',
    );
    if (!segment) throw new Error('缺少 music segment');
    const notes = expandMusicNotes(segment);
    expect(notes[0]?.startSeconds).toBeCloseTo(1.5, 6);
    expect(notes.every((n) => n.startSeconds >= 1.5)).toBe(true);
  });
});

// ── 离线渲染（fake OfflineAudioContext）─────────────────────────────────────

interface RenderHarnessOptions {
  readonly segments?: Parameters<typeof renderAudioMix>[0]['segments'];
  readonly totalSeconds?: number;
  readonly context?: FakeOfflineContext;
  readonly resolveMediaUrl?: (mediaId: MediaId) => Promise<string>;
  readonly fetchArrayBuffer?: (url: string) => Promise<ArrayBuffer>;
  readonly signal?: AbortSignal;
}

async function renderWithFake(options: RenderHarnessOptions = {}) {
  const totalSeconds = options.totalSeconds ?? 3;
  const context =
    options.context ??
    new FakeOfflineContext(2, Math.round(totalSeconds * 48_000), 48_000);
  const resolveMediaUrl =
    options.resolveMediaUrl ??
    (async (mediaId: MediaId) => `blob:fake/${mediaId}`);
  const fetchArrayBuffer =
    options.fetchArrayBuffer ?? (async () => new ArrayBuffer(16));
  const result = await renderAudioMix({
    segments: options.segments ?? [clipSegment()],
    totalSeconds,
    resolveMediaUrl,
    fetchArrayBuffer,
    createContext: fakeContextDriver(context),
    ...(options.signal ? { signal: options.signal } : {}),
  });
  return { context, result, resolveMediaUrl, fetchArrayBuffer };
}

describe('renderAudioMix — fake 节点图四种形态', () => {
  it('形态①原音+配乐：source→gain(1)→compressor→destination；配乐 osc→包络 gain→块 gain(0.042)→compressor', async () => {
    const doc = makeProject({
      musicBlocks: [makeMusicBlock('music-upbeat-commerce', 0, 3000, 35)],
    });
    const segments = [
      clipSegment(),
      ...buildExportSchedule(doc, '9:16').audioSegments,
    ];
    const { context, result } = await renderWithFake({ segments });

    // 压缩器唯一且参数按规格下发，并接 destination。
    expect(context.compressors).toHaveLength(1);
    const compressor = context.compressors[0];
    expect(compressor?.threshold.value).toBe(-14);
    expect(compressor?.knee.value).toBe(20);
    expect(compressor?.ratio.value).toBe(8);
    expect(compressor?.attack.value).toBe(0.003);
    expect(compressor?.release.value).toBe(0.25);
    expect(compressor?.connections).toContain(context.destination);

    // 原音 source/gain/start 三参。
    expect(context.sources).toHaveLength(1);
    const source = context.sources[0];
    expect(source?.buffer).not.toBeNull();
    expect(source?.starts[0]).toEqual({
      when: 0,
      offset: 0,
      duration: 3,
    });
    const voiceGain = context.gains.find((g) =>
      source?.connections.includes(g),
    );
    expect(voiceGain?.gain.value).toBe(1);
    expect(voiceGain?.connections).toContain(compressor);

    // 配乐：3s 截断为 6 个 oscillator；各自包络事件 + 块增益 0.042。
    expect(context.oscillators).toHaveLength(6);
    const musicGain = context.gains.find(
      (g) => Math.abs(g.gain.value - 0.042) < 1e-9,
    );
    expect(musicGain).toBeDefined();
    expect(musicGain?.connections).toContain(compressor);
    const firstOsc = context.oscillators[0];
    expect(firstOsc?.type).toBe('sine');
    expect(firstOsc?.starts[0]).toBeCloseTo(0, 6);
    expect(firstOsc?.frequency.events[0]?.value).toBeGreaterThan(0);
    const oscGain = context.gains.find((g) =>
      firstOsc?.connections.includes(g),
    );
    expect(oscGain?.gain.events.map((e) => e.type)).toEqual([
      'set',
      'linear',
      'exp',
    ]);
    expect(result.needsSilenceBed).toBe(false);
    result.dispose();
  });

  it('形态②分离音频：按 startMs 摆放、sourceStart 偏移、区间时长取段', async () => {
    const { context } = await renderWithFake({
      segments: [
        detachedSegment({
          startMs: 2000,
          sourceStartMs: 1000,
          sourceEndMs: 3000,
        }),
      ],
      totalSeconds: 4,
    });
    const source = context.sources[0];
    expect(source?.starts[0]).toEqual({ when: 2, offset: 1, duration: 2 });
  });

  it('形态③静音片段：不 decode、不建 source（即使音量字段为 100）', async () => {
    const resolveMediaUrl = vi.fn(async (id: MediaId) => `blob:${id}`);
    const { context } = await renderWithFake({
      segments: [
        clipSegment({ muted: true }),
        detachedSegment({ muted: true }),
      ],
      resolveMediaUrl,
    });
    expect(context.sources).toHaveLength(0);
    expect(context.decodeCalls).toHaveLength(0);
    expect(resolveMediaUrl).not.toHaveBeenCalled();
  });

  it('形态④全程无声：仍以成片长度建 OfflineAudioContext 并渲染静音床', async () => {
    const context = new FakeOfflineContext(2, 144_000, 48_000);
    const { result } = await renderWithFake({
      segments: [],
      totalSeconds: 3,
      context,
    });
    expect(context.length).toBe(144_000);
    expect(context.startRendering).toHaveBeenCalledTimes(1);
    expect(result.needsSilenceBed).toBe(true);
    expect(result.buffer.length).toBe(144_000);
  });

  it('同 mediaId 多段只 decode 一次（缓存去重），decodeCount=1', async () => {
    const { result, context } = await renderWithFake({
      segments: [
        clipSegment({ mediaId: 'media_x' as MediaId }),
        detachedSegment({ mediaId: 'media_x' as MediaId }),
      ],
    });
    expect(context.decodeCalls).toHaveLength(1);
    expect(result.decodeCount).toBe(1);
    expect(result.decodedMediaIds).toEqual(['media_x']);
    result.dispose();
  });

  it('多音轨严格串行 decode（后一个 decode 在前一个 resolve 后才开始）', async () => {
    const context = new FakeOfflineContext(2, 288_000, 48_000);
    const started: string[] = [];
    const gates: Array<() => void> = [];
    context.decodeImpl = () => {
      const id = started.length === 0 ? 'a' : 'b';
      started.push(id);
      return new Promise<MixerAudioBuffer>((resolve) => {
        gates.push(() =>
          resolve(new FakeAudioBuffer({ length: 48_000, sampleRate: 48_000 })),
        );
      });
    };
    const resolveMediaUrl = vi.fn(async (id: MediaId) => `blob:fake/${id}`);
    const renderPromise = renderAudioMix({
      segments: [
        clipSegment({ mediaId: 'media_a' as MediaId }),
        clipSegment({
          clipId: 'clip_2' as ClipOriginalAudioSegment['clipId'],
          mediaId: 'media_b' as MediaId,
          startMs: 3000,
        }),
      ],
      totalSeconds: 6,
      resolveMediaUrl,
      fetchArrayBuffer: async () => new ArrayBuffer(8),
      createContext: fakeContextDriver(context),
    });

    // 首个 decode 在途时，第二个绝不能开始（无 Promise.all 并发）。
    await vi.waitFor(() => expect(started).toEqual(['a']));
    expect(context.decodeCalls).toHaveLength(1);
    gates[0]?.();

    await vi.waitFor(() => expect(started).toEqual(['a', 'b']));
    expect(context.decodeCalls).toHaveLength(2);
    gates[1]?.();

    const result = await renderPromise;
    expect(result.decodeCount).toBe(2);
    result.dispose();
  });

  it('decode 失败包装为 AudioMixerError(code=decode)，不启动渲染', async () => {
    const context = new FakeOfflineContext(2, 144_000, 48_000);
    context.decodeImpl = async () => {
      throw new DOMException('Unable to decode audio data', 'EncodingError');
    };
    await expect(
      renderWithFake({ segments: [clipSegment()], context }),
    ).rejects.toMatchObject({ name: 'AudioMixerError', code: 'decode' });
    expect(context.startRendering).not.toHaveBeenCalled();
  });

  it('素材 fetch 失败归类 decode', async () => {
    await expect(
      renderWithFake({
        fetchArrayBuffer: async () => {
          throw new Error('network down');
        },
      }),
    ).rejects.toMatchObject({ code: 'decode' });
  });

  it('预先 abort：不建 context、不 resolve URL，抛 cancelled', async () => {
    const controller = new AbortController();
    controller.abort();
    const createContext = vi.fn(
      fakeContextDriver(new FakeOfflineContext(2, 1, 48_000)),
    );
    const resolveMediaUrl = vi.fn(async () => 'blob:x');
    await expect(
      renderAudioMix({
        segments: [clipSegment()],
        totalSeconds: 3,
        resolveMediaUrl,
        createContext,
        signal: controller.signal,
      }),
    ).rejects.toMatchObject({ code: 'cancelled' });
    expect(createContext).not.toHaveBeenCalled();
    expect(resolveMediaUrl).not.toHaveBeenCalled();
  });

  it('渲染中 abort：startRendering  resolve 后丢弃结果并抛 cancelled', async () => {
    const context = new FakeOfflineContext(2, 144_000, 48_000);
    let resolveRender: (b: MixerAudioBuffer) => void = () => {};
    context.startRendering = vi.fn(
      () =>
        new Promise<MixerAudioBuffer>((resolve) => {
          resolveRender = resolve;
        }),
    );
    const controller = new AbortController();
    const renderPromise = renderWithFake({
      context,
      signal: controller.signal,
    });
    await Promise.resolve();
    controller.abort();
    resolveRender(new FakeAudioBuffer({ length: 144_000 }));
    await expect(renderPromise).rejects.toMatchObject({ code: 'cancelled' });
  });

  it('dispose 断开节点连接且幂等', async () => {
    const { context, result } = await renderWithFake({
      segments: [clipSegment()],
    });
    const source = context.sources[0];
    result.dispose();
    expect(source?.disconnected).toBe(true);
    expect(() => result.dispose()).not.toThrow();
  });
});

// ── AAC 编码（fake AudioEncoder/AudioData）─────────────────────────────────

class FakeChunk implements EncodedAudioChunkLike {
  readonly byteLength: number;
  readonly timestamp: number;
  readonly duration: number | null;
  readonly type: 'key' | 'delta';
  readonly copied = vi.fn();

  constructor(init: {
    timestamp: number;
    duration?: number | null;
    byteLength?: number;
    type?: 'key' | 'delta';
  }) {
    this.timestamp = init.timestamp;
    this.duration = init.duration ?? 21_333;
    this.byteLength = init.byteLength ?? 128;
    this.type = init.type ?? 'key';
  }

  copyTo(destination: ArrayBuffer | Uint8Array): void {
    this.copied(destination);
  }
}

class FakeAudioEncoder implements AudioEncoderLike {
  static instances: FakeAudioEncoder[] = [];
  readonly encodes: Array<Record<string, unknown>> = [];
  configured: Parameters<AudioEncoderLike['configure']>[0] | null = null;
  flushed = false;
  closed = false;
  resetCount = 0;
  encodeQueueSize = 0;
  ondequeue: (() => void) | null = null;
  emitAsync = false;
  failOnEncode: Error | null = null;

  constructor(private readonly handlers: AudioEncoderHandlers) {
    FakeAudioEncoder.instances.push(this);
  }

  configure(config: Parameters<AudioEncoderLike['configure']>[0]): void {
    this.configured = config;
  }

  encode(data: unknown): void {
    const init = data as Record<string, unknown>;
    this.encodes.push(init);
    if (this.failOnEncode) {
      this.handlers.error(this.failOnEncode);
      return;
    }
    const index = this.encodes.length - 1;
    const timestamp = init['timestamp'] as number;
    const frameCount = init['numberOfFrames'] as number;
    const chunk = new FakeChunk({
      timestamp,
      duration: Math.round((frameCount * 1_000_000) / 48_000),
    });
    const meta: AudioEncoderMetadataLike =
      index === 0
        ? {
            decoderConfig: {
              codec: 'mp4a.40.2',
              sampleRate: 48_000,
              numberOfChannels: 2,
              description: new Uint8Array([0x12, 0x10]).buffer,
            },
          }
        : {};
    const emit = (): void => this.handlers.output(chunk, meta);
    if (this.emitAsync) {
      queueMicrotask(() => {
        this.encodeQueueSize = 0;
        emit();
        this.ondequeue?.();
      });
      this.encodeQueueSize = 9;
    } else {
      emit();
    }
  }

  async flush(): Promise<void> {
    this.flushed = true;
  }

  reset(): void {
    this.resetCount += 1;
  }

  close(): void {
    this.closed = true;
  }
}

function fakeAacDrivers(
  overrides: Partial<{
    emitAsync: boolean;
    failOnEncode: Error | null;
    isConfigSupported: AacEncoderDrivers['isConfigSupported'];
  }> = {},
): {
  drivers: AacEncoderDrivers;
  instance: { current: FakeAudioEncoder | null };
} {
  FakeAudioEncoder.instances = [];
  const instance: { current: FakeAudioEncoder | null } = { current: null };
  const drivers: AacEncoderDrivers = {
    createEncoder: (handlers) => {
      const encoder = new FakeAudioEncoder(handlers);
      if (overrides.emitAsync) encoder.emitAsync = true;
      if (overrides.failOnEncode) encoder.failOnEncode = overrides.failOnEncode;
      instance.current = encoder;
      return encoder;
    },
    createAudioData: (init) => ({ ...init, close: vi.fn() }),
    ...(overrides.isConfigSupported
      ? { isConfigSupported: overrides.isConfigSupported }
      : {}),
  };
  return { drivers, instance };
}

describe('encodeAudioToAac — 1024 分块/时间戳/priming/静音床', () => {
  it('3s/144000 帧 → 141 块（末块 640），时间戳按 offset 精确取整，配置 48k/2ch/128k', async () => {
    const buffer = new FakeAudioBuffer({
      length: 144_000,
      fill: (ch) => (ch === 0 ? 0.25 : -0.5),
    });
    const { drivers, instance } = fakeAacDrivers();
    const onChunk = vi.fn();
    const result = await encodeAudioToAac({ buffer, drivers, onChunk });
    const encoder = instance.current;
    if (!encoder) throw new Error('FakeAudioEncoder 未创建');

    expect(encoder.configured).toEqual({
      codec: 'mp4a.40.2',
      sampleRate: 48_000,
      numberOfChannels: 2,
      bitrate: 128_000,
    });
    expect(result.chunks).toHaveLength(141);
    expect(encoder.encodes).toHaveLength(141);
    expect(onChunk).toHaveBeenCalledTimes(141);

    expect(encoder.encodes[0]).toMatchObject({
      format: 'f32-planar',
      sampleRate: 48_000,
      numberOfFrames: 1024,
      numberOfChannels: 2,
      timestamp: 0,
    });
    expect(encoder.encodes[1]?.['timestamp']).toBe(21_333);
    expect(encoder.encodes[2]?.['timestamp']).toBe(42_667);
    const last = encoder.encodes[140];
    expect(last?.['numberOfFrames']).toBe(640);
    expect(last?.['timestamp']).toBe(
      Math.round((140 * 1024 * 1_000_000) / 48_000),
    );

    // planar 布局：声道 0 前 1024 帧 = 0.25，声道 1 从偏移 1024 起 = -0.5。
    const firstData = encoder.encodes[0]?.['data'] as Float32Array;
    expect(firstData).toBeInstanceOf(Float32Array);
    expect(firstData).toHaveLength(2048);
    expect(firstData[0]).toBeCloseTo(0.25, 6);
    expect(firstData[1023]).toBeCloseTo(0.25, 6);
    expect(firstData[1024]).toBeCloseTo(-0.5, 6);
    expect(firstData[2047]).toBeCloseTo(-0.5, 6);

    // priming/description/尾部 padding 记录给 C3。
    expect(result.primingFrames).toBe(AAC_PRIMING_FRAMES);
    expect(result.primingUs).toBe(44_000);
    expect(result.decoderConfig.description).toEqual(
      new Uint8Array([0x12, 0x10]),
    );
    expect(result.decoderConfig).toMatchObject({
      codec: 'mp4a.40.2',
      sampleRate: 48_000,
      numberOfChannels: 2,
    });
    expect(result.totalInputFrames).toBe(144_000);
    expect(result.estimatedTailPaddingFrames).toBe(384);
    expect(result.estimatedTailPaddingMs).toBe(8);

    // 首块带第三参补偿（0），其余 undefined；chunk/meta 原样可喂 muxer。
    expect(result.chunks[0]?.muxTimestampUs).toBe(0);
    expect(result.chunks[1]?.muxTimestampUs).toBeUndefined();
    expect(result.chunks[0]?.chunk).toBeInstanceOf(FakeChunk);
    expect(encoder.flushed).toBe(true);
    expect(encoder.closed).toBe(true);
  });

  it('整帧对齐（143360=140×1024）→ 无尾 padding 估算，140 块', async () => {
    const buffer = new FakeAudioBuffer({ length: 143_360 });
    const { drivers } = fakeAacDrivers();
    const result = await encodeAudioToAac({ buffer, drivers });
    expect(result.chunks).toHaveLength(140);
    expect(result.estimatedTailPaddingFrames).toBe(0);
    expect(result.estimatedTailPaddingMs).toBe(0);
  });

  it('背压：queueSize>8 时等待 ondequeue 排空后继续', async () => {
    const buffer = new FakeAudioBuffer({ length: 48_000 }); // 47 块
    const { drivers, instance } = fakeAacDrivers({ emitAsync: true });
    const result = await encodeAudioToAac({
      buffer,
      drivers,
      queueHighWaterMark: 8,
    });
    expect(result.chunks).toHaveLength(47);
    expect(instance.current?.closed).toBe(true);
  });

  it('isConfigSupported=false → unsupported-codec，不构造编码器', async () => {
    const buffer = new FakeAudioBuffer({ length: 1024 });
    const createEncoder = vi.fn();
    await expect(
      encodeAudioToAac({
        buffer,
        drivers: {
          createEncoder,
          isConfigSupported: async () => ({ supported: false }),
        },
      }),
    ).rejects.toMatchObject({ code: 'unsupported-codec' });
    expect(createEncoder).not.toHaveBeenCalled();
  });

  it('编码器 error 回调（NotSupported）→ unsupported-codec 并 close', async () => {
    const buffer = new FakeAudioBuffer({ length: 2048 });
    const { drivers, instance } = fakeAacDrivers({
      failOnEncode: new DOMException('codec unavailable', 'NotSupportedError'),
    });
    await expect(encodeAudioToAac({ buffer, drivers })).rejects.toMatchObject({
      code: 'unsupported-codec',
    });
    expect(instance.current?.closed).toBe(true);
  });

  it('signal 中途 abort：停止编码、reset+close、抛 cancelled', async () => {
    const buffer = new FakeAudioBuffer({ length: 144_000 });
    const controller = new AbortController();
    const { drivers, instance } = fakeAacDrivers();
    let seen = 0;
    await expect(
      encodeAudioToAac({
        buffer,
        drivers,
        signal: controller.signal,
        onChunk: () => {
          seen += 1;
          if (seen === 2) controller.abort();
        },
      }),
    ).rejects.toMatchObject({ code: 'cancelled' });
    expect(instance.current?.resetCount).toBeGreaterThanOrEqual(1);
    expect(instance.current?.closed).toBe(true);
  });

  it('采样率/声道不符 → unsupported-codec', async () => {
    const buffer = new FakeAudioBuffer({
      length: 1024,
      sampleRate: 44_100,
      numberOfChannels: 2,
    });
    const { drivers } = fakeAacDrivers();
    await expect(encodeAudioToAac({ buffer, drivers })).rejects.toMatchObject({
      code: 'unsupported-codec',
    });
  });
});

describe('resolveAudioChunkMuxTimestamp — priming 第三参纯规则', () => {
  it('首块：0 时间戳补偿后显式传 0；正偏移减去 priming 并夹非负；其余块 undefined', () => {
    const primingUs = 44_000;
    expect(resolveAudioChunkMuxTimestamp(0, 0, primingUs)).toBe(0);
    expect(resolveAudioChunkMuxTimestamp(0, 50_000, primingUs)).toBe(6000);
    expect(resolveAudioChunkMuxTimestamp(0, 1000, primingUs)).toBe(0);
    expect(resolveAudioChunkMuxTimestamp(1, 21_333, primingUs)).toBeUndefined();
    expect(
      resolveAudioChunkMuxTimestamp(99, 2_112_000, primingUs),
    ).toBeUndefined();
  });
});

describe('classifyAudioError — 错误分类', () => {
  it.each([
    [new DOMException('x', 'AbortError'), 'cancelled'],
    [new DOMException('x', 'NotSupportedError'), 'unsupported-codec'],
    [new RangeError('Invalid typed array length'), 'memory'],
    [new Error('Array buffer allocation failed'), 'memory'],
    [new AudioMixerError('decode', 'd'), 'decode'],
    [new Error('something else'), 'unknown'],
  ] as const)('%s → %s', (error, code) => {
    expect(classifyAudioError(error)).toBe(code);
  });
});
