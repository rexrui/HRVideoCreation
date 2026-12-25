/**
 * 手写类型守卫（数据契约 §4.3；不引第三方校验库）。
 * 与 dto/schemas/*.json 同源测试：合法/缺字段/错类型/额外字段各一例。
 */
import { notImplemented } from '../not-implemented';
import type { ExportProjectDTO, ProjectDTO } from './types';

export function isProjectDTO(value: unknown): value is ProjectDTO {
  return notImplemented('isProjectDTO', 'DEV1-04', value);
}

export function isExportProjectDTO(value: unknown): value is ExportProjectDTO {
  return notImplemented('isExportProjectDTO', 'DEV1-04', value);
}

/** 枚举 id 收窄：未知 id → null（调用方回退首项 + 告警，契约 §6.3）。 */
export function narrowMusicId(value: unknown): string | null {
  return notImplemented('narrowMusicId', 'DEV1-04', value);
}

export function narrowFxId(value: unknown): string | null {
  return notImplemented('narrowFxId', 'DEV1-04', value);
}
