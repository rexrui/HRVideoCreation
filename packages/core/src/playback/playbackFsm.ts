/**
 * 整片连播 FSM（数据契约 §8；ADR-0003 §2.5；ADR-0004 §2.6；裁决 3；FR-09；
 * M1.5 §C.5 正式变更 TC-PLY-001 v2）。
 * 纯逻辑零 DOM：播放跨片段连续进行——当前片段到 sourceEnd（或媒体自然结束）
 * 自动接续下一片段（不暂停、硬切无转场），到全片 totalMs 停止（idle@total）；
 * 手动上一段/下一段/选中仍只切选中+定位、不自动播放（select 事件不携带 playing）。
 * M1 旧语义（到片段终点自动暂停不连播）由 TC-PLY-001 v2 正式替换。
 * 到点停止后再按播放从末片段起点重新开始，中途暂停再播放从暂停位置恢复。
 *
 * 毫秒域约定（FR-09-3）：`state.localMs` 是**片段内偏移**（相对本片段起点，
 * ∈ [0, duration]，duration = sourceEndMs − sourceStartMs）；全局播放头
 * `globalMs = offsetMs(doc, clipId) + localMs`（见 selectPlaybackGlobalMs）。
 * 与 `<video>.currentTime`（source 域，= sourceStartMs + localMs）的换算在
 * DEV3-01 播放器适配层，FSM 不持 video 元素、不读 DOM。
 *
 * 纯转移需要当前文档完成跨片段 seek 映射（clipAtTime 左闭右开）、offset
 * 换算与播放头钳制（clampPlayheadMs），故第三参传 {@link PlaybackContext}；
 * `PlaybackState`/`PlaybackEvent` 形状与契约 §8 锁定骨架逐字一致。
 */
import { TIME_TOLERANCE_MS } from '@hrvs/constants';
import type { ClipId } from '../model/ids';
import type { Project } from '../model/project';
import { clampMs } from '../model/time';
import {
  clampPlayheadMs,
  clipAtTime,
  clipDurationMs,
  offsetMs,
  totalMs,
} from '../selectors/index';

export type PlaybackPhase = 'idle' | 'playing';

export interface PlaybackState {
  readonly clipId: ClipId | null;
  readonly phase: PlaybackPhase;
  /** 片段内偏移毫秒（相对 sourceStartMs；∈ [0, duration]）。 */
  readonly localMs: number;
}

export type PlaybackEvent =
  | { readonly type: 'play' }
  | { readonly type: 'pause' }
  | { readonly type: 'seek'; readonly globalMs: number }
  | { readonly type: 'tick'; readonly localMs: number }
  | { readonly type: 'clipEnded' }
  | { readonly type: 'select'; readonly clipId: ClipId | null }
  | { readonly type: 'documentChanged' };

/** FSM 转移所需的内核只读上下文（调用方每次传入最新文档快照）。 */
export interface PlaybackContext {
  readonly doc: Project;
}

/** 空工程/无选中的初始状态。 */
export const INITIAL_PLAYBACK_STATE: PlaybackState = Object.freeze({
  clipId: null,
  phase: 'idle',
  localMs: 0,
});

interface LocatedClip {
  readonly duration: number;
  readonly offset: number;
}

function locateClip(doc: Project, clipId: ClipId | null): LocatedClip | null {
  if (clipId === null) return null;
  const clip = doc.clips.find((item) => item.id === clipId);
  if (clip === undefined) return null;
  return {
    duration: clipDurationMs(clip),
    offset: offsetMs(doc, clipId) ?? 0,
  };
}

/**
 * 到点判定（FR-09-1/FR-09-5/TC-PLY-006）：到达或越过片段终点即到点。
 * 全内核唯一 1ms 容差（裁决 1）：`localMs + 1 >= duration` 视为到点，
 * 对外状态随后钳到 duration，不把越界值写入任何裁剪字段。
 */
function hasReachedEnd(localMs: number, duration: number): boolean {
  return localMs + TIME_TOLERANCE_MS >= duration;
}

/**
 * 连播顺序下一片段 id（M1.5 §C.5；数组序即主轨首尾相接序）。
 * 末片段/找不到当前片段返回 null。FSM 不判素材可播放性（URL/探测态是
 * 适配层知识）：连播进入无播放源片段时由 PlaybackController 停止+提示。
 */
export function nextClipId(
  doc: Project,
  clipId: ClipId | null,
): ClipId | null {
  if (clipId === null) return null;
  const index = doc.clips.findIndex((clip) => clip.id === clipId);
  if (index < 0) return null;
  return doc.clips[index + 1]?.id ?? null;
}

/**
 * 播放中到片段终点（M1.5 §C.5）：有下一段 → 接续（playing@下一段 localMs=0，
 * 硬切无转场）；末片段 → idle@本片段 duration（=idle@totalMs）。
 */
function reachClipEndWhilePlaying(
  state: PlaybackState,
  doc: Project,
): PlaybackState {
  const index = doc.clips.findIndex((clip) => clip.id === state.clipId);
  if (index < 0) return INITIAL_PLAYBACK_STATE;
  const next = doc.clips[index + 1];
  if (next !== undefined) {
    return { clipId: next.id, phase: 'playing', localMs: 0 };
  }
  const last = doc.clips[index];
  if (last === undefined) return INITIAL_PLAYBACK_STATE;
  return {
    clipId: last.id,
    phase: 'idle',
    localMs: clipDurationMs(last),
  };
}

function onPlay(state: PlaybackState, doc: Project): PlaybackState {
  // 已在播放：幂等返回原引用（rAF/重复点击不产生新状态）。
  if (state.phase === 'playing') return state;
  const located = locateClip(doc, state.clipId);
  // 空工程/选中片段已不存在：播放按钮在 UI 为禁用态（TC-PLY-005），纯 FSM 静默 no-op。
  if (located === null) return state;

  const clamped = clampMs(state.localMs, 0, located.duration);
  // 到点态（自动暂停/clipEnded，localMs=duration）再播放 → 从本片段起点重播
  //（FR-09-1「再次按播放从当前片段 startMs 重新开始」；原型 currentTime>=end 先回 start）；
  // 中途暂停态 → 从暂停位置恢复。
  const localMs = hasReachedEnd(clamped, located.duration) ? 0 : clamped;
  return { ...state, phase: 'playing', localMs };
}

function onPause(state: PlaybackState): PlaybackState {
  if (state.phase !== 'playing') return state;
  // 暂停保留 localMs 供恢复；不重置到起点（片段切换 select 才回起点，FR-09-4）。
  return { ...state, phase: 'idle' };
}

function onTick(
  state: PlaybackState,
  rawLocalMs: number,
  doc: Project,
): PlaybackState {
  // tick 只驱动播放态；暂停/idle 下的高频 tick 一律 no-op（引用稳定，配合 rAF 合帧）。
  if (state.phase !== 'playing') return state;
  const located = locateClip(doc, state.clipId);
  if (located === null) return INITIAL_PLAYBACK_STATE;
  if (!Number.isFinite(rawLocalMs)) return state;

  // FR-09-5/TC-PLY-006 + M1.5 §C.5：越界（如 end=3000 而 timeupdate 抛到 3200）
  // 到点——播放中自动接续下一段（playing@next localMs=0），末片段才 idle@duration；
  // 对外 localMs 精确钳到 duration，不设秒级越界容差，也不回写 trim。
  if (hasReachedEnd(rawLocalMs, located.duration)) {
    return reachClipEndWhilePlaying(state, doc);
  }
  const localMs = clampMs(rawLocalMs, 0, located.duration);
  if (localMs === state.localMs) return state;
  return { ...state, localMs };
}

function onClipEnded(state: PlaybackState, doc: Project): PlaybackState {
  const located = locateClip(doc, state.clipId);
  if (located === null) return INITIAL_PLAYBACK_STATE;
  // 播放中媒体自然结束（unknown-duration 实际时长短于裁剪占位等）与到点 tick
  // 同态：M1.5 §C.5 自动接续下一段；非播放态（暂停后残余 ended）停在本片段终点。
  if (state.phase === 'playing') {
    return reachClipEndWhilePlaying(state, doc);
  }
  return { ...state, phase: 'idle', localMs: located.duration };
}

function onSeek(
  state: PlaybackState,
  rawGlobalMs: number,
  doc: Project,
): PlaybackState {
  // FR-16-4：非有限/负值归 0、超长钳 totalMs；空工程 total=0。
  const globalMs = clampPlayheadMs(doc, rawGlobalMs);
  if (totalMs(doc) === 0) return INITIAL_PLAYBACK_STATE;

  const clipId = clipAtTime(doc, globalMs);
  if (clipId !== null) {
    const located = locateClip(doc, clipId);
    if (located === null) return INITIAL_PLAYBACK_STATE;
    // 全局 → 片段内偏移：local = global − offset（FR-09-3）。
    const localMs = clampMs(globalMs - located.offset, 0, located.duration);
    // 播放中跨片段 seek 保持 playing（适配层在新片段 metadata 就绪后 seek+play，
    // ADR-0004 §2.6）；idle 保持 idle。
    return { clipId, phase: state.phase, localMs };
  }

  // clipAtTime 左闭右开：globalMs===totalMs（整片终点）不归属任何片段。
  // 落到末片段终点并置 idle，避免 playing 态停在终点（下一 tick 也会立即到点暂停）。
  const last = doc.clips[doc.clips.length - 1];
  if (last === undefined) return INITIAL_PLAYBACK_STATE;
  return {
    clipId: last.id,
    phase: 'idle',
    localMs: clipDurationMs(last),
  };
}

function onSelect(clipId: ClipId | null, doc: Project): PlaybackState {
  if (clipId === null) return INITIAL_PLAYBACK_STATE;
  if (!doc.clips.some((clip) => clip.id === clipId)) {
    // 选中已删除片段的防御：回初始态（kernel 删除选中跟随会另发合法 select）。
    return INITIAL_PLAYBACK_STATE;
  }
  // FR-09-4/TC-PLY-007：片段切换后定位本片段起点（sourceStartMs ↔ 相对 0），
  // 不自动播放；用户再按播放即从 startMs 开始。
  return { clipId, phase: 'idle', localMs: 0 };
}

function onDocumentChanged(state: PlaybackState, doc: Project): PlaybackState {
  const located = locateClip(doc, state.clipId);
  if (located === null) {
    // 当前片段被删除或工程清空：回初始空态（已在初始态时同引用）。
    return INITIAL_PLAYBACK_STATE;
  }
  // 裁剪/探测回写改变 duration：把 localMs 重新钳进新区间；
  // 播放中若已到新终点则同到点语义——M1.5 §C.5 自动接续下一段（末片段才停）。
  const localMs = clampMs(state.localMs, 0, located.duration);
  if (state.phase === 'playing' && hasReachedEnd(localMs, located.duration)) {
    return reachClipEndWhilePlaying(state, doc);
  }
  if (localMs === state.localMs) return state;
  return { ...state, localMs };
}

/** 纯函数 FSM 转移；DOM 适配层只负责事件输入与渲染输出。 */
export function playbackTransition(
  state: PlaybackState,
  event: PlaybackEvent,
  ctx: PlaybackContext,
): PlaybackState {
  switch (event.type) {
    case 'play':
      return onPlay(state, ctx.doc);
    case 'pause':
      return onPause(state);
    case 'tick':
      return onTick(state, event.localMs, ctx.doc);
    case 'clipEnded':
      return onClipEnded(state, ctx.doc);
    case 'seek':
      return onSeek(state, event.globalMs, ctx.doc);
    case 'select':
      return onSelect(event.clipId, ctx.doc);
    case 'documentChanged':
      return onDocumentChanged(state, ctx.doc);
  }
  // 当前 PlaybackEvent 联合已被上面 case 穷尽；此返回仅为满足函数返回路径的不可达兜底。
  return state;
}

/**
 * FSM 状态 → 全局播放头毫秒（FR-09-3；ADR-0003 §2.5 单一播放头数据源）。
 * `offsetMs + localMs` 后再经 clampPlayheadMs 钳到 [0,totalMs]；
 * 无片段/失效 id/空工程一律 0。DEV3-01 每帧可用本函数投影播放头。
 */
export function selectPlaybackGlobalMs(
  doc: Project,
  state: PlaybackState,
): number {
  const located = locateClip(doc, state.clipId);
  if (located === null) return 0;
  const localMs = clampMs(state.localMs, 0, located.duration);
  return clampPlayheadMs(doc, located.offset + localMs);
}
