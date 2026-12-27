/**
 * 持久化调试绑定单测（§12.1；HOOK-02/03/04/05/09）。
 */
import { describe, expect, it, vi } from 'vitest';

import {
  createPersistenceDebugBindings,
  mountPersistenceDebugSurface,
} from './debugBindings';
import type { StorageDebugExtensions } from './debugBindings';
import { makeFakeStorage } from './testHelpers';

function makeDebugStorage() {
  const fake = makeFakeStorage();
  const ext: StorageDebugExtensions = {
    idbAssetCount: vi.fn(async () => 7),
    projectCount: vi.fn(async () => ({
      current: 1,
      snapshots: 20,
      quarantined: 1,
    })),
    refCounts: vi.fn(async () => ({ media_1: 3 })),
    blobStorageState: vi.fn(() => 'persisted' as const),
    waitForPersisted: vi.fn(async () => undefined),
  };
  return { ...fake, storage: Object.assign(fake.storage, ext), ext };
}

describe('createPersistenceDebugBindings', () => {
  it('计数/状态/等待方法透传存储扩展', async () => {
    const d = makeDebugStorage();
    const bindings = createPersistenceDebugBindings({
      storage: d.storage,
      getPersistState: () => 'saved',
      liveUrlCount: () => 2,
      historyDepth: () => ({ past: 4, future: 1 }),
    });

    expect(await bindings.idbAssetCount()).toBe(7);
    expect(await bindings.projectCount()).toEqual({
      current: 1,
      snapshots: 20,
      quarantined: 1,
    });
    expect(await bindings.refCounts()).toEqual({ media_1: 3 });
    expect(bindings.persistState()).toBe('saved');
    expect(bindings.blobStorageState('media_x' as never)).toBe('persisted');
    await expect(bindings.waitForPersisted()).resolves.toBeUndefined();
    expect(bindings.liveUrlCount?.()).toBe(2);
    expect(bindings.historyDepth?.()).toEqual({ past: 4, future: 1 });
  });

  it('deleteProject 透传端口（HOOK-09）', async () => {
    const fake = makeFakeStorage();
    const bindings = createPersistenceDebugBindings({
      storage: fake.storage,
      getPersistState: () => 'idle',
    });
    await bindings.deleteProject('proj_abc');
    expect(fake.deleteProject).toHaveBeenCalledWith('proj_abc');
  });

  it('存储缺扩展时给安全缺省（不抛）', async () => {
    const fake = makeFakeStorage();
    const bindings = createPersistenceDebugBindings({
      storage: fake.storage,
      getPersistState: () => 'idle',
    });
    expect(await bindings.idbAssetCount()).toBe(0);
    expect(await bindings.projectCount()).toEqual({
      current: 0,
      snapshots: 0,
      quarantined: 0,
    });
    expect(await bindings.refCounts()).toEqual({});
    expect(bindings.blobStorageState('m' as never)).toBe('unknown');
    await expect(bindings.waitForPersisted()).resolves.toBeUndefined();
    expect(bindings.liveUrlCount).toBeUndefined();
  });

  it('mountPersistenceDebugSurface 合并到 window.__hrvsDebug（保留既有方法）', () => {
    const g = globalThis as unknown as {
      window: { __hrvsDebug?: Record<string, unknown> };
    };
    g.window.__hrvsDebug = { existing: () => 1 };
    mountPersistenceDebugSurface({ persistState: () => 'saving' } as never);
    expect(g.window.__hrvsDebug?.existing).toBeTypeOf('function');
    expect(g.window.__hrvsDebug?.persistState).toBeTypeOf('function');
    delete g.window.__hrvsDebug;
  });
});
