import { describe, expect, it } from 'vitest';

import { ExportError } from './exportError';
import { PingPongSourcePool } from './videoSource';
import type { ExportVideoElement, SeekClock } from './videoSource';

type Handler = (event?: unknown) => void;

class FakeVideo implements ExportVideoElement {
  src = '';
  private _currentTime = 0;
  seeking = false;
  readyState = 4;
  videoWidth = 1280;
  videoHeight = 720;
  muted = false;
  playsInline = false;
  preload = '';
  crossOrigin: string | null = null;
  /** false = 永不触发 seeked（测超时/取消）。 */
  autoSeek = true;
  loadCount = 0;
  /** N1 回归：按 type+capture 分键，模拟真实 EventTarget 的 capture 匹配。 */
  private listeners = new Map<string, Set<Handler>>();

  private listenerKey(
    type: string,
    options?: AddEventListenerOptions | boolean,
  ): string {
    const capture =
      options === true ||
      (typeof options === 'object' && options?.capture === true);
    return `${type}:${capture ? 'capture' : 'bubble'}`;
  }

  listenerCount(type: string, capture = false): number {
    return (
      this.listeners.get(`${type}:${capture ? 'capture' : 'bubble'}`)?.size ?? 0
    );
  }

  get currentTime(): number {
    return this._currentTime;
  }
  set currentTime(value: number) {
    this._currentTime = value;
    if (this.autoSeek) {
      this.seeking = true;
      queueMicrotask(() => {
        this.seeking = false;
        this.dispatch('seeked');
      });
    }
  }

  addEventListener(
    type: string,
    listener: Handler,
    options?: AddEventListenerOptions | boolean,
  ): void {
    const key = this.listenerKey(type, options);
    let set = this.listeners.get(key);
    if (!set) {
      set = new Set();
      this.listeners.set(key, set);
    }
    set.add(listener);
  }

  removeEventListener(
    type: string,
    listener: Handler,
    options?: EventListenerOptions | boolean,
  ): void {
    const key = this.listenerKey(type, options);
    this.listeners.get(key)?.delete(listener);
  }

  dispatch(type: string): void {
    for (const handler of [...(this.listeners.get(`${type}:bubble`) ?? [])]) {
      handler();
    }
  }

  load(): void {
    this.loadCount += 1;
    queueMicrotask(() => this.dispatch('loadeddata'));
  }

  pause(): void {}
  removeAttribute(name: string): void {
    if (name === 'src') this.src = '';
  }
}

/** rAF 同步执行（seeked 后两 rAF 立即落定）；定时器走真实时钟。 */
const syncRafClock: SeekClock = {
  raf: (cb) => {
    cb(0);
    return 0;
  },
  cancelRaf: () => undefined,
  setTimeout: (cb, ms) => setTimeout(cb, ms),
  clearTimeout: (handle) =>
    clearTimeout(handle as ReturnType<typeof setTimeout>),
};

function makePool(options?: {
  readonly seekTimeoutMs?: number;
  readonly clock?: SeekClock;
}): { pool: PingPongSourcePool; videos: FakeVideo[] } {
  const videos: FakeVideo[] = [];
  const pool = new PingPongSourcePool({
    createVideoElement: () => {
      const video = new FakeVideo();
      videos.push(video);
      return video;
    },
    clock: options?.clock ?? syncRafClock,
    ...(options?.seekTimeoutMs === undefined
      ? {}
      : { seekTimeoutMs: options.seekTimeoutMs }),
  });
  return { pool, videos };
}

const LABEL = { globalMs: 1234, clipName: '测试片段A', clipId: 'clip_1' };

describe('PingPongSourcePool 乒乓切换', () => {
  it('prime 预绑非活动槽；activate 同 URL 翻转到该槽，活动槽不变时直接复用', async () => {
    const { pool, videos } = makePool();
    const [v0, v1] = videos;

    expect(pool.activeVideo()).toBe(v0);
    await pool.prime('blob:media-b');
    expect(v1!.src).toBe('blob:media-b');
    expect(pool.activeVideo()).toBe(v0); // prime 不翻转

    const activated = await pool.activate('blob:media-b', undefined);
    expect(activated).toBe(v1);
    expect(pool.activeVideo()).toBe(v1);

    // 活动槽已是目标：不再切换。
    expect(await pool.activate('blob:media-b', undefined)).toBe(v1);
    pool.dispose();
  });

  it('N1：同槽 replace 绑定时旧 loadeddata/error 监听器被同 capture 匹配移除（不残留）', async () => {
    const { pool, videos } = makePool();
    const slotVideo = videos[1]!; // prime 固定使用非活动槽 index=1
    // 首次绑定后、loadeddata 微任务触发前，监听器应在（计数 1）。
    const pA = pool.prime('blob:a');
    expect(slotVideo.listenerCount('loadeddata')).toBe(1);
    expect(slotVideo.listenerCount('error')).toBe(1);
    void pA.catch(() => undefined); // 被 URL b 取代后旧加载 promise 不再 settle
    // 同槽立即改绑 URL b：teardown 必须真正移除旧监听再挂新监听（capture 不
    // 匹配的旧实现会残留为 2）。断言在 loadeddata 触发 teardown 前同步进行。
    const pB = pool.prime('blob:b');
    expect(slotVideo.listenerCount('loadeddata')).toBe(1);
    expect(slotVideo.listenerCount('error')).toBe(1);
    await pB;
    pool.dispose();
  });

  it('activate 未预绑 URL 时现场绑定并等待 loadeddata', async () => {
    const { pool, videos } = makePool();
    const active = await pool.activate('blob:direct', undefined);
    expect(active).toBe(videos[1]); // 首次切换走非活动槽
    expect(videos[1]!.src).toBe('blob:direct');
    pool.dispose();
  });

  it('http 源设 crossOrigin=anonymous；blob 源不设', async () => {
    const { pool, videos } = makePool();
    await pool.prime('https://example.com/a.mp4');
    expect(videos[1]!.crossOrigin).toBe('anonymous');
    await pool.activate('https://example.com/a.mp4', undefined);
    await pool.activate('blob:b', undefined);
    // 切回槽 0（原 v0）绑定 blob
    expect(videos[0]!.crossOrigin).toBeNull();
    pool.dispose();
  });

  it('seek 成功路径在 seeked + 两 rAF 后 resolve，并更新 currentTime', async () => {
    const { pool } = makePool();
    await pool.activate('blob:a', undefined);
    await expect(pool.seek(1.5, LABEL, undefined)).resolves.toBeUndefined();
    expect(pool.activeVideo().currentTime).toBe(1.5);
    pool.dispose();
  });

  it('seek 8s（测试缩为 30ms）超时 → ExportError seek-timeout，含 globalMs/clip name', async () => {
    const { pool, videos } = makePool({ seekTimeoutMs: 30 });
    videos[0]!.autoSeek = false;
    await pool.activate('blob:a', undefined);
    videos[1]!.autoSeek = false; // activate 翻转后活动槽为 v1
    const error = await pool.seek(2, LABEL, undefined).then(
      () => null,
      (e: unknown) => e,
    );
    expect(error).toBeInstanceOf(ExportError);
    expect((error as ExportError).kind).toBe('seek-timeout');
    expect((error as ExportError).details.globalMs).toBe(1234);
    expect((error as ExportError).details.clipName).toBe('测试片段A');
    expect((error as Error).message).toContain('测试片段A');
    expect((error as Error).message).toContain('1234');
    pool.dispose();
  });

  it('abort 后 seek 立即拒绝为 cancelled', async () => {
    const { pool, videos } = makePool();
    await pool.activate('blob:a', undefined);
    videos[1]!.autoSeek = false;
    const controller = new AbortController();
    const promise = pool.seek(2, LABEL, controller.signal);
    controller.abort();
    const error = await promise.then(
      () => null,
      (e: unknown) => e as ExportError,
    );
    expect(error?.kind).toBe('cancelled');
    pool.dispose();
  });

  it('dispose 暂停并清空两个 video 的 src（幂等）', () => {
    const { pool, videos } = makePool();
    pool.dispose();
    expect(videos[0]!.src).toBe('');
    expect(videos[1]!.src).toBe('');
    expect(() => pool.dispose()).not.toThrow();
  });

  it('activate 前 signal 已 abort → cancelled', async () => {
    const { pool } = makePool();
    const controller = new AbortController();
    controller.abort();
    await expect(
      pool.activate('blob:a', controller.signal),
    ).rejects.toMatchObject({
      kind: 'cancelled',
    });
    pool.dispose();
  });
});
