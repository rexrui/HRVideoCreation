/**
 * ObjectURL 引用计数注册表 + 浏览器 URL 工厂（红线 #5 唯一收口；契约 §9.7/§11/§12.1）。
 *
 * 本文件是**全仓唯一**允许出现 `URL.createObjectURL` / `URL.revokeObjectURL` 调用的位置
 * （eslint `no-restricted-syntax` 对本文件 object-url-registry.ts 精确豁免，
 * 其余 TS/TSX 命中即 error；豁免配置见 eslint.config.js 的 ObjectURL 白名单段）。
 * 探测驱动、未来播放器/下载路径一律经 core `ObjectUrlFactory`
 * seam 或本注册表取得/释放 URL，不得直连全局 URL。
 *
 * 两层生命周期（对齐契约 §11 与 TC-UND-013/TC-PER-015）：
 * - **ObjectURL 租约（leases）**：`retain` 引用计数，导入即 +1；同一 mediaId 被多个片段
 *   （如 split 后的两段）共享时各 +1；`release` 一次 -1，归零才真正 revoke。重复/未知释放幂等。
 * - **Blob 引用（blobs）**：release 归零撤 URL 后**仍保留 Blob** 至 `purge/clear`——undo 窗口期
 *   不物理删 Blob（§11；IDB 物理 GC 归 DEV4-03/§11.4），undo 恢复时 `retain(id)` 用保留的
 *   Blob **重建新 ObjectURL**（TC-UND-013「ObjectURL 重建、视频可播放」）。
 *
 * 另提供：
 * - {@link ObjectUrlRegistry.withTempUrl}：草稿/下载 URL 短租约，use 结束（含抛错）立即 revoke，
 *   不进引用计数表（TC-PER-015 下载点击完成即释放，不等 1s 悬挂）；
 * - `pagehide` 页面卸载清理 `revokeAllUrls`（可注入 UnloadTarget，单测不依赖真实 window）；
 * - `liveUrlCount()` = 当前未释放 URL 数，供 `window.__hrvsDebug.liveUrlCount()`（§12.1）。
 */
import type { MediaId, ObjectUrlFactory } from '@hrvs/core';

/**
 * 浏览器 ObjectURL 工厂 —— core `ObjectUrlFactory` seam 的生产实现，
 * 也是红线 #5 的唯一白名单调用点。无状态，可被探测驱动与注册表共享。
 */
export class BrowserObjectUrlFactory implements ObjectUrlFactory {
  create(blob: unknown): string {
    // eslint 仅在本文件豁免 URL.createObjectURL 禁用规则（红线 #5 收口）。
    return URL.createObjectURL(blob as Blob);
  }

  revoke(url: string): void {
    URL.revokeObjectURL(url);
  }
}

/** 卸载事件最小面（window 结构子集；单测注入脚本对象）。 */
export interface UnloadEventTarget {
  addEventListener(
    type: 'pagehide' | 'beforeunload',
    listener: () => void,
  ): void;
  removeEventListener(
    type: 'pagehide' | 'beforeunload',
    listener: () => void,
  ): void;
}

export interface ObjectUrlRegistryOptions {
  /** URL 工厂；缺省 {@link BrowserObjectUrlFactory}。单测传计数 fake。 */
  readonly urls?: ObjectUrlFactory;
  /**
   * 卸载事件目标：
   * - 不传（undefined）→ 取 `globalThis.window`（浏览器生产路径自动挂 pagehide；node 单测为 null）；
   * - 显式传 `null` → 不自动挂任何监听；
   * - 传脚本对象 → 单测断言 pagehide 注册/清理。
   */
  readonly unloadTarget?: UnloadEventTarget | null;
  /** 是否在构造时自动挂 pagehide 清理，默认 true（目标存在时）。 */
  readonly attachUnload?: boolean;
}

interface UrlLease {
  readonly url: string;
  refCount: number;
}

function getDefaultUnloadTarget(): UnloadEventTarget | null {
  const g = globalThis as unknown as { window?: UnloadEventTarget };
  return g.window ?? null;
}

export class ObjectUrlRegistry {
  private readonly urls: ObjectUrlFactory;
  private readonly unloadTarget: UnloadEventTarget | null;
  private readonly leases = new Map<MediaId, UrlLease>();
  /** release 归零后仍保留 Blob 供 undo 重建 URL；purge/clear 才删除引用。 */
  private readonly blobs = new Map<MediaId, Blob>();
  private readonly urlToMedia = new Map<string, MediaId>();
  private unloadListener: (() => void) | null = null;

  constructor(options: ObjectUrlRegistryOptions = {}) {
    this.urls = options.urls ?? new BrowserObjectUrlFactory();
    this.unloadTarget =
      options.unloadTarget === undefined
        ? getDefaultUnloadTarget()
        : options.unloadTarget;
    if ((options.attachUnload ?? true) && this.unloadTarget) {
      this.installUnloadListener();
    }
  }

  /**
   * 取得 mediaId 的活跃 ObjectURL 并把引用计数 +1（导入即 +1；split 共享/undo 重建同入口）。
   * - 已有活跃租约：复用同一 URL，仅 +1（不重复 createObjectURL）；
   * - 无租约：用传入 blob 或此前保留的 Blob 新建 URL，计数置 1；
   * - 首次既无活跃租约又未提供 Blob：编程错误，抛 TypeError（不伪造 URL）。
   */
  retain(mediaId: MediaId, blob?: Blob): string {
    const existing = this.leases.get(mediaId);
    if (existing) {
      existing.refCount += 1;
      if (blob !== undefined) {
        this.blobs.set(mediaId, blob);
      }
      return existing.url;
    }

    const resolvedBlob = blob ?? this.blobs.get(mediaId);
    if (!resolvedBlob) {
      throw new TypeError(
        `ObjectUrlRegistry.retain(${mediaId}) 首次建租约必须提供 Blob`,
      );
    }
    this.blobs.set(mediaId, resolvedBlob);

    const url = this.urls.create(resolvedBlob);
    this.leases.set(mediaId, { url, refCount: 1 });
    this.urlToMedia.set(url, mediaId);
    return url;
  }

  /**
   * 释放一次片段引用（删除片段）。计数 -1；归零才 revoke ObjectURL、删租约与 url 索引，
   * 但**保留 Blob**（undo 窗口，契约 §11）。未知 mediaId / 重复 release 幂等不抛。
   */
  release(mediaId: MediaId): void {
    const lease = this.leases.get(mediaId);
    if (!lease) {
      return;
    }
    lease.refCount -= 1;
    if (lease.refCount > 0) {
      return;
    }
    this.revokeLease(mediaId, lease);
  }

  /** 当前引用计数（无活跃租约为 0；调试/断言用）。 */
  refCount(mediaId: MediaId): number {
    return this.leases.get(mediaId)?.refCount ?? 0;
  }

  /**
   * 调试只读快照：当前**全部活跃 ObjectURL 租约**的 mediaId → 引用计数
   * （M1.5-C3 B-2）。这是内存 URL 租约口径，区别于 `__hrvsDebug.refCounts()`
   * 绑定的 IDB 持久化引用计数（IdbProjectStorage 扫描工程信封）。
   * 无活跃租约返回 `{}`；返回的是普通对象副本，调用方修改不影响注册表。
   */
  leaseRefCounts(): Record<string, number> {
    const snapshot: Record<string, number> = {};
    for (const [mediaId, lease] of this.leases) {
      snapshot[mediaId as string] = lease.refCount;
    }
    return snapshot;
  }

  /** 当前活跃 ObjectURL；未持有租约返回 undefined（release 归零后即 undefined）。 */
  getUrl(mediaId: MediaId): string | undefined {
    return this.leases.get(mediaId)?.url;
  }

  /** 保留的 Blob（含 release 归零后 undo 窗口内）；无则 undefined。供 DEV4-03 落 IDB。 */
  getBlob(mediaId: MediaId): Blob | undefined {
    return this.blobs.get(mediaId);
  }

  /** 是否仍保留 Blob 引用（含 undo 窗口的逻辑删除态）。 */
  hasBlob(mediaId: MediaId): boolean {
    return this.blobs.has(mediaId);
  }

  /** 未释放 ObjectURL 数（契约 §12.1 liveUrlCount）。 */
  liveUrlCount(): number {
    return this.leases.size;
  }

  /** 当前持有活跃 URL 的 mediaId 列表（诊断/测试）。 */
  retainedMediaIds(): MediaId[] {
    return [...this.leases.keys()];
  }

  /**
   * 强制回收（工程关闭/显式清除）：忽略引用计数立即 revoke 该 mediaId 的 URL，
   * 并删除保留的 Blob 引用（IDB 内物理 Blob 的 GC 属 DEV4-03/§11.4，不在本内存包）。
   * 幂等。
   */
  purge(mediaId: MediaId): void {
    const lease = this.leases.get(mediaId);
    if (lease) {
      this.revokeLease(mediaId, lease);
    }
    this.blobs.delete(mediaId);
  }

  /** 撤销全部活跃 ObjectURL（pagehide 卸载清理 / 工程关闭）；不清 Blob 保留表。 */
  revokeAllUrls(): void {
    for (const [mediaId, lease] of [...this.leases]) {
      this.revokeLease(mediaId, lease);
    }
  }

  /** 完整重置（测试隔离 / 工程关闭重建）：revoke 全部 URL 并清空 Blob 表；保留卸载监听。 */
  clear(): void {
    this.revokeAllUrls();
    this.blobs.clear();
  }

  /** 终态释放：clear 并移除 pagehide 监听（HMR / 测试 / 注册表彻底销毁）。 */
  dispose(): void {
    this.clear();
    this.teardownUnloadListener();
  }

  /**
   * 短租约临时 URL（草稿预览 / 导出下载，TC-PER-015）：
   * create → `use(url)` → 无论 resolve/reject 都在 finally 立即 revoke；
   * 临时 URL 不进入引用计数表，故不影响 liveUrlCount 的托管 URL 数。
   */
  async withTempUrl<T>(
    blob: Blob,
    use: (url: string) => Promise<T> | T,
  ): Promise<T> {
    const url = this.urls.create(blob);
    try {
      return await use(url);
    } finally {
      this.urls.revoke(url);
    }
  }

  private revokeLease(mediaId: MediaId, lease: UrlLease): void {
    this.urls.revoke(lease.url);
    this.urlToMedia.delete(lease.url);
    this.leases.delete(mediaId);
  }

  private installUnloadListener(): void {
    if (!this.unloadTarget || this.unloadListener) {
      return;
    }
    this.unloadListener = (): void => {
      this.revokeAllUrls();
    };
    this.unloadTarget.addEventListener('pagehide', this.unloadListener);
  }

  private teardownUnloadListener(): void {
    if (this.unloadTarget && this.unloadListener) {
      this.unloadTarget.removeEventListener('pagehide', this.unloadListener);
    }
    this.unloadListener = null;
  }
}
