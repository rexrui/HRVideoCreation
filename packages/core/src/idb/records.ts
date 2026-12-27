/**
 * IndexedDB v1 库表契约（数据契约 §11；ADR-0008）。
 * 物理 Blob 字段只在 @hrvs/storage 包可见，core 的 MediaAssetRecord 不含 blob。
 */
import type { ProbeState } from '../model/media';
import type { MediaId } from '../model/ids';

export const IDB_DB_NAME = 'hrvs-studio';
/** 物理库版本（与 DTO 的 schemaVersion 独立，各自升级链）。 */
export const IDB_DB_VERSION = 1;

export const IDB_STORE_PROJECTS = 'projects';
export const IDB_STORE_ASSETS = 'assets';
export const IDB_INDEX_PROJECTS_BY_UPDATED_AT = 'by_updatedAt';

/** assets store 记录的纯元数据部分（core 可见）。 */
export interface MediaAssetRecord {
  readonly mediaId: MediaId;
  readonly name: string;
  readonly mime: string;
  readonly size: number;
  readonly ext: string;
  readonly durationMs: number | null;
  readonly width: number | null;
  readonly height: number | null;
  readonly probeState: ProbeState;
  /** epoch ms。 */
  readonly createdAt: number;
  /** 三引用根计数归零时打标；启动对账为 0 即物理删。 */
  readonly orphanedAt: number | null;
}

/**
 * storage 包内（不跨包导出）：
 *   interface StoredAssetRecord extends MediaAssetRecord { readonly blob: Blob }
 */

/** onupgradeneeded 迁移（vN→vN+1，连续，versionchange 事务内完成）。 */
export interface IdbDatabaseLike {
  createObjectStore(
    name: string,
    options: { keyPath: string },
  ): IdbObjectStoreLike;
}
export interface IdbObjectStoreLike {
  createIndex(
    name: string,
    keyPath: string,
    options?: { unique?: boolean },
  ): void;
}
export interface IdbTransactionLike {
  readonly db: IdbDatabaseLike;
  objectStore(name: string): IdbObjectStoreLike;
}
export interface IdbMigration {
  readonly fromVersion: number;
  readonly toVersion: number;
  upgrade(tx: IdbTransactionLike, db: IdbDatabaseLike): void;
}

/** v1：建双 store + by_updatedAt 索引（契约 §11.5）。 */
export const IDB_V1_MIGRATION: IdbMigration = {
  fromVersion: 0,
  toVersion: 1,
  upgrade(_tx, db) {
    const projects = db.createObjectStore(IDB_STORE_PROJECTS, {
      keyPath: 'id',
    });
    projects.createIndex(IDB_INDEX_PROJECTS_BY_UPDATED_AT, 'updatedAt', {
      unique: false,
    });
    db.createObjectStore(IDB_STORE_ASSETS, { keyPath: 'mediaId' });
  },
};
