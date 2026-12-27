/**
 * InMemoryProjectStorage —— IDB 不可用/被禁时的内存降级实现（契约 §11.7：
 * 编辑/导出可用、持久横幅告知刷新丢失；不白屏）。
 *
 * 语义与 IdbProjectStorage 尽量同构：__current__ 单槽、快照 LRU-20、删除/淘汰
 * 重算引用并清理独占 asset、损坏信封隔离、onPersistState。区别仅在无物理持久化
 * （刷新即空）与 Blob 只保存在内存 Map。它同时是 features/persistence 单测的
 * 零依赖假实现（行为可断言，不是 no-op mock）。
 */
import { SAVED_PROJECT_LRU } from '@hrvs/constants';
import {
  CURRENT_PROJECT_KEY,
  parseProjectEnvelope,
  reconcileMediaSources,
} from '@hrvs/core';
import type {
  BlobStorageState,
  Clock,
  IdGenerator,
  LoadFailure,
  MediaAssetRecord,
  MediaId,
  PersistState,
  ProjectEnvelope,
  ProjectStoragePort,
  QuarantineRecord,
  ReconcileMediaResult,
  SavedProjectMeta,
  WarningSink,
} from '@hrvs/core';

import { buildQuarantineRecord } from './quarantine';
import {
  compareSnapshotRows,
  computePersistedRefCounts,
  isQuarantineRow,
  isSnapshotKey,
  normalizeCurrentRowForParse,
  type ProjectsRow,
} from './projectKeys';
import type {
  RestoreCurrentResult,
  StorageAvailability,
} from './IdbProjectStorage';

interface MemoryAsset {
  record: MediaAssetRecord;
  blob: Blob | null;
}

const noopWarningSink: WarningSink = { emit: () => undefined };

function defaultIdGenerator(): IdGenerator {
  return { next: () => globalThis.crypto.randomUUID() };
}

export interface InMemoryProjectStorageOptions {
  readonly clock?: Clock;
  readonly ids?: IdGenerator;
  readonly sink?: WarningSink;
  readonly lruLimit?: number;
}

export class InMemoryProjectStorage implements ProjectStoragePort {
  private readonly clock: Clock;
  private readonly ids: IdGenerator;
  private readonly sink: WarningSink;
  private readonly lruLimit: number;

  /** 键 → 工程信封或隔离记录（值内 id 与键同，模拟 IDB keyPath）。 */
  private readonly rows = new Map<string, ProjectsRow>();
  private readonly assets = new Map<MediaId, MemoryAsset>();

  private persistState: PersistState = 'idle';
  private readonly persistListeners = new Set<(s: PersistState) => void>();
  private readonly blobStates = new Map<MediaId, BlobStorageState>();
  private lastQuarantine: QuarantineRecord | null = null;

  constructor(options: InMemoryProjectStorageOptions = {}) {
    this.clock = options.clock ?? { now: () => Date.now() };
    this.ids = options.ids ?? defaultIdGenerator();
    this.sink = options.sink ?? noopWarningSink;
    this.lruLimit = options.lruLimit ?? SAVED_PROJECT_LRU;
  }

  /** 内存降级恒为 'memory' 语义；健康面用 'unavailable' 驱动横幅（§11.7）。 */
  getAvailability(): StorageAvailability {
    return 'unavailable';
  }

  onAvailabilityChange(cb: (state: StorageAvailability) => void): () => void {
    cb('unavailable');
    return () => undefined;
  }

  onPersistState(cb: (state: PersistState) => void): () => void {
    this.persistListeners.add(cb);
    cb(this.persistState);
    return () => {
      this.persistListeners.delete(cb);
    };
  }

  getPersistState(): PersistState {
    return this.persistState;
  }

  private setPersistState(state: PersistState): void {
    if (this.persistState === state) return;
    this.persistState = state;
    for (const cb of this.persistListeners) cb(state);
  }

  async loadCurrent(): Promise<ProjectEnvelope | LoadFailure | null> {
    const raw = this.rows.get(CURRENT_PROJECT_KEY);
    if (raw === undefined) return null;

    if (isQuarantineRow(raw)) {
      return this.quarantineCurrent(
        raw,
        'shape-invalid',
        '__current__ 槽位出现隔离记录',
      );
    }

    const parsed = parseProjectEnvelope(
      normalizeCurrentRowForParse(raw),
      this.sink,
      this.ids,
    );
    if (!parsed.ok) {
      const record = buildQuarantineRecord({
        reason: parsed.reason,
        detail: parsed.detail,
        raw,
        originKey: CURRENT_PROJECT_KEY,
        now: this.clock.now(),
        ids: this.ids,
      });
      this.rows.delete(CURRENT_PROJECT_KEY);
      this.rows.set(record.id, record as unknown as ProjectsRow);
      this.lastQuarantine = record;
      return parsed;
    }
    return parsed.envelope;
  }

  private quarantineCurrent(
    raw: unknown,
    reason: LoadFailure['reason'],
    detail: string,
  ): LoadFailure {
    const record = buildQuarantineRecord({
      reason,
      detail,
      raw,
      originKey: CURRENT_PROJECT_KEY,
      now: this.clock.now(),
      ids: this.ids,
    });
    this.rows.delete(CURRENT_PROJECT_KEY);
    this.rows.set(record.id, record as unknown as ProjectsRow);
    this.lastQuarantine = record;
    this.setPersistState('failed');
    return { ok: false, reason, detail };
  }

  async saveCurrent(envelope: ProjectEnvelope): Promise<void> {
    this.setPersistState('saving');
    this.rows.set(CURRENT_PROJECT_KEY, {
      ...envelope,
      id: CURRENT_PROJECT_KEY,
    } as unknown as ProjectsRow);
    this.setPersistState('saved');
  }

  async saveSnapshot(envelope: ProjectEnvelope): Promise<SavedProjectMeta> {
    this.setPersistState('saving');
    const newId = `proj_${this.ids.next()}` as ProjectEnvelope['id'];
    const updatedAt = new Date(this.clock.now()).toISOString();
    this.rows.set(newId, {
      ...envelope,
      id: newId,
      updatedAt,
    } as unknown as ProjectsRow);

    // LRU：显式快照按 updatedAt 升序，删最旧 excess 条。
    const snapshots = [...this.rows.values()]
      .filter((r) => isSnapshotKey(r.id))
      .sort(compareSnapshotRows);
    const excess = snapshots.length - this.lruLimit;
    const evicted: string[] = [];
    for (let i = 0; i < excess; i += 1) {
      const oldest = snapshots[i];
      if (!oldest || typeof oldest.id !== 'string') continue;
      this.rows.delete(oldest.id);
      evicted.push(oldest.id);
    }

    this.gcZeroRefAssets();
    this.setPersistState('saved');
    return {
      id: newId,
      updatedAt,
      evictedSnapshotIds: evicted as SavedProjectMeta['evictedSnapshotIds'],
    };
  }

  async deleteProject(id: string): Promise<void> {
    this.rows.delete(id);
    this.gcZeroRefAssets();
  }

  /** 按当前全部存活信封重算引用，物理删除零引用 asset（内存态）。 */
  private gcZeroRefAssets(): void {
    const counts = computePersistedRefCounts([...this.rows.values()]);
    for (const mediaId of this.assets.keys()) {
      if ((counts.get(mediaId) ?? 0) === 0) this.assets.delete(mediaId);
    }
  }

  async getAsset(mediaId: MediaId): Promise<MediaAssetRecord | null> {
    return this.assets.get(mediaId)?.record ?? null;
  }

  async putAsset(record: MediaAssetRecord, blob: unknown): Promise<void> {
    this.blobStates.set(record.mediaId, 'pending');
    if (!(blob instanceof Blob)) {
      this.blobStates.set(record.mediaId, 'failed');
      throw new Error('putAsset 的 blob 参数必须是 Blob');
    }
    this.assets.set(record.mediaId, { record, blob });
    this.blobStates.set(record.mediaId, 'persisted');
  }

  async releaseAssets(mediaIds: readonly MediaId[]): Promise<void> {
    const counts = computePersistedRefCounts([...this.rows.values()]);
    for (const mediaId of mediaIds) {
      const entry = this.assets.get(mediaId);
      if (!entry) continue;
      if ((counts.get(mediaId) ?? 0) === 0) {
        this.assets.set(mediaId, {
          ...entry,
          record: { ...entry.record, orphanedAt: this.clock.now() },
        });
      }
    }
  }

  async startupReconcile(): Promise<{
    purgedMediaIds: readonly MediaId[];
    refCounts: ReadonlyMap<MediaId, number>;
  }> {
    const counts = computePersistedRefCounts([...this.rows.values()]);
    const purged: MediaId[] = [];
    for (const [mediaId, entry] of this.assets) {
      const refs = counts.get(mediaId) ?? 0;
      if (refs === 0 && entry.record.orphanedAt !== null) {
        this.assets.delete(mediaId);
        purged.push(mediaId);
      } else if (refs > 0 && entry.record.orphanedAt !== null) {
        this.assets.set(mediaId, {
          ...entry,
          record: { ...entry.record, orphanedAt: null },
        });
      }
    }
    return { purgedMediaIds: purged, refCounts: counts };
  }

  async restoreCurrent(): Promise<RestoreCurrentResult> {
    const loaded = await this.loadCurrent();
    if (loaded === null) {
      return {
        status: 'empty',
        envelope: null,
        failure: null,
        reconcile: null,
        blobs: new Map(),
        quarantined: null,
      };
    }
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
    const sources = [...this.assets.values()].map((entry) => ({
      record: entry.record,
      blobPresent: entry.blob !== null,
    }));
    const reconcile: ReconcileMediaResult = reconcileMediaSources({
      envelopeMedia: envelope.media,
      assets: sources,
      sink: this.sink,
    });
    const blobs = new Map<MediaId, Blob>();
    for (const [mediaId, entry] of this.assets) {
      if (entry.blob !== null && reconcile.byMediaId.has(mediaId)) {
        blobs.set(mediaId, entry.blob);
      }
    }
    return {
      status: 'restored',
      envelope,
      failure: null,
      reconcile,
      blobs,
      quarantined: this.lastQuarantine,
    };
  }

  async idbAssetCount(): Promise<number> {
    return this.assets.size;
  }

  async projectCount(): Promise<{
    current: number;
    snapshots: number;
    quarantined: number;
  }> {
    const result = { current: 0, snapshots: 0, quarantined: 0 };
    for (const row of this.rows.values()) {
      if (row.id === CURRENT_PROJECT_KEY) result.current += 1;
      else if (isQuarantineRow(row)) result.quarantined += 1;
      else if (isSnapshotKey(row.id)) result.snapshots += 1;
    }
    return result;
  }

  async refCounts(): Promise<Readonly<Record<string, number>>> {
    const counts = computePersistedRefCounts([...this.rows.values()]);
    return Object.fromEntries(counts.entries());
  }

  blobStorageState(mediaId: MediaId): BlobStorageState | 'unknown' {
    return this.blobStates.get(mediaId) ?? 'unknown';
  }

  async waitForPersisted(): Promise<void> {
    return undefined;
  }

  /** 测试辅助：直接读当前槽原始行。 */
  debugCurrentRow(): ProjectsRow | undefined {
    return this.rows.get(CURRENT_PROJECT_KEY);
  }
}
