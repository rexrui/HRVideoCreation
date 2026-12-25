/**
 * 损坏信封隔离记录（数据契约 §1.9；存于 projects store 键 quarantine::<uuid>）。
 */

export type QuarantineReason =
  'parse-error' | 'corrupt-json' | 'schema-unsupported-high' | 'shape-invalid';

export interface QuarantineRecord {
  readonly id: `quarantine::${string}`;
  readonly kind: 'quarantine';
  readonly reason: QuarantineReason;
  /** epoch ms。 */
  readonly quarantinedAt: number;
  /** 原键（通常为 '__current__'）。 */
  readonly originKey: string;
  /** 已 parse 的原文；parse-error 时为原始字符串。 */
  readonly raw: unknown;
  readonly detectedSchemaVersion: number | null;
}
