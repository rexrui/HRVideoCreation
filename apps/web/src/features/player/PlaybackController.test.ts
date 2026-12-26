import { afterEach, describe, expect, it, vi } from 'vitest';
import type { MockInstance } from 'vitest';

import type { Clip, ClipId, MediaId, Project } from '@hrvs/core';

import { PlaybackController } from './PlaybackController';
import type {
  PlaybackVideoElement,
  PlaybackVideoFactory,
  RafDriver,
} from './playerSeams';

const C1 = 'clip_11111111-1111-4111-8111-111111111111' as ClipId;
const C2 = 'clip_22222222-2222-4222-8222-222222222222' as ClipId;
const PID = 'proj_00000000-0000-4000-8000-000000000001';

function makeClip(
  id: ClipId,
  sourceStartMs: number,
  sourceEndMs: number,
  overrides: Partial<Clip> = {},
): Clip {
  return {
    id,
    kind: 'video',
    name: `${id}.mp4`,
    trim: { sourceStartMs, sourceEndMs },
    mediaId: `media_${id.slice(5)}` as MediaId,
    aiPrompt: null,
    trimState: 'confirmed',
    trimAdjustedByProbe: false,
    clipVolume: 100,
    clipMuted: false,
    ...overrides,
  };
}

function makeProject(clips: readonly Clip[]): Project {
  return {
    id: PID,
    name: '测试工程',
    clips,
    musicBlocks: [],
    audioBlocks: [],
    captionBlocks: [],
  };
}

interface ManualRaf extends RafDriver {
  step: (timestampMs?: number) => void;
  pendingHandle: () => number | null;
}

function createManualRaf(): ManualRaf {
  let callback: FrameRequestCallback | null = null;
  let nextHandle = 1;
  let activeHandle: number | null = null;
  return {
    request(cb) {
      callback = cb;
      activeHandle = nextHandle;
      return nextHandle++;
    },
    cancel() {
      callback = null;
      activeHandle = null;
    },
    step(timestampMs = 16) {
      const cb = callback;
      callback = null;
      activeHandle = null;
      cb?.(timestampMs);
    },
    pendingHandle: () => activeHandle,
  };
}

interface BuiltVideo {
  seam: PlaybackVideoElement;
  raw: HTMLVideoElement;
  play: MockInstance;
  pause: MockInstance;
}

function createVideo(): BuiltVideo {
  const raw = document.createElement('video');
  // happy-dom 解码能力有限：把 currentTime 变成实例可读写值，模拟元素位置。
  Object.defineProperty(raw, 'currentTime', {
    configurable: true,
    writable: true,
    value: 0,
  });
  const play = vi.spyOn(raw, 'play').mockResolvedValue(undefined);
  const pause = vi.spyOn(raw, 'pause').mockImplementation(() => {});
  return { seam: raw as unknown as PlaybackVideoElement, raw, play, pause };
}

interface SetupOptions {
  doc: Project;
  initialClipId?: ClipId | null;
  resolveSource?: (clip: Clip) => string | null;
  onUnavailableClip?: (clip: Clip) => void;
  onActiveClipChange?: (clipId: ClipId) => void;
}

function setup(options: SetupOptions) {
  const raf = createManualRaf();
  const built: BuiltVideo[] = [];
  const videoFactory: PlaybackVideoFactory = {
    create: () => {
      const video = createVideo();
      built.push(video);
      return video.seam;
    },
  };
  const sink = {
    setPlaying: vi.fn(),
    setPlayhead: vi.fn(),
  };
  const resolveSource =
    options.resolveSource ??
    ((clip: Clip) => `blob:${clip.mediaId ?? clip.id}`);
  const controller = new PlaybackController({
    getDocument: () => options.doc,
    videoFactory,
    resolveSource,
    raf,
    kernelSink: sink,
    initialClipId:
      options.initialClipId === undefined
        ? (options.doc.clips[0]?.id ?? null)
        : options.initialClipId,
    onUnavailableClip: options.onUnavailableClip,
    onActiveClipChange: options.onActiveClipChange,
  });
  const host = document.createElement('div');
  document.body.appendChild(host);
  controller.attachHost(host);
  return { controller, host, raf, built, sink };
}

afterEach(() => {
  // 禁用 innerHTML（仓库 ESLint 红线）；移除本套件挂到 body 的 host 节点。
  while (document.body.firstChild) document.body.firstChild.remove();
  vi.restoreAllMocks();
});

describe('PlaybackController 视频元素生命周期', () => {
  it('attach 经工厂创建唯一 video：无 controls、挂 PLY-04 testid 与事件', () => {
    const doc = makeProject([makeClip(C1, 0, 5000)]);
    const { controller, host, built } = setup({ doc });

    expect(built).toHaveLength(1);
    const video = built[0]!.raw;
    expect(video.tagName).toBe('VIDEO');
    expect(video).not.toHaveAttribute('controls');
    expect(video).toHaveAttribute('data-testid', 'studio-player-video');
    expect(video).toHaveAttribute('playsinline', '');
    expect(host.contains(video)).toBe(true);

    // 再次 attach 同一 host 幂等，不创建第二个元素（FR-09-6 双视频红线）。
    controller.attachHost(host);
    expect(built).toHaveLength(1);
  });

  it('dispose 移除 video、取消 rAF，且重复调用幂等', () => {
    const doc = makeProject([makeClip(C1, 0, 5000)]);
    const { controller, host, raf, built } = setup({ doc });
    controller.toggle();
    expect(raf.pendingHandle()).not.toBeNull();

    controller.dispose();
    expect(raf.pendingHandle()).toBeNull();
    expect(host.children).toHaveLength(0);
    expect(built[0]!.pause).toHaveBeenCalled();
    expect(() => controller.dispose()).not.toThrow();
  });
});

describe('PlaybackController F-1 播放/ tick /到点', () => {
  it('播放派发 FSM play 并镜像 kernel.playing；rAF 采样换算 localMs/globalMs', () => {
    const doc = makeProject([makeClip(C1, 0, 5000)]);
    const { controller, raf, built, sink } = setup({ doc });
    const video = built[0]!;
    vi.spyOn(video.raw, 'readyState', 'get').mockReturnValue(1);
    video.raw.dispatchEvent(new Event('loadedmetadata'));

    controller.toggle();
    expect(controller.getSnapshot().state.phase).toBe('playing');
    expect(video.play).toHaveBeenCalledTimes(1);
    expect(sink.setPlaying).toHaveBeenLastCalledWith(true);
    expect(raf.pendingHandle()).not.toBeNull();

    // rAF 一帧：currentTime=2.5s（sourceStart=0）→ localMs=2500。
    video.raw.currentTime = 2.5;
    raf.step();
    expect(controller.getSnapshot().state.localMs).toBe(2500);
    expect(controller.getSnapshot().globalMs).toBe(2500);
    expect(sink.setPlayhead).toHaveBeenLastCalledWith(2500);

    // 无变更 tick 返回同状态引用（FSM 幂等），快照引用稳定。
    const snapshotBefore = controller.getSnapshot();
    video.raw.currentTime = 2.5001;
    raf.step();
    expect(controller.getSnapshot()).toBe(snapshotBefore);
  });

  it('到 duration 边界：FSM 钳到终点并暂停，data-play-state=ended，不连播', () => {
    const doc = makeProject([makeClip(C1, 0, 5000)]);
    const { controller, raf, built, sink } = setup({ doc });
    const video = built[0]!;
    vi.spyOn(video.raw, 'readyState', 'get').mockReturnValue(1);

    controller.toggle();
    video.raw.currentTime = 5; // 恰为 sourceEnd
    raf.step();

    const snapshot = controller.getSnapshot();
    expect(snapshot.state.phase).toBe('idle');
    expect(snapshot.state.localMs).toBe(5000);
    expect(snapshot.globalMs).toBe(5000);
    expect(snapshot.playState).toBe('ended');
    expect(video.pause).toHaveBeenCalled();
    expect(video.raw.currentTime).toBe(5);
    expect(sink.setPlaying).toHaveBeenLastCalledWith(false);
    expect(raf.pendingHandle()).toBeNull();

    // 到点后再播放：FSM 从本片段起点重播（FR-09-1），currentTime 单向校正回 0。
    controller.toggle();
    expect(controller.getSnapshot().state.phase).toBe('playing');
    expect(controller.getSnapshot().state.localMs).toBe(0);
    expect(video.raw.currentTime).toBe(0);
  });

  it('暂停保留 localMs，恢复从暂停位置继续', () => {
    const doc = makeProject([makeClip(C1, 1000, 6000)]);
    const { controller, raf, built } = setup({ doc });
    const video = built[0]!;
    vi.spyOn(video.raw, 'readyState', 'get').mockReturnValue(1);

    controller.toggle();
    video.raw.currentTime = 3.5; // sourceStart=1000 → local 2500
    raf.step();
    expect(controller.getSnapshot().state.localMs).toBe(2500);

    controller.toggle(); // pause
    expect(controller.getSnapshot().state.phase).toBe('idle');
    expect(video.pause).toHaveBeenCalled();

    controller.toggle(); // resume：不重置 local，currentTime 不被回写
    expect(controller.getSnapshot().state.localMs).toBe(2500);
    expect(video.raw.currentTime).toBe(3.5);
  });
});

describe('PlaybackController 跨片段 seek 与选择', () => {
  it('seekGlobal 跨片段：global→clip/local 映射，currentTime=(sourceStart+local)/1000', () => {
    // C1 [0,5000] 时长 5000（offset 0）；C2 [2000,4000] 时长 2000（offset 5000）。
    const doc = makeProject([makeClip(C1, 0, 5000), makeClip(C2, 2000, 4000)]);
    const { controller, built, sink } = setup({ doc, initialClipId: C1 });
    const video = built[0]!;

    controller.seekGlobal(6000);
    const state = controller.getSnapshot().state;
    expect(state.clipId).toBe(C2);
    expect(state.localMs).toBe(1000);
    expect(controller.getSnapshot().globalMs).toBe(6000);
    expect(sink.setPlayhead).toHaveBeenLastCalledWith(6000);

    // 换源挂起：metadata 就绪后写入 source 域目标 3.0s = (2000+1000)/1000。
    expect(video.raw.src).toContain('media_2222');
    video.raw.dispatchEvent(new Event('loadedmetadata'));
    expect(video.raw.currentTime).toBeCloseTo(3, 6);
  });

  it('播放中跨片段 seek 不破坏：phase 保持 playing，metadata 后 seek+play，rAF 续推', () => {
    const doc = makeProject([makeClip(C1, 0, 5000), makeClip(C2, 2000, 4000)]);
    const { controller, raf, built } = setup({ doc, initialClipId: C1 });
    const video = built[0]!;
    vi.spyOn(video.raw, 'readyState', 'get').mockReturnValue(1);

    controller.toggle(); // C1 播放
    expect(controller.getSnapshot().state.phase).toBe('playing');
    video.play.mockClear();

    controller.seekGlobal(6000); // 跨片段 → C2、local 1000，播放态保留
    expect(controller.getSnapshot().state).toMatchObject({
      clipId: C2,
      phase: 'playing',
      localMs: 1000,
    });

    // 跨片段换源：metadata 就绪后写 (sourceStart 2000 + local 1000)/1000 = 3.0s 并恢复播放。
    video.raw.dispatchEvent(new Event('loadedmetadata'));
    expect(video.raw.currentTime).toBeCloseTo(3, 6);
    expect(video.play).toHaveBeenCalledTimes(1);

    // rAF 循环仍存活：source 秒域 3.2s → C2 local 1200ms。
    video.raw.currentTime = 3.2;
    raf.step();
    expect(controller.getSnapshot().state.localMs).toBe(1200);
    expect(controller.getSnapshot().state.phase).toBe('playing');
  });

  it('selectClip 切片段回起点（FR-09-4），不自动播放', () => {
    const doc = makeProject([makeClip(C1, 0, 5000), makeClip(C2, 2000, 4000)]);
    const { controller, built } = setup({ doc, initialClipId: C1 });
    const video = built[0]!;

    controller.selectClip(C2);
    expect(controller.getSnapshot().state).toMatchObject({
      clipId: C2,
      phase: 'idle',
      localMs: 0,
    });
    expect(video.pause).toHaveBeenCalled();
    video.raw.dispatchEvent(new Event('loadedmetadata'));
    expect(video.raw.currentTime).toBeCloseTo(2, 6); // sourceStart 2000ms
  });

  it('上一段/下一段首末夹紧不循环（FR-05-6）', () => {
    const doc = makeProject([makeClip(C1, 0, 5000), makeClip(C2, 0, 3000)]);
    const { controller } = setup({ doc, initialClipId: C1 });

    expect(controller.goPrev()).toBeNull();
    expect(controller.getSnapshot().state.clipId).toBe(C1);
    expect(controller.goNext()).toBe(C2);
    expect(controller.getSnapshot().state.clipId).toBe(C2);
    expect(controller.goNext()).toBeNull(); // 末段不循环
    expect(controller.goPrev()).toBe(C1);
  });
});

describe('PlaybackController 单源约束（F-1 红线证据）', () => {
  it('video 的 play/pause 原生事件不回写状态；只有 ended 经 FSM 转移', () => {
    const doc = makeProject([makeClip(C1, 0, 5000)]);
    const { controller, built } = setup({ doc });
    const video = built[0]!.raw;

    controller.toggle();
    expect(controller.getSnapshot().state.phase).toBe('playing');

    // 模拟浏览器原生 pause 事件（如系统媒体键）：适配层未订阅 → 状态不变。
    video.dispatchEvent(new Event('pause'));
    video.dispatchEvent(new Event('play'));
    expect(controller.getSnapshot().state.phase).toBe('playing');

    // ended 是白名单输入：派 clipEnded，FSM 停终点。
    video.dispatchEvent(new Event('ended'));
    expect(controller.getSnapshot().state.phase).toBe('idle');
    expect(controller.getSnapshot().playState).toBe('ended');
  });

  it('无播放源片段（AI 占位）播放走 onUnavailableClip，不派 play', () => {
    const aiClip = makeClip(C1, 0, 5000, {
      kind: 'ai-placeholder',
      mediaId: null,
      aiPrompt: '商品旋转',
    });
    const doc = makeProject([aiClip]);
    const onUnavailableClip = vi.fn();
    const { controller, built } = setup({
      doc,
      resolveSource: () => null,
      onUnavailableClip,
    });

    controller.toggle();
    expect(onUnavailableClip).toHaveBeenCalledWith(aiClip);
    expect(controller.getSnapshot().state.phase).toBe('idle');
    expect(built[0]!.play).not.toHaveBeenCalled();
    expect(controller.getSnapshot().unavailable).toBe(true);
  });

  it('文档删除当前片段：documentChanged 回初始空态并清理源', () => {
    const holder: { current: Project } = {
      current: makeProject([makeClip(C1, 0, 5000)]),
    };
    const raf = createManualRaf();
    const built: BuiltVideo[] = [];
    const videoFactory: PlaybackVideoFactory = {
      create: () => {
        const video = createVideo();
        built.push(video);
        return video.seam;
      },
    };
    const controller = new PlaybackController({
      getDocument: () => holder.current,
      videoFactory,
      resolveSource: () => 'blob:deleted-clip',
      raf,
      initialClipId: C1,
    });
    const host = document.createElement('div');
    document.body.appendChild(host);
    controller.attachHost(host);
    expect(built[0]!.raw.getAttribute('src')).toContain('blob:deleted-clip');

    holder.current = makeProject([]);
    controller.syncDocument();
    expect(controller.getSnapshot().state.clipId).toBeNull();
    expect(built[0]!.raw.getAttribute('src')).toBeNull();
  });
});

describe('PlaybackController M1.5 §C.5 整片连播', () => {
  it('片段到点自动接续下一段：回声选中、换源 autoplay、rAF 跨段续推、到总时长停止', () => {
    // C1 [0,3000] dur3000；C2 [1000,6000] dur5000；总 8000。
    const doc = makeProject([
      makeClip(C1, 0, 3000),
      makeClip(C2, 1000, 6000),
    ]);
    const onActiveClipChange = vi.fn();
    const { controller, raf, built, sink } = setup({
      doc,
      initialClipId: C1,
      onActiveClipChange,
    });
    const video = built[0]!;
    vi.spyOn(video.raw, 'readyState', 'get').mockReturnValue(1);

    controller.toggle(); // 播放 C1
    expect(video.play).toHaveBeenCalledTimes(1);

    // C1 到 sourceEnd=3.0s → FSM 接续 C2（playing@0）。
    video.raw.currentTime = 3.0;
    raf.step();
    expect(controller.getSnapshot().state).toMatchObject({
      clipId: C2,
      phase: 'playing',
      localMs: 0,
    });
    expect(onActiveClipChange).toHaveBeenCalledTimes(1);
    expect(onActiveClipChange).toHaveBeenCalledWith(C2);
    // 换源挂起 autoplay；metadata 就绪后定位 C2 sourceStart=1.0s 并起播。
    expect(video.raw.src).toContain('media_2222');
    video.raw.dispatchEvent(new Event('loadedmetadata'));
    expect(video.raw.currentTime).toBeCloseTo(1.0, 6);
    expect(video.play).toHaveBeenCalledTimes(2);
    expect(raf.pendingHandle()).not.toBeNull();

    // 跨段后 rAF tick 写入 C2 局部时间（source 2.2s − sourceStart 1.0s = 1200ms）。
    video.raw.currentTime = 2.2;
    raf.step();
    expect(controller.getSnapshot().state.localMs).toBe(1200);
    expect(controller.getSnapshot().globalMs).toBe(4200); // offset C2=3000 + 1200

    // C2 到 sourceEnd=6.0s（local 5000=全片 total 8000）→ 末段停止。
    video.raw.currentTime = 6.0;
    raf.step();
    expect(controller.getSnapshot().state).toMatchObject({
      clipId: C2,
      phase: 'idle',
      localMs: 5000,
    });
    expect(controller.getSnapshot().globalMs).toBe(8000);
    expect(sink.setPlaying).toHaveBeenLastCalledWith(false);
    expect(raf.pendingHandle()).toBeNull();
  });

  it('连播进入无播放源片段：停止并回调 onUnavailableClip，不谎称 playing', () => {
    const doc = makeProject([
      makeClip(C1, 0, 3000),
      makeClip(C2, 0, 3000, { kind: 'ai-placeholder', mediaId: null }),
    ]);
    const onUnavailableClip = vi.fn();
    const onActiveClipChange = vi.fn();
    const { controller, raf, built } = setup({
      doc,
      initialClipId: C1,
      resolveSource: (clip) => (clip.mediaId === null ? null : 'blob:c1'),
      onUnavailableClip,
      onActiveClipChange,
    });
    const video = built[0]!;
    vi.spyOn(video.raw, 'readyState', 'get').mockReturnValue(1);
    controller.toggle();

    video.raw.currentTime = 3.0;
    raf.step();
    expect(onActiveClipChange).toHaveBeenCalledWith(C2);
    expect(onUnavailableClip).toHaveBeenCalledTimes(1);
    expect(controller.getSnapshot().state.phase).toBe('idle');
  });
});

describe('PlaybackController FR-M15-04① 片段原声音量', () => {
  it('绑源即应用 clipVolume/clipMuted（默认 100/false 不改变响度）', () => {
    const doc = makeProject([
      makeClip(C1, 0, 5000, { clipVolume: 40, clipMuted: true }),
    ]);
    const { built } = setup({ doc });
    const video = built[0]!.raw;
    expect(video.volume).toBeCloseTo(0.4, 5);
    expect(video.muted).toBe(true);
  });

  it('默认片段 volume=1/muted=false；documentChanged 音量命令即时写原生通道', () => {
    const holder: { current: Project } = {
      current: makeProject([makeClip(C1, 0, 5000)]),
    };
    const raf = createManualRaf();
    const built: BuiltVideo[] = [];
    const controller = new PlaybackController({
      getDocument: () => holder.current,
      videoFactory: {
        create: () => {
          const video = createVideo();
          built.push(video);
          return video.seam;
        },
      },
      resolveSource: () => 'blob:c1',
      raf,
      initialClipId: C1,
    });
    const host = document.createElement('div');
    document.body.appendChild(host);
    controller.attachHost(host);
    const video = built[0]!.raw;
    expect(video.volume).toBe(1);
    expect(video.muted).toBe(false);

    // 模拟 setClipVolume/setClipMuted 命令提交后的新文档引用 → documentChanged。
    holder.current = makeProject([
      makeClip(C1, 0, 5000, { clipVolume: 20, clipMuted: true }),
    ]);
    controller.syncDocument();
    expect(video.volume).toBeCloseTo(0.2, 5);
    expect(video.muted).toBe(true);
  });
});
