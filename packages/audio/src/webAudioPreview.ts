/**
 * WebAudioPreview —— AudioPreviewPort 的 P1 合成试听实现（契约 §9.6；FR-10-3）。
 *
 * 行为（对照 clean 原型 playMusic() L1093 / stopMusic() L1092）：
 * - play 必须在用户手势调用栈内同步创建节点并调用 resume（自动播放策略，R-5）；
 * - 按 constants 冻结行的 BPM/waveform 与 synthesis 计划调度 16 个 Oscillator，
 *   每个 Oscillator 经独立 gain 包络（0 → 0.7@+25ms linear → 0.001@beat−10ms exponential）
 *   接 master（volume/100*0.12）；
 * - 第 16 个 Oscillator 自然结束的 onended 自动复位 idle（原型 osc[15].onended → stopMusic）；
 * - AudioContext 懒创建后跨曲目/停止复用（ADR-0007 §3.4；原型 audioCtx=audioCtx||new），
 *   stop/切换/离开只拆节点图（stop+disconnect），不 close；仅 resume 被拒时关闭丢弃并重建
 *   （ADR-0006 故障矩阵：失败路径不遗留未关闭 AudioContext）；
 * - 环境无 AudioContext（factory 返 null/抛错）或 resume 被拒 → onUnavailable 回调，
 *   由 bootstrap 接 Toast「当前浏览器无法播放合成音乐」，不产生未捕获异常。
 *
 * 不做：真实曲库/混音/多轨/降噪/下载（ADR-0011 §3.6；裁决 4）。
 */
import { DEFAULT_VOLUME, type MusicId } from '@hrvs/constants';
import type { AudioPreviewPort, AudioPreviewState } from '@hrvs/core';
import type {
  AudioGraphContext,
  AudioGraphFactory,
  GainNodeLike,
  OscillatorNodeLike,
} from './audioGraph';
import { BrowserAudioContextFactory } from './browserAudioContextFactory';
import {
  NOTE_ATTACK_PEAK,
  NOTE_RELEASE_LEVEL,
  PREVIEW_BEATS,
  buildPlaybackPlan,
  clampVolume,
  toMasterGain,
} from './synthesis';

export interface WebAudioPreviewOptions {
  /** 测试注入 seam（TSR-6）；缺省走浏览器全局 AudioContext 收口工厂。 */
  readonly factory?: AudioGraphFactory;
  /** 初始音量 0–100，默认 {@link DEFAULT_VOLUME}=35（FR-10-5）。 */
  readonly volume?: number;
  /** 无 Web Audio / resume 被拒时回调（bootstrap 接 Toast）。 */
  readonly onUnavailable?: () => void;
}

interface ActiveSession {
  readonly ctx: AudioGraphContext;
  readonly master: GainNodeLike;
  readonly oscillators: readonly OscillatorNodeLike[];
}

export class WebAudioPreview implements AudioPreviewPort {
  private readonly factory: AudioGraphFactory;
  private readonly onUnavailable: (() => void) | undefined;
  private volume: number;
  /** 懒创建并跨曲目/停止复用的 context（ADR-0007 §3.4）；仅 resume 失败时关闭置空。 */
  private ctx: AudioGraphContext | null = null;
  /** 当前播放的一次性节点图；stop/自然结束/切换即拆除，context 本身保留。 */
  private session: ActiveSession | null = null;
  private state: AudioPreviewState = { phase: 'idle' };
  private readonly listeners = new Set<(state: AudioPreviewState) => void>();

  constructor(options: WebAudioPreviewOptions = {}) {
    this.factory = options.factory ?? new BrowserAudioContextFactory();
    this.onUnavailable = options.onUnavailable;
    this.volume = clampVolume(options.volume ?? DEFAULT_VOLUME);
  }

  async play(
    trackId: MusicId,
    opts: { readonly volume: number },
  ): Promise<void> {
    this.volume = clampVolume(opts.volume);
    // 先出纯计划：未知 id 在此抛编程错误，不触碰既有会话。
    const plan = buildPlaybackPlan(trackId);
    // 同曲重播/他曲切换：先同步释放旧节点图（含 onended 摘除），但保留复用 context
    // （ADR-0007 §3.4：切换曲目复用同一 AudioContext；原型 audioCtx=audioCtx||new）。
    this.teardownSession(false);

    // AudioContext 懒创建于用户手势调用栈内（ADR-0007 §3.4；TSR-6 唯一经 factory seam）。
    let ctx = this.ctx;
    if (!ctx) {
      try {
        ctx = this.factory.create();
      } catch {
        ctx = null;
      }
      if (!ctx) {
        // 环境无 Web Audio / 工厂抛错：onUnavailable 接 Toast。play 正常 resolve，无未捕获异常。
        this.onUnavailable?.();
        return;
      }
      this.ctx = ctx;
    }

    // resume 必须在首个 await 之前同步发起（自动播放策略 R-5；TSR-6 断言手势调用栈）；
    // 不阻塞后续同步调度，拒绝走末尾 catch 降级。
    const resumePromise = ctx.resume();

    const origin = ctx.currentTime;
    const master = ctx.createGain();
    master.gain.value = toMasterGain(this.volume);
    master.connect(ctx.destination);

    const oscillators: OscillatorNodeLike[] = [];
    for (const note of plan.notes) {
      const start = origin + note.startSeconds;
      const noteGain = ctx.createGain();
      noteGain.gain.setValueAtTime(0, start);
      noteGain.gain.linearRampToValueAtTime(
        NOTE_ATTACK_PEAK,
        origin + note.attackSeconds,
      );
      noteGain.gain.exponentialRampToValueAtTime(
        NOTE_RELEASE_LEVEL,
        origin + note.releaseSeconds,
      );

      const oscillator = ctx.createOscillator();
      oscillator.type = plan.waveform;
      oscillator.frequency.setValueAtTime(note.freq, start);
      oscillator.connect(noteGain);
      noteGain.connect(master);
      oscillator.start(start);
      oscillator.stop(origin + note.stopSeconds);
      oscillators.push(oscillator);
    }

    const session: ActiveSession = { ctx, master, oscillators };
    this.session = session;
    const last = oscillators[PREVIEW_BEATS - 1];
    if (last) {
      // 自然 16 拍结束 → 自停复位（原型 osc[15].onended → stopMusic）。
      last.onended = () => {
        if (this.session !== session) {
          return; // 已被 stop/切换摘除（手动 stop 前会清空 onended，双保险）。
        }
        // 仅拆本次节点图并回 idle；context 保留供下一首复用（与原型一致，不 close）。
        this.session = null;
        this.silentlyDisconnect(session);
        this.setState({ phase: 'idle' });
      };
    }

    this.setState({ phase: 'playing', trackId: plan.trackId });

    // resume 拒绝 = 自动播放策略拦截/环境异常（TC-AUD-005；ADR-0006 §2.4）：
    // 拆除节点图、关闭并丢弃 context（失败路径不遗留未关闭 AudioContext），回调 Toast。
    resumePromise.catch(() => {
      if (this.session === session) {
        this.teardownSession(true);
        this.discardContext(ctx);
        this.onUnavailable?.();
      }
    });
  }

  stop(): void {
    // 切 Tab/切工程/离开编辑器/pagehide 的等价清理（TC-AUD-006）：立即停节点图并发 idle；
    // context 保留复用，页面卸载由浏览器回收（同原型 stopMusic，不 close）。
    this.teardownSession(true);
  }

  setVolume(volume: number): void {
    this.volume = clampVolume(volume);
    if (this.session) {
      // 拖动实时改变合成试听增益（FR-10-5）。
      this.session.master.gain.setValueAtTime(
        toMasterGain(this.volume),
        this.session.ctx.currentTime,
      );
    }
  }

  onState(cb: (state: AudioPreviewState) => void): () => void {
    this.listeners.add(cb);
    return () => {
      this.listeners.delete(cb);
    };
  }

  /**
   * 拆除当前播放节点图：摘除 onended、立即 stop 全部振荡器、断开 master。
   * @param emitIdle playing→idle 时是否发状态；他曲切换传 false（随后即发新 playing，避免 idle 抖动）。
   */
  private teardownSession(emitIdle: boolean): void {
    const session = this.session;
    if (!session) {
      return;
    }
    this.session = null;
    for (const oscillator of session.oscillators) {
      oscillator.onended = null; // 摘除自停回调，避免手动 stop 触发的 ended 事件回流。
      try {
        oscillator.stop(); // 无参 = 立即停止（原型 stopMusic 的 o.stop()）。
      } catch {
        // 已自然结束的节点再 stop 抛 InvalidStateError —— 忽略。
      }
      try {
        oscillator.disconnect();
      } catch {
        // 节点已断开时忽略。
      }
    }
    this.silentlyDisconnect(session);
    if (emitIdle && this.state.phase === 'playing') {
      this.setState({ phase: 'idle' });
    }
  }

  /** resume 失败后关闭并丢弃 context；下一次 play 经 factory 重建（ADR-0006 故障矩阵）。 */
  private discardContext(ctx: AudioGraphContext): void {
    if (this.ctx === ctx) {
      this.ctx = null;
    }
    void ctx.close().catch(() => {
      // 关闭失败无需再处置：降级 Toast 已由 onUnavailable 通道交给调用方。
    });
  }

  private silentlyDisconnect(session: ActiveSession): void {
    try {
      session.master.disconnect();
    } catch {
      // 已断开时忽略。
    }
  }

  private setState(next: AudioPreviewState): void {
    this.state = next;
    for (const cb of this.listeners) {
      cb(next);
    }
  }
}
