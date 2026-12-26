/**
 * DTO vN→vN+1 迁移注册表（数据契约 §6.2）。
 * M1.5 注册首条 1→2（PRD §B2.3，多轨块模型）；未知低版本沿连续注册表逐级迁移，
 * 缺环 = shape-invalid 隔离；未知高版本 = schema-unsupported-high 拒绝
 * （由 parseProjectEnvelope/调用方隔离）。
 */
import {
  CAPTION_DEFAULT_POS_X,
  CAPTION_DEFAULT_POS_Y,
  DEFAULT_CAPTION_DURATION_MS,
  DEFAULT_CLIP_VOLUME,
  DEFAULT_VOLUME,
} from '@hrvs/constants';
import { createSequentialIdGenerator } from '../model/ids';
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

/**
 * 1→2 迁移（PRD §B2.3）：
 * - clips 逐项补 clipVolume=100、clipMuted=false；
 * - v1 musicId 非 null 且 totalMs>0 → 1 个全宽 MusicBlock（volume 继承旧值）；
 * - v1 caption.text trim 非空且 totalMs>0 → 1 个全宽 CaptionBlock
 *   （durationMs=max(totalMs,3000)，pos 0.5/0.78）；
 * - 删除顶层 musicId/volume/caption/styleId；空配乐/空字幕/空工程不产块；
 * - 块 id 由注入的顺序 IdGenerator 确定性生成（先配乐后字幕），单测可冻结。
 */
export function createV1ToV2Migration(
  ids: { next(): string } = createSequentialIdGenerator(),
): DtoMigration {
  return {
    from: 1,
    to: 2,
    migrate(raw: Record<string, unknown>): Record<string, unknown> {
      const migrated: Record<string, unknown> = { ...raw };

      const rawClips: readonly unknown[] = Array.isArray(raw.clips)
        ? raw.clips
        : [];
      const clips: unknown[] = rawClips.map((entry: unknown) =>
        typeof entry === 'object' && entry !== null
          ? {
              clipVolume: DEFAULT_CLIP_VOLUME,
              clipMuted: false,
              ...(entry as Record<string, unknown>),
            }
          : entry,
      );
      migrated.clips = clips;

      // totalMs = Σ(endMs−startMs)；非数值片段按 0 计（随后守卫判 shape-invalid）。
      let totalMs = 0;
      for (const clip of clips) {
        if (typeof clip !== 'object' || clip === null) continue;
        const record = clip as Record<string, unknown>;
        const start = typeof record.startMs === 'number' ? record.startMs : 0;
        const end = typeof record.endMs === 'number' ? record.endMs : 0;
        if (Number.isFinite(end - start) && end > start) {
          totalMs += end - start;
        }
      }

      const musicBlocks: unknown[] = [];
      const audioBlocks: unknown[] = [];
      const captionBlocks: unknown[] = [];

      const musicId = raw.musicId;
      const legacyVolume =
        typeof raw.volume === 'number' &&
        Number.isInteger(raw.volume) &&
        raw.volume >= 0 &&
        raw.volume <= 100
          ? raw.volume
          : DEFAULT_VOLUME;
      if (typeof musicId === 'string' && musicId !== '' && totalMs > 0) {
        musicBlocks.push({
          id: `blk_${ids.next()}`,
          kind: 'music',
          musicId,
          startMs: 0,
          durationMs: totalMs,
          volume: legacyVolume,
        });
      }

      const caption = typeof raw.caption === 'string' ? raw.caption : '';
      if (caption.trim() !== '' && totalMs > 0) {
        captionBlocks.push({
          id: `blk_${ids.next()}`,
          kind: 'caption',
          text: caption,
          styleId: typeof raw.styleId === 'string' ? raw.styleId : null,
          startMs: 0,
          durationMs: Math.max(totalMs, DEFAULT_CAPTION_DURATION_MS),
          posX: CAPTION_DEFAULT_POS_X,
          posY: CAPTION_DEFAULT_POS_Y,
        });
      }

      migrated.musicBlocks = musicBlocks;
      migrated.audioBlocks = audioBlocks;
      migrated.captionBlocks = captionBlocks;
      delete migrated.musicId;
      delete migrated.volume;
      delete migrated.caption;
      delete migrated.styleId;
      migrated.schemaVersion = 2;
      return migrated;
    },
  };
}

/** latest=2、已注册 1→2 的生产/恢复路径默认注册表（ids 注入确定或随机生成器）。 */
export function createDefaultDtoMigrationRegistry(
  ids: { next(): string } = createSequentialIdGenerator(),
): DtoMigrationRegistry {
  const registry = createDtoMigrationRegistry(2);
  registry.register(createV1ToV2Migration(ids));
  return registry;
}
