/**
 * IdbProjectStorage 单测（fake-indexeddb；契约 §11/§12，TC-PER-009/011/016/017
 * 的存储端口层证据；E2E 浏览器侧由 QA2-02 经 addInitScript 故障注入覆盖）。
 */
import { IDBFactory, IDBObjectStore } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  CURRENT_PROJECT_KEY,
  type ProjectEnvelope,
  type WarningSink,
} from '@hrvs/core';

import { IdbProjectStorage } from './IdbProjectStorage';
import { buildQuarantineRecord } from './quarantine';
import type { StorageIdbFactory } from './idbHelpers';
import {
  CLIP_1,
  MEDIA_1,
  MEDIA_2,
  MEDIA_3,
  T0,
  makeAssetRecord,
  makeAudioBlock,
  makeBlob,
  makeCaptionBlock,
  makeClip,
  makeEnvelope,
  makeMediaRef,
  makeMusicBlock,
  makeV1Envelope,
  sequentialIds,
} from './testFixtures';

interface Harness {
  storage: IdbProjectStorage;
  factory: IDBFactory;
  now: { value: number };
  warnings: unknown[];
  sink: WarningSink;
}

function setup(lruLimit?: number): Harness {
  const factory = new IDBFactory();
  const now = { value: T0 };
  const warnings: unknown[] = [];
  const sink: WarningSink = {
    emit: (w) => {
      warnings.push(w);
    },
  };
  const storage = new IdbProjectStorage({
    indexedDB: factory as unknown as StorageIdbFactory,
    ids: sequentialIds(),
    clock: { now: () => now.value },
    sink,
    ...(lruLimit === undefined ? {} : { lruLimit }),
  });
  return { storage, factory, now, warnings, sink };
}

/** 不经产品代码直接写 store（模拟 QA idbSeedProject / 损坏数据注入）。 */
async function seedRaw(
  factory: IDBFactory,
  storeName: 'projects' | 'assets',
  value: unknown,
  key?: string,
): Promise<void> {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const req = factory.open('hrvs-studio', 1);
    req.onupgradeneeded = () => {
      const d = req.result;
      if (!d.objectStoreNames.contains('projects')) {
        const s = d.createObjectStore('projects', { keyPath: 'id' });
        s.createIndex('by_updatedAt', 'updatedAt', { unique: false });
      }
      if (!d.objectStoreNames.contains('assets')) {
        d.createObjectStore('assets', { keyPath: 'mediaId' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(storeName, 'readwrite');
      const req =
        key === undefined
          ? tx.objectStore(storeName).put(value)
          : tx.objectStore(storeName).put(value, key);
      req.onsuccess = () => resolve();
      req.onerror = () => reject(req.error);
    });
  } finally {
    db.close();
  }
}

describe('IdbProjectStorage：当前槽位往返（§11.1/§11.2）', () => {
  let h: Harness;
  beforeEach(() => {
    h = setup();
  });
  afterEach(async () => {
    await h.storage.close();
  });

  it('saveCurrent 物理行 id=__current__，loadCurrent 还原完整信封（逻辑 id 归一化）', async () => {
    const envelope = makeEnvelope({
      clips: [makeClip(MEDIA_1)],
      media: [makeMediaRef(MEDIA_1)],
      musicBlocks: [makeMusicBlock()],
      captionBlocks: [makeCaptionBlock()],
    });
    await h.storage.saveCurrent(envelope);

    const rows = await h.storage.debugGetAllProjectRows();
    expect(rows).toHaveLength(1);
    expect(rows[0]?.id).toBe(CURRENT_PROJECT_KEY);
    expect(rows[0]?.name).toBe('演示作品A');

    const loaded = await h.storage.loadCurrent();
    expect(loaded).not.toBeNull();
    expect('ok' in (loaded as object)).toBe(false);
    const restored = loaded as ProjectEnvelope;
    expect(restored.name).toBe('演示作品A');
    expect(restored.captionBlocks[0]?.text).toBe('夏季大促');
    expect(restored.musicBlocks[0]?.musicId).toBe('music-upbeat-commerce');
    expect(restored.captionBlocks[0]?.styleId).toBe('fx-neon-outline');
    expect(restored.musicBlocks[0]?.volume).toBe(40);
    expect(restored.clips).toHaveLength(1);
    expect(restored.clips[0]?.mediaId).toBe(MEDIA_1);
    expect(restored.media[0]?.probeState).toBe('ready');
    // 物理槽键 → 合法逻辑 ProjectId（存储层边界映射）。
    expect(restored.id).toBe('proj_00000000-0000-4000-8000-000000000000');

    const counts = await h.storage.projectCount();
    expect(counts).toEqual({ current: 1, snapshots: 0, quarantined: 0 });
  });

  it('无记录时 loadCurrent 返回 null；onPersistState 发 saving→saved', async () => {
    expect(await h.storage.loadCurrent()).toBeNull();
    const states: string[] = [];
    h.storage.onPersistState((s) => states.push(s));
    await h.storage.saveCurrent(makeEnvelope());
    expect(states).toContain('saving');
    expect(states).toContain('saved');
    expect(h.storage.getPersistState()).toBe('saved');
  });
});

describe('IdbProjectStorage：快照 LRU-20 同事务淘汰 + 级联 GC（§11.4，TC-PER-016）', () => {
  it('连续 21 条快照：恰 20 条，最旧第 1 条被淘汰，__current__ 独立保留', async () => {
    const h = setup(20);
    await h.storage.saveCurrent(makeEnvelope({ name: '当前工程' }));

    const metas: string[] = [];
    for (let i = 1; i <= 21; i += 1) {
      h.now.value = T0 + i * 1000;
      const meta = await h.storage.saveSnapshot(
        makeEnvelope({ name: `快照${i}` }, h.now.value),
      );
      metas.push(meta.id);
      if (i === 21) {
        expect(meta.evictedSnapshotIds).toHaveLength(1);
      } else {
        expect(meta.evictedSnapshotIds).toHaveLength(0);
      }
    }

    const counts = await h.storage.projectCount();
    expect(counts.snapshots).toBe(20);
    expect(counts.current).toBe(1);
    expect(counts.quarantined).toBe(0);

    const rows = await h.storage.debugGetAllProjectRows();
    const ids = rows.map((r) => r.id);
    expect(ids).toContain(CURRENT_PROJECT_KEY);
    expect(ids).not.toContain(metas[0]);
    expect(ids).toContain(metas[20]);
    // 最近 20 条（第 2..21）全部存活。
    for (let i = 1; i < 21; i += 1) {
      expect(ids).toContain(metas[i]);
    }
    await h.storage.close();
  });

  it('淘汰快照独占的 asset 同事务物理删除；__current__ 与其他快照引用的保留', async () => {
    const h = setup(20);

    // A：仅第 1 条快照引用（将被淘汰）；B：__current__ 引用（永不 GC）；
    // C：第 1、2 条快照共享（淘汰第 1 后第 2 仍引用，保留）。
    await h.storage.putAsset(makeAssetRecord(MEDIA_1), makeBlob([1]));
    await h.storage.putAsset(makeAssetRecord(MEDIA_2), makeBlob([2]));
    await h.storage.putAsset(makeAssetRecord(MEDIA_3), makeBlob([3]));

    await h.storage.saveCurrent(
      makeEnvelope({
        name: '当前引用B',
        clips: [makeClip(MEDIA_2, { id: CLIP_1 as never })],
        media: [makeMediaRef(MEDIA_2)],
      }),
    );

    for (let i = 1; i <= 21; i += 1) {
      h.now.value = T0 + i * 1000;
      const clips =
        i === 1
          ? [
              makeClip(MEDIA_1, {
                id: 'clip_11111111-1111-4111-8111-111111111101' as never,
              }),
              makeClip(MEDIA_3, {
                id: 'clip_11111111-1111-4111-8111-111111111102' as never,
              }),
            ]
          : i === 2
            ? [
                makeClip(MEDIA_3, {
                  id: 'clip_11111111-1111-4111-8111-111111111103' as never,
                }),
              ]
            : [];
      const media =
        i === 1
          ? [makeMediaRef(MEDIA_1), makeMediaRef(MEDIA_3)]
          : i === 2
            ? [makeMediaRef(MEDIA_3)]
            : [];
      await h.storage.saveSnapshot(
        makeEnvelope({ name: `快照${i}`, clips, media }, h.now.value),
      );
    }

    // 第 1 条淘汰 → A 独占归零物理删；B 被 current 引用保留；C 被第 2 条快照引用保留。
    expect(await h.storage.idbAssetCount()).toBe(2);
    expect(await h.storage.getAsset(MEDIA_1)).toBeNull();
    expect(await h.storage.getAsset(MEDIA_2)).not.toBeNull();
    expect(await h.storage.getAsset(MEDIA_3)).not.toBeNull();

    const refs = await h.storage.refCounts();
    expect(refs[MEDIA_2]).toBe(1);
    expect(refs[MEDIA_3]).toBe(1);
    expect(refs[MEDIA_1]).toBeUndefined();
    await h.storage.close();
  });
});

describe('IdbProjectStorage：deleteProject 级联 GC（§11.4，TC-PER-011/HOOK-09）', () => {
  it('删除快照：信封删除→重算→独占 asset 物理删，共享 asset 保留', async () => {
    const h = setup();
    await h.storage.putAsset(makeAssetRecord(MEDIA_1), makeBlob());
    await h.storage.putAsset(makeAssetRecord(MEDIA_2), makeBlob());

    const meta = await h.storage.saveSnapshot(
      makeEnvelope({
        clips: [
          makeClip(MEDIA_1, {
            id: 'clip_11111111-1111-4111-8111-111111111111' as never,
          }),
          makeClip(MEDIA_2, {
            id: 'clip_22222222-2222-4222-8222-222222222222' as never,
          }),
        ],
        media: [makeMediaRef(MEDIA_1), makeMediaRef(MEDIA_2)],
      }),
    );
    // MEDIA_2 同时被 __current__ 引用。
    await h.storage.saveCurrent(
      makeEnvelope({
        clips: [makeClip(MEDIA_2)],
        media: [makeMediaRef(MEDIA_2)],
      }),
    );

    await h.storage.deleteProject(meta.id);

    const counts = await h.storage.projectCount();
    expect(counts.snapshots).toBe(0);
    expect(counts.current).toBe(1);
    expect(await h.storage.getAsset(MEDIA_1)).toBeNull();
    expect(await h.storage.getAsset(MEDIA_2)).not.toBeNull();
    await h.storage.close();
  });
});

describe('IdbProjectStorage：损坏隔离与降级（§11.6/§11.7，TC-PER-009/010）', () => {
  it('未知高 schemaVersion → schema-unsupported-high + quarantine 记录 + 删损坏 current', async () => {
    const h = setup();
    await seedRaw(h.factory, 'projects', {
      schemaVersion: 99,
      kind: 'editor',
      id: CURRENT_PROJECT_KEY,
      name: '未来版本',
    });

    const result = await h.storage.loadCurrent();
    expect(result).not.toBeNull();
    expect('ok' in result! && result.ok).toBe(false);
    const failure = result as { ok: false; reason: string };
    expect(failure.reason).toBe('schema-unsupported-high');

    const counts = await h.storage.projectCount();
    expect(counts.current).toBe(0);
    expect(counts.quarantined).toBe(1);

    const rows = await h.storage.debugGetAllProjectRows();
    const q = rows.find((r) => r.kind === 'quarantine');
    expect(q?.id).toMatch(/^quarantine::[0-9a-f-]{36}$/);
    expect(q?.originKey).toBe('__current__');
    expect(q?.detectedSchemaVersion).toBe(99);
    expect(q?.raw).toMatchObject({ schemaVersion: 99 });
    await h.storage.close();
  });

  it('形状损坏（缺字段）→ shape-invalid 并隔离，不抛异常', async () => {
    const h = setup();
    await seedRaw(h.factory, 'projects', {
      schemaVersion: 1,
      kind: 'editor',
      id: CURRENT_PROJECT_KEY,
      name: '缺字段',
    });
    const result = await h.storage.loadCurrent();
    expect((result as { reason: string }).reason).toBe('shape-invalid');
    expect((await h.storage.projectCount()).quarantined).toBe(1);
    await h.storage.close();
  });

  it('损坏 JSON 文本经 parseProjectEnvelopeText 归类 parse-error（§1.9 raw 字符串口径）', async () => {
    // keyPath='id' 的 IDB store 无法直接存放裸字符串（DataError），parse-error 的
    // 字符串原文路径来自外部/迁移输入；此处验证 core 文本解析归类与隔离记录构造衔接。
    const { parseProjectEnvelopeText } = await import('@hrvs/core');
    const parsed = parseProjectEnvelopeText('{not valid json', {
      emit: () => undefined,
    });
    expect(parsed.ok).toBe(false);
    if (parsed.ok) throw new Error('应当解析失败');
    expect(parsed.reason).toBe('parse-error');
    const record = buildQuarantineRecord({
      reason: parsed.reason,
      detail: parsed.detail,
      raw: '{not valid json',
      now: T0,
      ids: sequentialIds(),
    });
    expect(record.raw).toBe('{not valid json');
    expect(record.id).toMatch(/^quarantine::[0-9a-f-]{36}$/);
  });

  it('未知枚举 id 解析期回退首项 + warning（TC-PER-010；M1.5 扩展到块内）', async () => {
    const h = setup();
    const bad = makeEnvelope({
      clips: [makeClip(MEDIA_1)],
      musicBlocks: [makeMusicBlock({ musicId: 'music-unknown-99' as never })],
      captionBlocks: [makeCaptionBlock({ styleId: 'fx-nope' as never })],
    });
    await h.storage.saveCurrent(bad);
    const restored = (await h.storage.loadCurrent()) as ProjectEnvelope;
    expect(restored.musicBlocks[0]?.musicId).toBe('music-upbeat-commerce');
    expect(restored.captionBlocks[0]?.styleId).toBe('fx-explosive-pop');
    const types = h.warnings.map((w) => (w as { type: string }).type);
    expect(types.filter((t) => t === 'unknown-enum-id')).toHaveLength(2);
    await h.storage.close();
  });

  it('v1 历史信封（单例 music/caption）经 loadCurrent 自动迁移为 v2 块数组', async () => {
    const h = setup();
    await seedRaw(h.factory, 'projects', {
      ...makeV1Envelope(),
      id: CURRENT_PROJECT_KEY,
    });
    const restored = (await h.storage.loadCurrent()) as ProjectEnvelope;
    expect(restored.schemaVersion).toBe(2);
    expect(restored.clips[0]?.clipVolume).toBe(100);
    expect(restored.clips[0]?.clipMuted).toBe(false);
    expect(restored.musicBlocks).toEqual([
      {
        id: 'blk_00000000-0000-4000-8000-000000000001',
        kind: 'music',
        musicId: 'music-upbeat-commerce',
        startMs: 0,
        durationMs: 8200,
        volume: 40,
      },
    ]);
    expect(restored.captionBlocks[0]).toMatchObject({
      id: 'blk_00000000-0000-4000-8000-000000000002',
      kind: 'caption',
      text: '夏季大促',
      styleId: 'fx-neon-outline',
      startMs: 0,
      durationMs: 8200,
      posX: 0.5,
      posY: 0.78,
    });
    expect(restored.audioBlocks).toEqual([]);
    expect('musicId' in restored).toBe(false);
    await h.storage.close();
  });

  it('无 indexedDB 环境：loadCurrent 返回 null 且可用性 unavailable（内存降级入口）', async () => {
    // 显式移除全局 indexedDB（node 版本可能预置），保证降级路径确定性。
    const g = globalThis as { indexedDB?: unknown };
    const original = g.indexedDB;
    delete g.indexedDB;
    try {
      const storage = new IdbProjectStorage({ ids: sequentialIds() });
      const states: string[] = [];
      storage.onAvailabilityChange((s) => states.push(s));
      expect(await storage.loadCurrent()).toBeNull();
      expect(storage.getAvailability()).toBe('unavailable');
      expect(states).toContain('unavailable');
    } finally {
      if (original !== undefined) g.indexedDB = original;
    }
  });
});

describe('IdbProjectStorage：§11.8 双源对账恢复（三类必测）', () => {
  it('①两源一致：assets 权威重建，无 missing、无 mismatch', async () => {
    const h = setup();
    const ref = makeMediaRef(MEDIA_1);
    await h.storage.saveCurrent(
      makeEnvelope({ clips: [makeClip(MEDIA_1)], media: [ref] }),
    );
    await h.storage.putAsset(makeAssetRecord(MEDIA_1), makeBlob([9]));

    const result = await h.storage.restoreCurrent();
    expect(result.status).toBe('restored');
    expect(result.reconcile?.missingMediaIds).toEqual([]);
    expect(result.reconcile?.warnings).toHaveLength(0);
    const entry = result.reconcile?.byMediaId.get(MEDIA_1);
    expect(entry?.blobPresent).toBe(true);
    expect(entry?.missing).toBe(false);
    expect(entry?.authority).toBe('assets');
    expect(result.blobs.get(MEDIA_1)).toBeInstanceOf(Blob);
    await h.storage.close();
  });

  it('②信封描述符异于 assets：assets 胜 + 逐字段 mismatch warning；无 Blob 时缺失占位不伪造', async () => {
    const h = setup();
    // 信封侧描述符“新于/异于”assets（探测晚回写时序差）。
    const envelopeRef = makeMediaRef(MEDIA_1, {
      probeState: 'pending',
      durationMs: null,
      name: 'renamed-in-envelope.mp4',
    });
    await h.storage.saveCurrent(
      makeEnvelope({ clips: [makeClip(MEDIA_1)], media: [envelopeRef] }),
    );
    await h.storage.putAsset(
      makeAssetRecord(MEDIA_1, {
        probeState: 'ready',
        durationMs: 12300,
        name: 'authoritative.mp4',
      }),
      makeBlob([9]),
    );

    const result = await h.storage.restoreCurrent();
    const entry = result.reconcile?.byMediaId.get(MEDIA_1);
    expect(entry?.descriptor.name).toBe('authoritative.mp4');
    expect(entry?.descriptor.probeState).toBe('ready');
    expect(entry?.descriptor.durationMs).toBe(12300);
    const mismatchFields = result.reconcile?.warnings
      .filter((w) => w.type === 'asset-descriptor-mismatch')
      .map((w) => (w as { field: string }).field);
    expect(mismatchFields).toContain('name');
    expect(mismatchFields).toContain('probeState');
    expect(mismatchFields).toContain('durationMs');

    // assets 有记录但 Blob 不可读 → missing（禁止伪造可播放 URL）。
    const h2 = setup();
    await h2.storage.saveCurrent(
      makeEnvelope({
        clips: [makeClip(MEDIA_2)],
        media: [makeMediaRef(MEDIA_2)],
      }),
    );
    await seedRaw(h2.factory, 'assets', makeAssetRecord(MEDIA_2)); // 无 blob 字段
    const r2 = await h2.storage.restoreCurrent();
    expect(r2.reconcile?.missingMediaIds).toContain(MEDIA_2);
    expect(r2.reconcile?.byMediaId.get(MEDIA_2)?.blobPresent).toBe(false);
    expect(r2.blobs.has(MEDIA_2)).toBe(false);
    await h.storage.close();
    await h2.storage.close();
  });

  it('③assets 有而信封 media[] 无：不删 Blob、extraInAssets + media[] 哨兵 warning', async () => {
    const h = setup();
    await h.storage.saveCurrent(makeEnvelope({ clips: [], media: [] }));
    await h.storage.putAsset(makeAssetRecord(MEDIA_3), makeBlob([7]));

    const result = await h.storage.restoreCurrent();
    expect(result.reconcile?.extraAssetMediaIds).toEqual([MEDIA_3]);
    const entry = result.reconcile?.byMediaId.get(MEDIA_3);
    expect(entry?.extraInAssets).toBe(true);
    expect(entry?.authority).toBe('assets');
    expect(result.blobs.get(MEDIA_3)).toBeInstanceOf(Blob);
    expect(
      result.reconcile?.warnings.some(
        (w) =>
          w.type === 'asset-descriptor-mismatch' &&
          (w as { field: string }).field === 'media[]',
      ),
    ).toBe(true);
    await h.storage.close();
  });

  it('单条 assets 残缺记录不拖垮全量恢复（§11.8-4）', async () => {
    const h = setup();
    await h.storage.saveCurrent(
      makeEnvelope({
        clips: [makeClip(MEDIA_1)],
        media: [makeMediaRef(MEDIA_1)],
      }),
    );
    // 可入库但字段残缺的 asset 行（有 keyPath mediaId，无 blob/元数据）。
    await seedRaw(h.factory, 'assets', {
      mediaId: 'media_deadbeef-0000-4000-8000-000000000001',
    });
    await h.storage.putAsset(makeAssetRecord(MEDIA_1), makeBlob([1]));
    const result = await h.storage.restoreCurrent();
    expect(result.status).toBe('restored');
    expect(result.reconcile?.byMediaId.has(MEDIA_1)).toBe(true);
    // 残缺行作为 assets 多出条目进入对账（不抛异常），其 Blob 不可用。
    const bad = result.reconcile?.extraAssetMediaIds.includes(
      'media_deadbeef-0000-4000-8000-000000000001' as never,
    );
    expect(bad).toBe(true);
    await h.storage.close();
  });
});

describe('IdbProjectStorage：assets 写入/失败/等待（§11.3/§11.7，HOOK-04/05）', () => {
  it('putAsset→getAsset 元数据一致、getStoredAsset 取 Blob；同 id 幂等覆盖', async () => {
    const h = setup();
    await h.storage.putAsset(makeAssetRecord(MEDIA_1), makeBlob([1, 2]));
    await h.storage.putAsset(
      makeAssetRecord(MEDIA_1, { size: 2 }),
      makeBlob([3, 4]),
    );
    const meta = await h.storage.getAsset(MEDIA_1);
    expect(meta?.size).toBe(2);
    const stored = await h.storage.getStoredAsset(MEDIA_1);
    expect(stored?.blob).toBeInstanceOf(Blob);
    expect(stored?.blob.size).toBe(2);
    expect(await h.storage.idbAssetCount()).toBe(1);
    await h.storage.close();
  });

  it('非 Blob 入参拒绝（io）；配额错误分类为 quota 且 blobState=failed', async () => {
    const h = setup();
    await expect(
      h.storage.putAsset(makeAssetRecord(MEDIA_1), { not: 'blob' }),
    ).rejects.toMatchObject({ name: 'StorageError', kind: 'io' });

    const spy = vi
      .spyOn(IDBObjectStore.prototype, 'put')
      .mockImplementation(() => {
        throw new DOMException(
          'QuotaExceededError (test)',
          'QuotaExceededError',
        );
      });
    await expect(
      h.storage.putAsset(makeAssetRecord(MEDIA_1), makeBlob()),
    ).rejects.toMatchObject({ kind: 'quota' });
    expect(h.storage.blobStorageState(MEDIA_1)).toBe('failed');
    spy.mockRestore();
    await h.storage.close();
  });

  it('waitForPersisted 等待全部在途 put；期间状态 pending，完成后 persisted', async () => {
    const h = setup();
    const p1 = h.storage.putAsset(makeAssetRecord(MEDIA_1), makeBlob([1]));
    const p2 = h.storage.putAsset(makeAssetRecord(MEDIA_2), makeBlob([2]));
    expect(h.storage.blobStorageState(MEDIA_1)).toBe('pending');
    await h.storage.waitForPersisted();
    await Promise.all([p1, p2]);
    expect(h.storage.blobStorageState(MEDIA_1)).toBe('persisted');
    expect(h.storage.blobStorageState(MEDIA_2)).toBe('persisted');
    await h.storage.close();
  });
});

describe('IdbProjectStorage：启动对账 + releaseAssets 孤儿标记（§11.4/§6.2）', () => {
  it('orphanedAt!=null 且零引用 → startupReconcile 物理删除；被引用则清除标记', async () => {
    const h = setup();
    // 孤儿 A：无任何信封引用且已打 orphan 标记。
    await h.storage.putAsset(
      makeAssetRecord(MEDIA_1, { orphanedAt: T0 }),
      makeBlob([1]),
    );
    // B：被 __current__ 引用但误带 orphan 标记 → 启动清除。
    await h.storage.putAsset(
      makeAssetRecord(MEDIA_2, { orphanedAt: T0 }),
      makeBlob([2]),
    );
    await h.storage.saveCurrent(
      makeEnvelope({
        clips: [makeClip(MEDIA_2)],
        media: [makeMediaRef(MEDIA_2)],
      }),
    );

    const report = await h.storage.startupReconcile();
    expect(report.purgedMediaIds).toContain(MEDIA_1);
    expect(report.purgedMediaIds).not.toContain(MEDIA_2);
    expect(await h.storage.idbAssetCount()).toBe(1);
    const b = await h.storage.getAsset(MEDIA_2);
    expect(b?.orphanedAt).toBeNull();
    await h.storage.close();
  });

  it('releaseAssets 对零持久引用 asset 打 orphanedAt（不物理删，undo 窗口）', async () => {
    const h = setup();
    await h.storage.putAsset(makeAssetRecord(MEDIA_3), makeBlob([3]));
    await h.storage.releaseAssets([MEDIA_3]);
    const marked = await h.storage.getAsset(MEDIA_3);
    expect(marked?.orphanedAt).toEqual(expect.any(Number));
    // 标记本身不触发物理删除。
    expect(await h.storage.idbAssetCount()).toBe(1);
    // 下次启动对账才物理清理。
    await h.storage.startupReconcile();
    expect(await h.storage.idbAssetCount()).toBe(0);
    await h.storage.close();
  });
});

describe('M1.5-A1 G1 S2：audioBlock 是持久化引用根（信封计数/删除下降/级联与 LRU 回收）', () => {
  it('信封仅 audioBlock 引用的 media 被计数：orphan 清除、对账不回收', async () => {
    const h = setup();
    // 无 clip 引用 MEDIA_2；仅一条 unlinked audioBlock 引用。
    await h.storage.putAsset(
      makeAssetRecord(MEDIA_2, { orphanedAt: T0 }),
      makeBlob([2]),
    );
    await h.storage.saveCurrent(
      makeEnvelope({
        clips: [],
        media: [makeMediaRef(MEDIA_2)],
        audioBlocks: [
          makeAudioBlock({
            id: 'blk_22222222-2222-4222-a222-222222222222' as never,
            mediaId: MEDIA_2 as never,
          }),
        ],
      }),
    );

    const refs = await h.storage.refCounts();
    expect(refs[MEDIA_2]).toBe(1);

    // 启动对账：误带的 orphan 标记清除，asset 保留。
    const report = await h.storage.startupReconcile();
    expect(report.purgedMediaIds).not.toContain(MEDIA_2);
    expect(await h.storage.idbAssetCount()).toBe(1);
    const asset = await h.storage.getAsset(MEDIA_2);
    expect(asset).not.toBeNull();
    expect(asset?.orphanedAt).toBeNull();
    await h.storage.close();
  });

  it('删除含 unlinked audioBlock 的整快照：仅块引用的独占 asset 同事务级联物理回收', async () => {
    const h = setup();
    await h.storage.putAsset(makeAssetRecord(MEDIA_1), makeBlob([1]));
    const meta = await h.storage.saveSnapshot(
      makeEnvelope({
        clips: [],
        media: [makeMediaRef(MEDIA_1)],
        audioBlocks: [makeAudioBlock()],
      }),
    );
    expect((await h.storage.refCounts())[MEDIA_1]).toBe(1);

    // 模拟块被删除后保存：快照被删，信封不再有 audioBlock 引用 → 级联物理删。
    await h.storage.deleteProject(meta.id);
    expect(await h.storage.getAsset(MEDIA_1)).toBeNull();
    expect((await h.storage.refCounts())[MEDIA_1]).toBeUndefined();
    await h.storage.close();
  });

  it('LRU 淘汰仅 audioBlock 引用的快照：独占 asset 同事务回收', async () => {
    const h = setup(2);
    await h.storage.putAsset(makeAssetRecord(MEDIA_2), makeBlob([2]));

    h.now.value = T0 + 1000;
    const first = await h.storage.saveSnapshot(
      makeEnvelope(
        {
          clips: [],
          media: [makeMediaRef(MEDIA_2)],
          audioBlocks: [
            makeAudioBlock({
              id: 'blk_22222222-2222-4222-a222-222222222222' as never,
              mediaId: MEDIA_2 as never,
            }),
          ],
        },
        h.now.value,
      ),
    );
    expect(first.evictedSnapshotIds).toHaveLength(0);
    expect(await h.storage.getAsset(MEDIA_2)).not.toBeNull();

    // 再存 2 条不引用 MEDIA_2 的快照，LRU=2 → 第 1 条淘汰 → 引用归零物理删。
    for (let i = 2; i <= 3; i += 1) {
      h.now.value = T0 + i * 1000;
      await h.storage.saveSnapshot(
        makeEnvelope({ name: `快照${i}` }, h.now.value),
      );
    }
    expect(await h.storage.getAsset(MEDIA_2)).toBeNull();
    expect((await h.storage.refCounts())[MEDIA_2]).toBeUndefined();
    await h.storage.close();
  });
});
