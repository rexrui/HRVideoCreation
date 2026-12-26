/**
 * DTO mapper 边界 schema v2（数据契约 §4.2；M1.5 多轨块模型，PRD §C.1）。纯函数；
 * storage/io 不另定义 DTO 类型、不做字段裁剪。
 *
 * v2 口径：运行时 Project 与保存/导出 DTO 同构为三块数组（musicBlocks/
 * audioBlocks/captionBlocks）；保存 DTO 含块 id 与 linkedClipId（恢复与 linked
 * 联动），导出 DTO 剥除块 id 与 linkedClipId（内部字段不导出，PM 口径）。
 * 反序列化：版本迁移（v1→v2）→ 未知枚举修复 → v2 形状守卫。
 */
import {
  FALLBACK_FX_ID,
  FALLBACK_MUSIC_ID,
  PROVISIONAL_DURATION_MS,
} from '@hrvs/constants';
import type { MediaId, ProjectId } from '../model/ids';
import type { MediaRef } from '../model/media';
import type {
  AudioBlock,
  CaptionBlock,
  Clip,
  MerchantInfo,
  MusicBlock,
  Project,
} from '../model/project';
import type { IdGenerator } from '../ports/seams';
import type { WarningSink } from '../warnings';
import { isProjectDTO, narrowFxId, narrowMusicId } from './guards';
import { createDefaultDtoMigrationRegistry } from './migrate';
import {
  PROJECT_SCHEMA_VERSION,
  type AudioBlockDTO,
  type CaptionBlockDTO,
  type ExportProjectDTO,
  type MusicBlockDTO,
  type ParseEnvelopeResult,
  type ProjectEnvelope,
  type SavedProjectMeta,
} from './types';

export interface ToEnvelopeInput {
  readonly doc: Project;
  readonly media: readonly MediaRef[];
  readonly merchant: MerchantInfo;
  /** epoch ms（Clock 注入）。 */
  readonly now: number;
  /** 快照新 uuid；__current__ 更新复用既有 id。 */
  readonly id?: ProjectId;
  readonly createdAt?: string;
}

function epochToIso(epochMs: number): string {
  return new Date(epochMs).toISOString();
}

function toClipDTO(clip: Clip) {
  return {
    id: clip.id,
    kind: clip.kind,
    name: clip.name,
    startMs: clip.trim.sourceStartMs,
    endMs: clip.trim.sourceEndMs,
    mediaId: clip.mediaId,
    aiPrompt: clip.aiPrompt,
    trimState: clip.trimState,
    trimAdjustedByProbe: clip.trimAdjustedByProbe,
    clipVolume: clip.clipVolume,
    clipMuted: clip.clipMuted,
  };
}

/** Project + 媒体描述符 → 平铺信封（epoch ms ↔ ISO 字符串在本函数转换）。 */
export function toProjectEnvelope(input: ToEnvelopeInput): ProjectEnvelope {
  const { doc } = input;
  const createdAt = input.createdAt ?? epochToIso(input.now);
  const updatedAt = epochToIso(input.now);

  return {
    schemaVersion: PROJECT_SCHEMA_VERSION,
    kind: 'editor',
    id: input.id ?? doc.id,
    name: doc.name,
    merchant: input.merchant,
    clips: doc.clips.map(toClipDTO),
    // MediaRef 本身即保存 DTO 的媒体清单元素（含 probeState）；只读共享，无 Blob。
    media: input.media,
    musicBlocks: doc.musicBlocks.map((block): MusicBlockDTO => ({ ...block })),
    audioBlocks: doc.audioBlocks.map((block): AudioBlockDTO => ({ ...block })),
    captionBlocks: doc.captionBlocks.map((block): CaptionBlockDTO => ({
      ...block,
    })),
    createdAt,
    updatedAt,
  };
}

function clipFromDTO(dto: ProjectEnvelope['clips'][number]): Clip {
  return {
    id: dto.id,
    kind: dto.kind,
    name: dto.name,
    trim: { sourceStartMs: dto.startMs, sourceEndMs: dto.endMs },
    mediaId: dto.mediaId,
    aiPrompt: dto.aiPrompt,
    trimState: dto.trimState,
    trimAdjustedByProbe: dto.trimAdjustedByProbe,
    clipVolume: dto.clipVolume,
    clipMuted: dto.clipMuted,
  };
}

/**
 * 信封 → 运行时 Project（toProjectEnvelope 的文档侧逆映射）。
 * 仅还原文档字段：merchant/时间戳/media[] 是信封/对账元数据，不进入运行时 Project。
 * 调用方必须先经 parseProjectEnvelope 得到合法信封；本函数不再做守卫。
 */
export function toProjectFromEnvelope(envelope: ProjectEnvelope): Project {
  return {
    id: envelope.id,
    name: envelope.name,
    clips: envelope.clips.map(clipFromDTO),
    musicBlocks: envelope.musicBlocks.map((dto): MusicBlock => ({ ...dto })),
    audioBlocks: envelope.audioBlocks.map((dto): AudioBlock => ({ ...dto })),
    captionBlocks: envelope.captionBlocks.map((dto): CaptionBlock => ({
      ...dto,
    })),
  };
}

/**
 * 未知枚举 id 修复（契约 §6.3；M1.5 扩展到块内 musicId/styleId，TC-PER-010 扩展）：
 * 未知字符串替换首项并 emit 一条 warning；null 合法保留。
 */
function repairEnumIds(
  raw: Record<string, unknown>,
  sink: WarningSink,
): Record<string, unknown> {
  const repaired: Record<string, unknown> = { ...raw };

  const repairField = (
    record: Record<string, unknown>,
    field: 'musicId' | 'styleId',
    domain: 'music' | 'fx',
    fallback: string,
  ): void => {
    const value = record[field];
    const narrow = field === 'musicId' ? narrowMusicId : narrowFxId;
    if (typeof value === 'string' && narrow(value) === null) {
      record[field] = fallback;
      sink.emit({
        type: 'unknown-enum-id',
        domain,
        badId: value,
        fallbackId: fallback,
      });
    }
  };

  const repairArray = (
    key: 'musicBlocks' | 'captionBlocks',
    field: 'musicId' | 'styleId',
    domain: 'music' | 'fx',
    fallback: string,
  ): void => {
    const array = repaired[key];
    if (!Array.isArray(array)) return;
    array.forEach((entry) => {
      if (typeof entry === 'object' && entry !== null) {
        repairField(entry as Record<string, unknown>, field, domain, fallback);
      }
    });
  };

  // v2 块内枚举（v1 平铺字段已由迁移删除；musicId/styleId 修复器保留以防
  // 未来不经迁移的调用路径）。
  repairField(repaired, 'musicId', 'music', FALLBACK_MUSIC_ID);
  repairField(repaired, 'styleId', 'fx', FALLBACK_FX_ID);
  repairArray('musicBlocks', 'musicId', 'music', FALLBACK_MUSIC_ID);
  repairArray('captionBlocks', 'styleId', 'fx', FALLBACK_FX_ID);
  return repaired;
}

/**
 * 反序列化唯一入口：v 校验/迁移 → 未知高版本拒绝 → 枚举收窄（未知回退首项+告警）
 * → 形状守卫（含整数毫秒/块约束/精确键集/id 形状）。任何失败都类型化返回，
 * 不抛穿到 UI。顶层 catch-all 防御怪异输入，保证恢复路径不白屏（TC-PER-009）。
 * @param ids v1→v2 迁移的块 id 生成器（生产注入 crypto 生成器；测试注入顺序生成器）。
 */
export function parseProjectEnvelope(
  raw: unknown,
  warnings: WarningSink,
  ids?: IdGenerator,
): ParseEnvelopeResult {
  try {
    return parseProjectEnvelopeInner(raw, warnings, ids);
  } catch (error) {
    return {
      ok: false,
      reason: 'parse-error',
      detail: `解析过程发生未预期异常：${error instanceof Error ? error.message : String(error)}`,
    };
  }
}

function parseProjectEnvelopeInner(
  raw: unknown,
  warnings: WarningSink,
  ids?: IdGenerator,
): ParseEnvelopeResult {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return {
      ok: false,
      reason: 'shape-invalid',
      detail: '信封必须是平铺 JSON 对象（ProjectEnvelope v2）',
    };
  }
  const record = raw as Record<string, unknown>;

  const version = record.schemaVersion;
  if (typeof version !== 'number' || !Number.isInteger(version)) {
    return {
      ok: false,
      reason: 'shape-invalid',
      detail: `schemaVersion 必须是整数，实际为 ${String(version)}`,
    };
  }
  if (version > PROJECT_SCHEMA_VERSION) {
    // 契约 §6.2：未知高版本拒绝解析，调用方转 quarantine/schema-unsupported-high + 空工程。
    return {
      ok: false,
      reason: 'schema-unsupported-high',
      detail: `检测到高于内核支持版本 v${String(PROJECT_SCHEMA_VERSION)} 的 schemaVersion=${String(version)}`,
    };
  }

  // 未知低版本沿迁移注册表逐级迁移（v1→v2）；缺环/非记录 = shape-invalid。
  const registry = createDefaultDtoMigrationRegistry(ids);
  const migrated = registry.migrate(record);
  if (!migrated.ok) {
    return {
      ok: false,
      reason: migrated.reason,
      detail: `schema v${String(version)} 迁移失败（${migrated.reason}）`,
    };
  }

  const repaired = repairEnumIds(migrated.value, warnings);
  if (!isProjectDTO(repaired)) {
    return {
      ok: false,
      reason: 'shape-invalid',
      detail:
        '信封未通过 ProjectDTO v2 手写守卫（缺字段/错类型/额外字段/非法 id/枚举或块约束）',
    };
  }
  return { ok: true, envelope: repaired };
}

/**
 * 文本边界安全解析（契约 §6.2/§1.9；TC-PER-009 损坏数据不白屏）。
 * JSON 语法损坏 → parse-error（隔离记录 raw 保留原始字符串）；
 * parse 成功后的形状/版本问题沿用 parseProjectEnvelope 的类型化结果。
 */
export function parseProjectEnvelopeText(
  text: string,
  warnings: WarningSink,
  ids?: IdGenerator,
): ParseEnvelopeResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    return {
      ok: false,
      reason: 'parse-error',
      detail: `JSON 解析失败：${error instanceof Error ? error.message : String(error)}`,
    };
  }
  return parseProjectEnvelope(parsed, warnings, ids);
}

/**
 * 导出片段的源素材时长（契约 §1.7/§4.2）：
 * - AI 占位片段（无 mediaId）→ PROVISIONAL_DURATION_MS(5000)；
 * - video 片段：media map 中 ready 且 durationMs 为正整数 → 真实值；
 * - pending/unknown-duration/failed/描述符缺失/值违例 → 5000 占位（导出仍允许）。
 */
function resolveExportDurationMs(
  clip: Clip,
  media: ReadonlyMap<MediaId, MediaRef>,
): number {
  if (clip.kind === 'ai-placeholder' || clip.mediaId === null) {
    return PROVISIONAL_DURATION_MS;
  }
  const ref = media.get(clip.mediaId);
  const duration = ref?.durationMs;
  if (
    ref !== undefined &&
    ref.probeState === 'ready' &&
    typeof duration === 'number' &&
    Number.isInteger(duration) &&
    duration >= 1
  ) {
    return duration;
  }
  return PROVISIONAL_DURATION_MS;
}

/**
 * Project → 导出 DTO（FR-14-2 字段子集；不含块 id/linkedClipId/id/kind/merchant/
 * 时间戳/mediaId(片段)/aiPrompt/trimState/probeState/media[] 等内部字段）。
 */
export function toExportProjectDTO(
  doc: Project,
  media: ReadonlyMap<MediaId, MediaRef>,
): ExportProjectDTO {
  return {
    schemaVersion: PROJECT_SCHEMA_VERSION,
    name: doc.name,
    clips: doc.clips.map((clip) => ({
      name: clip.name,
      durationMs: resolveExportDurationMs(clip, media),
      startMs: clip.trim.sourceStartMs,
      endMs: clip.trim.sourceEndMs,
    })),
    musicBlocks: doc.musicBlocks.map((block) => ({
      musicId: block.musicId,
      startMs: block.startMs,
      durationMs: block.durationMs,
      volume: block.volume,
    })),
    audioBlocks: doc.audioBlocks.map((block) => ({
      mediaId: block.mediaId,
      sourceStartMs: block.sourceStartMs,
      sourceEndMs: block.sourceEndMs,
      startMs: block.startMs,
      durationMs: block.durationMs,
      volume: block.volume,
      muted: block.muted,
    })),
    captionBlocks: doc.captionBlocks.map((block) => ({
      text: block.text,
      styleId: block.styleId,
      startMs: block.startMs,
      durationMs: block.durationMs,
      posX: block.posX,
      posY: block.posY,
    })),
  };
}

export type { SavedProjectMeta };
