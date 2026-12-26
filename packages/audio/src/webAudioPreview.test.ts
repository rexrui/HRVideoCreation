import { DEFAULT_VOLUME, MUSIC_TRACKS, type MusicId } from '@hrvs/constants';
import type { AudioPreviewState } from '@hrvs/core';
import { describe, expect, it, vi } from 'vitest';
import type {
  AudioGraphContext,
  AudioGraphFactory,
  AudioNodeLike,
  AudioParamLike,
  GainNodeLike,
  OscillatorNodeLike,
} from './audioGraph';
import {
  FORMULA_BASE_NOTES,
  NOTE_ATTACK_PEAK,
  NOTE_ATTACK_SECONDS,
  NOTE_RELEASE_LEVEL,
  PREVIEW_BEATS,
  midiToFreq,
} from './synthesis';
import { WebAudioPreview } from './webAudioPreview';

/**
 * WebAudioPreview 引擎单测（TSR-6 / ADR-0006 §2.3）：
 * 全部 AudioContext 经 AudioGraphFactory seam 注入 fake，零真实 WebAudio；
 * E2E 的 AudioContext 包装断言（调用栈标记）归 QA2-02，本文件锁确定性调用序列。
 */

interface ParamEvent {
  readonly kind:
    | 'setValueAtTime'
    | 'linearRampToValueAtTime'
    | 'exponentialRampToValueAtTime';
  readonly value: number;
  readonly time: number;
}

class FakeAudioParam implements AudioParamLike {
  value: number;
  readonly events: ParamEvent[] = [];

  constructor(initial = 0) {
    this.value = initial;
  }

  setValueAtTime(value: number, startTime: number): this {
    this.value = value;
    this.events.push({ kind: 'setValueAtTime', value, time: startTime });
    return this;
  }

  linearRampToValueAtTime(value: number, endTime: number): this {
    this.value = value;
    this.events.push({ kind: 'linearRampToValueAtTime', value, time: endTime });
    return this;
  }

  exponentialRampToValueAtTime(value: number, endTime: number): this {
    this.value = value;
    this.events.push({
      kind: 'exponentialRampToValueAtTime',
      value,
      time: endTime,
    });
    return this;
  }
}

class FakeNode implements AudioNodeLike {
  readonly connect = vi.fn(
    (destination: AudioNodeLike): AudioNodeLike => destination,
  );
  readonly disconnect = vi.fn((): void => undefined);
}

class FakeGain extends FakeNode implements GainNodeLike {
  readonly gain = new FakeAudioParam(1);
}

class FakeOscillator extends FakeNode implements OscillatorNodeLike {
  type: OscillatorNodeLike['type'] = 'sine';
  readonly frequency = new FakeAudioParam(440);
  onended: (() => void) | null = null;
  readonly start = vi.fn((): void => undefined);
  readonly stop = vi.fn((): void => undefined);
}

class FakeContext implements AudioGraphContext {
  currentTime = 0;
  readonly destination = new FakeNode();
  readonly oscillators: FakeOscillator[] = [];
  readonly gains: FakeGain[] = [];
  readonly resume = vi.fn((): Promise<void> => Promise.resolve());
  readonly close = vi.fn((): Promise<void> => Promise.resolve());

  createOscillator(): OscillatorNodeLike {
    const oscillator = new FakeOscillator();
    this.oscillators.push(oscillator);
    return oscillator;
  }

  createGain(): GainNodeLike {
    const gain = new FakeGain();
    this.gains.push(gain);
    return gain;
  }
}

function setup(initialVolume?: number): {
  ctx: FakeContext;
  create: ReturnType<typeof vi.fn>;
  factory: AudioGraphFactory;
  preview: WebAudioPreview;
} {
  const ctx = new FakeContext();
  const create = vi.fn((): AudioGraphContext => ctx);
  const factory: AudioGraphFactory = { create };
  const preview = new WebAudioPreview(
    initialVolume === undefined
      ? { factory }
      : { factory, volume: initialVolume },
  );
  return { ctx, create, factory, preview };
}

const trackId = (index: number): MusicId => MUSIC_TRACKS[index]!.id;

describe('WebAudioPreview —— seam 注入与手势时机', () => {
  it('构造时不创建 AudioContext（懒创建）；play 同步段内经 factory 创建并在首个 start 前 resume（手势栈，TSR-6）', async () => {
    const { ctx, create, preview } = setup();
    expect(create).not.toHaveBeenCalled();

    const pending = preview.play(trackId(0), { volume: 35 });
    // 尚未 await：同步调用栈内创建与 resume 都必须已经发生。
    expect(create).toHaveBeenCalledTimes(1);
    expect(ctx.resume).toHaveBeenCalledTimes(1);
    const resumeOrder = ctx.resume.mock.invocationCallOrder[0]!;
    const firstStartOrder =
      ctx.oscillators[0]!.start.mock.invocationCallOrder[0]!;
    expect(resumeOrder).toBeLessThan(firstStartOrder);

    await pending;
  });

  it('factory 返回 null：play resolve 且 onUnavailable 回调（Toast 通道），不发 playing', async () => {
    const onUnavailable = vi.fn();
    const factory: AudioGraphFactory = { create: () => null };
    const preview = new WebAudioPreview({ factory, onUnavailable });
    const states: AudioPreviewState[] = [];
    preview.onState((state) => states.push(state));

    await expect(
      preview.play(trackId(0), { volume: 35 }),
    ).resolves.toBeUndefined();
    expect(onUnavailable).toHaveBeenCalledTimes(1);
    expect(states).toEqual([]);
  });

  it('factory 抛错：异常被收口为 onUnavailable，不外逸为未捕获异常', async () => {
    const onUnavailable = vi.fn();
    const factory: AudioGraphFactory = {
      create: () => {
        throw new Error('AudioContext blocked by test');
      },
    };
    const preview = new WebAudioPreview({ factory, onUnavailable });

    await expect(
      preview.play(trackId(0), { volume: 35 }),
    ).resolves.toBeUndefined();
    expect(onUnavailable).toHaveBeenCalledTimes(1);
  });

  it('resume 被拒：onUnavailable + close 并丢弃 context + 回 idle；再次 play 经 factory 重建', async () => {
    const ctx = new FakeContext();
    ctx.resume.mockImplementation(() =>
      Promise.reject(new Error('autoplay denied')),
    );
    const ctx2 = new FakeContext();
    const create = vi.fn();
    create.mockReturnValueOnce(ctx).mockReturnValueOnce(ctx2);
    const factory: AudioGraphFactory = { create };
    const onUnavailable = vi.fn();
    const preview = new WebAudioPreview({ factory, onUnavailable });
    const states: AudioPreviewState[] = [];
    preview.onState((state) => states.push(state));

    await preview.play(trackId(0), { volume: 35 });
    await vi.waitFor(() => expect(onUnavailable).toHaveBeenCalledTimes(1));
    expect(ctx.close).toHaveBeenCalledTimes(1);
    expect(states).toContainEqual({ phase: 'idle' });

    await preview.play(trackId(0), { volume: 35 });
    expect(create).toHaveBeenCalledTimes(2);
    expect(ctx2.resume).toHaveBeenCalledTimes(1);
    expect(states.at(-1)).toEqual({ phase: 'playing', trackId: trackId(0) });
  });
});

describe('WebAudioPreview —— 16 拍调度序列与波形', () => {
  it('#0：16 个 oscillator 按 (j+i*2)%8 频率/sine/时刻/ADSR 调度，路由 osc→声部 gain→master→destination', async () => {
    const { ctx, preview } = setup();
    await preview.play(trackId(0), { volume: 35 });

    expect(ctx.oscillators).toHaveLength(PREVIEW_BEATS);
    expect(ctx.gains).toHaveLength(PREVIEW_BEATS + 1); // 16 声部 gain + 1 master
    const beat = 60 / MUSIC_TRACKS[0]!.bpm;
    const master = ctx.gains[0]!;
    expect(master.gain.value).toBeCloseTo(0.042, 10); // 35/100*0.12
    expect(master.connect).toHaveBeenCalledWith(ctx.destination);

    ctx.oscillators.forEach((osc, j) => {
      const midi = FORMULA_BASE_NOTES[j % FORMULA_BASE_NOTES.length]!; // i=0 → (j+0*2)%8
      const start = j * beat;

      expect(osc.type).toBe('sine');
      expect(osc.frequency.value).toBeCloseTo(midiToFreq(midi), 6);
      expect(osc.start).toHaveBeenCalledWith(expect.closeTo(start, 10));
      expect(osc.stop).toHaveBeenCalledWith(expect.closeTo((j + 1) * beat, 10));

      const noteGain = ctx.gains[j + 1]!;
      expect(noteGain.gain.events.map((event) => event.kind)).toEqual([
        'setValueAtTime',
        'linearRampToValueAtTime',
        'exponentialRampToValueAtTime',
      ]);
      const [env0, env1, env2] = noteGain.gain.events;
      expect(env0?.value).toBe(0);
      expect(env0?.time).toBeCloseTo(start, 10);
      expect(env1?.value).toBe(NOTE_ATTACK_PEAK);
      expect(env1?.time).toBeCloseTo(start + NOTE_ATTACK_SECONDS, 10);
      expect(env2?.value).toBe(NOTE_RELEASE_LEVEL);
      expect(env2?.time).toBeCloseTo(start + beat - 0.01, 10);

      expect(osc.connect).toHaveBeenCalledWith(noteGain);
      expect(noteGain.connect).toHaveBeenCalledWith(master);
    });
  });

  it('triangle 仅 #1/#11/#13（引擎逐 oscillator 写入 plan.waveform），其余 sine', async () => {
    for (const index of [1, 11, 13]) {
      const harness = setup();
      await harness.preview.play(trackId(index), { volume: 35 });
      expect(harness.ctx.oscillators).toHaveLength(PREVIEW_BEATS);
      expect(
        harness.ctx.oscillators.every((osc) => osc.type === 'triangle'),
      ).toBe(true);
    }
    for (const index of [0, 2, 10, 14]) {
      const harness = setup();
      await harness.preview.play(trackId(index), { volume: 35 });
      expect(harness.ctx.oscillators.every((osc) => osc.type === 'sine')).toBe(
        true,
      );
    }
  });

  it('#10–14：引擎逐拍频率直接来自 constants 冻结 pattern（消费侧不复制数据）', async () => {
    const { ctx, preview } = setup();
    const track = MUSIC_TRACKS[10]!;
    await preview.play(track.id, { volume: 35 });
    track.pattern!.forEach((midi, j) => {
      expect(ctx.oscillators[j]!.frequency.value).toBeCloseTo(
        midiToFreq(midi),
        6,
      );
    });
  });
});

describe('WebAudioPreview —— 自停/手动停/切换', () => {
  it('第 16 拍 onended → 自停回 idle；非末拍 onended 不触发；回调幂等；自然结束不 close context（复用）', async () => {
    const { ctx, preview } = setup();
    const states: AudioPreviewState[] = [];
    preview.onState((state) => states.push(state));
    await preview.play(trackId(0), { volume: 35 });
    states.length = 0;

    ctx.oscillators[0]!.onended?.();
    expect(states).toEqual([]);

    ctx.oscillators[PREVIEW_BEATS - 1]!.onended?.();
    expect(states).toEqual([{ phase: 'idle' }]);
    expect(ctx.gains[0]!.disconnect).toHaveBeenCalledTimes(1);
    expect(ctx.close).not.toHaveBeenCalled();

    ctx.oscillators[PREVIEW_BEATS - 1]!.onended?.();
    expect(states).toHaveLength(1);
  });

  it('stop()：摘除 onended、无参立即 stop 全部振荡器、断 master、发一次 idle；idle 再 stop 无事件；context 复用', async () => {
    const { ctx, create, preview } = setup();
    const states: AudioPreviewState[] = [];
    preview.onState((state) => states.push(state));
    await preview.play(trackId(0), { volume: 35 });
    states.length = 0;

    preview.stop();
    expect(states).toEqual([{ phase: 'idle' }]);
    for (const oscillator of ctx.oscillators) {
      expect(oscillator.onended).toBeNull();
      expect(oscillator.stop).toHaveBeenCalledWith(); // 调度带参 stop 之外的无参立即停止
    }
    expect(ctx.gains[0]!.disconnect).toHaveBeenCalled();
    expect(ctx.close).not.toHaveBeenCalled();

    preview.stop();
    expect(states).toHaveLength(1);

    await preview.play(trackId(1), { volume: 35 });
    expect(create).toHaveBeenCalledTimes(1); // context 跨停止复用
  });

  it('播放中切换他曲：旧图立即 stop 且 onended 失效，不发 idle 抖动，最终 playing 新曲；context 复用', async () => {
    const { ctx, create, preview } = setup();
    const states: AudioPreviewState[] = [];
    preview.onState((state) => states.push(state));
    await preview.play(trackId(0), { volume: 35 });
    const oldOscillators = ctx.oscillators.slice();
    states.length = 0;

    await preview.play(trackId(1), { volume: 40 });
    expect(states).toEqual([{ phase: 'playing', trackId: trackId(1) }]);
    for (const old of oldOscillators) {
      expect(old.onended).toBeNull();
      expect(old.stop).toHaveBeenCalledWith();
    }
    expect(create).toHaveBeenCalledTimes(1);
    expect(ctx.oscillators).toHaveLength(PREVIEW_BEATS * 2);
    expect(
      ctx.oscillators
        .slice(PREVIEW_BEATS)
        .every((osc) => osc.type === 'triangle'),
    ).toBe(true);
    // 新 master 是第二个 createGain 批次的首节点（index=17），音量 40/100*0.12=0.048。
    expect(ctx.gains[PREVIEW_BEATS + 1]!.gain.value).toBeCloseTo(0.048, 10);
  });

  it('未知 trackId：play reject 且不拆除正在播放的会话（先出计划后拆图）', async () => {
    const { ctx, preview } = setup();
    const states: AudioPreviewState[] = [];
    preview.onState((state) => states.push(state));
    await preview.play(trackId(0), { volume: 35 });

    await expect(
      preview.play('not-a-real-music-id' as MusicId, { volume: 35 }),
    ).rejects.toThrow(/未知配乐/);

    ctx.oscillators[PREVIEW_BEATS - 1]!.onended?.();
    expect(states.at(-1)).toEqual({ phase: 'idle' });
  });

  it('onState 返回取消订阅函数，取消后不再收到状态', async () => {
    const { preview } = setup();
    const states: AudioPreviewState[] = [];
    const unsubscribe = preview.onState((state) => states.push(state));
    await preview.play(trackId(0), { volume: 35 });
    unsubscribe();
    preview.stop();
    expect(states).toHaveLength(1); // 仅 playing
  });
});

describe('WebAudioPreview —— 音量（FR-10-5）', () => {
  it('默认音量 DEFAULT_VOLUME=35 冻结在 constants，按此播放 master gain=35/100*0.12=0.042', async () => {
    expect(DEFAULT_VOLUME).toBe(35);
    const { ctx, preview } = setup();
    await preview.play(trackId(0), { volume: DEFAULT_VOLUME });
    expect(ctx.gains[0]!.gain.value).toBeCloseTo(0.042, 10);
  });

  it('setVolume 实时换算 /100*0.12 写入当前 master，并钳制到 0–100', async () => {
    const { ctx, preview } = setup();
    await preview.play(trackId(0), { volume: 35 });
    const master = ctx.gains[0]!;
    expect(master.gain.value).toBeCloseTo(0.042, 10);

    // FakeAudioParam 以 events 记录自动化调用（master 在 play 时走 value 直写，故初始无事件）。
    const lastEvent = () => master.gain.events[master.gain.events.length - 1]!;

    preview.setVolume(70);
    expect(lastEvent().kind).toBe('setValueAtTime');
    expect(lastEvent().value).toBeCloseTo(0.084, 10);
    expect(lastEvent().time).toBe(0);

    preview.setVolume(200);
    expect(lastEvent().value).toBeCloseTo(0.12, 10);

    preview.setVolume(-5);
    expect(lastEvent().value).toBe(0);
  });
});
