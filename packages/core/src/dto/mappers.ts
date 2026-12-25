/**
 * DTO mapper 边界（数据契约 §4.2）。纯函数；storage/io 不另定义 DTO 类型、不做字段裁剪。
 *
 * 双向口径（契约 §1.1 D1）：运行时 Project 把配乐/字幕收口为 music{}/caption{} 值对象，
 * 保存/导出 DTO 按 PRD 示例平铺 musicId/volume/caption/styleId；本模块是唯一转换点。
 */
import {
  FALLBACK_FX_ID,
  FALLBACK_MUSIC_ID,
  PROVISIONAL_DURATION_MS,
} from '@hrvs/constants';
import type { MediaId, ProjectId } from '../model/ids';
import type { MediaRef } from '../model/media';
import type { Clip, MerchantInfo, Project } from '../model/project';
import type { WarningSink } from '../warnings';
import { isProjectDTO, narrowFxId, narrowMusicId } from './guards';
import {
  PROJECT_SCHEMA_VERSION,
  type ClipDTO,
  type ExportProjectDTO,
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

/** Project + 媒体描述符 → 平铺信封（epoch ms ↔ ISO 字符串在本函数转换）。 */
export function toProjectEnvelope(input: ToEnvelopeInput): ProjectEnvelope {
  const { doc } = input;
  const createdAt = input.createdAt ?? epochToIso(input.now);
  const updatedAt = epochToIso(input.now);

  const clips: readonly ClipDTO[] = doc.clips.map((clip) => ({
    id: clip.id,
    kind: clip.kind,
    name: clip.name,
    startMs: clip.trim.sourceStartMs,
    endMs: clip.trim.sourceEndMs,
    mediaId: clip.mediaId,
    aiPrompt: clip.aiPrompt,
    trimState: clip.trimState,
    trimAdjustedByProbe: clip.trimAdjustedByProbe,
  }));

  return {
    schemaVersion: PROJECT_SCHEMA_VERSION,
    kind: 'editor',
    id: input.id ?? doc.id,
    name: doc.name,
    merchant: input.merchant,
    clips,
    // MediaRef 本身即保存 DTO 的媒体清单元素（含 probeState）；只读共享，无 Blob。
    media: input.media,
    musicId: doc.music.musicId,
    volume: doc.music.volume,
    caption: doc.caption.text,
    styleId: doc.caption.styleId,
    createdAt,
    updatedAt,
  };
}

/**
 * 信封 → 运行时 Project（toProjectEnvelope 的文档侧逆映射；契约 §1.1 D1 双 mapper）。
 * 仅还原文档字段：merchant/时间戳/media[] 是信封/对账元数据，不进入运行时 Project。
 * 调用方必须先经 parseProjectEnvelope 得到合法信封；本函数不再做守卫。
 */
export function toProjectFromEnvelope(envelope: ProjectEnvelope): Project {
  return {
    id: envelope.id,
    name: envelope.name,
    clips: envelope.clips.map((clipDto): Clip => ({
      id: clipDto.id,
      kind: clipDto.kind,
      name: clipDto.name,
      trim: {
        sourceStartMs: clipDto.startMs,
        sourceEndMs: clipDto.endMs,
      },
      mediaId: clipDto.mediaId,
      aiPrompt: clipDto.aiPrompt,
      trimState: clipDto.trimState,
      trimAdjustedByProbe: clipDto.trimAdjustedByProbe,
    })),
    music: {
      musicId: envelope.musicId,
      volume: envelope.volume,
    },
    caption: {
      text: envelope.caption,
      styleId: envelope.styleId,
    },
  };
}

/**
 * 未知枚举 id 修复（契约 §6.3）：未知字符串替换首项并 emit 一条 warning；
 * null 合法保留；非字符串类型不动（随后守卫判 shape-invalid）。
 */
function repairEnumIds(
  raw: Record<string, unknown>,
  sink: WarningSink,
): Record<string, unknown> {
  const repaired: Record<string, unknown> = { ...raw };

  const rawMusicId = raw.musicId;
  if (typeof rawMusicId === 'string' && narrowMusicId(rawMusicId) === null) {
    repaired.musicId = FALLBACK_MUSIC_ID;
    sink.emit({
      type: 'unknown-enum-id',
      domain: 'music',
      badId: rawMusicId,
      fallbackId: FALLBACK_MUSIC_ID,
    });
  }

  const rawStyleId = raw.styleId;
  if (typeof rawStyleId === 'string' && narrowFxId(rawStyleId) === null) {
    repaired.styleId = FALLBACK_FX_ID;
    sink.emit({
      type: 'unknown-enum-id',
      domain: 'fx',
      badId: rawStyleId,
      fallbackId: FALLBACK_FX_ID,
    });
  }

  return repaired;
}

/**
 * 反序列化唯一入口：v 校验 → 未知高版本拒绝 → 枚举收窄（未知回退首项+告警）
 * → 形状守卫（含整数毫秒/精确键集/id 形状）。任何失败都类型化返回，不抛穿到 UI。
 * 顶层 catch-all 防御怪异输入（如会抛错的 getter/Sink），保证恢复路径不白屏（TC-PER-009）。
 */
export function parseProjectEnvelope(
  raw: unknown,
  warnings: WarningSink,
): ParseEnvelopeResult {
  try {
    return parseProjectEnvelopeInner(raw, warnings);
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
): ParseEnvelopeResult {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return {
      ok: false,
      reason: 'shape-invalid',
      detail: '信封必须是平铺 JSON 对象（ProjectEnvelope v1）',
    };
  }
  const record = raw as Record<string, unknown>;

  const version = record.schemaVersion;
  if (typeof version !== 'number' || !Number.isInteger(version)) {
    return {
      ok: false,
      reason: 'shape-invalid',
      detail: `schemaVersion 必须是整数 1，实际为 ${String(version)}`,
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
  if (version < PROJECT_SCHEMA_VERSION) {
    // v1 是逻辑版本链起点（无 v0 DTO）；低版本迁移注册表机制见 ./migrate.ts，
    // 未来出现 vN→vN+1 迁移时在此接入 createDtoMigrationRegistry。
    return {
      ok: false,
      reason: 'shape-invalid',
      detail: `不支持的低 schemaVersion=${String(version)}（v1 为最早版本，无迁移链）`,
    };
  }

  const repaired = repairEnumIds(record, warnings);
  if (!isProjectDTO(repaired)) {
    return {
      ok: false,
      reason: 'shape-invalid',
      detail:
        '信封未通过 ProjectDTO v1 手写守卫（缺字段/错类型/额外字段/非法 id 或枚举）',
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
  return parseProjectEnvelope(parsed, warnings);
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
 * Project → 导出 DTO（FR-14-2 逐字字段子集；不含 id/kind/merchant/时间戳/
 * mediaId/aiPrompt/trimState/probeState/media[] 等内部字段）。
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
    musicId: doc.music.musicId,
    volume: doc.music.volume,
    caption: doc.caption.text,
    styleId: doc.caption.styleId,
  };
}

export type { SavedProjectMeta };
