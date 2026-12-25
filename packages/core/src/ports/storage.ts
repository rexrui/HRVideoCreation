/**
 * ProjectStoragePort（数据契约 §9.1；实现 @hrvs/storage：IdbProjectStorage）。
 * P1 不做 list/getMany/分页/搜索/同步/HTTP/账号/relink。
 */
import type { MediaId } from '../model/ids';
import type { MediaAssetRecord } from '../idb/records';
import type {
  ProjectEnvelope,
  PersistState,
  SavedProjectMeta,
} from '../dto/types';

export type StorageErrorKind = 'quota' | 'io' | 'blocked';
export class StorageError extends Error {
  readonly kind: StorageErrorKind;
  constructor(kind: StorageErrorKind, message: string) {
    super(message);
    this.name = 'StorageError';
    this.kind = kind;
  }
}

/** loadCurrent 的类型化失败结果（不抛到 UI；调用方转 quarantine/空工程）。 */
export type LoadFailure = {
  readonly ok: false;
  readonly reason:
    | 'parse-error'
    | 'corrupt-json'
    | 'schema-unsupported-high'
    | 'shape-invalid';
  readonly detail: string;
};

export interface RestoredAsset {
  readonly record: MediaAssetRecord;
  /** assets store 中存在完整 Blob；false=缺失占位（标黄+重导引导，契约 §11.6）。 */
  readonly blobPresent: boolean;
}

export interface ProjectStoragePort {
  loadCurrent(): Promise<ProjectEnvelope | LoadFailure | null>;
  saveCurrent(envelope: ProjectEnvelope): Promise<void>;
  /** 每次新 uuid 写快照；同事务 LRU-20 淘汰 + 级联 GC（契约 §11.4）。 */
  saveSnapshot(envelope: ProjectEnvelope): Promise<SavedProjectMeta>;
  /**
   * P1 无 UI 入口；GC 验收第二调用方（FR-13-5）。
   * id 可为快照 id 或任意 projects 键（端口不做键类型假设，调用方负责）。
   */
  deleteProject(id: string): Promise<void>;
  getAsset(mediaId: MediaId): Promise<MediaAssetRecord | null>;
  /** blob 在 storage 包收窄为 Blob；core 只见 unknown（零 DOM）。 */
  putAsset(record: MediaAssetRecord, blob: unknown): Promise<void>;
  releaseAssets(mediaIds: readonly MediaId[]): Promise<void>;
  onPersistState(cb: (state: PersistState) => void): () => void;
}
