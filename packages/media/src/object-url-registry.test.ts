import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { MediaId, ObjectUrlFactory } from '@hrvs/core';
import { describe, expect, it, vi } from 'vitest';
import {
  BrowserObjectUrlFactory,
  ObjectUrlRegistry,
  type UnloadEventTarget,
} from './object-url-registry';

const MEDIA_A = 'media_aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa' as MediaId;
const MEDIA_B = 'media_bbbbbbbb-2222-4222-8222-bbbbbbbbbbbb' as MediaId;

class CountingUrlFactory implements ObjectUrlFactory {
  readonly created: unknown[] = [];
  readonly revoked: string[] = [];
  private seq = 0;

  create(blob: unknown): string {
    this.created.push(blob);
    this.seq += 1;
    return `blob:test/${this.seq}`;
  }

  revoke(url: string): void {
    this.revoked.push(url);
  }
}

class FakeUnloadTarget implements UnloadEventTarget {
  readonly handlers = new Map<string, Set<() => void>>();
  addEventListener(type: 'pagehide' | 'beforeunload', l: () => void): void {
    let set = this.handlers.get(type);
    if (!set) {
      set = new Set();
      this.handlers.set(type, set);
    }
    set.add(l);
  }
  removeEventListener(type: 'pagehide' | 'beforeunload', l: () => void): void {
    this.handlers.get(type)?.delete(l);
  }
  fire(type: 'pagehide' | 'beforeunload'): void {
    for (const l of this.handlers.get(type) ?? []) l();
  }
  count(type: 'pagehide' | 'beforeunload'): number {
    return this.handlers.get(type)?.size ?? 0;
  }
}

describe('ObjectUrlRegistry 引用计数（红线 #5；导入即 +1/释放/幂等）', () => {
  it('导入 retain 即建 URL 且计数 1；同 mediaId 再 retain 复用 URL 并 +1', () => {
    const urls = new CountingUrlFactory();
    const reg = new ObjectUrlRegistry({ urls, unloadTarget: null });
    const blob = new Blob(['A']);

    const url1 = reg.retain(MEDIA_A, blob);
    expect(url1).toBe('blob:test/1');
    expect(reg.refCount(MEDIA_A)).toBe(1);
    expect(reg.liveUrlCount()).toBe(1);
    expect(urls.created).toHaveLength(1);

    const url2 = reg.retain(MEDIA_A); // split 第二段共享同一 mediaId
    expect(url2).toBe(url1); // 复用同一 ObjectURL，不重复 create
    expect(reg.refCount(MEDIA_A)).toBe(2);
    expect(urls.created).toHaveLength(1);
    expect(reg.liveUrlCount()).toBe(1);
  });

  it('leaseRefCounts 返回逐 mediaId 租约计数副本（B-2 调试口径），不包含临时 URL', () => {
    const reg = new ObjectUrlRegistry({
      urls: new CountingUrlFactory(),
      unloadTarget: null,
    });
    expect(reg.leaseRefCounts()).toEqual({});

    reg.retain(MEDIA_A, new Blob(['A']));
    reg.retain(MEDIA_A); // 同 id 计数 2，Map key 仍一个
    reg.retain(MEDIA_B, new Blob(['B']));
    expect(reg.leaseRefCounts()).toEqual({
      [MEDIA_A]: 2,
      [MEDIA_B]: 1,
    });

    // 返回快照副本：外部修改不影响注册表。
    const snapshot = reg.leaseRefCounts();
    snapshot[MEDIA_A] = 999;
    expect(reg.refCount(MEDIA_A)).toBe(2);

    // withTempUrl 短租约不进 leases 表。
    void reg.withTempUrl(new Blob(['T']), () => undefined);
    expect(reg.leaseRefCounts()).toEqual({
      [MEDIA_A]: 2,
      [MEDIA_B]: 1,
    });

    reg.release(MEDIA_A);
    reg.release(MEDIA_A);
    expect(reg.leaseRefCounts()).toEqual({ [MEDIA_B]: 1 });
  });

  it('release 递减；归零才 revoke 并移除租约；重复 release 幂等不多 revoke', () => {
    const urls = new CountingUrlFactory();
    const reg = new ObjectUrlRegistry({ urls, unloadTarget: null });
    reg.retain(MEDIA_A, new Blob(['A']));
    reg.retain(MEDIA_A); // count=2

    reg.release(MEDIA_A); // 2→1，仍持有
    expect(reg.refCount(MEDIA_A)).toBe(1);
    expect(urls.revoked).toHaveLength(0);
    expect(reg.liveUrlCount()).toBe(1);

    reg.release(MEDIA_A); // 1→0，真正 revoke
    expect(reg.refCount(MEDIA_A)).toBe(0);
    expect(urls.revoked).toEqual(['blob:test/1']);
    expect(reg.liveUrlCount()).toBe(0);
    expect(reg.getUrl(MEDIA_A)).toBeUndefined();

    reg.release(MEDIA_A); // 未知/重复释放：幂等
    reg.release(MEDIA_A);
    expect(urls.revoked).toHaveLength(1); // 不重复 revoke
    expect(reg.liveUrlCount()).toBe(0);
  });

  it('release 归零后保留 Blob（undo 窗口不物理删）；retain 重建新 ObjectURL（TC-UND-013）', () => {
    const urls = new CountingUrlFactory();
    const reg = new ObjectUrlRegistry({ urls, unloadTarget: null });
    const blob = new Blob(['undo-me']);
    const firstUrl = reg.retain(MEDIA_A, blob);
    reg.release(MEDIA_A);
    expect(urls.revoked).toEqual([firstUrl]);

    // undo：片段恢复，用仍保留的 Blob 重建 URL（无需再次传入 Blob）。
    expect(reg.hasBlob(MEDIA_A)).toBe(true);
    expect(reg.getBlob(MEDIA_A)).toBe(blob);
    const rebuiltUrl = reg.retain(MEDIA_A);
    expect(rebuiltUrl).not.toBe(firstUrl);
    expect(urls.created).toHaveLength(2);
    expect(reg.liveUrlCount()).toBe(1);
    expect(reg.refCount(MEDIA_A)).toBe(1);
  });

  it('首次 retain 不提供 Blob 且无保留 → TypeError（不伪造 URL）', () => {
    const reg = new ObjectUrlRegistry({
      urls: new CountingUrlFactory(),
      unloadTarget: null,
    });
    expect(() => reg.retain(MEDIA_B)).toThrow(TypeError);
  });

  it('不同 mediaId 独立计数/URL；purge 强制回收 URL+Blob 且不影响他人', () => {
    const urls = new CountingUrlFactory();
    const reg = new ObjectUrlRegistry({ urls, unloadTarget: null });
    reg.retain(MEDIA_A, new Blob(['A']));
    reg.retain(MEDIA_B, new Blob(['B']));
    expect(reg.liveUrlCount()).toBe(2);

    reg.purge(MEDIA_A); // 忽略计数（A 仅 1）立即回收
    expect(urls.revoked).toEqual(['blob:test/1']);
    expect(reg.liveUrlCount()).toBe(1);
    expect(reg.hasBlob(MEDIA_A)).toBe(false);
    expect(reg.hasBlob(MEDIA_B)).toBe(true);

    reg.purge(MEDIA_A); // 幂等：不新增 revoke
    expect(urls.revoked).toHaveLength(1);
    reg.purge(MEDIA_B);
    expect(reg.liveUrlCount()).toBe(0);
    expect(urls.revoked).toHaveLength(2);
  });

  it('revokeAllUrls（pagehide/工程关闭）撤全部 URL 但保留 Blob 供会话内重建', () => {
    const urls = new CountingUrlFactory();
    const reg = new ObjectUrlRegistry({ urls, unloadTarget: null });
    reg.retain(MEDIA_A, new Blob(['A']));
    reg.retain(MEDIA_B, new Blob(['B']));
    reg.revokeAllUrls();
    expect(reg.liveUrlCount()).toBe(0);
    expect(urls.revoked).toHaveLength(2);
    expect(reg.hasBlob(MEDIA_A)).toBe(true);
    expect(reg.hasBlob(MEDIA_B)).toBe(true);
  });
});

describe('ObjectUrlRegistry.withTempUrl 短租约（TC-PER-015）', () => {
  it('成功路径：create→use(url)→finally revoke，临时 URL 不进计数表', async () => {
    const urls = new CountingUrlFactory();
    const reg = new ObjectUrlRegistry({ urls, unloadTarget: null });
    const used = vi.fn((url: string) => `handled:${url}`);

    const result = await reg.withTempUrl(new Blob(['dl']), used);
    expect(result).toBe('handled:blob:test/1');
    expect(used).toHaveBeenCalledWith('blob:test/1');
    expect(urls.created).toHaveLength(1);
    expect(urls.revoked).toEqual(['blob:test/1']); // 点击完成即释放
    expect(reg.liveUrlCount()).toBe(0); // 非托管租约
  });

  it('use 抛错时仍在 finally revoke，并把错误向上抛', async () => {
    const urls = new CountingUrlFactory();
    const reg = new ObjectUrlRegistry({ urls, unloadTarget: null });
    await expect(
      reg.withTempUrl(new Blob(['dl']), () => {
        throw new Error('download failed');
      }),
    ).rejects.toThrow('download failed');
    expect(urls.revoked).toHaveLength(1);
    expect(reg.liveUrlCount()).toBe(0);
  });
});

describe('ObjectUrlRegistry 页面卸载清理', () => {
  it('构造默认挂 pagehide；触发后 revokeAllUrls；dispose 移除监听', () => {
    const urls = new CountingUrlFactory();
    const target = new FakeUnloadTarget();
    const reg = new ObjectUrlRegistry({ urls, unloadTarget: target });
    expect(target.count('pagehide')).toBe(1);
    reg.retain(MEDIA_A, new Blob(['A']));

    target.fire('pagehide');
    expect(urls.revoked).toHaveLength(1);
    expect(reg.liveUrlCount()).toBe(0);

    reg.dispose();
    expect(target.count('pagehide')).toBe(0);
  });

  it('unloadTarget=null 或 attachUnload=false 时不注册监听', () => {
    const target = new FakeUnloadTarget();
    new ObjectUrlRegistry({
      urls: new CountingUrlFactory(),
      unloadTarget: null,
    });
    expect(target.count('pagehide')).toBe(0);

    const reg2 = new ObjectUrlRegistry({
      urls: new CountingUrlFactory(),
      unloadTarget: target,
      attachUnload: false,
    });
    expect(target.count('pagehide')).toBe(0);
    reg2.dispose();
  });
});

describe('BrowserObjectUrlFactory 真实收口（Node22 全局 URL/Blob）', () => {
  it('create 返回 blob: URL，revoke 不抛（生产浏览器同 API）', () => {
    const factory = new BrowserObjectUrlFactory();
    const url = factory.create(new Blob(['real'])) as string;
    expect(typeof url).toBe('string');
    expect(url.startsWith('blob:')).toBe(true);
    expect(() => factory.revoke(url)).not.toThrow();
  });
});

describe('红线 #5：URL.createObjectURL/revokeObjectURL 仅出现在 object-url-registry.ts', () => {
  it('静态扫描 src 生产代码：调用形态只命中注册表文件（eslint 规则的测试级回归锁）', () => {
    const srcDir = dirname(fileURLToPath(import.meta.url));
    const callPattern = /\bURL\s*\.\s*(createObjectURL|revokeObjectURL)\s*\(/;
    const offenders: string[] = [];

    const walk = (dir: string): void => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const full = join(dir, entry.name);
        if (entry.isDirectory()) {
          walk(full);
        } else if (
          entry.name.endsWith('.ts') &&
          !entry.name.endsWith('.test.ts')
        ) {
          const source = readFileSync(full, 'utf8');
          if (
            callPattern.test(source) &&
            !entry.name.endsWith('object-url-registry.ts')
          ) {
            offenders.push(full);
          }
        }
      }
    };
    walk(srcDir);

    expect(offenders).toEqual([]);
  });
});
