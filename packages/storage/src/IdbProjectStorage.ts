/**
 * IdbProjectStorage —— ProjectStoragePort 的 IndexedDB v1 实现（数据契约 §9.1/§11；
 * ADR-0008）。本类是 @hrvs/storage 的唯一物理 IO 收口：
 *
 * - projects store：`__current__` 单例（物理 id 同键，见 projectKeys.ts 映射说明）、
 *   `proj_<uuid>`/`-batch-i` 显式快照（LRU-20 同事务淘汰+级联 GC）、`quarantine::*` 隔离；
 * - assets store：MediaAssetRecord 元数据 + 包内 StoredAssetRecord.blob（Blob 不出包）；
 * - 恢复：loadCurrent 类型化失败 + 隔离写；restoreCurrent 消费 core reconcileMediaSources
 *   （§11.8 双源权威），Blob 有无以 assets store 为准，不伪造可播放 URL；
 * - 健康面：IDB 打不开/被禁 → availability='unavailable'，调用方切 InMemoryProjectStorage
 *   内存降级（§11.7）；
 * - 调试面：idbAssetCount/projectCount/refCounts/blobStorageState/waitForPersisted
 *   供 window.__hrvsDebug（§12.1/HOOK-02/04/05/09），debug 面挂载归 apps/web。
 */
import { SAVED_PROJECT_LRU } from '@hrvs/constants';
import {
  IDB_DB_NAME,
  IDB_DB_VERSION,
  IDB_INDEX_PROJECTS_BY_UPDATED_AT,
  IDB_STORE_ASSETS,
  IDB_STORE_PROJECTS,
  IDB_V1_MIGRATION,
  parseProjectEnvelope,
  parseProjectEnvelopeText,
  reconcileMediaSources,
  CURRENT_PROJECT_KEY,
  StorageError,
} from '@hrvs/core';
import type {
  BlobStorageState,
  Clock,
  IdGenerator,
  IdbDatabaseLike,
  IdbTransactionLike,
  LoadFailure,
  MediaAssetRecord,
  MediaId,
  PersistState,
  ProjectEnvelope,
  ProjectStoragePort,
  QuarantineRecord,
  ReconcileAssetSource,
  ReconcileMediaResult,
  SavedProjectMeta,
  WarningSink,
} from '@hrvs/core';

import {
  getGlobalIdbFactory,
  indexGetAllSorted,
  runTransaction,
  storeCount,
  storeDelete,
  storeGet,
  storeGetAll,
  storePut,
  type StorageIdbFactory,
} from './idbHelpers';
import { toStorageError } from './errors';
import { buildQuarantineRecord } from './quarantine';
import {
  compareSnapshotRows,
  computePersistedRefCounts,
  isEditorRow,
  isQuarantineRow,
  isSnapshotKey,
  normalizeCurrentRowForParse,
  type ProjectsRow,
} from './projectKeys';

/** assets store 物理记录：core 元数据 + 包内 Blob 字段（不跨包导出）。 */
export type StoredAssetRecord = MediaAssetRecord & {
  readonly blob: Blob;
};

/** 存储健康态：unknown=尚未尝试打开；available=IDB 可用；unavailable=需内存降级。 */
export type StorageAvailability = 'unknown' | 'available' | 'unavailable';

/** 启动全量对账报告（§11.4 末段）。 */
export interface StartupReconcileReport {
  /** 本次启动物理删除的 orphanedAt!=null 且引用计数为 0 的 asset。 */
  readonly purgedMediaIds: readonly MediaId[];
  /** 对账后的持久化引用计数（mediaId → 被引用 clips 数）。 */
  readonly refCounts: ReadonlyMap<MediaId, number>;
}

/** restoreCurrent 的类型化结果（含 §11.8 对账产物与可重建 URL 的 Blob）。 */
export interface RestoreCurrentResult {
  readonly status: 'empty' | 'restored' | 'failure';
  readonly envelope: ProjectEnvelope | null;
  readonly failure: LoadFailure | null;
  readonly reconcile: ReconcileMediaResult | null;
  /** 仅含 blobPresent=true 的资产；调用方据此经 ObjectUrlRegistry.retain 重建 URL。 */
  readonly blobs: ReadonlyMap<MediaId, Blob>;
  /** 本次 loadCurrent 新写入的隔离记录（若有）。 */
  readonly quarantined: QuarantineRecord | null;
}

const EMPTY_RESTORE: RestoreCurrentResult = {
  status: 'empty',
  envelope: null,
  failure: null,
  reconcile: null,
  blobs: new Map(),
  quarantined: null,
};

const noopWarningSink: WarningSink = { emit: () => undefined };

/** 默认 IdGenerator：浏览器/Node22 均有 crypto.randomUUID。 */
function defaultIdGenerator(): IdGenerator {
  return { next: () => globalThis.crypto.randomUUID() };
}

function defaultClock(): Clock {
  return { now: () => Date.now() };
}

function stripBlob(row: StoredAssetRecord): MediaAssetRecord {
  // 显式枚举元数据字段，避免 blob 被展开进返回对象（core 类型零 Blob）。
  return {
    mediaId: row.mediaId,
    name: row.name,
    mime: row.mime,
    size: row.size,
    ext: row.ext,
    durationMs: row.durationMs,
    width: row.width,
    height: row.height,
    probeState: row.probeState,
    createdAt: row.createdAt,
    orphanedAt: row.orphanedAt,
  };
}

export interface IdbProjectStorageOptions {
  readonly dbName?: string;
  readonly dbVersion?: number;
  readonly clock?: Clock;
  readonly ids?: IdGenerator;
  readonly sink?: WarningSink;
  /** 注入 IDBFactory（单测 fake-indexeddb；默认 globalThis.indexedDB）。 */
  readonly indexedDB?: StorageIdbFactory;
  /** LRU 上限（默认契约常量 SAVED_PROJECT_LRU=20；仅测试覆盖）。 */
  readonly lruLimit?: number;
}

export class IdbProjectStorage implements ProjectStoragePort {
  private readonly dbName: string;
  private readonly dbVersion: number;
  private readonly clock: Clock;
  private readonly ids: IdGenerator;
  private readonly sink: WarningSink;
  private readonly injectedFactory: StorageIdbFactory | undefined;
  private readonly lruLimit: number;

  private db: IDBDatabase | null = null;
  private dbPromise: Promise<IDBDatabase> | null = null;
  private availability: StorageAvailability = 'unknown';
  private readonly availabilityListeners = new Set<
    (state: StorageAvailability) => void
  >();

  private persistState: PersistState = 'idle';
  private readonly persistListeners = new Set<(state: PersistState) => void>();

  /** 单 Blob 落盘运行时态（HOOK-04；putAsset 写入路径维护）。 */
  private readonly blobStates = new Map<MediaId, BlobStorageState>();
  /** 在途 put（HOOK-05 waitForPersisted）。 */
  private readonly inflightPuts = new Set<Promise<void>>();
  private lastQuarantine: QuarantineRecord | null = null;

  constructor(options: IdbProjectStorageOptions = {}) {
    this.dbName = options.dbName ?? IDB_DB_NAME;
    this.dbVersion = options.dbVersion ?? IDB_DB_VERSION;
    this.clock = options.clock ?? defaultClock();
    this.ids = options.ids ?? defaultIdGenerator();
    this.sink = options.sink ?? noopWarningSink;
    this.injectedFactory = options.indexedDB;
    this.lruLimit = options.lruLimit ?? SAVED_PROJECT_LRU;
  }

  // ── 健康面（storage 包扩展，非 ProjectStoragePort 成员）─────────────────

  getAvailability(): StorageAvailability {
    return this.availability;
  }

  onAvailabilityChange(cb: (state: StorageAvailability) => void): () => void {
    this.availabilityListeners.add(cb);
    cb(this.availability);
    return () => {
      this.availabilityListeners.delete(cb);
    };
  }

  private setAvailability(state: StorageAvailability): void {
    if (this.availability === state) return;
    this.availability = state;
    for (const cb of this.availabilityListeners) cb(state);
  }

  // ── 连接管理（§11.5 versionchange/blocked）──────────────────────────────

  private ensureDb(): Promise<IDBDatabase> {
    if (this.db) return Promise.resolve(this.db);
    if (this.dbPromise) return this.dbPromise;

    const factory = this.injectedFactory ?? getGlobalIdbFactory();
    if (!factory) {
      this.setAvailability('unavailable');
      return Promise.reject(
        new StorageError(
          'blocked',
          '当前环境无可用 indexedDB（被禁用/隐私模式），应切换内存降级模式',
        ),
      );
    }

    const promise = new Promise<IDBDatabase>((resolve, reject) => {
      const req = factory.open(this.dbName, this.dbVersion);
      req.onupgradeneeded = () => {
        // 复用 core 冻结的 v1 迁移注册表条目（双 store + by_updatedAt 索引，§11.1/§11.5）。
        IDB_V1_MIGRATION.upgrade(
          req.transaction as unknown as IdbTransactionLike,
          req.result as unknown as IdbDatabaseLike,
        );
      };
      req.onsuccess = () => {
        const db = req.result;
        // 他标签页请求升级（versionchange）：关闭本连接并清缓存，下次操作重连（§11.5）。
        db.onversionchange = () => {
          db.close();
          if (this.db === db) {
            this.db = null;
            this.dbPromise = null;
          }
        };
        this.db = db;
        this.setAvailability('available');
        resolve(db);
      };
      req.onerror = () => {
        this.setAvailability('unavailable');
        reject(toStorageError(req.error ?? new Error('IndexedDB open failed')));
      };
      req.onblocked = () => {
        this.setAvailability('unavailable');
        reject(
          new StorageError(
            'blocked',
            'IndexedDB 打开被阻塞：请关闭使用旧版本库的其他标签页',
          ),
        );
      };
    });

    this.dbPromise = promise;
    promise.catch(() => {
      // 允许后续操作重试打开（如故障恢复后）。
      if (this.dbPromise === promise) this.dbPromise = null;
    });
    return promise;
  }

  /** 关闭连接（测试隔离/HMR/工程关闭）。 */
  async close(): Promise<void> {
    if (this.db) {
      this.db.close();
      this.db = null;
    }
    this.dbPromise = null;
  }

  // ── 持久化状态（§9.1 onPersistState；HOOK-04）──────────────────────────

  onPersistState(cb: (state: PersistState) => void): () => void {
    this.persistListeners.add(cb);
    cb(this.persistState);
    return () => {
      this.persistListeners.delete(cb);
    };
  }

  private setPersistState(state: PersistState): void {
    if (this.persistState === state) return;
    this.persistState = state;
    for (const cb of this.persistListeners) cb(state);
  }

  /** 调试面同步读取当前状态（§12.1 persistState()）。 */
  getPersistState(): PersistState {
    return this.persistState;
  }

  // ── 当前工程槽位（§9.1/§11.2/§11.6）────────────────────────────────────

  async loadCurrent(): Promise<ProjectEnvelope | LoadFailure | null> {
    let db: IDBDatabase;
    try {
      db = await this.ensureDb();
    } catch {
      // IDB 打不开/被禁：健康面已置 unavailable；端口不抛到 UI，调用方走内存降级（§11.7）。
      return null;
    }

    let raw: unknown;
    try {
      raw = await runTransaction(db, [IDB_STORE_PROJECTS], 'readonly', (tx) =>
        storeGet<unknown>(
          tx.objectStore(IDB_STORE_PROJECTS),
          CURRENT_PROJECT_KEY,
        ),
      );
    } catch {
      // 当前信封单记录读取失败：不白屏；置 failed 并按无当前工程进入空态（§11.6-4 同原则）。
      this.setPersistState('failed');
      return null;
    }

    if (raw === undefined || raw === null) return null;

    // 防御：__current__ 槽位出现隔离记录（不应发生）→ 按 shape-invalid 再隔离。
    if (
      typeof raw === 'object' &&
      raw !== null &&
      isQuarantineRow(raw as ProjectsRow)
    ) {
      return this.quarantineCurrent(
        raw,
        'shape-invalid',
        '__current__ 槽位出现 quarantine 记录',
      );
    }

    // 路径 A：物理值是 JSON 文本（QA/外部直写可能），走文本解析（parse-error 保留原字符串）。
    if (typeof raw === 'string') {
      const parsed = parseProjectEnvelopeText(raw, this.sink, this.ids);
      if (!parsed.ok) {
        return this.quarantineCurrent(raw, parsed.reason, parsed.detail);
      }
      return parsed.envelope;
    }

    // 路径 B：对象记录；先做物理键→逻辑 id 归一化，再过唯一反序列化入口。
    const normalized = normalizeCurrentRowForParse(raw);
    const parsed = parseProjectEnvelope(normalized, this.sink, this.ids);
    if (!parsed.ok) {
      return this.quarantineCurrent(raw, parsed.reason, parsed.detail);
    }
    return parsed.envelope;
  }

  /** 写隔离记录并原子删除损坏的 __current__（§1.9/§11.7；不直接删用户数据）。 */
  private async quarantineCurrent(
    raw: unknown,
    reason: LoadFailure['reason'],
    detail: string,
  ): Promise<LoadFailure> {
    const failure: LoadFailure = { ok: false, reason, detail };
    try {
      const record = buildQuarantineRecord({
        reason,
        detail,
        raw,
        originKey: CURRENT_PROJECT_KEY,
        now: this.clock.now(),
        ids: this.ids,
      });
      this.lastQuarantine = record;
      const db = await this.ensureDb();
      await runTransaction(db, [IDB_STORE_PROJECTS], 'readwrite', (tx) => {
        const store = tx.objectStore(IDB_STORE_PROJECTS);
        return Promise.all([
          storePut(store, record),
          storeDelete(store, CURRENT_PROJECT_KEY),
        ]);
      });
    } catch {
      // 隔离写本身失败（如 IDB 彻底不可用）：类型化结果仍返回，UI 走空工程+横幅。
      this.setPersistState('failed');
    }
    return failure;
  }

  async saveCurrent(envelope: ProjectEnvelope): Promise<void> {
    this.setPersistState('saving');
    try {
      const db = await this.ensureDb();
      // 物理键即 keyPath id：__current__ 槽位行 id 落为 '__current__'（见 projectKeys.ts）。
      const row: ProjectEnvelope = {
        ...envelope,
        id: CURRENT_PROJECT_KEY as ProjectEnvelope['id'],
      };
      await runTransaction(db, [IDB_STORE_PROJECTS], 'readwrite', (tx) =>
        storePut(tx.objectStore(IDB_STORE_PROJECTS), row),
      );
      this.setPersistState('saved');
    } catch (error) {
      this.setPersistState('failed');
      throw toStorageError(error);
    }
  }

  // ── 显式快照 + LRU-20 同事务淘汰/级联 GC（§11.4；TC-PER-016）───────────

  async saveSnapshot(envelope: ProjectEnvelope): Promise<SavedProjectMeta> {
    this.setPersistState('saving');
    const newId = `proj_${this.ids.next()}` as ProjectEnvelope['id'];
    const updatedAt = new Date(this.clock.now()).toISOString();
    const row: ProjectEnvelope = { ...envelope, id: newId, updatedAt };
    const evictedSnapshotIds: string[] = [];

    try {
      const db = await this.ensureDb();
      await runTransaction(
        db,
        [IDB_STORE_PROJECTS, IDB_STORE_ASSETS],
        'readwrite',
        async (tx) => {
          const projects = tx.objectStore(IDB_STORE_PROJECTS);
          const assets = tx.objectStore(IDB_STORE_ASSETS);

          // 1) put 新信封（调用方传入的 id 不采用：FR-13-5 每次保存新 uuid，端口强制）。
          await storePut(projects, row);

          // 2) by_updatedAt 索引取全部行（隔离记录无 updatedAt 不入索引），
          //    过滤显式快照并按时间升序，超出 LRU 的最旧记录在本事务删除。
          const indexed = await indexGetAllSorted<ProjectsRow>(
            projects,
            IDB_INDEX_PROJECTS_BY_UPDATED_AT,
          );
          const snapshots = indexed
            .filter((r) => isSnapshotKey(r.id))
            .sort(compareSnapshotRows);
          const excess = snapshots.length - this.lruLimit;
          for (let i = 0; i < excess; i += 1) {
            const oldest = snapshots[i];
            if (!oldest || typeof oldest.id !== 'string') continue;
            evictedSnapshotIds.push(oldest.id);
            await storeDelete(projects, oldest.id);
          }

          // 3) 同事务重算 IDB 侧两根引用计数（__current__ + 全部存活快照）。
          const evictedSet = new Set(evictedSnapshotIds);
          const surviving = indexed.filter(
            (r) => typeof r.id === 'string' && !evictedSet.has(r.id),
          );
          const counts = computePersistedRefCounts(surviving);

          // 4) 计数归零的独占 asset 同事务物理删除（无「信封已删 Blob 未清」中间态）。
          const allAssets = await storeGetAll<StoredAssetRecord>(assets);
          for (const asset of allAssets) {
            if ((counts.get(asset.mediaId) ?? 0) === 0) {
              await storeDelete(assets, asset.mediaId);
            }
          }
        },
      );

      this.setPersistState('saved');
      return {
        id: newId,
        updatedAt,
        evictedSnapshotIds:
          evictedSnapshotIds as SavedProjectMeta['evictedSnapshotIds'],
      };
    } catch (error) {
      this.setPersistState('failed');
      throw toStorageError(error);
    }
  }

  // ── 删除工程记录（§9.1/§11.4；HOOK-09/TC-PER-011 验收第二调用方）──────

  async deleteProject(id: string): Promise<void> {
    try {
      const db = await this.ensureDb();
      await runTransaction(
        db,
        [IDB_STORE_PROJECTS, IDB_STORE_ASSETS],
        'readwrite',
        async (tx) => {
          const projects = tx.objectStore(IDB_STORE_PROJECTS);
          const assets = tx.objectStore(IDB_STORE_ASSETS);

          await storeDelete(projects, id);

          const remaining = await storeGetAll<ProjectsRow>(projects);
          const counts = computePersistedRefCounts(remaining);
          const allAssets = await storeGetAll<StoredAssetRecord>(assets);
          for (const asset of allAssets) {
            if ((counts.get(asset.mediaId) ?? 0) === 0) {
              await storeDelete(assets, asset.mediaId);
            }
          }
        },
      );
    } catch (error) {
      throw toStorageError(error);
    }
  }

  // ── assets store（§1.8/§11.3/§11.6）────────────────────────────────────

  async getAsset(mediaId: MediaId): Promise<MediaAssetRecord | null> {
    const row = await this.getStoredAsset(mediaId);
    return row === null ? null : stripBlob(row);
  }

  /** 包扩展：取含 Blob 的物理记录（恢复路径重建 ObjectURL；不跨包导出 StoredAssetRecord 类型）。 */
  async getStoredAsset(mediaId: MediaId): Promise<StoredAssetRecord | null> {
    try {
      const db = await this.ensureDb();
      const row = await runTransaction(
        db,
        [IDB_STORE_ASSETS],
        'readonly',
        (tx) =>
          storeGet<StoredAssetRecord>(
            tx.objectStore(IDB_STORE_ASSETS),
            mediaId,
          ),
      );
      return row ?? null;
    } catch (error) {
      throw toStorageError(error);
    }
  }

  async putAsset(record: MediaAssetRecord, blob: unknown): Promise<void> {
    if (!(blob instanceof Blob)) {
      throw new StorageError('io', 'putAsset 的 blob 参数必须是 Blob');
    }
    this.blobStates.set(record.mediaId, 'pending');
    const task = this.writeAsset(record, blob);
    this.inflightPuts.add(task);
    try {
      await task;
      this.blobStates.set(record.mediaId, 'persisted');
    } catch (error) {
      this.blobStates.set(record.mediaId, 'failed');
      throw toStorageError(error);
    } finally {
      this.inflightPuts.delete(task);
    }
  }

  private async writeAsset(
    record: MediaAssetRecord,
    blob: Blob,
  ): Promise<void> {
    const db = await this.ensureDb();
    const stored: StoredAssetRecord = { ...record, blob };
    await runTransaction(db, [IDB_STORE_ASSETS], 'readwrite', (tx) =>
      storePut(tx.objectStore(IDB_STORE_ASSETS), stored),
    );
  }

  /**
   * 会话内引用释放（undo 窗口/片段删除滚动）：不物理删 Blob，仅在持久化引用为 0 时
   * 打 orphanedAt 逻辑删除标记（§6.2）；仍被信封引用时清除误打标记。
   * 物理删除时机：启动 startupReconcile、deleteProject、LRU 同事务 GC。
   */
  async releaseAssets(mediaIds: readonly MediaId[]): Promise<void> {
    if (mediaIds.length === 0) return;
    try {
      const db = await this.ensureDb();
      await runTransaction(
        db,
        [IDB_STORE_PROJECTS, IDB_STORE_ASSETS],
        'readwrite',
        async (tx) => {
          const projects = tx.objectStore(IDB_STORE_PROJECTS);
          const assets = tx.objectStore(IDB_STORE_ASSETS);
          const rows = await storeGetAll<ProjectsRow>(projects);
          const counts = computePersistedRefCounts(rows);
          const now = this.clock.now();
          for (const mediaId of mediaIds) {
            const existing = await storeGet<StoredAssetRecord>(assets, mediaId);
            if (!existing) continue;
            const refs = counts.get(mediaId) ?? 0;
            if (refs === 0) {
              if (existing.orphanedAt === null) {
                await storePut(assets, { ...existing, orphanedAt: now });
              }
            } else if (existing.orphanedAt !== null) {
              await storePut(assets, { ...existing, orphanedAt: null });
            }
          }
        },
      );
    } catch (error) {
      throw toStorageError(error);
    }
  }

  // ── 启动全量对账（§11.4 末段）──────────────────────────────────────────

  async startupReconcile(): Promise<StartupReconcileReport> {
    const db = await this.ensureDb();
    return runTransaction(
      db,
      [IDB_STORE_PROJECTS, IDB_STORE_ASSETS],
      'readwrite',
      async (tx) => {
        const projects = tx.objectStore(IDB_STORE_PROJECTS);
        const assets = tx.objectStore(IDB_STORE_ASSETS);

        const rows = await storeGetAll<ProjectsRow>(projects);
        const counts = computePersistedRefCounts(rows);
        const allAssets = await storeGetAll<StoredAssetRecord>(assets);

        const purgedMediaIds: MediaId[] = [];
        for (const asset of allAssets) {
          const refs = counts.get(asset.mediaId) ?? 0;
          if (refs > 0) {
            // 引用恢复（如重新打开旧工程）：撤销 orphan 标记。
            if (asset.orphanedAt !== null) {
              await storePut(assets, { ...asset, orphanedAt: null });
            }
          } else if (asset.orphanedAt !== null) {
            // 上个会话 undo 窗口已随刷新关闭：orphaned + 0 引用 → 物理删除。
            await storeDelete(assets, asset.mediaId);
            purgedMediaIds.push(asset.mediaId);
          }
        }
        return { purgedMediaIds, refCounts: counts };
      },
    );
  }

  // ── 恢复 + §11.8 双源对账（DEV1-04 reconcile 纯函数消费点）─────────────

  async restoreCurrent(): Promise<RestoreCurrentResult> {
    const loaded = await this.loadCurrent();
    if (loaded === null) return EMPTY_RESTORE;
    if (!('schemaVersion' in loaded)) {
      return {
        status: 'failure',
        envelope: null,
        failure: loaded as LoadFailure,
        reconcile: null,
        blobs: new Map(),
        quarantined: this.lastQuarantine,
      };
    }

    const envelope = loaded as ProjectEnvelope;
    const sources: ReconcileAssetSource[] = [];
    const blobs = new Map<MediaId, Blob>();

    let rows: StoredAssetRecord[];
    try {
      const db = await this.ensureDb();
      rows = await runTransaction(db, [IDB_STORE_ASSETS], 'readonly', (tx) =>
        storeGetAll<StoredAssetRecord>(tx.objectStore(IDB_STORE_ASSETS)),
      );
    } catch {
      rows = [];
    }

    if (rows.length > 0) {
      for (const row of rows) {
        if (typeof row?.mediaId !== 'string') continue;
        const blobPresent = row.blob instanceof Blob;
        sources.push({ record: stripBlob(row), blobPresent });
        if (blobPresent) blobs.set(row.mediaId, row.blob);
      }
    } else {
      // getAll 整体失败/空库但信封引用了 media：逐条读兜底（§11.8-4 单源损坏不拖垮）。
      for (const ref of envelope.media) {
        try {
          const row = await this.getStoredAsset(ref.mediaId);
          if (row === null) continue;
          const blobPresent = row.blob instanceof Blob;
          sources.push({ record: stripBlob(row), blobPresent });
          if (blobPresent) blobs.set(row.mediaId, row.blob);
        } catch {
          // 单条读取失败：该 media 缺来源，reconcile 按缺失占位处理。
        }
      }
    }

    const reconcile = reconcileMediaSources({
      envelopeMedia: envelope.media,
      assets: sources,
      sink: this.sink,
    });

    return {
      status: 'restored',
      envelope,
      failure: null,
      reconcile,
      blobs,
      quarantined: this.lastQuarantine,
    };
  }

  // ── 调试/计数面（§12.1；HOOK-02/04/05）────────────────────────────────

  async idbAssetCount(): Promise<number> {
    try {
      const db = await this.ensureDb();
      return await runTransaction(db, [IDB_STORE_ASSETS], 'readonly', (tx) =>
        storeCount(tx.objectStore(IDB_STORE_ASSETS)),
      );
    } catch {
      return 0;
    }
  }

  async projectCount(): Promise<{
    current: number;
    snapshots: number;
    quarantined: number;
  }> {
    const empty = { current: 0, snapshots: 0, quarantined: 0 };
    try {
      const db = await this.ensureDb();
      const rows = await runTransaction(
        db,
        [IDB_STORE_PROJECTS],
        'readonly',
        (tx) => storeGetAll<ProjectsRow>(tx.objectStore(IDB_STORE_PROJECTS)),
      );
      for (const row of rows) {
        if (row.id === CURRENT_PROJECT_KEY) empty.current += 1;
        else if (isQuarantineRow(row)) empty.quarantined += 1;
        else if (isSnapshotKey(row.id) && isEditorRow(row))
          empty.snapshots += 1;
      }
      return empty;
    } catch {
      return empty;
    }
  }

  /** mediaId → 持久化引用计数（HOOK-02 refCounts）。 */
  async refCounts(): Promise<Readonly<Record<string, number>>> {
    try {
      const db = await this.ensureDb();
      const rows = await runTransaction(
        db,
        [IDB_STORE_PROJECTS],
        'readonly',
        (tx) => storeGetAll<ProjectsRow>(tx.objectStore(IDB_STORE_PROJECTS)),
      );
      const counts = computePersistedRefCounts(rows);
      return Object.fromEntries(counts.entries());
    } catch {
      return {};
    }
  }

  /** HOOK-04：单 Blob 落盘运行时态（仅本实例 putAsset 路径可见；未知返回 'unknown'）。 */
  blobStorageState(mediaId: MediaId): BlobStorageState | 'unknown' {
    return this.blobStates.get(mediaId) ?? 'unknown';
  }

  /** HOOK-05：等待全部在途 asset put 落定（E2E 禁 sleep 的显式等待锚点）。 */
  async waitForPersisted(): Promise<void> {
    await Promise.allSettled([...this.inflightPuts]);
  }

  /** 供测试/诊断直接读 projects 原始行（不经解析）。 */
  async debugGetAllProjectRows(): Promise<readonly ProjectsRow[]> {
    const db = await this.ensureDb();
    return runTransaction(db, [IDB_STORE_PROJECTS], 'readonly', (tx) =>
      storeGetAll<ProjectsRow>(tx.objectStore(IDB_STORE_PROJECTS)),
    );
  }
}
