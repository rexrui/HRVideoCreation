/**
 * restoreOnBoot 单测（§11.4 启动对账 + §11.6/§11.8 恢复分支；TC-PER-009 不白屏）。
 */
import { describe, expect, it, vi } from 'vitest';

import { reconcileMediaSources } from '@hrvs/core';
import type { ProjectStoragePort } from '@hrvs/core';

import { restoreOnBoot } from './restore';
import type { RestorableStorage, RestoreLike } from './restore';
import {
  MEDIA_1,
  makeEnvelope,
  makeFakeStorage,
  makeMediaRefShim,
} from './testHelpers';

function port(over: Partial<ProjectStoragePort> = {}): ProjectStoragePort {
  return { ...makeFakeStorage().storage, ...over };
}

describe('restoreOnBoot', () => {
  it('空库：先 startupReconcile 再返回 empty', async () => {
    const startupReconcile = vi.fn(async () => ({ purgedMediaIds: [] }));
    const storage = {
      ...port(),
      startupReconcile,
      restoreCurrent: async (): Promise<RestoreLike> => ({
        status: 'empty',
        envelope: null,
        failure: null,
        reconcile: null,
        blobs: new Map(),
      }),
    } as RestorableStorage;

    const result = await restoreOnBoot(storage);
    expect(startupReconcile).toHaveBeenCalledTimes(1);
    expect(result.kind).toBe('empty');
    expect(result.project).toBeNull();
  });

  it('restored：信封→Project，透传对账 missing/warnings/blobs', async () => {
    const envelope = makeEnvelope({
      clips: [
        {
          id: 'clip_11111111-1111-4111-8111-111111111111',
          kind: 'video',
          name: 'a.mp4',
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
      media: [makeMediaRefShim()],
    });
    const reconcile = reconcileMediaSources({
      envelopeMedia: envelope.media,
      assets: [],
    });
    const blob = new Blob([new Uint8Array([1])], { type: 'video/mp4' });
    const storage = {
      ...port(),
      startupReconcile: vi.fn(async () => undefined),
      restoreCurrent: async (): Promise<RestoreLike> => ({
        status: 'restored',
        envelope,
        failure: null,
        reconcile,
        blobs: new Map([[MEDIA_1, blob]]),
      }),
    } as RestorableStorage;

    const result = await restoreOnBoot(storage);
    expect(result.kind).toBe('restored');
    expect(result.project?.clips).toHaveLength(1);
    expect(result.envelope?.name).toBe('演示作品A');
    expect(result.missingMediaIds).toContain(MEDIA_1);
    expect(result.warnings.some((w) => w.type === 'missing-asset')).toBe(true);
    expect(result.blobs.get(MEDIA_1)).toBe(blob);
  });

  it('failure：返回类型化 failure，project 为 null（UI 走空工程+横幅）', async () => {
    const storage = {
      ...port(),
      restoreCurrent: async (): Promise<RestoreLike> => ({
        status: 'failure',
        envelope: null,
        failure: {
          ok: false,
          reason: 'schema-unsupported-high',
          detail: 'v99',
        },
        reconcile: null,
        blobs: new Map(),
      }),
    } as RestorableStorage;
    const result = await restoreOnBoot(storage);
    expect(result.kind).toBe('failure');
    expect(result.failure?.reason).toBe('schema-unsupported-high');
    expect(result.project).toBeNull();
  });

  it('无 restoreCurrent 时走 loadCurrent 退化路径（有信封→restored）', async () => {
    const envelope = makeEnvelope({ name: '退化路径' });
    const storage = port({
      loadCurrent: vi.fn(async () => envelope),
    });
    const result = await restoreOnBoot(storage);
    expect(result.kind).toBe('restored');
    expect(result.project?.name).toBe('退化路径');
  });

  it('退化路径 loadCurrent 返回 failure → kind=failure；null → empty', async () => {
    const bad = port({
      loadCurrent: vi.fn(async () => ({
        ok: false as const,
        reason: 'shape-invalid' as const,
        detail: 'x',
      })),
    });
    expect((await restoreOnBoot(bad)).kind).toBe('failure');

    const empty = port({ loadCurrent: vi.fn(async () => null) });
    expect((await restoreOnBoot(empty)).kind).toBe('empty');
  });

  it('startupReconcile 抛错不阻断恢复；restoreCurrent 抛错收敛为 failure 不抛穿', async () => {
    const storage = {
      ...port(),
      startupReconcile: async () => {
        throw new Error('idb locked');
      },
      restoreCurrent: async () => {
        throw new Error('boom');
      },
    } as unknown as RestorableStorage;
    const result = await restoreOnBoot(storage);
    expect(result.kind).toBe('failure');
    expect(result.failure?.reason).toBe('parse-error');
  });
});
