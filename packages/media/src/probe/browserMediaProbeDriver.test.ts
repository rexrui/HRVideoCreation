import type { ObjectUrlFactory } from '@hrvs/core';
import { describe, expect, it, vi } from 'vitest';
import { BrowserMediaProbeDriver } from './browserMediaProbeDriver';
import type { VideoElementFactory, VideoElementLike } from './videoElement';

/** 脚本化 video 元素：手动触发 loadedmetadata/error，记录清理调用。 */
class FakeVideoElement implements VideoElementLike {
  preload = '';
  muted = false;
  src = '';
  readonly duration: number;
  readonly videoWidth: number;
  readonly videoHeight: number;
  readonly removeAttribute = vi.fn((): void => undefined);
  readonly load = vi.fn((): void => undefined);
  private readonly listeners = new Map<string, Set<() => void>>();

  constructor(
    init: {
      duration?: number;
      width?: number;
      height?: number;
    } = {},
  ) {
    this.duration = init.duration ?? 8;
    this.videoWidth = init.width ?? 1280;
    this.videoHeight = init.height ?? 720;
  }

  addEventListener(
    type: 'loadedmetadata' | 'error',
    listener: () => void,
  ): void {
    let set = this.listeners.get(type);
    if (!set) {
      set = new Set();
      this.listeners.set(type, set);
    }
    set.add(listener);
  }

  removeEventListener(
    type: 'loadedmetadata' | 'error',
    listener: () => void,
  ): void {
    this.listeners.get(type)?.delete(listener);
  }

  emit(type: 'loadedmetadata' | 'error'): void {
    for (const listener of this.listeners.get(type) ?? []) listener();
  }

  listenerCount(type: 'loadedmetadata' | 'error'): number {
    return this.listeners.get(type)?.size ?? 0;
  }
}

class FakeUrlFactory implements ObjectUrlFactory {
  readonly created: unknown[] = [];
  readonly revoked: string[] = [];
  private seq = 0;

  create(blob: unknown): string {
    this.created.push(blob);
    this.seq += 1;
    return `blob:fake/${this.seq}`;
  }

  revoke(url: string): void {
    this.revoked.push(url);
  }
}

function harness(video: FakeVideoElement): {
  driver: BrowserMediaProbeDriver;
  urls: FakeUrlFactory;
  elements: VideoElementFactory;
} {
  const urls = new FakeUrlFactory();
  const elements: VideoElementFactory = { create: () => video };
  const driver = new BrowserMediaProbeDriver({ urls, elements });
  return { driver, urls, elements };
}

describe('BrowserMediaProbeDriver（mock video 元素，零真实解码）', () => {
  it('loadedmetadata 7.9997s → ready 8000 + 尺寸；建/撤临时 URL 并清理元素监听', async () => {
    const video = new FakeVideoElement({
      duration: 7.9997,
      width: 1920,
      height: 1080,
    });
    const { driver, urls } = harness(video);
    const blob = new Blob(['fixture-bytes'], { type: 'video/mp4' });
    const ac = new AbortController();

    const p = driver.probe(blob, ac.signal);
    // 同步装配：metadata 前已设 preload/muted/src 并注册监听。
    expect(video.preload).toBe('metadata');
    expect(video.muted).toBe(true);
    expect(video.src).toBe('blob:fake/1');
    expect(urls.created).toEqual([blob]);

    video.emit('loadedmetadata');
    const result = await p;

    expect(result).toEqual({
      outcome: 'ready',
      durationMs: 8000,
      width: 1920,
      height: 1080,
    });
    expect(urls.revoked).toEqual(['blob:fake/1']); // 结束即 revoke 临时 URL
    expect(video.removeAttribute).toHaveBeenCalledWith('src');
    expect(video.load).toHaveBeenCalledTimes(1);
    expect(video.listenerCount('loadedmetadata')).toBe(0);
    expect(video.listenerCount('error')).toBe(0);
  });

  it('duration=+Infinity → unknown-duration（不写 Infinity），仍清理 URL', async () => {
    const video = new FakeVideoElement({ duration: Number.POSITIVE_INFINITY });
    const { driver, urls } = harness(video);
    const p = driver.probe(new Blob(['x']), new AbortController().signal);
    video.emit('loadedmetadata');
    const result = await p;
    expect(result).toMatchObject({ outcome: 'unknown-duration' });
    expect('durationMs' in result).toBe(false);
    expect(urls.revoked).toHaveLength(1);
  });

  it('error 事件 → failed(decode-error)，revoke URL 并移除监听', async () => {
    const video = new FakeVideoElement();
    const { driver, urls } = harness(video);
    const p = driver.probe(new Blob(['bad']), new AbortController().signal);
    video.emit('error');
    await expect(p).resolves.toEqual({
      outcome: 'failed',
      reason: 'decode-error',
    });
    expect(urls.revoked).toHaveLength(1);
    expect(video.listenerCount('error')).toBe(0);
  });

  it('abort（删除/超时联动）→ AbortError，且临时 URL 与监听被清理', async () => {
    const video = new FakeVideoElement();
    const { driver, urls } = harness(video);
    const ac = new AbortController();
    const p = driver.probe(new Blob(['x']), ac.signal);
    ac.abort();
    await expect(p).rejects.toMatchObject({ name: 'AbortError' });
    expect(urls.revoked).toEqual(['blob:fake/1']);
    expect(video.removeAttribute).toHaveBeenCalledWith('src');
    expect(video.load).toHaveBeenCalled();
    expect(video.listenerCount('loadedmetadata')).toBe(0);
  });

  it('缺少 urls seam 构造即抛 TypeError（不允许在本文件直连全局 URL）', () => {
    expect(
      () =>
        new BrowserMediaProbeDriver({
          urls: undefined as unknown as ObjectUrlFactory,
        }),
    ).toThrow(TypeError);
  });
});
