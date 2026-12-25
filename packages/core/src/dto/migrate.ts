/**
 * DTO vN→vN+1 迁移注册表（数据契约 §6.2）。
 * v1 注册表为空链；测试以假 v1→v2 迁移验证机制（ADR-0006 §2.2-8），不实现任何
 * speculative 版本。未知低版本沿连续注册表逐级迁移，缺环 = shape-invalid 隔离；
 * 未知高版本 = schema-unsupported-high 拒绝（由 parseProjectEnvelope/调用方隔离）。
 */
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

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function createDtoMigrationRegistry(
  latest: number,
): DtoMigrationRegistry {
  if (!Number.isInteger(latest) || latest < 1) {
    throw new Error(
      `DTO 迁移注册表 latest 必须是 ≥1 整数，实际为 ${String(latest)}`,
    );
  }
  const migrations = new Map<number, DtoMigration>();

  return {
    latest,

    register(migration: DtoMigration): void {
      if (
        !Number.isInteger(migration.from) ||
        !Number.isInteger(migration.to) ||
        migration.to !== migration.from + 1 ||
        migration.from < 1 ||
        migration.to > latest
      ) {
        throw new Error(
          `非法 DTO 迁移：要求连续 from→from+1 且 1≤from<to≤latest(${String(latest)})，` +
            `实际 ${String(migration.from)}→${String(migration.to)}`,
        );
      }
      if (migrations.has(migration.from)) {
        throw new Error(`DTO 迁移 from=v${String(migration.from)} 重复注册`);
      }
      migrations.set(migration.from, migration);
    },

    migrate(raw: unknown): DtoMigrateResult {
      if (!isRecord(raw)) {
        return { ok: false, reason: 'shape-invalid' };
      }
      const version = raw.schemaVersion;
      if (
        typeof version !== 'number' ||
        !Number.isInteger(version) ||
        version < 1
      ) {
        return { ok: false, reason: 'shape-invalid' };
      }
      if (version > latest) {
        return { ok: false, reason: 'schema-unsupported-high' };
      }

      const migratedFrom = version;
      let current: Record<string, unknown> = raw;
      // 未知低版本：沿注册表逐级迁移到 latest；链中缺环 = shape-invalid。
      for (
        let currentVersion = version;
        currentVersion < latest;
        currentVersion += 1
      ) {
        const migration = migrations.get(currentVersion);
        if (migration === undefined) {
          return { ok: false, reason: 'shape-invalid' };
        }
        const next = migration.migrate(current);
        if (!isRecord(next)) {
          return { ok: false, reason: 'shape-invalid' };
        }
        current = next;
      }
      return { ok: true, value: current, migratedFrom };
    },
  };
}
