/**
 * TimelineAudioDriver —— 预览混音驱动（M1.5-A2 终裁；PRD §B4.5/§C.5）。
 *
 * 职责：在整片连播的连续时间轴时钟上调度两类 WebAudio 源——
 * 1. 配乐块：{@link planMusicBlockEvents} 循环展开音符，经 @hrvs/audio 的
 *    scheduleNote 建 osc/ADSR；每块一个 Gain（toMasterGain=v/100×0.12）；
 * 2. 分离音频块：同源 Blob 经隐藏 `<audio>` 元素 + MediaElementAudioSourceNode
 *    （每 mediaId 缓存一个元素/source——同一元素只能 createMediaElementSource 一次），
 *    按块 start/duration/源偏移播放，Gain=volume/100 与 muted；
 * 3. 所有 WebAudio 源 → 各自 Gain → DynamicsCompressor（MASTER_BUS_SPEC，
 *    与 C2 离线导出共用常量）→ destination。
 *
 * 原音不走本驱动：继续走唯一预览 `<video>` 原生通道（clipVolume/clipMuted），
 * 分离后 clipMuted=true 保证同 mediaId 不双响。
 *
 * 调度模型：订阅 PlaybackController 快照拿播放态/全局 ms 时钟锚点，
 * interval（默认 120ms）+ 前瞻窗（0.6s）增量调度；不逐帧重建。seek/暂停/
 * 停止/跨段由快照变化与时钟跳跃检测触发重算。AudioContext 懒创建于首次
 * 播放手势的同步调用栈（controller 订阅回调在 click→dispatch 栈内）。
 *
 * 降级：工厂返 null/抛错/缺 MediaElement 能力 → onUnavailable 一次（会话级
 * Toast「当前浏览器无法播放合成音乐/分离音频」），原音播放与编辑不受影响
 * （ADR-0007 §3.4）。
 *
 * 框架无关（不 import React）；React 生命周期绑定见 useTimelineAudioDriver。
 */
import {
  MASTER_COMPRESSOR_SPEC,
  planMusicBlockEvents,
  scheduleNote,
  toMasterGain,
  type AudioGraphContext,
  type AudioNodeLike,
  type GainNodeLike,
  type ScheduledNoteHandle,
} from '@hrvs/audio';
import { BrowserAudioContextFactory } from '@hrvs/audio';
import type { KernelInstance, MediaId } from '@hrvs/core';

import type { PlaybackSnapshot } from './PlaybackController';

/** 降级 Toast 冻结文案（PRD §B4.5；区别于配乐面板试听的仅合成音乐文案）。 */
export const TIMELINE_AUDIO_UNAVAILABLE_TOAST =
  '当前浏览器无法播放合成音乐/分离音频';

/** seek 跳跃判定：预测全局 ms 与快照差超过该值即重算调度（正常 tick 差 <200ms）。 */
const SEEK_JUMP_MS = 400;
/** 默认调度轮询间隔（ms）。 */
const DEFAULT_INTERVAL_MS = 120;
/** 默认前瞻窗（秒）：每次 tick 调度未来 0.6s 内的音符。 */
const DEFAULT_LOOKAHEAD_SECONDS = 0.6;

/** 隐藏 audio 元素最小结构面（真实 HTMLAudioElement 满足；测试注入 fake）。 */
export interface TimelineAudioElementLike {
  src: string;
  currentTime: number;
  readonly paused: boolean;
  muted: boolean;
  volume: number;
  play(): Promise<void> | void;
  pause(): void;
}

interface MediaElementSourceLike {
  connect(destination: AudioNodeLike): AudioNodeLike;
  disconnect(): void;
}

interface AudioParamLike {
  value: number;
}

interface DynamicsCompressorLike extends AudioNodeLike {
  readonly threshold: AudioParamLike;
  readonly knee: AudioParamLike;
  readonly ratio: AudioParamLike;
  readonly attack: AudioParamLike;
  readonly release: AudioParamLike;
}

/** 驱动所需的宽化 AudioContext（音频包 seam + 媒体元素源 + 压缩器）。 */
export interface TimelineAudioGraphContext extends AudioGraphContext {
  readonly state?: string;
  createMediaElementSource(
    element: TimelineAudioElementLike,
  ): MediaElementSourceLike;
  createDynamicsCompressor(): DynamicsCompressorLike;
}

export interface TimelineAudioGraphFactory {
  create(): TimelineAudioGraphContext | null;
}

/** 默认工厂：复用 @hrvs/audio 的 BrowserAudioContextFactory seam 后结构化宽化。 */
export class BrowserTimelineAudioFactory implements TimelineAudioGraphFactory {
  private readonly inner = new BrowserAudioContextFactory();
  create(): TimelineAudioGraphContext | null {
    return this.inner.create() as TimelineAudioGraphContext | null;
  }
}

export interface TimelineAudioControllerLike {
  subscribe(listener: () => void): () => void;
  getSnapshot(): PlaybackSnapshot;
}

export interface TimelineAudioDebugState {
  readonly degraded: boolean;
  readonly contextState: string | null;
  readonly activeMusicBlockIds: readonly string[];
  readonly activeAudioBlockIds: readonly string[];
  readonly scheduledNoteCount: number;
  readonly mediaElementCount: number;
}

export interface TimelineAudioDriverOptions {
  readonly kernel: KernelInstance;
  readonly controller: TimelineAudioControllerLike;
  /** mediaId → 当前可播放 ObjectURL（组合根接 urlRegistry.getUrl）。 */
  readonly resolveMediaUrl: (mediaId: MediaId) => string | null;
  readonly audioFactory?: TimelineAudioGraphFactory | undefined;
  readonly audioElementFactory?: (() => TimelineAudioElementLike) | undefined;
  readonly intervalMs?: number | undefined;
  readonly lookaheadSeconds?: number | undefined;
  /** AudioContext 创建/resume 失败：组合根接一次会话级 Toast。 */
  readonly onUnavailable?: (() => void) | undefined;
}

interface MediaNode {
  readonly el: TimelineAudioElementLike;
  readonly source: MediaElementSourceLike;
  readonly gain: GainNodeLike;
  /** 当前占用该 media 元素的音频块 id（同一 mediaId 同时只驱动一个块）。 */
  driverBlockId: string | null;
}

interface ClockAnchor {
  readonly globalMs: number;
  readonly ctxTime: number;
}

export class TimelineAudioDriver {
  private readonly kernel: KernelInstance;
  private readonly controller: TimelineAudioControllerLike;
  private readonly resolveMediaUrl: (mediaId: MediaId) => string | null;
  private readonly audioFactory: TimelineAudioGraphFactory;
  private readonly audioElementFactory: () => TimelineAudioElementLike;
  private readonly intervalMs: number;
  private readonly lookaheadMs: number;
  private readonly onUnavailable: (() => void) | undefined;

  private ctx: TimelineAudioGraphContext | null = null;
  private compressor: DynamicsCompressorLike | null = null;
  private degraded = false;
  private disposed = false;
  private started = false;

  private unsubscribe: (() => void) | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  private readonly handlePageHide = (): void => this.silence();
  private readonly handleVisibility = (): void => {
    if (typeof document === 'undefined') return;
    if (document.visibilityState === 'hidden') this.silence();
    else this.scheduleTick();
  };

  private wasPlaying = false;
  private anchor: ClockAnchor | null = null;

  /** 已调度音符去重键（`blockId:startMs`）。 */
  private readonly scheduledKeys = new Set<string>();
  /** 在响音符句柄（暂停/seek/停止时立即拆除）。 */
  private readonly activeNotes = new Set<ScheduledNoteHandle>();
  /** 每配乐块一个 Gain（块音量/静音即时生效，跨 tick 复用）。 */
  private readonly musicGains = new Map<string, GainNodeLike>();
  /** 每 mediaId 一个隐藏元素 + source + gain。 */
  private readonly mediaNodes = new Map<MediaId, MediaNode>();

  private debugActiveMusic: readonly string[] = [];
  private debugActiveAudio: readonly string[] = [];

  constructor(options: TimelineAudioDriverOptions) {
    this.kernel = options.kernel;
    this.controller = options.controller;
    this.resolveMediaUrl = options.resolveMediaUrl;
    this.audioFactory =
      options.audioFactory ?? new BrowserTimelineAudioFactory();
    this.audioElementFactory =
      options.audioElementFactory ??
      (() =>
        document.createElement('audio') as unknown as TimelineAudioElementLike);
    this.intervalMs = options.intervalMs ?? DEFAULT_INTERVAL_MS;
    this.lookaheadMs =
      (options.lookaheadSeconds ?? DEFAULT_LOOKAHEAD_SECONDS) * 1000;
    this.onUnavailable = options.onUnavailable;
  }

  /** 挂载订阅/定时器/页面生命周期，并登记 debug 面（仅已存在的 __hrvsDebug）。 */
  start(): this {
    if (this.started) return this;
    this.started = true;
    this.unsubscribe = this.controller.subscribe(this.handleControllerSnapshot);
    this.timer = setInterval(() => this.scheduleTick(), this.intervalMs);
    if (typeof window !== 'undefined') {
      window.addEventListener('pagehide', this.handlePageHide);
      document.addEventListener('visibilitychange', this.handleVisibility);
      this.registerDebugSurface();
    }
    return this;
  }

  /** 卸载：停定时器/订阅、拆全部节点、关 AudioContext（幂等）。 */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    if (this.unsubscribe !== null) {
      this.unsubscribe();
      this.unsubscribe = null;
    }
    if (this.timer !== null) {
      clearInterval(this.timer);
      this.timer = null;
    }
    if (typeof window !== 'undefined') {
      window.removeEventListener('pagehide', this.handlePageHide);
      document.removeEventListener('visibilitychange', this.handleVisibility);
    }
    this.teardownAllSources();
    for (const gain of this.musicGains.values()) {
      try {
        gain.disconnect();
      } catch {
        // 已断开忽略。
      }
    }
    this.musicGains.clear();
    if (this.ctx !== null) {
      void this.ctx.close().catch(() => {
        // 关闭失败无需处置。
      });
      this.ctx = null;
      this.compressor = null;
    }
  }

  /** debug 面状态（window.__hrvsDebug.timelineAudio；仅 dev/testhooks 挂窗）。 */
  getStatus(): TimelineAudioDebugState {
    return {
      degraded: this.degraded,
      contextState: this.ctx?.state ?? null,
      activeMusicBlockIds: this.debugActiveMusic,
      activeAudioBlockIds: this.debugActiveAudio,
      scheduledNoteCount: this.scheduledKeys.size,
      mediaElementCount: this.mediaNodes.size,
    };
  }

  /**
   * 调度一轮（interval 周期调用；测试可直接手动调）。
   * 非播放态/已销毁 no-op；播放中懒建 ctx、重锚时钟并增量调度窗口内事件。
   */
  scheduleTick(): void {
    if (this.disposed) return;
    const snapshot = this.controller.getSnapshot();
    if (snapshot.state.phase !== 'playing') return;

    if (this.ctx === null && !this.degraded) this.ensureContext();
    const ctx = this.ctx;
    const compressor = this.compressor;
    if (ctx === null || compressor === null) return;

    // 每个 tick 以控制器全局 ms 为权威重锚（校正 AudioContext 时钟漂移）。
    this.anchor = {
      globalMs: snapshot.globalMs,
      ctxTime: ctx.currentTime,
    };
    const nowGlobal = snapshot.globalMs;
    const horizonGlobal = nowGlobal + this.lookaheadMs;

    this.scheduleMusic(ctx, compressor, nowGlobal, horizonGlobal);
    this.scheduleAudioBlocks(ctx, compressor, nowGlobal);
  }

  // ── 快照响应：播放沿/暂停沿/seek 跳跃 ────────────────────────────────────

  private readonly handleControllerSnapshot = (): void => {
    if (this.disposed) return;
    const snapshot = this.controller.getSnapshot();
    const playing = snapshot.state.phase === 'playing';

    if (playing && !this.wasPlaying) {
      // 播放沿：本回调在播放按钮 click → controller.toggle → dispatch 的同步
      // 调用栈内执行，AudioContext 创建/resume 满足自动播放手势策略。
      this.ensureContext();
      if (this.ctx !== null) {
        const resumeResult = this.ctx.resume();
        void Promise.resolve(resumeResult).catch(() =>
          this.notifyUnavailable(),
        );
      }
      this.anchor = null;
      this.scheduleTick();
    } else if (!playing && this.wasPlaying) {
      // 暂停/到片末停止：立即静音拆节点（保留 ctx 复用）。
      this.silence();
    } else if (playing && this.anchor !== null && this.ctx !== null) {
      // 播放中 seek（含跨段 seek）：预测时钟与快照全局 ms 跳跃 → 重算。
      const predictedGlobal =
        this.anchor.globalMs +
        (this.ctx.currentTime - this.anchor.ctxTime) * 1000;
      if (Math.abs(snapshot.globalMs - predictedGlobal) > SEEK_JUMP_MS) {
        this.resetSchedule();
        this.scheduleTick();
      }
    }
    this.wasPlaying = playing;
  };

  // ── AudioContext/总线 ────────────────────────────────────────────────────

  private ensureContext(): void {
    if (this.ctx !== null || this.degraded) return;
    let ctx: TimelineAudioGraphContext | null;
    try {
      ctx = this.audioFactory.create();
    } catch {
      ctx = null;
    }
    if (
      ctx === null ||
      typeof ctx.createDynamicsCompressor !== 'function' ||
      typeof ctx.createMediaElementSource !== 'function'
    ) {
      this.notifyUnavailable();
      return;
    }
    this.ctx = ctx;
    const compressor = ctx.createDynamicsCompressor();
    const spec = MASTER_COMPRESSOR_SPEC;
    compressor.threshold.value = spec.threshold;
    compressor.knee.value = spec.knee;
    compressor.ratio.value = spec.ratio;
    compressor.attack.value = spec.attack;
    compressor.release.value = spec.release;
    compressor.connect(ctx.destination);
    this.compressor = compressor;
  }

  private notifyUnavailable(): void {
    if (this.degraded) return;
    this.degraded = true;
    this.onUnavailable?.();
  }

  /** 暂停/PageHide/切后台：停在响音符与分离元素，清空去重键（下一播放沿重建）。 */
  private silence(): void {
    this.teardownAllSources();
    for (const node of this.mediaNodes.values()) {
      node.driverBlockId = null;
      try {
        node.el.pause();
      } catch {
        // 元素已释放忽略。
      }
    }
  }

  /** seek 重算：拆在响源 + 清锚点/去重键（音乐块 Gain 保留复用）。 */
  private resetSchedule(): void {
    this.teardownAllSources();
    this.anchor = null;
  }

  private teardownAllSources(): void {
    for (const handle of this.activeNotes) {
      try {
        handle.oscillator.onended = null;
      } catch {
        // fake/真实节点均允许赋值；忽略异常。
      }
      try {
        handle.oscillator.stop();
      } catch {
        // 已自然结束的 osc 再 stop 抛 InvalidStateError——忽略。
      }
      try {
        handle.gain.disconnect();
      } catch {
        // 已断开忽略。
      }
    }
    this.activeNotes.clear();
    this.scheduledKeys.clear();
  }

  // ── 配乐块调度 ──────────────────────────────────────────────────────────

  private scheduleMusic(
    ctx: TimelineAudioGraphContext,
    compressor: DynamicsCompressorLike,
    nowGlobal: number,
    horizonGlobal: number,
  ): void {
    const doc = this.kernel.getDocument();
    const activeIds: string[] = [];
    const liveGainIds = new Set<string>();

    for (const block of doc.musicBlocks) {
      const blockEnd = block.startMs + block.durationMs;
      if (blockEnd <= nowGlobal || block.startMs >= horizonGlobal) continue;
      activeIds.push(block.id);
      liveGainIds.add(block.id);

      let blockGain = this.musicGains.get(block.id);
      if (blockGain === undefined) {
        blockGain = ctx.createGain();
        blockGain.connect(compressor);
        this.musicGains.set(block.id, blockGain);
      }
      // 块音量实时生效：volume=0（块喇叭静音口径）即静音。
      blockGain.gain.value = toMasterGain(block.volume);

      const events = planMusicBlockEvents(block, nowGlobal, horizonGlobal);
      for (const event of events) {
        const key = `${event.blockId}:${event.startMs.toFixed(3)}`;
        if (this.scheduledKeys.has(key)) continue;
        const startSeconds = this.ctxTimeForGlobal(event.startMs);
        const stopSeconds = this.ctxTimeForGlobal(event.endMs);
        if (stopSeconds <= ctx.currentTime + 0.005) continue;

        const safeStart = Math.max(startSeconds, ctx.currentTime + 0.001);
        const handle = scheduleNote(ctx, blockGain, {
          freq: event.freq,
          waveform: event.waveform,
          startSeconds: safeStart,
          stopSeconds: Math.max(stopSeconds, safeStart + 0.03),
          attackSeconds: safeStart + 0.025,
          releaseSeconds: Math.max(stopSeconds - 0.01, safeStart + 0.031),
        });
        this.scheduledKeys.add(key);
        this.activeNotes.add(handle);
        handle.oscillator.onended = () => {
          this.activeNotes.delete(handle);
          this.scheduledKeys.delete(key);
          try {
            handle.gain.disconnect();
          } catch {
            // 忽略。
          }
        };
      }
    }

    // 块被删除/undo：拆除其 Gain。
    for (const [id, gain] of this.musicGains) {
      if (!liveGainIds.has(id)) {
        try {
          gain.disconnect();
        } catch {
          // 忽略。
        }
        this.musicGains.delete(id);
      }
    }
    this.debugActiveMusic = activeIds;
  }

  // ── 分离音频块调度（隐藏 audio + MediaElementSource）────────────────────

  private ensureMediaNode(
    ctx: TimelineAudioGraphContext,
    compressor: DynamicsCompressorLike,
    mediaId: MediaId,
  ): MediaNode | null {
    const existing = this.mediaNodes.get(mediaId);
    if (existing !== undefined) return existing;
    let el: TimelineAudioElementLike;
    try {
      el = this.audioElementFactory();
    } catch {
      this.notifyUnavailable();
      return null;
    }
    let source: MediaElementSourceLike;
    try {
      source = ctx.createMediaElementSource(el);
    } catch {
      // 同一元素重复建源/环境不支持：降级（不影响其他块与原音）。
      this.notifyUnavailable();
      return null;
    }
    const gain = ctx.createGain();
    source.connect(gain);
    gain.connect(compressor);
    const node: MediaNode = { el, source, gain, driverBlockId: null };
    this.mediaNodes.set(mediaId, node);
    return node;
  }

  private scheduleAudioBlocks(
    ctx: TimelineAudioGraphContext,
    compressor: DynamicsCompressorLike,
    nowGlobal: number,
  ): void {
    const doc = this.kernel.getDocument();
    const activeBlockIds: string[] = [];
    const activeMediaIds = new Set<MediaId>();

    for (const block of doc.audioBlocks) {
      const blockEnd = block.startMs + block.durationMs;
      if (block.startMs > nowGlobal || blockEnd <= nowGlobal) continue;
      activeBlockIds.push(block.id);
      activeMediaIds.add(block.mediaId);

      const node = this.ensureMediaNode(ctx, compressor, block.mediaId);
      if (node === null) continue;
      // 分离块 Gain：volume/100 线性；muted 清零（PRD §B4.5）。
      node.gain.gain.value = block.muted ? 0 : (block.volume / 100) * 1;

      if (node.driverBlockId !== block.id) {
        node.driverBlockId = block.id;
        const url = this.resolveMediaUrl(block.mediaId);
        if (url !== null && node.el.src !== url) {
          node.el.src = url;
        }
        // 源文件偏移 = 块 sourceStart + 播放头在块内的位移。
        const offsetSeconds = Math.max(
          0,
          (block.sourceStartMs + (nowGlobal - block.startMs)) / 1000,
        );
        try {
          node.el.currentTime = offsetSeconds;
        } catch {
          // metadata 未就绪时赋值可能抛；下一 tick 重试。
        }
        try {
          const playResult = node.el.play();
          if (
            playResult !== undefined &&
            typeof playResult.catch === 'function'
          ) {
            playResult.catch(() => {
              // 自动播放策略/源未就绪：下一 tick 随状态重试，不升级为全局降级。
            });
          }
        } catch {
          // play 抛错忽略，下轮重试。
        }
      }
    }

    // 没有命中块的 media 元素暂停并释放驱动占用（元素/source 缓存保留）。
    for (const [mediaId, node] of this.mediaNodes) {
      if (!activeMediaIds.has(mediaId)) {
        node.driverBlockId = null;
        try {
          node.el.pause();
        } catch {
          // 忽略。
        }
      }
    }
    this.debugActiveAudio = activeBlockIds;
  }

  // ── 时钟/debug ──────────────────────────────────────────────────────────

  private ctxTimeForGlobal(globalMs: number): number {
    // scheduleTick 调用前必定重锚（anchor/ctx 非空）；防御性回退当前 ctxTime。
    if (this.anchor === null || this.ctx === null) {
      return this.ctx?.currentTime ?? 0;
    }
    return this.anchor.ctxTime + (globalMs - this.anchor.globalMs) / 1000;
  }

  private registerDebugSurface(): void {
    const globalRef = globalThis as unknown as {
      window?: { __hrvsDebug?: Record<string, unknown> };
    };
    const surface = globalRef.window?.__hrvsDebug;
    if (surface !== undefined && typeof surface === 'object') {
      // 仅挂到既有表面（dev/VITE_TEST_HOOKS）；生产构建无 __hrvsDebug，不新建。
      surface.timelineAudio = (): TimelineAudioDebugState => this.getStatus();
    }
  }
}
