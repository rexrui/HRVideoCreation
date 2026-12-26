/**
 * TimelineAudioDriver 单测（M1.5-A2；PRD §B4.5）。
 *
 * 全部 AudioContext/audio 元素经注入 seam 造假（参照 packages/audio
 * webAudioPreview.test 的 fake 口径），零真实 WebAudio/定时器：
 * 覆盖配乐块区间/循环余数调度、去重、seek 重算、暂停停止、compressor 接线、
 * 分离音频元素偏移/增益/静音、降级回调一次、debug 状态与 dispose。
 */
import { describe, expect, it, vi } from 'vitest';

import { MUSIC_TRACKS, type Waveform } from '@hrvs/constants';
import { createEditorKernel } from '@hrvs/core';
import type {
  AudioBlock,
  BlockId,
  Clip,
  ClipId,
  MediaId,
  MusicBlock,
  Project,
  ProjectId,
} from '@hrvs/core';
import {
  MASTER_COMPRESSOR_SPEC,
  musicCycleDurationMs,
  toMasterGain,
  type AudioNodeLike,
} from '@hrvs/audio';

import { TimelineAudioDriver } from './timelineAudioDriver';
import type {
  TimelineAudioElementLike,
  TimelineAudioGraphContext,
} from './timelineAudioDriver';
import type { PlaybackSnapshot } from './PlaybackController';

const PROJECT_ID = 'proj_dddddddd-0000-4000-8000-000000000001' as ProjectId;
const M1 = 'media_44444444-4444-4444-8444-444444444444' as MediaId;
const C1 = 'clip_dddddddd-0001-4000-8000-000000000001' as ClipId;
const MB1 = 'blk_dddddddd-0001-4000-8000-000000000001' as BlockId;
const AB1 = 'blk_dddddddd-0002-4000-8000-000000000002' as BlockId;
// 用冻结表第一首（bpm=110，beat≈545.45ms），时间断言与 constants 同源。
const TRACK = MUSIC_TRACKS[0]!;
const MUSIC_ID = TRACK.id as MusicBlock['musicId'];
const BEAT_MS = (60 / TRACK.bpm) * 1000;
const CYCLE_MS = musicCycleDurationMs(MUSIC_ID);

// ── Fake WebAudio ──────────────────────────────────────────────────────────

class FakeParam {
  value: number;
  readonly events: unknown[] = [];
  constructor(initial = 0) {
    this.value = initial;
  }
  setValueAtTime(value: number): this {
    this.value = value;
    this.events.push(['set', value]);
    return this;
  }
  linearRampToValueAtTime(value: number): this {
    this.value = value;
    return this;
  }
  exponentialRampToValueAtTime(value: number): this {
    this.value = value;
    return this;
  }
}

class FakeNode implements AudioNodeLike {
  readonly connect = vi.fn(
    (destination: AudioNodeLike): AudioNodeLike => destination,
  );
  readonly disconnect = vi.fn();
}

class FakeGain extends FakeNode {
  readonly gain = new FakeParam(1);
}

class FakeOscillator extends FakeNode {
  type: Waveform = 'sine';
  readonly frequency = new FakeParam(440);
  onended: (() => void) | null = null;
  readonly start = vi.fn();
  readonly stop = vi.fn();
}

class FakeCompressor extends FakeNode {
  readonly threshold = new FakeParam(0);
  readonly knee = new FakeParam(0);
  readonly ratio = new FakeParam(0);
  readonly attack = new FakeParam(0);
  readonly release = new FakeParam(0);
}

class FakeMediaSource extends FakeNode {}

class FakeAudioElement implements TimelineAudioElementLike {
  src = '';
  currentTime = 0;
  paused = true;
  muted = false;
  volume = 1;
  readonly play = vi.fn(() => {
    this.paused = false;
    return Promise.resolve();
  });
  readonly pause = vi.fn(() => {
    this.paused = true;
  });
}

class FakeContext implements TimelineAudioGraphContext {
  currentTime = 100;
  readonly state = 'running';
  readonly destination = new FakeNode();
  readonly oscillators: FakeOscillator[] = [];
  readonly gains: FakeGain[] = [];
  readonly compressors: FakeCompressor[] = [];
  readonly mediaSources: { source: FakeMediaSource; el: FakeAudioElement }[] =
    [];
  readonly resume = vi.fn(async () => undefined);
  readonly close = vi.fn(async () => undefined);

  createOscillator(): FakeOscillator {
    const osc = new FakeOscillator();
    this.oscillators.push(osc);
    return osc;
  }
  createGain(): FakeGain {
    const gain = new FakeGain();
    this.gains.push(gain);
    return gain;
  }
  createDynamicsCompressor(): FakeCompressor {
    const comp = new FakeCompressor();
    this.compressors.push(comp);
    return comp;
  }
  createMediaElementSource(el: TimelineAudioElementLike): FakeMediaSource {
    const source = new FakeMediaSource();
    this.mediaSources.push({ source, el: el as FakeAudioElement });
    return source;
  }
}

class FakeController {
  private readonly listeners = new Set<() => void>();
  snapshot: PlaybackSnapshot;
  constructor(
    phase: PlaybackSnapshot['state']['phase'] = 'idle',
    globalMs = 0,
  ) {
    this.snapshot = {
      state: { clipId: C1, phase, localMs: 0 },
      globalMs,
    } as unknown as PlaybackSnapshot;
  }
  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }
  getSnapshot(): PlaybackSnapshot {
    return this.snapshot;
  }
  emit(phase: PlaybackSnapshot['state']['phase'], globalMs: number): void {
    this.snapshot = {
      ...this.snapshot,
      state: { ...this.snapshot.state, phase },
      globalMs,
    };
    for (const listener of this.listeners) listener();
  }
}

// ── Fixtures ────────────────────────────────────────────────────────────────

function musicBlock(overrides: Partial<MusicBlock> = {}): MusicBlock {
  return {
    id: MB1,
    kind: 'music',
    musicId: MUSIC_ID,
    startMs: 0,
    durationMs: BEAT_MS * 2, // 2 拍 → 覆盖 j=0/j=1 两个音符
    volume: 60,
    ...overrides,
  };
}

function audioBlock(overrides: Partial<AudioBlock> = {}): AudioBlock {
  return {
    id: AB1,
    kind: 'audio',
    mediaId: M1,
    linkedClipId: C1,
    sourceStartMs: 2000,
    sourceEndMs: 5000,
    startMs: 1000,
    durationMs: 3000,
    volume: 80,
    muted: false,
    ...overrides,
  };
}

function clip(): Clip {
  return {
    id: C1,
    kind: 'video',
    name: 'A.mp4',
    trim: { sourceStartMs: 0, sourceEndMs: 5000 },
    mediaId: M1,
    aiPrompt: null,
    trimState: 'confirmed',
    trimAdjustedByProbe: false,
    clipVolume: 100,
    clipMuted: false,
  };
}

function makeKernel(blocks: {
  music?: MusicBlock[];
  audio?: AudioBlock[];
}): ReturnType<typeof createEditorKernel> {
  const doc: Project = {
    id: PROJECT_ID,
    name: 'driver',
    clips: [clip()],
    musicBlocks: blocks.music ?? [],
    audioBlocks: blocks.audio ?? [],
    captionBlocks: [],
  };
  return createEditorKernel({ doc, session: { selectedClipId: C1 } });
}

interface Harness {
  driver: TimelineAudioDriver;
  ctx: FakeContext;
  elements: FakeAudioElement[];
  controller: FakeController;
  onUnavailable: ReturnType<typeof vi.fn>;
}

function setup(
  kernel: ReturnType<typeof createEditorKernel>,
  options: { factoryReturnsNull?: boolean; lookaheadSeconds?: number } = {},
): Harness {
  const ctx = new FakeContext();
  const elements: FakeAudioElement[] = [];
  const controller = new FakeController();
  const onUnavailable = vi.fn();
  const driver = new TimelineAudioDriver({
    kernel,
    controller,
    resolveMediaUrl: (id) => `blob:${id}`,
    intervalMs: 600_000, // 测试手动 tick，不让真实 interval 介入
    lookaheadSeconds: options.lookaheadSeconds ?? 10,
    onUnavailable,
    audioFactory: {
      create: () => (options.factoryReturnsNull ? null : ctx),
    },
    audioElementFactory: () => {
      const el = new FakeAudioElement();
      elements.push(el);
      return el;
    },
  }).start();
  return { driver, ctx, elements, controller, onUnavailable };
}

describe('TimelineAudioDriver 配乐调度 + 总线（B4.5）', () => {
  it('播放沿懒建 ctx：compressor 按 masterBusSpec 接线到 destination', () => {
    const kernel = makeKernel({ music: [musicBlock()] });
    const { driver, ctx, controller } = setup(kernel);
    controller.emit('playing', 0); // 播放沿同步 ensureContext + tick

    expect(ctx.compressors).toHaveLength(1);
    const comp = ctx.compressors[0]!;
    expect(comp.threshold.value).toBe(MASTER_COMPRESSOR_SPEC.threshold);
    expect(comp.ratio.value).toBe(MASTER_COMPRESSOR_SPEC.ratio);
    expect(comp.attack.value).toBe(MASTER_COMPRESSOR_SPEC.attack);
    expect(comp.connect).toHaveBeenCalledWith(ctx.destination);
    driver.dispose();
    expect(ctx.close).toHaveBeenCalledTimes(1);
  });

  it('按块区间调度音符到块 Gain（toMasterGain(volume)），重复 tick 不重建', () => {
    const kernel = makeKernel({ music: [musicBlock()] });
    const { driver, ctx, controller } = setup(kernel);
    controller.emit('playing', 0);

    // 块 [0,1091)：bpm110 两拍 → 2 个音符。
    expect(ctx.oscillators).toHaveLength(2);
    const blockGain = ctx.gains.find((g) =>
      g.connect.mock.calls.some((c) => c[0] === ctx.compressors[0]),
    );
    expect(blockGain).toBeDefined();
    expect(blockGain!.gain.value).toBeCloseTo(toMasterGain(60), 10);
    // 调度时间锚定 ctx.currentTime=100 + global/1000（safeStart 有 +1ms 下限）。
    expect(ctx.oscillators[0]!.start.mock.calls[0]![0]).toBeCloseTo(100, 2);

    driver.scheduleTick();
    expect(ctx.oscillators).toHaveLength(2); // 去重
    expect(driver.getStatus().activeMusicBlockIds).toEqual([MB1]);
    expect(driver.getStatus().scheduledNoteCount).toBe(2);
    driver.dispose();
  });

  it('循环余数：块长 > 单曲周期时展开 16+余数 个音符（与纯计划同口径）', () => {
    // 完整 16 拍周期 + 1000ms 余数（beat≈545ms → 容纳 j=0/j=1 两个循环音符）。
    const kernel = makeKernel({
      music: [musicBlock({ durationMs: CYCLE_MS + 1000 })],
    });
    const { driver, ctx, controller } = setup(kernel);
    controller.emit('playing', 0);
    expect(ctx.oscillators.length).toBe(18);
    driver.dispose();
  });

  it('暂停沿停止全部在响 osc；再次播放重新调度', () => {
    const kernel = makeKernel({ music: [musicBlock()] });
    const { driver, ctx, controller } = setup(kernel);
    controller.emit('playing', 0);
    const firstOscs = [...ctx.oscillators];
    expect(firstOscs).toHaveLength(2);

    controller.emit('idle', 1091);
    for (const osc of firstOscs) expect(osc.stop).toHaveBeenCalled();

    controller.emit('playing', 0);
    expect(ctx.oscillators.length).toBe(4); // 重新建一轮
    driver.dispose();
  });

  it('播放中 seek 跳跃 >400ms：拆除旧调度并按新全局时间重算', () => {
    const kernel = makeKernel({ music: [musicBlock({ startMs: 4000 })] });
    const { driver, ctx, controller } = setup(kernel);
    controller.emit('playing', 4000);
    expect(ctx.oscillators[0]!.start.mock.calls[0]![0]).toBeCloseTo(100, 2); // 锚 4000→ctx100

    // currentTime 固定 100，预测 global≈4000；跳到 9000（块外，无音符）。
    controller.emit('playing', 9000);
    // 旧 osc 被 stop（seek reset）。
    expect(ctx.oscillators[0]!.stop).toHaveBeenCalled();
    // 块 [4000,5091) 与新窗口 [9000,…] 不相交 → 不新增 osc。
    expect(ctx.oscillators).toHaveLength(2);
    expect(driver.getStatus().activeMusicBlockIds).toEqual([]);
    driver.dispose();
  });
});

describe('TimelineAudioDriver 分离音频块（B4.5）', () => {
  it('命中块：建隐藏 audio + MediaElementSource 路由压缩器，按源偏移 play，Gain=v/100', () => {
    const kernel = makeKernel({ audio: [audioBlock()] });
    const { driver, ctx, elements, controller } = setup(kernel);
    controller.emit('playing', 2000); // 块 [1000,4000)，块内位移 1000ms

    expect(elements).toHaveLength(1);
    const el = elements[0]!;
    expect(el.src).toBe(`blob:${M1}`);
    // sourceStart 2000 + (global 2000 − block.start 1000) = 3000ms → 3.0s。
    expect(el.currentTime).toBeCloseTo(3.0, 5);
    expect(el.play).toHaveBeenCalledTimes(1);
    expect(ctx.mediaSources).toHaveLength(1);
    // audio gain 链：source→gain→compressor。
    const audioGain = ctx.gains[0]!;
    expect(audioGain.gain.value).toBeCloseTo(0.8, 10);
    expect(ctx.mediaSources[0]!.source.connect).toHaveBeenCalledWith(audioGain);
    expect(audioGain.connect).toHaveBeenCalledWith(ctx.compressors[0]);
    expect(driver.getStatus().activeAudioBlockIds).toEqual([AB1]);
    expect(driver.getStatus().mediaElementCount).toBe(1);
    driver.dispose();
  });

  it('muted 块 Gain=0；离开块区间暂停元素；再次进入复用同一元素/source', () => {
    const kernel = makeKernel({ audio: [audioBlock({ muted: true })] });
    const { driver, ctx, elements, controller } = setup(kernel);
    controller.emit('playing', 2000);
    expect(ctx.gains[0]!.gain.value).toBe(0);

    // 移出块 [1000,4000) → 暂停元素并释放驱动占用。
    controller.emit('playing', 5000);
    expect(elements[0]!.pause).toHaveBeenCalled();

    // 再次进入：同一 mediaId 复用唯一元素与 MediaElementSource（一元素一 source）。
    controller.emit('playing', 2000);
    expect(ctx.mediaSources).toHaveLength(1);
    expect(elements).toHaveLength(1);
    driver.dispose();
  });
});

describe('TimelineAudioDriver 降级（ADR-0007 §3.4）', () => {
  it('AudioContext 工厂返 null：onUnavailable 一次、degraded、tick 不抛、原音通道无关', () => {
    const kernel = makeKernel({ music: [musicBlock()] });
    const { driver, controller, onUnavailable } = setup(kernel, {
      factoryReturnsNull: true,
    });
    controller.emit('playing', 0);
    controller.emit('playing', 100); // 不重复回调
    driver.scheduleTick();
    expect(onUnavailable).toHaveBeenCalledTimes(1);
    expect(driver.getStatus().degraded).toBe(true);
    expect(driver.getStatus().contextState).toBeNull();
    driver.dispose();
  });
});
