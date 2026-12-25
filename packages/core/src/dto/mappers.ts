/**
 * DTO mapper 边界（数据契约 §4.2）。纯函数；storage/io 不另定义 DTO 类型。
 */
import { notImplemented } from '../not-implemented';
import type { MediaId, ProjectId } from '../model/ids';
import type { MediaRef } from '../model/media';
import type { MerchantInfo, Project } from '../model/project';
import type {
  ExportProjectDTO,
  ParseEnvelopeResult,
  ProjectEnvelope,
  SavedProjectMeta,
} from './types';
import type { WarningSink } from '../warnings';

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

/** Project + 媒体描述符 → 平铺信封（epoch ms ↔ ISO 字符串在本函数转换）。 */
export function toProjectEnvelope(input: ToEnvelopeInput): ProjectEnvelope {
  return notImplemented('toProjectEnvelope', 'DEV1-04', input);
}

/** 反序列化唯一入口：v 校验→守卫→枚举收窄（未知回退首项+告警）→时间整数化。 */
export function parseProjectEnvelope(
  raw: unknown,
  warnings: WarningSink,
): ParseEnvelopeResult {
  return notImplemented('parseProjectEnvelope', 'DEV1-04', raw, warnings);
}

/**
 * Project → 导出 DTO（字段子集；不含 probeState/内部 id/merchant/时间戳）。
 * durationMs：ready 取真实值；pending/unknown/failed 取占位 5000；AI=5000。
 */
export function toExportProjectDTO(
  doc: Project,
  media: ReadonlyMap<MediaId, MediaRef>,
): ExportProjectDTO {
  return notImplemented('toExportProjectDTO', 'DEV1-04', doc, media);
}

export type { SavedProjectMeta };
