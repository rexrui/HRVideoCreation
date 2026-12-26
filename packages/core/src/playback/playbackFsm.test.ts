/**
 * 整片连播 FSM 分支单测（契约 §8；FR-09-1～9-7；TC-PLY-001 v2 正式变更
 * （M1.5 §C.5）/002/005/006/007）。
 * 分支清单：初始/空态、select 片段切换、play/pause/resume、tick 推进、
 * 到点自动接续下一段（末段才 idle@total；含 1ms 容差与 3200 越界）、
 * clipEnded 同态接续、跨片段 seek（clipAtTime 左闭右开 + clampPlayheadMs）、
 * documentChanged、全局投影、缩放无关性与 rAF 高频 tick 稳定性。
 */
import { describe, expect, it } from 'vitest';
import type { Clip, Project } from '../model/project';
import type { ClipId, MediaId, ProjectId } from '../model/ids';
import {
  INITIAL_PLAYBACK_STATE,
  nextClipId,
  playbackTransition,
  selectPlaybackGlobalMs,
  type PlaybackState,
} from './playbackFsm';

const PROJECT_ID = 'proj_aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa' as ProjectId;
const C1 = 'clip_11111111-1111-4111-8111-111111111111' as ClipId;
const C2 = 'clip_22222222-2222-4222-8222-222222222222' as ClipId;
const M1 = 'media_44444444-4444-4444-8444-444444444444' as MediaId;
const M2 = 'media_55555555-5555-4555-8555-555555555555' as MediaId;
const MISSING = 'clip_99999999-9999-4999-8999-999999999999' as ClipId;

function videoClip(
  id: ClipId,
  start: number,
  end: number,
  mediaId: MediaId,
): Clip {
  return {
    id,
    kind: 'video',
    name: `${id}.mp4`,
    trim: { sourceStartMs: start, sourceEndMs: end },
    mediaId,
    aiPrompt: null,
    trimState: 'confirmed',
    trimAdjustedByProbe: false,
    clipVolume: 100,
    clipMuted: false,
  };
}

function doc(clips: readonly Clip[]): Project {
  return {
    id: PROJECT_ID,
    name: 'FSM',
    clips,
    musicBlocks: [],
    audioBlocks: [],
    captionBlocks: [],
  };
}

/** C1 [0,3000] dur3000；C2 [1000,6000] dur5000；总 8000；offset C1=0/C2=3000。 */
function twoClipDoc(): Project {
  return doc([videoClip(C1, 0, 3000, M1), videoClip(C2, 1000, 6000, M2)]);
}

function step(
  state: PlaybackState,
  event: Parameters<typeof playbackTransition>[1],
  project: Project,
): PlaybackState {
  return playbackTransition(state, event, { doc: project });
}

describe('PlaybackFSM — 初始态与空工程', () => {
  it('INITIAL_PLAYBACK_STATE 为 clipId=null/idle/localMs=0', () => {
    expect(INITIAL_PLAYBACK_STATE).toEqual({
      clipId: null,
      phase: 'idle',
      localMs: 0,
    });
  });

  it('空工程：play/pause/seek/select 均进入或保持初始空态，不抛错（TC-PLY-005 禁用语义）', () => {
    const empty = doc([]);
    expect(step(INITIAL_PLAYBACK_STATE, { type: 'play' }, empty)).toBe(
      INITIAL_PLAYBACK_STATE,
    );
    expect(step(INITIAL_PLAYBACK_STATE, { type: 'pause' }, empty)).toBe(
      INITIAL_PLAYBACK_STATE,
    );
    expect(
      step(INITIAL_PLAYBACK_STATE, { type: 'seek', globalMs: 1234 }, empty),
    ).toBe(INITIAL_PLAYBACK_STATE);
    expect(
      step(INITIAL_PLAYBACK_STATE, { type: 'select', clipId: C1 }, empty),
    ).toBe(INITIAL_PLAYBACK_STATE);
    expect(
      step(INITIAL_PLAYBACK_STATE, { type: 'documentChanged' }, empty),
    ).toBe(INITIAL_PLAYBACK_STATE);
  });
});

describe('PlaybackFSM — select 片段切换（FR-09-4/TC-PLY-007）', () => {
  it('选中片段 → idle + localMs=0（定位本片段起点）；select null/不存在 → 初始态', () => {
    const d = twoClipDoc();
    expect(
      step(INITIAL_PLAYBACK_STATE, { type: 'select', clipId: C1 }, d),
    ).toEqual({
      clipId: C1,
      phase: 'idle',
      localMs: 0,
    });
    const playingC1: PlaybackState = {
      clipId: C1,
      phase: 'playing',
      localMs: 2500,
    };
    // 播放中切到 C2：不自动播放，位置回 C2 起点（相对 0 ↔ sourceStart=1000）。
    expect(step(playingC1, { type: 'select', clipId: C2 }, d)).toEqual({
      clipId: C2,
      phase: 'idle',
      localMs: 0,
    });
    expect(step(playingC1, { type: 'select', clipId: null }, d)).toBe(
      INITIAL_PLAYBACK_STATE,
    );
    expect(step(playingC1, { type: 'select', clipId: MISSING }, d)).toBe(
      INITIAL_PLAYBACK_STATE,
    );
  });
});

describe('PlaybackFSM — play/pause/resume', () => {
  it('idle 起点播放→playing；中途 pause 保留 local；再 play 从暂停位置恢复；重复 play 同引用', () => {
    const d = twoClipDoc();
    let s = step(INITIAL_PLAYBACK_STATE, { type: 'select', clipId: C1 }, d);
    s = step(s, { type: 'play' }, d);
    expect(s).toEqual({ clipId: C1, phase: 'playing', localMs: 0 });
    expect(step(s, { type: 'play' }, d)).toBe(s); // 幂等

    s = step(s, { type: 'tick', localMs: 1500 }, d);
    expect(s.localMs).toBe(1500);
    s = step(s, { type: 'pause' }, d);
    expect(s).toEqual({ clipId: C1, phase: 'idle', localMs: 1500 });
    expect(step(s, { type: 'pause' }, d)).toBe(s); // idle 再 pause no-op

    s = step(s, { type: 'play' }, d);
    expect(s.phase).toBe('playing');
    expect(s.localMs).toBe(1500); // 中途恢复，不回 0
  });
});

describe('PlaybackFSM — 到点自动接续（M1.5 §C.5 / TC-PLY-001 v2；FR-09-5/TC-PLY-006）', () => {
  it('非末片段 tick 到 duration → playing@下一段 localMs=0（硬切连播，不暂停）', () => {
    const d = twoClipDoc();
    const s = step(
      { clipId: C1, phase: 'playing', localMs: 0 },
      { type: 'tick', localMs: 3000 },
      d,
    );
    expect(s).toEqual({ clipId: C2, phase: 'playing', localMs: 0 });
    // 接续后下一段的正常 tick 继续推进。
    const advanced = step(s, { type: 'tick', localMs: 120 }, d);
    expect(advanced).toEqual({ clipId: C2, phase: 'playing', localMs: 120 });
  });

  it('末片段到 duration → idle@duration（=idle@totalMs=8000 全局投影），不循环', () => {
    const d = twoClipDoc();
    const s = step(
      { clipId: C2, phase: 'playing', localMs: 4999 },
      { type: 'tick', localMs: 5000 },
      d,
    );
    expect(s).toEqual({ clipId: C2, phase: 'idle', localMs: 5000 });
    expect(selectPlaybackGlobalMs(d, s)).toBe(8000);
    // idle 下迟到的 tick 被忽略：不会重新播放也不会回绕到 C1。
    expect(step(s, { type: 'tick', localMs: 5050 }, d)).toBe(s);
  });

  it('TC-PLY-006：越界到 3200（end=3000）→ 到点接续 C2；单片段工程则 idle 钳到 3000，不写裁剪', () => {
    const d = twoClipDoc();
    const s = step(
      { clipId: C1, phase: 'playing', localMs: 2900 },
      { type: 'tick', localMs: 3200 },
      d,
    );
    // 有下一段：越界 tick 同样触发自动接续，FSM 不保留越界 localMs。
    expect(s).toEqual({ clipId: C2, phase: 'playing', localMs: 0 });
    expect(d.clips[0]?.trim.sourceEndMs).toBe(3000); // 文档裁剪点未被改写

    const onlyC1 = doc([videoClip(C1, 0, 3000, M1)]);
    const last = step(
      { clipId: C1, phase: 'playing', localMs: 2900 },
      { type: 'tick', localMs: 3200 },
      onlyC1,
    );
    expect(last).toEqual({ clipId: C1, phase: 'idle', localMs: 3000 });
  });

  it('1ms 唯一容差：差 ≤1ms 判到点并接续；差 2ms 仍在播放', () => {
    const d = twoClipDoc();
    const at2999 = step(
      { clipId: C1, phase: 'playing', localMs: 0 },
      { type: 'tick', localMs: 2999 },
      d,
    );
    expect(at2999).toEqual({ clipId: C2, phase: 'playing', localMs: 0 });
    const at2998 = step(
      { clipId: C1, phase: 'playing', localMs: 0 },
      { type: 'tick', localMs: 2998 },
      d,
    );
    expect(at2998.phase).toBe('playing');
    expect(at2998.localMs).toBe(2998);
  });

  it('clipEnded 与到点 tick 同态：播放中 C1 自然结束→接续 C2；末段 C2→idle@5000', () => {
    const d = twoClipDoc();
    const advanced = step(
      { clipId: C1, phase: 'playing', localMs: 2999 },
      { type: 'clipEnded' },
      d,
    );
    expect(advanced).toEqual({ clipId: C2, phase: 'playing', localMs: 0 });
    const end = step(
      { clipId: C2, phase: 'playing', localMs: 4999 },
      { type: 'clipEnded' },
      d,
    );
    expect(end).toEqual({ clipId: C2, phase: 'idle', localMs: 5000 });
    // 非播放态残余 ended 不触发连播，停在本片段终点。
    const paused = step(
      { clipId: C1, phase: 'idle', localMs: 2999 },
      { type: 'clipEnded' },
      d,
    );
    expect(paused).toEqual({ clipId: C1, phase: 'idle', localMs: 3000 });
  });

  it('nextClipId：数组序接续；末片段/未知 id/ null → null', () => {
    const d = twoClipDoc();
    expect(nextClipId(d, C1)).toBe(C2);
    expect(nextClipId(d, C2)).toBeNull();
    expect(nextClipId(d, MISSING)).toBeNull();
    expect(nextClipId(d, null)).toBeNull();
  });

  it('到点停止后再按播放 → 从末片段起点 0 重新开始（onPlay 到点复位口径不变）', () => {
    const d = twoClipDoc();
    const ended: PlaybackState = { clipId: C2, phase: 'idle', localMs: 5000 };
    const replayed = step(ended, { type: 'play' }, d);
    expect(replayed).toEqual({ clipId: C2, phase: 'playing', localMs: 0 });
  });
});

describe('PlaybackFSM — 跨片段 seek 映射（FR-09-3/TC-PLY-002；clipAtTime 左闭右开）', () => {
  it('全局毫秒映射到所属片段与片段内偏移；边界 3000 归属右侧 C2', () => {
    const d = twoClipDoc();
    const seek = (globalMs: number, phase: PlaybackState['phase'] = 'idle') =>
      step({ clipId: C1, phase, localMs: 0 }, { type: 'seek', globalMs }, d);
    // [0,3000) → C1
    expect(seek(2999)).toEqual({ clipId: C1, phase: 'idle', localMs: 2999 });
    // 边界 3000 归属右侧 C2：local = 3000 − offset(C2=3000) = 0
    expect(seek(3000)).toEqual({ clipId: C2, phase: 'idle', localMs: 0 });
    // C2 内部全局 4000 → local 1000（对应 source 域 1000+1000=2000ms）
    expect(seek(4000)).toEqual({ clipId: C2, phase: 'idle', localMs: 1000 });
  });

  it('整片终点/超长/负值/NaN 经 clampPlayheadMs 钳制：终点落末片段终点并 idle', () => {
    const d = twoClipDoc();
    const atEnd = step(
      { clipId: C1, phase: 'playing', localMs: 100 },
      { type: 'seek', globalMs: 8000 },
      d,
    );
    expect(atEnd).toEqual({ clipId: C2, phase: 'idle', localMs: 5000 });
    const over = step(
      { clipId: C1, phase: 'idle', localMs: 0 },
      { type: 'seek', globalMs: 99_999 },
      d,
    );
    expect(over).toEqual({ clipId: C2, phase: 'idle', localMs: 5000 });
    const negative = step(
      { clipId: C2, phase: 'playing', localMs: 4000 },
      { type: 'seek', globalMs: -50 },
      d,
    );
    expect(negative).toEqual({ clipId: C1, phase: 'playing', localMs: 0 });
    const nan = step(
      { clipId: C2, phase: 'idle', localMs: 4000 },
      { type: 'seek', globalMs: Number.NaN },
      d,
    );
    expect(nan).toEqual({ clipId: C1, phase: 'idle', localMs: 0 });
  });

  it('播放中跨片段 seek 保持 playing（适配层负责 metadata 后 seek+play）', () => {
    const d = twoClipDoc();
    const s = step(
      { clipId: C1, phase: 'playing', localMs: 2900 },
      { type: 'seek', globalMs: 4500 },
      d,
    );
    expect(s).toEqual({ clipId: C2, phase: 'playing', localMs: 1500 });
  });

  it('空工程 seek → 初始态', () => {
    expect(
      step(
        { clipId: C1, phase: 'playing', localMs: 1 },
        { type: 'seek', globalMs: 10 },
        doc([]),
      ),
    ).toBe(INITIAL_PLAYBACK_STATE);
  });
});

describe('PlaybackFSM — documentChanged（裁剪/删除/探测回写联动）', () => {
  it('当前片段被删除或工程清空 → 初始态', () => {
    const playing: PlaybackState = {
      clipId: C2,
      phase: 'playing',
      localMs: 1000,
    };
    const onlyC1 = doc([videoClip(C1, 0, 3000, M1)]);
    expect(step(playing, { type: 'documentChanged' }, onlyC1)).toBe(
      INITIAL_PLAYBACK_STATE,
    );
    expect(step(playing, { type: 'documentChanged' }, doc([]))).toBe(
      INITIAL_PLAYBACK_STATE,
    );
  });

  it('裁剪缩短使 localMs 越界：播放中到新终点自动暂停；idle 钳到新终点保留 idle', () => {
    // C2 由 [1000,6000] dur5000 缩为 [1000,4000] dur3000。
    const shortened = doc([
      videoClip(C1, 0, 3000, M1),
      videoClip(C2, 1000, 4000, M2),
    ]);
    const playing = step(
      { clipId: C2, phase: 'playing', localMs: 4500 },
      { type: 'documentChanged' },
      shortened,
    );
    expect(playing).toEqual({ clipId: C2, phase: 'idle', localMs: 3000 });
    const idle = step(
      { clipId: C2, phase: 'idle', localMs: 4500 },
      { type: 'documentChanged' },
      shortened,
    );
    expect(idle).toEqual({ clipId: C2, phase: 'idle', localMs: 3000 });
  });

  it('裁剪扩展/删除其他片段：片段内偏移不变，未越界时原引用返回', () => {
    const expanded = doc([
      videoClip(C1, 0, 5000, M1),
      videoClip(C2, 1000, 6000, M2),
    ]);
    const s: PlaybackState = { clipId: C1, phase: 'playing', localMs: 2500 };
    expect(step(s, { type: 'documentChanged' }, expanded)).toBe(s);

    // 删除前序 C1 后 C2 的 offset 改变，但 localMs 是相对量，保持 500 不变。
    const onlyC2 = doc([videoClip(C2, 1000, 6000, M2)]);
    const c2: PlaybackState = { clipId: C2, phase: 'playing', localMs: 500 };
    expect(step(c2, { type: 'documentChanged' }, onlyC2)).toBe(c2);
  });
});

describe('selectPlaybackGlobalMs — FSM→全局播放头投影（FR-09-3/FR-16-4）', () => {
  it('global = offsetMs + localMs，并经 clampPlayheadMs 钳制；无片段/失效 id → 0', () => {
    const d = twoClipDoc();
    expect(
      selectPlaybackGlobalMs(d, { clipId: C1, phase: 'idle', localMs: 1500 }),
    ).toBe(1500);
    expect(
      selectPlaybackGlobalMs(d, { clipId: C2, phase: 'idle', localMs: 1000 }),
    ).toBe(4000);
    expect(
      selectPlaybackGlobalMs(d, { clipId: C2, phase: 'idle', localMs: 5000 }),
    ).toBe(8000);
    // 越界 local 被钳到 duration（不产生 >total 的播放头）。
    expect(
      selectPlaybackGlobalMs(d, { clipId: C1, phase: 'idle', localMs: 99_999 }),
    ).toBe(3000);
    expect(selectPlaybackGlobalMs(d, INITIAL_PLAYBACK_STATE)).toBe(0);
    expect(
      selectPlaybackGlobalMs(d, {
        clipId: MISSING,
        phase: 'idle',
        localMs: 10,
      }),
    ).toBe(0);
    expect(
      selectPlaybackGlobalMs(doc([]), {
        clipId: C1,
        phase: 'idle',
        localMs: 10,
      }),
    ).toBe(0);
  });
});

describe('PlaybackFSM — 缩放无关性与 rAF 高频态', () => {
  it('zoom 不是 FSM 状态/事件输入：同一事件序列两次重放结果逐拍一致', () => {
    const d = twoClipDoc();
    const sequence: Parameters<typeof playbackTransition>[1][] = [
      { type: 'select', clipId: C2 },
      { type: 'play' },
      { type: 'tick', localMs: 1234 },
      { type: 'pause' },
      { type: 'seek', globalMs: 4000 },
      { type: 'play' },
      { type: 'tick', localMs: 2999 },
    ];
    const run = () =>
      sequence.reduce<PlaybackState>(
        (s, e) => step(s, e, d),
        INITIAL_PLAYBACK_STATE,
      );
    expect(run()).toEqual(run());
    // 明确断言最终态，防止「重放一致但语义漂移」：末拍 C2 duration=5000，
    // tick local=2999 未到点（2999+1<5000），保持 playing/local2999。
    expect(run()).toEqual({ clipId: C2, phase: 'playing', localMs: 2999 });
  });

  it('60fps 高频 tick 序列：C1 到点自动接续 C2、C2 到总时长恰停止；相同 local 的 tick 返回原引用（合帧友好）', () => {
    const d = twoClipDoc();
    let s: PlaybackState = { clipId: C1, phase: 'playing', localMs: 0 };
    let crossedToC2 = false;
    let lastC2Local = 0;
    for (let frame = 1; frame <= 600; frame += 1) {
      // 每帧 ~16.7ms，整数毫秒模型用 16/17 交替；localMs 是当前片段内偏移，
      // 接续后从 0 重新计，故按帧累积的原始值仅在 C1 段直接使用。
      const raw = frame % 2 === 0 ? frame * 17 : frame * 16;
      const within =
        s.clipId === C1 ? raw : Math.max(0, raw - 3000);
      s = step(s, { type: 'tick', localMs: within }, d);
      if (s.clipId === C2) crossedToC2 = true;
      if (s.clipId === C2 && s.phase === 'playing') lastC2Local = s.localMs;
      if (s.phase === 'idle') break;
      // 重复投影相同 local 不应产生新状态引用。
      expect(step(s, { type: 'tick', localMs: s.localMs }, d)).toBe(s);
    }
    expect(crossedToC2).toBe(true);
    expect(s.phase).toBe('idle');
    expect(s.clipId).toBe(C2);
    expect(s.localMs).toBe(5000);
    expect(lastC2Local).toBeLessThan(5000);
  });
});
