/**
 * DTO 类型 schema v2（M1.5 多轨块模型；数据契约 §1.6/§1.7；PRD §C.1）。
 * 类型层不含 File/Blob/URL/dataURL/会话态/历史。
 *
 * v2 变更：envelope schemaVersion=2；ClipDTO 增 clipVolume/clipMuted；
 * 顶层 musicId/volume/caption/styleId 删除，新增 musicBlocks/audioBlocks/
 * captionBlocks 三块数组（保存 DTO 含块 id 与 linkedClipId 以支持恢复与
 * linked 联动；导出 DTO 同样三块数组但不带块 id/linkedClipId，PM 口径）。
 */
import type { FxId, MusicId } from '@hrvs/constants';
import type { ClipKind, TrimState } from '../model/project';
import type { MerchantInfo } from '../model/project';
import type { MediaRef, ProbeState } from '../model/media';
import type { ProjectId, ClipId, MediaId, BlockId } from '../model/ids';
import type { QuarantineReason } from '../model/quarantine';

/** 编辑方案逻辑 schema 版本（与 IDB_DB_VERSION 独立）。v2=M1.5 多轨块模型。 */
export const PROJECT_SCHEMA_VERSION = 2 as const;
/** 迁移注册表起点版本（v1 单例 music/caption）。 */
export const PROJECT_SCHEMA_VERSION_V1 = 1 as const;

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
  /** v2：原片音量 0..100（迁移补 100）。 */
  readonly clipVolume: number;
  /** v2：原片静音（迁移补 false）。 */
  readonly clipMuted: boolean;
}

// ── 块 DTO（保存信封：含 id 与 linkedClipId；PRD §C.1）────────────────────
export interface MusicBlockDTO {
  readonly id: BlockId;
  readonly kind: 'music';
  readonly musicId: MusicId;
  readonly startMs: number;
  readonly durationMs: number;
  readonly volume: number;
}

export interface AudioBlockDTO {
  readonly id: BlockId;
  readonly kind: 'audio';
  readonly mediaId: MediaId;
  readonly linkedClipId: ClipId | null;
  readonly sourceStartMs: number;
  readonly sourceEndMs: number;
  readonly startMs: number;
  readonly durationMs: number;
  readonly volume: number;
  readonly muted: boolean;
}

export interface CaptionBlockDTO {
  readonly id: BlockId;
  readonly kind: 'caption';
  readonly text: string;
  readonly styleId: FxId | null;
  readonly startMs: number;
  readonly durationMs: number;
  readonly posX: number;
  readonly posY: number;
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
  readonly musicBlocks: readonly MusicBlockDTO[];
  readonly audioBlocks: readonly AudioBlockDTO[];
  readonly captionBlocks: readonly CaptionBlockDTO[];
  /** ISO 8601 UTC 字符串（mapper 负责 epoch ms ↔ ISO）。 */
  readonly createdAt: string;
  readonly updatedAt: string;
}

/** v2 信封与 DTO 同形（平铺）。 */
export type ProjectEnvelope = ProjectDTO;

// ── 导出 DTO（FR-14-2 字段子集；块数组不带 id/linkedClipId 内部字段）──────
export interface ExportClipDTO {
  readonly name: string;
  /** ready 取真实值；其余/pending 取 5000 占位；AI=5000。 */
  readonly durationMs: number;
  readonly startMs: number;
  readonly endMs: number;
}

export interface ExportMusicBlockDTO {
  readonly musicId: MusicId;
  readonly startMs: number;
  readonly durationMs: number;
  readonly volume: number;
}

export interface ExportAudioBlockDTO {
  readonly mediaId: MediaId;
  readonly sourceStartMs: number;
  readonly sourceEndMs: number;
  readonly startMs: number;
  readonly durationMs: number;
  readonly volume: number;
  readonly muted: boolean;
}

export interface ExportCaptionBlockDTO {
  readonly text: string;
  readonly styleId: FxId | null;
  readonly startMs: number;
  readonly durationMs: number;
  readonly posX: number;
  readonly posY: number;
}

/** 导出 JSON（FR-14-2；不含块 id/linkedClipId/id/merchant/时间戳/probeState 等内部字段）。 */
export interface ExportProjectDTO {
  readonly schemaVersion: typeof PROJECT_SCHEMA_VERSION;
  readonly name: string;
  readonly clips: readonly ExportClipDTO[];
  readonly musicBlocks: readonly ExportMusicBlockDTO[];
  readonly audioBlocks: readonly ExportAudioBlockDTO[];
  readonly captionBlocks: readonly ExportCaptionBlockDTO[];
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

/**
 * 递归 JSON 安全类型断言（契约 §0.3/§1.7；红线：DTO 类型层不含 File/Blob/URL）。
 * 纯结构实现：任何非 JSON 叶子/数组/普通对象的类型（含平台文件/媒体类型）都会在
 * JsonSafe 递归中落到 never，使 `T extends JsonSafe<T>` 编译失败——core 禁止在源码
 * 中直接引用 File/Blob 类型名（ESLint TSTypeReference 禁则），故用结构条件类型表达。
 */
export type JsonPrimitive = string | number | boolean | null;
export type JsonSafe<T> = T extends JsonPrimitive
  ? T
  : T extends readonly (infer U)[]
    ? readonly JsonSafe<U>[]
    : T extends object
      ? { readonly [K in keyof T]: JsonSafe<T[K]> }
      : never;

export type ExpectTrue<T extends true> = T;
export type AssertJsonSafe<T> = T extends JsonSafe<T> ? true : false;

export const PROJECT_DTO_IS_JSON_SAFE: ExpectTrue<AssertJsonSafe<ProjectDTO>> =
  true;
export const EXPORT_DTO_IS_JSON_SAFE: ExpectTrue<
  AssertJsonSafe<ExportProjectDTO>
> = true;
