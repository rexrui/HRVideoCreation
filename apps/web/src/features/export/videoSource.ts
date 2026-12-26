/**
 * 导出源视频池：双 `<video>` 乒乓 + 逐帧确定性 seek（ADR-0012 §3.3/§5.1；
 * 任务 C1-1、R1）。
 *
 * 为什么不复用 PlaybackController：实时单 video 绑定/rAF 循环/FSM 与离线
 * 逐帧 seek 队列是两条生命周期（ADR-0012 §5.1）。本池只有「绑定 URL →
 * seek 到源毫秒 → 稳定两帧」三个动作：
 * - 两个槽位乒乓：切片段前可把下一素材 {@link PingPongSourcePool.prime}
 *   预绑到非活动槽，切换时 await 已在进行的 loadeddata，跨片段硬切无转场；
 * - 同一 clip 内连续帧复用活动槽顺序 seek（R1 要求顺序 seek 在 fixture
 *   上 90/90 正确；若实测长 GOP 不达标，停下报 PM 触发 demuxer 备选）；
 * - 每次 seek：`seeked` 后再等两个 rAF 稳画，8s 超时 → ExportError
 *   seek-timeout（含 globalMs/clip name）；abort → cancelled（1s 内进入）。
 *
 * URL 全部来自外部注入的 mediaId→ObjectURL 解析（C3 接 media registry
 * retain/release 租约），本模块不创建/收口任何 URL（红线 #5）。
 */
import { ExportError } from './exportError';

/** 本池使用的 HTMLVideoElement 最小结构面（单测传 fake，无需真实解码器）。 */
export interface ExportVideoElement {
  src: string;
  currentTime: number;
  readonly readyState: number;
  readonly videoWidth: number;
  readonly videoHeight: number;
  seeking: boolean;
  muted: boolean;
  playsInline: boolean;
  preload: string;
  crossOrigin: string | null;
  load(): void;
  pause(): void;
  removeAttribute(qualifiedName: string): void;
  addEventListener(
    type: string,
    listener: EventListenerOrEventListenerObject,
    options?: AddEventListenerOptions | boolean,
  ): void;
  removeEventListener(
    type: string,
    listener: EventListenerOrEventListenerObject,
    options?: EventListenerOptions | boolean,
  ): void;
}

export interface SeekClock {
  raf(callback: (timeMs: number) => void): unknown;
  cancelRaf(handle: unknown): void;
  setTimeout(callback: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

/** 生产时钟：rAF 不可用（极端测试环境）退化为 16ms 定时器。 */
export const defaultSeekClock: SeekClock = {
  raf(callback) {
    const g = globalThis as unknown as {
      requestAnimationFrame?: (cb: (t: number) => void) => number;
      performance?: { now(): number };
    };
    if (typeof g.requestAnimationFrame === 'function') {
      return g.requestAnimationFrame((t) => callback(t));
    }
    return setTimeout(() => callback(g.performance?.now() ?? 0), 16);
  },
  cancelRaf(handle) {
    const g = globalThis as unknown as {
      cancelAnimationFrame?: (h: number) => void;
    };
    if (typeof handle === 'number' && g.cancelAnimationFrame) {
      g.cancelAnimationFrame(handle);
    } else {
      clearTimeout(handle as ReturnType<typeof setTimeout>);
    }
  },
  setTimeout(callback, ms) {
    return setTimeout(callback, ms);
  },
  clearTimeout(handle) {
    clearTimeout(handle as ReturnType<typeof setTimeout>);
  },
};

export interface SeekLabel {
  readonly globalMs: number;
  readonly clipName: string;
  readonly clipId: string;
}

export const DEFAULT_SEEK_TIMEOUT_MS = 8_000;

interface Slot {
  readonly index: 0 | 1;
  readonly video: ExportVideoElement;
  /** 当前已绑定（含加载中）的 URL；null = 未绑定。 */
  boundUrl: string | null;
  loaded: boolean;
  loadPromise: Promise<void> | null;
  loadReject: ((error: Error) => void) | null;
  loadListeners: {
    onReady: EventListener;
    onError: EventListener;
  } | null;
}

export interface PingPongPoolOptions {
  readonly createVideoElement: () => ExportVideoElement;
  readonly clock?: SeekClock;
  readonly seekTimeoutMs?: number;
}

function throwIfAborted(signal: AbortSignal | undefined): void {
  if (signal?.aborted) {
    throw new ExportError('cancelled', '导出已取消。');
  }
}

/**
 * 双 video 乒乓池。一个渲染作业一个实例，{@link dispose} 在 finally 调用。
 */
export class PingPongSourcePool {
  private readonly clock: SeekClock;
  private readonly seekTimeoutMs: number;
  private readonly slots: [Slot, Slot];
  private activeIndex: 0 | 1 = 0;
  private disposed = false;

  constructor(options: PingPongPoolOptions) {
    this.clock = options.clock ?? defaultSeekClock;
    this.seekTimeoutMs = options.seekTimeoutMs ?? DEFAULT_SEEK_TIMEOUT_MS;
    this.slots = [
      this.createSlot(0, options.createVideoElement()),
      this.createSlot(1, options.createVideoElement()),
    ];
  }

  private createSlot(index: 0 | 1, video: ExportVideoElement): Slot {
    video.muted = true; // 音频走 C2 离线混音，不依赖实时播放/外放
    video.playsInline = true;
    video.preload = 'auto';
    return {
      index,
      video,
      boundUrl: null,
      loaded: false,
      loadPromise: null,
      loadReject: null,
      loadListeners: null,
    };
  }

  /** 当前活动槽的 video（activate 后即该 clip 的取帧元素）。 */
  activeVideo(): ExportVideoElement {
    return this.slots[this.activeIndex].video;
  }

  /**
   * 预绑到非活动槽（不翻转 active）。重复同 URL 复用进行中的加载。
   * 跨域 http(s) 源设 crossOrigin='anonymous' 防 canvas 污染；
   * blob:/data: 同源无需设置。
   */
  prime(url: string): Promise<void> {
    if (this.disposed) return Promise.resolve();
    const otherIndex = (1 - this.activeIndex) as 0 | 1;
    const slot = this.slots[otherIndex];
    if (slot.boundUrl === url && slot.loadPromise) return slot.loadPromise;
    this.bind(slot, url);
    return slot.loadPromise ?? Promise.resolve();
  }

  private bind(slot: Slot, url: string): void {
    this.teardownLoadListeners(slot);
    slot.boundUrl = url;
    slot.loaded = false;
    const video = slot.video;
    video.crossOrigin = /^https?:\/\//i.test(url) ? 'anonymous' : null;

    const loadPromise = new Promise<void>((resolve, reject) => {
      const onReady = (): void => {
        if (slot.boundUrl !== url) return; // 已被更新的绑定取代
        slot.loaded = true;
        this.teardownLoadListeners(slot);
        resolve();
      };
      const onError = (): void => {
        if (slot.boundUrl !== url) return;
        this.teardownLoadListeners(slot);
        reject(new ExportError('decode', '视频素材加载/解码失败。'));
      };
      slot.loadReject = reject;
      slot.loadListeners = { onReady, onError };
      // loadeddata：首帧可绘制（比 loadedmetadata 多了解出首帧，seek 更稳）。
      video.addEventListener('loadeddata', onReady as EventListener, {
        once: true,
      });
      video.addEventListener('error', onError as EventListener, { once: true });
      video.src = url;
      video.load();
    });
    slot.loadPromise = loadPromise;
  }

  private teardownLoadListeners(slot: Slot): void {
    if (slot.loadListeners) {
      // N1（甲SA G1）：capture 标志必须与 addEventListener 时一致——添加用
      // `{ once: true }`（capture=false），此处若传 true 会因 capture 不匹配
      // 导致 removeEventListener 实际 no-op（靠 once/boundUrl 守卫兜底过）。
      slot.video.removeEventListener('loadeddata', slot.loadListeners.onReady);
      slot.video.removeEventListener('error', slot.loadListeners.onError);
      slot.loadListeners = null;
    }
    slot.loadReject = null;
  }

  /**
   * 切换活动槽到 url：优先复用已预绑/已绑的另一槽，否则现场绑定并等待
   * loadeddata；abort 时抛 cancelled。成功后活动槽翻转。
   */
  async activate(
    url: string,
    signal: AbortSignal | undefined,
  ): Promise<ExportVideoElement> {
    throwIfAborted(signal);
    const active = this.slots[this.activeIndex];
    if (active.boundUrl === url && active.loaded) return active.video;

    const otherIndex = (1 - this.activeIndex) as 0 | 1;
    const other = this.slots[otherIndex];
    let target: Slot;
    if (other.boundUrl === url) {
      target = other;
    } else {
      target = other;
      this.bind(target, url);
    }

    const onAbort = (): void => {
      target.loadReject?.(new ExportError('cancelled', '导出已取消。'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
    try {
      await target.loadPromise;
    } finally {
      signal?.removeEventListener('abort', onAbort);
    }
    throwIfAborted(signal);
    this.activeIndex = target.index;
    return target.video;
  }

  /**
   * 顺序 seek 当前活动 video 到源时间（秒），seeked + 两个 rAF 后 resolve。
   * 8s 超时 → seek-timeout（错误 details 带 globalMs/clipName/clipId）；
   * video error 事件 → decode；abort → cancelled。
   */
  async seek(
    timeSeconds: number,
    label: SeekLabel,
    signal: AbortSignal | undefined,
  ): Promise<void> {
    throwIfAborted(signal);
    const video = this.activeVideo();

    await new Promise<void>((resolve, reject) => {
      let settled = false;
      let raf1: unknown = null;
      let raf2: unknown = null;
      let timer: unknown = null;

      const cleanup = (): void => {
        if (timer !== null) this.clock.clearTimeout(timer);
        if (raf1 !== null) this.clock.cancelRaf(raf1);
        if (raf2 !== null) this.clock.cancelRaf(raf2);
        signal?.removeEventListener('abort', onAbort);
        video.removeEventListener('seeked', onSeeked);
        video.removeEventListener('error', onVideoError);
      };

      const finish = (error: ExportError | null): void => {
        if (settled) return;
        settled = true;
        cleanup();
        if (error) reject(error);
        else resolve();
      };

      timer = this.clock.setTimeout(() => {
        finish(
          new ExportError(
            'seek-timeout',
            `画面定位超时（8s）：globalMs=${label.globalMs}ms，片段「${label.clipName}」(${label.clipId})，目标源 ${timeSeconds.toFixed(3)}s。`,
            {
              globalMs: label.globalMs,
              clipName: label.clipName,
              clipId: label.clipId,
            },
          ),
        );
      }, this.seekTimeoutMs);

      const onAbort = (): void =>
        finish(new ExportError('cancelled', '导出已取消。'));
      const onSeeked = (): void => {
        // 两 rAF：确保解码帧已上屏/可被 drawImage 取到（Spike 单 rAF 的加固）。
        raf1 = this.clock.raf(() => {
          raf2 = this.clock.raf(() => finish(null));
        });
      };
      const onVideoError = (): void => {
        finish(
          new ExportError(
            'decode',
            `渲染期视频解码失败：片段「${label.clipName}」。`,
            {
              clipId: label.clipId,
              clipName: label.clipName,
              globalMs: label.globalMs,
            },
          ),
        );
      };

      signal?.addEventListener('abort', onAbort, { once: true });
      video.addEventListener('seeked', onSeeked);
      video.addEventListener('error', onVideoError);

      const alreadyAtTarget =
        Math.abs(video.currentTime - timeSeconds) < 0.0005 && !video.seeking;
      if (alreadyAtTarget && video.readyState >= 2) {
        onSeeked();
      } else {
        try {
          video.currentTime = timeSeconds;
        } catch (error) {
          finish(
            new ExportError('decode', '设置播放位置失败。', {
              clipId: label.clipId,
              cause: error,
            }),
          );
        }
      }
    });
  }

  /** 释放两个 video（停止解码、清 src）；渲染作业 finally 必调。 */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const slot of this.slots) {
      this.teardownLoadListeners(slot);
      slot.loadReject?.(new ExportError('cancelled', '导出源池已释放。'));
      slot.loadPromise = null;
      slot.loadReject = null;
      try {
        slot.video.pause();
        slot.video.removeAttribute('src');
        slot.video.load();
      } catch {
        // 释放路径幂等，忽略 fake/已销毁元素异常。
      }
      slot.boundUrl = null;
      slot.loaded = false;
    }
  }
}
