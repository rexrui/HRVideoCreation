/**
 * 损坏信封隔离记录构造（契约 §1.9/§11.7；不直接删除用户数据）。
 * 隔离记录存于 projects store，键 `quarantine::<uuid>`，不计 LRU、不被淘汰。
 */
import type {
  IdGenerator,
  QuarantineReason,
  QuarantineRecord,
} from '@hrvs/core';

/** 从损坏原文尽力读取 detectedSchemaVersion（非整数/缺失 → null）。 */
export function detectSchemaVersion(raw: unknown): number | null {
  if (typeof raw === 'object' && raw !== null) {
    const v = (raw as { schemaVersion?: unknown }).schemaVersion;
    if (typeof v === 'number' && Number.isInteger(v)) return v;
  }
  return null;
}

export interface BuildQuarantineInput {
  readonly reason: QuarantineReason;
  readonly detail: string;
  /** 已 JSON.parse 的原文；JSON 语法损坏时为原始字符串（§1.9 raw 口径）。 */
  readonly raw: unknown;
  readonly originKey?: string;
  readonly now: number;
  readonly ids: IdGenerator;
}

/** 构造完整 QuarantineRecord（id 含 quarantine:: 前缀 + 裸 uuid）。 */
export function buildQuarantineRecord(
  input: BuildQuarantineInput,
): QuarantineRecord {
  return {
    id: `quarantine::${input.ids.next()}`,
    kind: 'quarantine',
    reason: input.reason,
    quarantinedAt: input.now,
    originKey: input.originKey ?? '__current__',
    raw: input.raw,
    detectedSchemaVersion: detectSchemaVersion(input.raw),
  };
}
