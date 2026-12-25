/**
 * BrowserMediaProbeDriver —— core MediaProbeDriver seam 的真实浏览器实现（契约 §5.3/§9.7）。
 *
 * 唯一一套真实探测实现（ADR-0003 §2.7 红线 §3.2：单文件与批量共用）：
 * - 经注入的 core {@link ObjectUrlFactory} 为 Blob/File 建临时 ObjectURL（本文件不直接碰
 *   全局 URL，唯一 URL 收口在 object-url-registry.ts 的 BrowserObjectUrlFactory）；
 * - 经 {@link VideoElementFactory} 创建 `preload="metadata"` 的静音 video，等 loadedmetadata；
 * - 读出的浮点秒在 {@link classifyProbeMetadata} 唯一边界取整/四态归类（§5.4）；
 * - `error` 事件 → failed('decode-error')；超时由外层 ProbeMediaDriver 负责（abort 本信号）；
 * - 结束（成功/失败/abort）必移除监听、卸 src/load 释放解码器并 revoke 临时 URL，无僵尸监听。
 *
 * 不做：并发上限/超时（外层 ProbeMediaDriver）、引用计数托管 URL（ObjectUrlRegistry）、
 * 真实解码帧前进校验（那是 e2e/qa2/media-probe.ts 的 QA 探针，非产品探测）。
 */
import type {
  MediaProbeDriver,
  ObjectUrlFactory,
  ProbeResult,
} from '@hrvs/core';
import { createAbortError } from './abortError';
import { classifyProbeMetadata } from './classify';
import { DomVideoElementFactory } from './domVideoElementFactory';
import type { VideoElementFactory } from './videoElement';

export interface BrowserMediaProbeDriverOptions {
  /**
   * ObjectURL seam：生产传 ObjectUrlRegistry 的 BrowserObjectUrlFactory（或注册表绑定）；
   * 单测传计数 fake。必填——本包不在注册表文件之外调用全局 URL（eslint 红线 #5）。
   */
  readonly urls: ObjectUrlFactory;
  /** video 元素工厂；缺省 DomVideoElementFactory（真实 document.createElement('video')）。 */
  readonly elements?: VideoElementFactory;
}

export class BrowserMediaProbeDriver implements MediaProbeDriver {
  private readonly urls: ObjectUrlFactory;
  private readonly elements: VideoElementFactory;

  constructor(options: BrowserMediaProbeDriverOptions) {
    if (!options || typeof options.urls?.create !== 'function') {
      throw new TypeError(
        'BrowserMediaProbeDriver 需要注入 ObjectUrlFactory（urls.create/revoke）',
      );
    }
    this.urls = options.urls;
    this.elements = options.elements ?? new DomVideoElementFactory();
  }

  probe(handle: unknown, signal: AbortSignal): Promise<ProbeResult> {
    return new Promise<ProbeResult>((resolve, reject) => {
      // media 包把 core seam 的 unknown 收窄为 Blob/File（契约 §9.2：files 元素在 media 收窄）。
      const blob = handle as Blob;
      const url = this.urls.create(blob);
      const element = this.elements.create();
      let settled = false;

      const cleanup = (): void => {
        element.removeEventListener('loadedmetadata', onLoadedMetadata);
        element.removeEventListener('error', onError);
        signal.removeEventListener('abort', onAbort);
        try {
          // 卸载媒体源并释放解码器（等价原型 video.src='' + load()）。
          element.removeAttribute('src');
          element.load();
        } catch {
          // 元素已脱离文档/已失效时 load() 可能抛错；探测结果已确定，忽略清理异常。
        }
        this.urls.revoke(url);
      };

      const finish = (result: ProbeResult): void => {
        if (settled) {
          return;
        }
        settled = true;
        cleanup();
        resolve(result);
      };

      const onLoadedMetadata = (): void => {
        finish(
          classifyProbeMetadata({
            durationSeconds: element.duration,
            width: element.videoWidth,
            height: element.videoHeight,
          }),
        );
      };
      const onError = (): void => {
        finish({ outcome: 'failed', reason: 'decode-error' });
      };
      const onAbort = (): void => {
        if (settled) {
          return;
        }
        settled = true;
        cleanup();
        reject(createAbortError(signal.reason));
      };

      element.addEventListener('loadedmetadata', onLoadedMetadata);
      element.addEventListener('error', onError);
      signal.addEventListener('abort', onAbort, { once: true });

      element.preload = 'metadata';
      element.muted = true;
      element.src = url;
    });
  }
}
