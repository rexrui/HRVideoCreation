/**
 * DTO vN→vN+1 迁移注册表（数据契约 §6.2）。
 * v1 注册表为空链；测试以假 v1→v2 迁移验证机制。未知高版本拒绝/隔离。
 */
import { notImplemented } from '../not-implemented';
import type { QuarantineReason } from '../model/quarantine';

export interface DtoMigration {
  readonly from: number;
  readonly to: number; // = from + 1
  migrate(raw: Record<string, unknown>): Record<string, unknown>;
}

export type DtoMigrateResult =
  | {
      readonly ok: true;
      readonly value: Record<string, unknown>;
      readonly migratedFrom: number;
    }
  | { readonly ok: false; readonly reason: QuarantineReason };

export interface DtoMigrationRegistry {
  readonly latest: number;
  register(migration: DtoMigration): void;
  migrate(raw: unknown): DtoMigrateResult;
}

export function createDtoMigrationRegistry(
  latest: number,
): DtoMigrationRegistry {
  return notImplemented('createDtoMigrationRegistry', 'DEV1-04', latest);
}
