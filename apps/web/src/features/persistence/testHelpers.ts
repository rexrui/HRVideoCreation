/**
 * persistence 特性单测共享 fake/构造器（仅测试引用）。
 * 特性只依赖 @hrvs/core 端口，故不 import @hrvs/storage（apps/web 包边界）。
 */
import { vi } from 'vitest';
import type {
  MediaRef,
  PersistState,
  ProjectEnvelope,
  ProjectStoragePort,
  SavedProjectMeta,
} from '@hrvs/core';

export const T0 = Date.UTC(2026, 11, 25, 8, 0, 0);
export const MEDIA_1 = 'media_11111111-1111-4111-8111-111111111111' as const;

export function makeEnvelope(
  over: Partial<ProjectEnvelope> = {},
): ProjectEnvelope {
  const iso = new Date(T0).toISOString();
  return {
    schemaVersion: 2,
    kind: 'editor',
    id: 'proj_11111111-1111-4111-8111-111111111111',
    name: '演示作品A',
    merchant: { id: 'demo', name: '演示商家' },
    clips: [],
    media: [],
    musicBlocks: [],
    audioBlocks: [],
    captionBlocks: [],
    createdAt: iso,
    updatedAt: iso,
    ...over,
  };
}

export interface FakeStorage {
  readonly storage: ProjectStoragePort;
  readonly saveCurrent: ReturnType<typeof vi.fn>;
  readonly saveSnapshot: ReturnType<typeof vi.fn>;
  readonly deleteProject: ReturnType<typeof vi.fn>;
  readonly persistListeners: Set<(s: PersistState) => void>;
  failNextSaveCurrent?: (error: unknown) => void;
}

export function makeFakeStorage(): FakeStorage {
  const persistListeners = new Set<(s: PersistState) => void>();
  let failCurrent: unknown;
  const saveCurrent = vi.fn(async () => {
    if (failCurrent !== undefined) {
      const err = failCurrent;
      failCurrent = undefined;
      throw err;
    }
  });
  const saveSnapshot = vi.fn(async (): Promise<SavedProjectMeta> => ({
    id: 'proj_22222222-2222-4222-8222-222222222222',
    updatedAt: new Date(T0 + 1000).toISOString(),
    evictedSnapshotIds: [],
  }));
  const deleteProject = vi.fn(async () => undefined);

  const storage: ProjectStoragePort = {
    loadCurrent: vi.fn(async () => null),
    saveCurrent,
    saveSnapshot,
    deleteProject,
    getAsset: vi.fn(async () => null),
    putAsset: vi.fn(async () => undefined),
    releaseAssets: vi.fn(async () => undefined),
    onPersistState: (cb) => {
      persistListeners.add(cb);
      return () => {
        persistListeners.delete(cb);
      };
    },
  };

  return {
    storage,
    saveCurrent,
    saveSnapshot,
    deleteProject,
    persistListeners,
    failNextSaveCurrent: (error: unknown) => {
      failCurrent = error;
    },
  };
}

/** 构造与 MEDIA_1 配套的合法 MediaRef（恢复对账测试）。 */
export function makeMediaRefShim(over: Partial<MediaRef> = {}): MediaRef {
  return {
    mediaId: MEDIA_1 as MediaRef['mediaId'],
    name: 'opening.mp4',
    mime: 'video/mp4',
    size: 100,
    ext: 'mp4',
    probeState: 'ready',
    durationMs: 5000,
    width: 1080,
    height: 1920,
    createdAt: T0,
    ...over,
  };
}

/** 构造含一个视频片段的非空信封（保存动作正向路径）。 */
export function makeNonEmptyEnvelope(): ProjectEnvelope {
  return makeEnvelope({
    clips: [
      {
        id: 'clip_11111111-1111-4111-8111-111111111111',
        kind: 'video',
        name: 'opening.mp4',
        startMs: 0,
        endMs: 5000,
        mediaId: MEDIA_1,
        aiPrompt: null,
        trimState: 'untrimmed',
        trimAdjustedByProbe: false,
        clipVolume: 100,
        clipMuted: false,
      },
    ],
    media: [
      {
        mediaId: MEDIA_1,
        name: 'opening.mp4',
        mime: 'video/mp4',
        size: 100,
        ext: 'mp4',
        probeState: 'ready',
        durationMs: 5000,
        width: 1080,
        height: 1920,
        createdAt: T0,
      },
    ],
  });
}
