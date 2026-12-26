/**
 * bootDefaultServices 启动装配测试（DEV5-04 最终装配；TC-PER-001/002 组合根侧）：
 * - restoreOnBoot 恢复 __current__ 文档 → 用恢复文档建内核；
 * - 恢复 Blob 经 ObjectUrlRegistry.retain 重建 URL；
 * - 信封 media[] 描述符灌回内核媒体表；
 * - IDB unavailable → InMemoryProjectStorage 降级 + unavailable 横幅；
 * - 恢复 failure → corrupt 横幅，应用仍以空工程启动（不白屏）。
 */
import { describe, expect, it, vi } from 'vitest';

import type { ProjectStoragePort, SavedProjectMeta } from '@hrvs/core';
import { ObjectUrlRegistry } from '@hrvs/media';
import { InMemoryProjectStorage } from '@hrvs/storage';

import { bootDefaultServices } from '../bootstrap';
import type { RestoreLike } from '../features/persistence/restore';
import {
  makeNonEmptyEnvelope,
  MEDIA_1,
} from '../features/persistence/testHelpers';

type FakeStorage = ProjectStoragePort & {
  getAvailability(): 'unknown' | 'available' | 'unavailable';
  onAvailabilityChange: ReturnType<typeof vi.fn>;
  restoreCurrent(): Promise<RestoreLike>;
  startupReconcile(): Promise<unknown>;
};

function fakeStorage(
  restore: RestoreLike,
  availability: 'unknown' | 'available' | 'unavailable' = 'available',
): FakeStorage {
  return {
    getAvailability: () => availability,
    onAvailabilityChange: vi.fn(() => () => undefined),
    onPersistState: vi.fn(() => () => undefined),
    loadCurrent: vi.fn(async () => null),
    saveCurrent: vi.fn(async () => undefined),
    saveSnapshot: vi.fn(async (): Promise<SavedProjectMeta> => ({
      id: 'proj_snapshot' as SavedProjectMeta['id'],
      updatedAt: new Date().toISOString(),
      evictedSnapshotIds: [],
    })),
    deleteProject: vi.fn(async () => undefined),
    getAsset: vi.fn(async () => null),
    putAsset: vi.fn(async () => undefined),
    releaseAssets: vi.fn(async () => undefined),
    startupReconcile: vi.fn(async () => ({
      purgedMediaIds: [],
      refCounts: new Map(),
    })),
    restoreCurrent: vi.fn(async () => restore),
  };
}

function fakeRegistry(): ObjectUrlRegistry {
  return new ObjectUrlRegistry({
    urls: { create: () => 'blob:boot-restored', revoke: vi.fn() },
    unloadTarget: null,
  });
}

const EMPTY_RESTORE: RestoreLike = {
  status: 'empty',
  envelope: null,
  failure: null,
  reconcile: null,
  blobs: new Map(),
};

describe('bootDefaultServices（启动恢复 + 降级组合根）', () => {
  it('恢复文档/描述符/Blob URL：内核持有恢复工程，注册表重建可播放租约，资产同步补写', async () => {
    const envelope = makeNonEmptyEnvelope();
    const storage = fakeStorage({
      status: 'restored',
      envelope,
      failure: null,
      reconcile: null,
      blobs: new Map([[MEDIA_1, new Blob(['fixture'], { type: 'video/mp4' })]]),
    });
    const registry = fakeRegistry();

    const result = await bootDefaultServices({
      storage,
      registry,
      attachDebugSurface: false,
    });

    expect(result.memoryDegraded).toBe(false);
    expect(result.initialBanner).toBeNull();
    expect(result.restored.kind).toBe('restored');

    // 文档恢复进内核（名称/片段与 __current__ 一致）。
    expect(result.services.kernel.getDocument().name).toBe('演示作品A');
    expect(result.services.kernel.getDocument().clips).toHaveLength(1);
    expect(result.services.kernel.getDocument().clips[0]?.mediaId).toBe(
      MEDIA_1,
    );

    // Blob URL 重建：播放器 resolveSource 经 getUrl 拿到 blob: 租约。
    expect(result.services.urlRegistry.getUrl(MEDIA_1)).toBe(
      'blob:boot-restored',
    );
    expect(
      result.services.urlRegistry.refCount(MEDIA_1),
    ).toBeGreaterThanOrEqual(1);

    // 信封媒体描述符灌回内核媒体表（再保存/导出 MediaRef 来源）。
    expect(result.services.kernel.getMediaDescriptor(MEDIA_1)?.name).toBe(
      'opening.mp4',
    );

    // 资产同步器对恢复资产执行一次 putAsset（恢复重写，清陈旧 orphan 标记）。
    await vi.waitFor(() =>
      expect(storage.putAsset).toHaveBeenCalledWith(
        expect.objectContaining({ mediaId: MEDIA_1, orphanedAt: null }),
        expect.any(Blob),
      ),
    );
  });

  it('IDB unavailable：切换 InMemoryProjectStorage 并给 unavailable 横幅', async () => {
    const storage = fakeStorage(EMPTY_RESTORE, 'unavailable');
    const result = await bootDefaultServices({
      storage,
      registry: fakeRegistry(),
      attachDebugSurface: false,
    });

    expect(result.memoryDegraded).toBe(true);
    expect(result.initialBanner?.state).toBe('unavailable');
    expect(result.services.storage).toBeInstanceOf(InMemoryProjectStorage);
  });

  it('恢复 failure（损坏隔离）：corrupt 横幅 + 空工程启动，不抛穿', async () => {
    const storage = fakeStorage({
      ...EMPTY_RESTORE,
      status: 'failure',
      failure: {
        ok: false,
        reason: 'corrupt-json',
        detail: '模拟损坏',
      },
    });
    const result = await bootDefaultServices({
      storage,
      registry: fakeRegistry(),
      attachDebugSurface: false,
    });

    expect(result.restored.kind).toBe('failure');
    expect(result.initialBanner?.state).toBe('corrupt');
    expect(result.services.kernel.getDocument().clips).toEqual([]);
    expect(result.services.kernel.getDocument().name).toBe('新建视频');
  });
});
