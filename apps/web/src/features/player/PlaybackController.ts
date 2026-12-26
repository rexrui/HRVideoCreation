/**
 * PlaybackController —— 播放适配层唯一有状态对象（DEV3-01；F-1/R-P1-001；
 * M1.5-A2 §C.5 整片连播）。
 *
 * 职责（ADR-0003 §2.5）：
 * 1. 持有 core 纯 FSM 的 PlaybackState，播放/暂停/seek/select 全部经
 *    `playbackTransition` 转移，组件与 video 事件都不产生第二套播放状态；
 * 2. 持有全应用唯一播放 `<video>`（经注入的 PlaybackVideoFactory 创建），
 *    统一注册/清理仅有的三个事件（loadedmetadata/ended/error），
 *    **不监听 play/pause/timeupdate 回写状态**；
 * 3. rAF 合帧循环读 `video.currentTime`（source 秒域）→ localMs 派发 tick；
 * 4. 模型 → DOM 单向换算 `currentTime=(sourceStartMs+localMs)/1000`，
 *    仅在 play 恢复/显式 seek/换片 metadata 就绪/到点钳制时写 currentTime，
 *    正常播放中的 tick 不回写（避免与解码器抢位置）；
 * 5. 把派生的 playing/globalMs 单向投影到可选 kernelSink（kernel 会话态是
 *    PlaybackState 的派生镜像，不是数据源）。
 *
 * M1.5-A2：
 * - 整片连播：FSM 到片段终点自动接续下一段（playing@next），控制器即时换源
 *   （硬切无转场；metadata 未就绪期间挂起 autoplay），到全片 totalMs 才停止；
 * - 自动接续的片段无播放源（AI 占位/素材缺失）→ 停止+onUnavailableClip；
 * - 自动接续经 onActiveClipChange 回声内核选中（PR#46 选中回声防护在
 *   usePlayerPlayback 拦截回流）；
 * - 当前片段 clipVolume/clipMuted 即时应用到 `<video>.volume/muted`
 *   （默认 100/false 不改变现有响度），随选中与连播跨段切换。
 *
 * 框架无关（不 import React），可在 Node/happy-dom 直接单测；React 绑定见
 * usePlayerPlayback（PR-B）。
 */
import {
  INITIAL_PLAYBACK_STATE,
  clipDurationMs,
  playbackTransition,
  selectPlaybackGlobalMs,
  totalMs,
} from '@hrvs/core';
import type { Clip, ClipId, PlaybackState, Project } from '@hrvs/core';

import { localMsToSourceSeconds, sourceSecondsToLocalMs } from './playerTime';
import type {
  PlaybackKernelSink,
  PlaybackVideoElement,
  PlaybackVideoFactory,
  RafDriver,
} from './playerSeams';

/** 写 currentTime 的 5ms 去抖阈值：rAF tick 投影与实际播放位置的微小差不回写。 */
const CURRENT_TIME_EPSILON_SEC = 0.005;

/**
 * HTMLMediaElement.HAVE_METADATA 标准值（=1）。不直接引用全局静态常量：
 * happy-dom 的全局 HTMLMediaElement 未挂静态枚举（单测不可达），目标浏览器
 * Chrome/Edge 120+ 该值稳定为 1；seam 注释同口径。
 */
const HAVE_METADATA = 1;

export type PlayerPlayState = 'playing' | 'paused' | 'ended';

/** useSyncExternalStore 快照：仅在 FSM 引用或只读投影变化时换引用。 */
export interface PlaybackSnapshot {
  readonly state: PlaybackState;
  /** selectPlaybackGlobalMs 投影（含前序片段 offset），PLY-09 时间码/播放头用。 */
  readonly globalMs: number;
  readonly totalMs: number;
  /** Q1-03 §1.4 data-play-state 三态。 */
  readonly playState: PlayerPlayState;
  readonly sourceReady: boolean;
  readonly videoWidth: number;
  readonly videoHeight: number;
  /** 当前片段无播放源（AI 占位/IDB 缺失）：渲染占位且播放走不可用提示。 */
  readonly unavailable: boolean;
}

export interface PlaybackControllerOptions {
  getDocument: () => Project;
  videoFactory: PlaybackVideoFactory;
  resolveSource: (clip: Clip) => string | null;
  initialClipId?: ClipId | null | undefined;
  /** FSM → kernel 会话态派生投影；DEV5-04 传 EditorKernel。 */
  kernelSink?: PlaybackKernelSink | null | undefined;
  /** 测试可手动步进的 rAF；缺省绑定 window.requestAnimationFrame。 */
  raf?: RafDriver | undefined;
  /** 无播放源片段（AI 占位）点击播放：UI 接 Toast「示例片段无实际视频，无法播放。」 */
  onUnavailableClip?: ((clip: Clip) => void) | undefined;
  onVideoError?: ((clip: Clip) => void) | undefined;
  /**
   * 连播自动接续（M1.5 §C.5）时的片段回声：仅在播放态 FSM 自动换段
   * （tick/clipEnded/documentChanged 到点接续）时调用一次，供组合根
   * kernel.setSelectedClip 同步时间轴/Inspector 选中。手动 select/seek
   * 的选中回流由调用方先行处理，且 usePlayerPlayback 会拦截回声，不经过此口。
   */
  onActiveClipChange?: ((clipId: ClipId) => void) | undefined;
}

/** 上一段/下一段边界（FR-05-6：首/尾夹紧不循环）。 */
export interface PlayerNavBounds {
  readonly canPrev: boolean;
  readonly canNext: boolean;
  readonly prevClipId: ClipId | null;
  readonly nextClipId: ClipId | null;
}

export function selectPlayerNavBounds(
  doc: Project,
  clipId: ClipId | null,
): PlayerNavBounds {
  const empty: PlayerNavBounds = {
    canPrev: false,
    canNext: false,
    prevClipId: null,
    nextClipId: null,
  };
  if (clipId === null) return empty;
  const index = doc.clips.findIndex((clip) => clip.id === clipId);
  if (index < 0) return empty;
  const prev = index > 0 ? doc.clips[index - 1] : undefined;
  const next = index < doc.clips.length - 1 ? doc.clips[index + 1] : undefined;
  return {
    canPrev: prev !== undefined,
    canNext: next !== undefined,
    prevClipId: prev ? prev.id : null,
    nextClipId: next ? next.id : null,
  };
}

function createBrowserRaf(): RafDriver {
  return {
    request: (callback) => window.requestAnimationFrame(callback),
    cancel: (handle) => window.cancelAnimationFrame(handle),
  };
}

function derivePlayState(state: PlaybackState, doc: Project): PlayerPlayState {
  if (state.phase === 'playing') return 'playing';
  if (state.clipId !== null) {
    const clip = doc.clips.find((item) => item.id === state.clipId);
    // FSM 到点后把 localMs 精确钳到 duration（playbackFsm onTick/onClipEnded）。
    if (clip !== undefined && state.localMs >= clipDurationMs(clip)) {
      return 'ended';
    }
  }
  return 'paused';
}

export class PlaybackController {
  private readonly getDocument: () => Project;
  private readonly videoFactory: PlaybackVideoFactory;
  private readonly resolveSource: (clip: Clip) => string | null;
  private readonly kernelSink: PlaybackKernelSink | null;
  private readonly raf: RafDriver;
  private readonly onUnavailableClip: ((clip: Clip) => void) | undefined;
  private readonly onVideoError: ((clip: Clip) => void) | undefined;
  private readonly onActiveClipChange:
    | ((clipId: ClipId) => void)
    | undefined;

  private state: PlaybackState;
  private snapshot: PlaybackSnapshot;
  private readonly listeners = new Set<() => void>();

  private host: HTMLElement | null = null;
  private video: PlaybackVideoElement | null = null;
  private rafHandle: number | null = null;

  private boundClipId: ClipId | null = null;
  private metaReady = false;
  private videoWidth = 0;
  private videoHeight = 0;
  /** 换片后 metadata 未就绪期间挂起的 currentTime 目标（秒）。 */
  private pendingSeekSeconds: number | null = null;
  private pendingAutoplay = false;

  private lastSinkPlaying = false;
  private lastSinkGlobalMs = 0;

  constructor(options: PlaybackControllerOptions) {
    this.getDocument = options.getDocument;
    this.videoFactory = options.videoFactory;
    this.resolveSource = options.resolveSource;
    this.kernelSink = options.kernelSink ?? null;
    this.raf = options.raf ?? createBrowserRaf();
    this.onUnavailableClip = options.onUnavailableClip;
    this.onVideoError = options.onVideoError;
    this.onActiveClipChange = options.onActiveClipChange;

    const doc = this.getDocument();
    const initialId = options.initialClipId ?? null;
    const initialValid =
      initialId !== null && doc.clips.some((clip) => clip.id === initialId);
    this.state = initialValid
      ? Object.freeze({ clipId: initialId, phase: 'idle', localMs: 0 })
      : INITIAL_PLAYBACK_STATE;
    this.snapshot = this.buildSnapshot();
  }

  // ── 外部 store（useSyncExternalStore）─────────────────────────────────────

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  readonly getSnapshot = (): PlaybackSnapshot => this.snapshot;

  // ── 对外动作：唯一 FSM 入口 ────────────────────────────────────────────────

  /** 播放/暂停主按钮与画面点击共用（FR-05-5）。 */
  toggle(): void {
    if (this.state.phase === 'playing') {
      this.dispatch({ type: 'pause' });
    } else {
      this.requestPlay();
    }
  }

  /** 播放：无播放源片段不派 FSM play，改走不可用提示（AI 占位 Toast）。 */
  requestPlay(): void {
    const clip = this.currentClip();
    if (clip === undefined) return;
    if (this.resolveSource(clip) === null) {
      this.onUnavailableClip?.(clip);
      return;
    }
    this.dispatch({ type: 'play' });
  }

  pause(): void {
    this.dispatch({ type: 'pause' });
  }

  /** 刻度尺点击/外部 seek 入口；globalMs 经 FSM 映射到片段与 localMs。 */
  seekGlobal(globalMs: number): void {
    this.dispatch({ type: 'seek', globalMs });
  }

  /** 外部选中变化（时间轴/上下段按钮回流）：FSM 回片段起点且不自动播放。 */
  selectClip(clipId: ClipId | null): void {
    this.dispatch({ type: 'select', clipId });
  }

  /** 上一段（FR-05-6）：首片段 no-op；返回目标 id 供调用方同步内核选中。 */
  goPrev(): ClipId | null {
    const bounds = selectPlayerNavBounds(this.getDocument(), this.state.clipId);
    if (bounds.prevClipId !== null) this.selectClip(bounds.prevClipId);
    return bounds.prevClipId;
  }

  /** 下一段（FR-05-6）：末片段 no-op 不循环。 */
  goNext(): ClipId | null {
    const bounds = selectPlayerNavBounds(this.getDocument(), this.state.clipId);
    if (bounds.nextClipId !== null) this.selectClip(bounds.nextClipId);
    return bounds.nextClipId;
  }

  /** 文档变更（裁剪/删除/排序/undo）后由 React 订阅层调用。 */
  syncDocument(): void {
    this.dispatch({ type: 'documentChanged' });
  }

  // ── video 生命周期（React ref 回调挂载；StrictMode cleanup 幂等）────────────

  readonly attachHost = (host: HTMLElement | null): void => {
    if (host === this.host) return;
    this.teardownVideo();
    this.host = host;
    if (host === null) return;

    const video = this.videoFactory.create();
    this.video = video;
    video.preload = 'metadata';
    video.muted = false;
    video.playsInline = true;
    // FR-05-7/PLY-04：永不出现原生 controls（点击区域由 React stage 接管）。
    video.removeAttribute('controls');
    video.setAttribute('data-testid', 'studio-player-video');
    video.setAttribute('playsinline', '');
    video.addEventListener('loadedmetadata', this.handleLoadedMetadata);
    video.addEventListener('ended', this.handleEnded);
    video.addEventListener('error', this.handleError);
    host.appendChild(video as unknown as Node);

    this.bindClipForCurrentState(false);
    this.publishSnapshot();
  };

  dispose(): void {
    this.teardownVideo();
    this.listeners.clear();
  }

  // ── FSM 转移与元素副作用 ───────────────────────────────────────────────────

  private dispatch(event: Parameters<typeof playbackTransition>[1]): void {
    const doc = this.getDocument();
    const prev = this.state;
    const next = playbackTransition(prev, event, { doc });
    this.state = next;
    this.reconcile(event, prev, next, doc);
    this.publishSnapshot();
  }

  private reconcile(
    event: Parameters<typeof playbackTransition>[1],
    prev: PlaybackState,
    next: PlaybackState,
    doc: Project,
  ): void {
    this.projectToKernel(prev, next, doc);

    switch (event.type) {
      case 'play':
        this.applyPlay(next, doc);
        break;
      case 'pause':
        this.stopRaf();
        this.video?.pause();
        break;
      case 'seek':
        this.applySeek(next, prev, doc);
        break;
      case 'select':
        this.applySelect(next, doc);
        break;
      case 'tick':
      case 'clipEnded':
        if (prev.phase !== 'playing') break;
        if (next.phase === 'playing' && next.clipId !== prev.clipId) {
          // M1.5 §C.5 自动接续：换源 autoplay（metadata 就绪后起播），回声选中。
          this.handleClipAdvance(next, doc);
        } else if (next.phase === 'idle') {
          // 末片段到全片 totalMs：停 rAF、暂停元素并钳 currentTime 到终点投影。
          this.handleReachedEnd(next, doc);
        }
        break;
      case 'documentChanged':
        this.applyDocumentChanged(next, doc);
        // 裁短到点触发的自动接续（FSM documentChanged 分支）同样回声选中。
        if (
          prev.phase === 'playing' &&
          next.phase === 'playing' &&
          next.clipId !== null &&
          next.clipId !== prev.clipId
        ) {
          this.onActiveClipChange?.(next.clipId);
        }
        break;
    }
  }

  /** FSM 派生 → kernel 会话态（单向；相同值不重复写）。 */
  private projectToKernel(
    prev: PlaybackState,
    next: PlaybackState,
    doc: Project,
  ): void {
    const playing = next.phase === 'playing';
    if (prev.phase !== next.phase && this.lastSinkPlaying !== playing) {
      this.lastSinkPlaying = playing;
      this.kernelSink?.setPlaying(playing);
    }
    const globalMs = selectPlaybackGlobalMs(doc, next);
    if (globalMs !== this.lastSinkGlobalMs) {
      this.lastSinkGlobalMs = globalMs;
      this.kernelSink?.setPlayhead(globalMs);
    }
  }

  private applyPlay(state: PlaybackState, doc: Project): void {
    const clip = this.findClip(doc, state.clipId);
    const video = this.video;
    if (clip === undefined || video === null) return;

    if (this.boundClipId !== clip.id) {
      // 极端时序：未绑定源就收到 play → 换源并在 metadata 后自动播放。
      this.bindClip(clip, state, true);
      return;
    }
    const targetSeconds = localMsToSourceSeconds(
      clip.trim.sourceStartMs,
      state.localMs,
    );
    // 到点重播（localMs 被 FSM 重置为 0）或暂停恢复位置漂移时单向校正。
    if (
      video.readyState >= HAVE_METADATA &&
      Math.abs(video.currentTime - targetSeconds) > CURRENT_TIME_EPSILON_SEC
    ) {
      video.currentTime = targetSeconds;
    }
    this.playElement(video);
    this.startRaf();
  }

  private applySeek(
    next: PlaybackState,
    prev: PlaybackState,
    doc: Project,
  ): void {
    const clip = this.findClip(doc, next.clipId);
    const video = this.video;
    if (clip === undefined || video === null) return;

    const clipChanged = next.clipId !== prev.clipId;
    if (clipChanged) {
      // 旧源的 rAF 采样不能再写入新片段；metadata 就绪后按 autoplay 重启。
      this.stopRaf();
      this.bindClip(clip, next, next.phase === 'playing');
      return;
    }

    const targetSeconds = localMsToSourceSeconds(
      clip.trim.sourceStartMs,
      next.localMs,
    );
    if (video.readyState >= HAVE_METADATA) {
      video.currentTime = targetSeconds;
    } else {
      this.pendingSeekSeconds = targetSeconds;
    }
    if (next.phase === 'playing') {
      this.playElement(video);
      this.startRaf();
    }
  }

  private applySelect(state: PlaybackState, doc: Project): void {
    this.stopRaf();
    const clip = this.findClip(doc, state.clipId);
    const video = this.video;
    video?.pause();
    if (clip === undefined) {
      this.clearSource();
      return;
    }
    // FR-09-4：片段切换定位本片段 sourceStart（state.localMs=0），不自动播放。
    this.bindClip(clip, state, false);
  }

  /**
   * M1.5 §C.5 自动接续：回声内核选中（时间轴高亮/Inspector/音量随段切换），
   * 停旧源 rAF，绑定下一源并 autoplay；无播放源时 bindClip 走停止+提示。
   */
  private handleClipAdvance(state: PlaybackState, doc: Project): void {
    const clip = this.findClip(doc, state.clipId);
    if (clip === undefined) return;
    this.onActiveClipChange?.(clip.id);
    this.stopRaf();
    this.bindClip(clip, state, true);
  }

  private handleReachedEnd(state: PlaybackState, doc: Project): void {
    this.stopRaf();
    const clip = this.findClip(doc, state.clipId);
    const video = this.video;
    if (video === null) return;
    video.pause();
    if (clip !== undefined && video.readyState >= HAVE_METADATA) {
      video.currentTime = localMsToSourceSeconds(
        clip.trim.sourceStartMs,
        state.localMs,
      );
    }
  }

  /**
   * FR-M15-04①：片段原声音量/静音 → 唯一播放 `<video>` 的原生通道
   * （不进 WebAudio）。随选中/连播段切换与音量命令即时应用。
   */
  private applyClipAudio(clip: Clip): void {
    const video = this.video;
    if (video === null) return;
    const volume = Math.min(1, Math.max(0, clip.clipVolume / 100));
    video.volume = volume;
    video.muted = clip.clipMuted;
  }

  private applyDocumentChanged(state: PlaybackState, doc: Project): void {
    const clip = this.findClip(doc, state.clipId);
    const video = this.video;
    if (clip === undefined) {
      this.stopRaf();
      this.clearSource();
      return;
    }
    if (this.boundClipId !== clip.id) {
      this.bindClip(clip, state, state.phase === 'playing');
      return;
    }
    // 音量/静音命令（或裁剪投影变化）：即时写原生通道，播放中不打断解码器。
    this.applyClipAudio(clip);
    // 裁剪起点变化等：暂停态把元素位置同步到新的模型投影；播放中不打断解码器。
    if (
      state.phase === 'idle' &&
      video !== null &&
      video.readyState >= HAVE_METADATA
    ) {
      video.currentTime = localMsToSourceSeconds(
        clip.trim.sourceStartMs,
        state.localMs,
      );
    }
  }

  // ── 源绑定与 video 事件 ────────────────────────────────────────────────────

  private bindClipForCurrentState(autoplay: boolean): void {
    const clip = this.currentClip();
    if (clip === undefined) {
      this.clearSource();
      return;
    }
    this.bindClip(clip, this.state, autoplay);
  }

  private bindClip(clip: Clip, state: PlaybackState, autoplay: boolean): void {
    const video = this.video;
    if (video === null) return;
    const url = this.resolveSource(clip);
    if (url === null) {
      // 连播/播放中跨片段 seek 进入无播放源片段（AI 占位/素材缺失）：
      // FSM 不能停在谎称 playing 的状态——回退 idle 并走不可用提示口径。
      if (autoplay && state.phase === 'playing') {
        this.onUnavailableClip?.(clip);
        this.dispatch({ type: 'pause' });
      }
      this.clearSource();
      return;
    }

    this.boundClipId = clip.id;
    // FR-M15-04①：当前片段原声音量/静音随绑定即时应用（默认 100/false）。
    this.applyClipAudio(clip);
    const targetSeconds = localMsToSourceSeconds(
      clip.trim.sourceStartMs,
      state.localMs,
    );
    this.pendingSeekSeconds = targetSeconds;
    this.pendingAutoplay = autoplay;

    if (video.src !== url) {
      // 换源：loadedmetadata 后应用 pendingSeek 并按 pendingAutoplay 播放。
      video.src = url;
      video.load();
      return;
    }
    if (video.readyState >= HAVE_METADATA) {
      video.currentTime = targetSeconds;
      this.pendingSeekSeconds = null;
      if (autoplay) {
        this.playElement(video);
        this.startRaf();
      }
    }
  }

  private clearSource(): void {
    const video = this.video;
    this.stopRaf();
    this.boundClipId = null;
    this.metaReady = false;
    this.videoWidth = 0;
    this.videoHeight = 0;
    this.pendingSeekSeconds = null;
    this.pendingAutoplay = false;
    if (video !== null) {
      video.removeAttribute('src');
      video.load();
    }
  }

  private readonly handleLoadedMetadata = (): void => {
    const video = this.video;
    if (video === null) return;
    this.metaReady = true;
    this.videoWidth = video.videoWidth || 0;
    this.videoHeight = video.videoHeight || 0;

    if (this.pendingSeekSeconds !== null) {
      const target = this.pendingSeekSeconds;
      this.pendingSeekSeconds = null;
      try {
        video.currentTime = target;
      } catch {
        // 个别 fake/边界 readyState 赋值抛错；FSM 状态仍是唯一真相。
      }
    }
    if (this.pendingAutoplay && this.state.phase === 'playing') {
      this.playElement(video);
      this.startRaf();
    }
    this.pendingAutoplay = false;
    this.publishSnapshot();
  };

  private readonly handleEnded = (): void => {
    // 媒体自然结束与到点 tick 同态：M1.5 §C.5 播放中自动接续下一段，
    // 末片段才 idle@total（非播放态残余 ended 由 FSM 停在本片段终点）。
    this.dispatch({ type: 'clipEnded' });
  };

  private readonly handleError = (): void => {
    const clip = this.currentClip();
    this.metaReady = false;
    if (this.state.phase === 'playing') {
      // 连播遇到 failed 片段（error 事件）：停止，同播放不可用口径（M15 §C.5）。
      this.dispatch({ type: 'pause' });
    }
    if (clip !== undefined) this.onVideoError?.(clip);
    this.publishSnapshot();
  };

  private playElement(video: PlaybackVideoElement): void {
    try {
      Promise.resolve(video.play()).catch(() => {
        // 自动播放策略拒绝等：把 FSM 回退到暂停，避免状态谎称 playing。
        this.dispatch({ type: 'pause' });
      });
    } catch {
      this.dispatch({ type: 'pause' });
    }
  }

  // ── rAF 合帧 ──────────────────────────────────────────────────────────────

  private startRaf(): void {
    if (this.rafHandle !== null) return;
    const step: FrameRequestCallback = () => {
      this.rafHandle = null;
      const video = this.video;
      if (video === null || this.state.phase !== 'playing') return;
      const doc = this.getDocument();
      const clip = doc.clips.find((item) => item.id === this.state.clipId);
      if (clip === undefined) {
        this.dispatch({ type: 'documentChanged' });
        return;
      }
      // F-1 反向采样：source 秒域（浮点）→ 整数毫秒 localMs（裁决 1 的整数
      // 毫秒模型）；边界取整在适配层，钳制与 1ms 容差仍全部由 FSM 负责。
      const rawLocalMs = Math.round(
        sourceSecondsToLocalMs(clip.trim.sourceStartMs, video.currentTime),
      );
      this.dispatch({ type: 'tick', localMs: rawLocalMs });
      if (this.state.phase === 'playing') {
        this.rafHandle = this.raf.request(step);
      }
    };
    this.rafHandle = this.raf.request(step);
  }

  private stopRaf(): void {
    if (this.rafHandle === null) return;
    this.raf.cancel(this.rafHandle);
    this.rafHandle = null;
  }

  // ── 快照与销毁 ────────────────────────────────────────────────────────────

  private currentClip(): Clip | undefined {
    return this.findClip(this.getDocument(), this.state.clipId);
  }

  private findClip(doc: Project, clipId: ClipId | null): Clip | undefined {
    if (clipId === null) return undefined;
    return doc.clips.find((clip) => clip.id === clipId);
  }

  private buildSnapshot(): PlaybackSnapshot {
    const doc = this.getDocument();
    const clip = this.findClip(doc, this.state.clipId);
    return {
      state: this.state,
      globalMs: selectPlaybackGlobalMs(doc, this.state),
      totalMs: totalMs(doc),
      playState: derivePlayState(this.state, doc),
      sourceReady: this.metaReady,
      videoWidth: this.videoWidth,
      videoHeight: this.videoHeight,
      unavailable: clip !== undefined && this.resolveSource(clip) === null,
    };
  }

  private publishSnapshot(): void {
    const next = this.buildSnapshot();
    const prev = this.snapshot;
    const unchanged =
      prev.state === next.state &&
      prev.globalMs === next.globalMs &&
      prev.totalMs === next.totalMs &&
      prev.playState === next.playState &&
      prev.sourceReady === next.sourceReady &&
      prev.videoWidth === next.videoWidth &&
      prev.videoHeight === next.videoHeight &&
      prev.unavailable === next.unavailable;
    if (!unchanged) {
      this.snapshot = Object.freeze(next);
    }
    const video = this.video;
    if (video !== null) {
      video.setAttribute('data-play-state', this.snapshot.playState);
      // PLY-04 建议属性：当前加载片段身份（只读投影，不承载业务行为）。
      const activeClipId = this.snapshot.state.clipId;
      if (activeClipId === null) {
        video.removeAttribute('data-active-clip-id');
      } else {
        video.setAttribute('data-active-clip-id', activeClipId);
      }
    }
    if (!unchanged) {
      for (const listener of this.listeners) listener();
    }
  }

  private teardownVideo(): void {
    this.stopRaf();
    const video = this.video;
    if (video !== null) {
      // 卸载/StrictMode 重挂前停声停画，杜绝僵尸播放（FR-09-6/R-1）。
      video.pause();
      video.removeEventListener('loadedmetadata', this.handleLoadedMetadata);
      video.removeEventListener('ended', this.handleEnded);
      video.removeEventListener('error', this.handleError);
      video.remove();
    }
    this.video = null;
    this.host = null;
    this.boundClipId = null;
    this.metaReady = false;
    this.videoWidth = 0;
    this.videoHeight = 0;
    this.pendingSeekSeconds = null;
    this.pendingAutoplay = false;
  }
}
