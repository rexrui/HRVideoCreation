/**
 * DTO 类型（数据契约 §1.6/§1.7；G0 P2 定稿：信封即 DTO，平铺无 doc 嵌套）。
 * 类型层不含 File/Blob/URL/dataURL/会话态/历史。
 */
import type { FxId, MusicId } from '@hrvs/constants';
import type { ClipKind, TrimState } from '../model/project';
import type { MerchantInfo } from '../model/project';
import type { MediaRef, ProbeState } from '../model/media';
import type { ProjectId, ClipId, MediaId } from '../model/ids';
import type { QuarantineReason } from '../model/quarantine';

/** 编辑方案逻辑 schema 版本（与 IDB_DB_VERSION 独立）。 */
export const PROJECT_SCHEMA_VERSION = 1 as const;

export interface ClipDTO {
  readonly id: ClipId;
  readonly kind: ClipKind;
  readonly name: string;
  /** = Trim.sourceStartMs（mapper 平铺）。 */
  readonly startMs: number;
  /** = Trim.sourceEndMs。 */
  readonly endMs: number;
  readonly mediaId: MediaId | null;
  readonly aiPrompt: string | null;
  readonly trimState: TrimState;
  readonly trimAdjustedByProbe: boolean;
}

/**
 * 保存 DTO = 信封（projects store 值）。
 * 存储键（__current__ / proj_<uuid> / quarantine::…）由存储层持有，不在值内。
 */
export interface ProjectDTO {
  readonly schemaVersion: typeof PROJECT_SCHEMA_VERSION;
  readonly kind: 'editor';
  readonly id: ProjectId;
  readonly name: string;
  readonly merchant: MerchantInfo;
  readonly clips: readonly ClipDTO[];
  /** 文档引用到的资产描述符清单（含 probeState）；无 Blob。 */
  readonly media: readonly MediaRef[];
  readonly musicId: MusicId | null;
  readonly volume: number;
  readonly caption: string;
  readonly styleId: FxId | null;
  /** ISO 8601 UTC 字符串（mapper 负责 epoch ms ↔ ISO）。 */
  readonly createdAt: string;
  readonly updatedAt: string;
}

/** v1 信封与 DTO 同形（平铺）。 */
export type ProjectEnvelope = ProjectDTO;

export interface ExportClipDTO {
  readonly name: string;
  /** ready 取真实值；其余/pending 取 5000 占位；AI=5000。 */
  readonly durationMs: number;
  readonly startMs: number;
  readonly endMs: number;
}

/** 导出 JSON（FR-14-2 逐字字段集；不含 id/merchant/时间戳/probeState 等内部字段）。 */
export interface ExportProjectDTO {
  readonly schemaVersion: typeof PROJECT_SCHEMA_VERSION;
  readonly name: string;
  readonly clips: readonly ExportClipDTO[];
  readonly musicId: MusicId | null;
  readonly volume: number;
  readonly caption: string;
  readonly styleId: FxId | null;
}

export type PersistState = 'idle' | 'saving' | 'saved' | 'failed';

export interface SavedProjectMeta {
  readonly id: ProjectId;
  readonly updatedAt: string;
  /** 同事务 LRU 淘汰掉的快照 id（契约 §11.4）。 */
  readonly evictedSnapshotIds: readonly ProjectId[];
}

export type ParseEnvelopeResult =
  | { readonly ok: true; readonly envelope: ProjectEnvelope }
  | {
      readonly ok: false;
      readonly reason: QuarantineReason;
      readonly detail: string;
    };

/** probeState 在导出 DTO 中不出现的类型层保证（编译期断言，测试引用）。 */
export type AssertNoProbeStateInExport =
  ProbeState extends keyof ExportProjectDTO ? never : true;
export const EXPORT_HAS_NO_PROBE_STATE: AssertNoProbeStateInExport = true;
