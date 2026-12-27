/**
 * 纯函数 + InMemoryProjectStorage 单测（键空间/计数/LRU 内存同构语义）。
 */
import { describe, expect, it } from 'vitest';

import { CURRENT_PROJECT_KEY, type ProjectEnvelope } from '@hrvs/core';

import {
  collectEnvelopeMediaIds,
  compareSnapshotRows,
  computePersistedRefCounts,
  isQuarantineRow,
  isSnapshotKey,
  normalizeCurrentRowForParse,
} from './projectKeys';
import { InMemoryProjectStorage } from './InMemoryProjectStorage';
import {
  MEDIA_1,
  MEDIA_2,
  T0,
  makeAssetRecord,
  makeBlob,
  makeClip,
  makeEnvelope,
  makeMediaRef,
  sequentialIds,
} from './testFixtures';

describe('键空间判定（§11.2 三类键不相交）', () => {
  it('isSnapshotKey 覆盖 proj_uuid 与 -batch-i，排除 __current__/quarantine', () => {
    expect(isSnapshotKey('proj_11111111-1111-4111-8111-111111111111')).toBe(
      true,
    );
    expect(
      isSnapshotKey('proj_11111111-1111-4111-8111-111111111111-batch-2'),
    ).toBe(true);
    expect(isSnapshotKey(CURRENT_PROJECT_KEY)).toBe(false);
    expect(
      isSnapshotKey('quarantine::11111111-1111-4111-8111-111111111111'),
    ).toBe(false);
    expect(isSnapshotKey('whatever')).toBe(false);
  });

  it('isQuarantineRow 按 kind 与键双判别', () => {
    expect(isQuarantineRow({ kind: 'quarantine', id: 'x' })).toBe(true);
    expect(
      isQuarantineRow({
        id: 'quarantine::11111111-1111-4111-8111-111111111111',
      }),
    ).toBe(true);
    expect(isQuarantineRow({ kind: 'editor', id: CURRENT_PROJECT_KEY })).toBe(
      false,
    );
  });

  it('normalizeCurrentRowForParse 仅改写 __current__ 的 id', () => {
    const out = normalizeCurrentRowForParse({
      id: CURRENT_PROJECT_KEY,
      name: 'x',
    }) as { id: string };
    expect(out.id).toBe('proj_00000000-0000-4000-8000-000000000000');
    const untouched = normalizeCurrentRowForParse({ id: 'proj_x' }) as {
      id: string;
    };
    expect(untouched.id).toBe('proj_x');
  });

  it('collectEnvelopeMediaIds 跳过 null 并保留重复引用', () => {
    const envelope = makeEnvelope({
      clips: [
        makeClip(MEDIA_1),
        makeClip(MEDIA_1, {
          id: 'clip_22222222-2222-4222-8222-222222222222' as never,
        }),
        makeClip(null, {
          id: 'clip_33333333-3333-4333-8333-333333333333' as never,
          kind: 'ai-placeholder',
          aiPrompt: 'x',
        }),
      ],
    });
    expect(collectEnvelopeMediaIds(envelope)).toEqual([MEDIA_1, MEDIA_1]);
  });

  it('computePersistedRefCounts 扫描全部 editor 行（current+快照），跳过隔离', () => {
    const rows = [
      {
        kind: 'editor',
        id: CURRENT_PROJECT_KEY,
        clips: [makeClip(MEDIA_1)],
      },
      {
        kind: 'editor',
        id: 'proj_11111111-1111-4111-8111-111111111111',
        clips: [makeClip(MEDIA_1), makeClip(MEDIA_2)],
      },
      { kind: 'quarantine', id: 'quarantine::x', clips: [makeClip(MEDIA_2)] },
    ];
    const counts = computePersistedRefCounts(rows);
    expect(counts.get(MEDIA_1)).toBe(2);
    expect(counts.get(MEDIA_2)).toBe(1); // 隔离记录不计
  });

  it('compareSnapshotRows 按 updatedAt 升序、同时间按 id', () => {
    const a = { id: 'a', updatedAt: '2026-12-25T08:00:02.000Z' };
    const b = { id: 'b', updatedAt: '2026-12-25T08:00:01.000Z' };
    expect(compareSnapshotRows(a, b)).toBeGreaterThan(0);
    expect(
      compareSnapshotRows(
        { id: 'a', updatedAt: 't' },
        { id: 'b', updatedAt: 't' },
      ),
    ).toBeLessThan(0);
  });
});

describe('InMemoryProjectStorage：降级实现同构语义', () => {
  function make(): InMemoryProjectStorage {
    return new InMemoryProjectStorage({
      ids: sequentialIds(),
      clock: { now: () => T0 },
    });
  }

  it('current 往返 + 可用性恒 unavailable（横幅驱动）', async () => {
    const s = make();
    expect(s.getAvailability()).toBe('unavailable');
    await s.saveCurrent(makeEnvelope({ clips: [makeClip(MEDIA_1)] }));
    const loaded = (await s.loadCurrent()) as ProjectEnvelope;
    expect(loaded.clips[0]?.mediaId).toBe(MEDIA_1);
    expect(s.debugCurrentRow()?.id).toBe(CURRENT_PROJECT_KEY);
  });

  it('LRU 21 条 → 20 条并 GC 独占 asset', async () => {
    const s = make();
    await s.putAsset(makeAssetRecord(MEDIA_1), makeBlob([1]));
    for (let i = 0; i < 21; i += 1) {
      await s.saveSnapshot(
        makeEnvelope({
          name: `s${i}`,
          clips: i === 0 ? [makeClip(MEDIA_1)] : [],
          media: i === 0 ? [makeMediaRef(MEDIA_1)] : [],
        }),
      );
    }
    expect((await s.projectCount()).snapshots).toBe(20);
    // 第 1 条（唯一引用 MEDIA_1）被淘汰后 asset 归零删除。
    expect(await s.idbAssetCount()).toBe(0);
  });

  it('deleteProject 与启动孤儿清理', async () => {
    const s = make();
    await s.putAsset(makeAssetRecord(MEDIA_2, { orphanedAt: T0 }), makeBlob());
    const report = await s.startupReconcile();
    expect(report.purgedMediaIds).toContain(MEDIA_2);

    await s.putAsset(makeAssetRecord(MEDIA_1), makeBlob());
    const meta = await s.saveSnapshot(
      makeEnvelope({ clips: [makeClip(MEDIA_1)] }),
    );
    await s.deleteProject(meta.id);
    expect(await s.idbAssetCount()).toBe(0);
  });

  it('restoreCurrent 返回对账结果与 Blob', async () => {
    const s = make();
    await s.saveCurrent(
      makeEnvelope({
        clips: [makeClip(MEDIA_1)],
        media: [makeMediaRef(MEDIA_1)],
      }),
    );
    await s.putAsset(makeAssetRecord(MEDIA_1), makeBlob([9]));
    const r = await s.restoreCurrent();
    expect(r.status).toBe('restored');
    expect(r.reconcile?.missingMediaIds).toEqual([]);
    expect(r.blobs.get(MEDIA_1)).toBeInstanceOf(Blob);
  });
});
