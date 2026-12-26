/**
 * projects store 键空间与持久化引用计数纯函数（契约 §0.2/§11.2/§11.4）。
 *
 * 物理表示说明（G1 实现口径，待甲SA 契约回写确认）：
 * projects store 以 `id` 为 keyPath（§11.1），故 `__current__` 单例在物理记录中的
 * `id` 字段同为 `'__current__'`（与 e2e/qa2/idb.ts 种子 `put({...envelope,id:key})`
 * 同构）；ProjectDTO 守卫要求 `id` 为 `proj_<uuid>`，因此存储层在读边界做
 * 「物理槽键 → 逻辑工程 id」归一化：`__current__` 记录映射到稳定的
 * {@link CURRENT_SLOT_LOGICAL_PROJECT_ID}（与 core createEditorKernel 空工程兜底 id 同源同值），
 * 再交 parseProjectEnvelope 校验。快照/隔离记录的物理 id 即契约 id，不做映射。
 */
import {
  CURRENT_PROJECT_KEY,
  isBatchProjectId,
  isQuarantineKey,
  type MediaId,
  type ProjectEnvelope,
} from '@hrvs/core';

/**
 * `__current__` 槽位恢复后的逻辑 ProjectId（合法 v4 形状）。
 * 仅存储读边界归一化使用；物理键与 QA 直读断言仍为 `__current__`。
 */
export const CURRENT_SLOT_LOGICAL_PROJECT_ID =
  'proj_00000000-0000-4000-8000-000000000000' as const;

/** projects store 物理行的宽松形状（值为信封或隔离记录）。 */
export interface ProjectsRow {
  readonly id?: unknown;
  readonly kind?: unknown;
  readonly updatedAt?: unknown;
  readonly clips?: unknown;
  readonly [key: string]: unknown;
}

/** 是否为显式快照键：`proj_<uuid>` 或 `proj_<uuid>-batch-<i>`（契约 §11.2）。 */
export function isSnapshotKey(id: unknown): id is string {
  if (typeof id !== 'string' || !id.startsWith('proj_')) return false;
  if (id === CURRENT_PROJECT_KEY) return false;
  // proj_ 前缀 + 合法 uuid（isProjectId 口径）或批量后缀。
  const body = id.slice('proj_'.length);
  const uuidPart = isBatchProjectId(id)
    ? body.replace(/-batch-\d+$/, '')
    : body;
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
    uuidPart,
  );
}

/** 是否为隔离记录键 `quarantine::<uuid>`（kind 判别优先，键判别兜底）。 */
export function isQuarantineRow(row: ProjectsRow): boolean {
  return (
    row.kind === 'quarantine' ||
    (typeof row.id === 'string' && isQuarantineKey(row.id))
  );
}

/** 是否为工程信封行（kind:'editor' 且非隔离）。 */
export function isEditorRow(
  row: ProjectsRow,
): row is ProjectEnvelope & ProjectsRow {
  return row.kind === 'editor' && !isQuarantineRow(row);
}

/**
 * 读边界归一化：把物理 `__current__` 行的 id 替换为合法逻辑 ProjectId，
 * 使其可通过 ProjectDTO v1 守卫；其余行原样返回。
 */
export function normalizeCurrentRowForParse(raw: unknown): unknown {
  if (
    typeof raw === 'object' &&
    raw !== null &&
    (raw as ProjectsRow).id === CURRENT_PROJECT_KEY
  ) {
    return {
      ...(raw as Record<string, unknown>),
      id: CURRENT_SLOT_LOGICAL_PROJECT_ID,
    };
  }
  return raw;
}

/**
 * 从一条工程信封提取引用的全部 mediaId（根 A/B 同源；AI 片段 mediaId=null 跳过）。
 * M1.5 schema v2：除 clips 外，audioBlocks（分离音频块，同 mediaId 不复制 Blob）
 * 同为持久化引用根——删除分离块后引用计数随现有 FR-13-5 规则下降。
 */
export function collectEnvelopeMediaIds(
  envelope: Pick<ProjectEnvelope, 'clips' | 'audioBlocks'>,
): MediaId[] {
  const ids: MediaId[] = [];
  for (const clip of envelope.clips) {
    if (clip.mediaId !== null && clip.mediaId !== undefined) {
      ids.push(clip.mediaId);
    }
  }
  for (const block of envelope.audioBlocks ?? []) {
    if (block?.mediaId !== null && block?.mediaId !== undefined) {
      ids.push(block.mediaId);
    }
  }
  return ids;
}

/**
 * 持久化三引用根中的 IDB 侧两根（契约 §11.4）：
 * - 根 A：`__current__` 信封 clips 引用；
 * - 根 B：其余全部存活显式快照（含批量快照）clips 引用。
 * 历史栈不持久化，不计入本计数（会话内根由 media 注册表维护）。
 *
 * 入参为 projects store 全部物理行；隔离记录与无法识别的行跳过。
 * 返回 mediaId → 被引用次数（同一信封内重复引用按 clips 条数计）。
 */
export function computePersistedRefCounts(
  rows: readonly unknown[],
): Map<MediaId, number> {
  const counts = new Map<MediaId, number>();
  for (const raw of rows) {
    if (typeof raw !== 'object' || raw === null) continue;
    const row = raw as ProjectsRow;
    if (!isEditorRow(row)) continue;
    if (!Array.isArray(row.clips)) continue;
    for (const mediaId of collectEnvelopeMediaIds(
      row as unknown as Pick<ProjectEnvelope, 'clips' | 'audioBlocks'>,
    )) {
      counts.set(mediaId, (counts.get(mediaId) ?? 0) + 1);
    }
  }
  return counts;
}

/** LRU 排序：by_updatedAt 升序；同一时间戳以 id 字典序兜底保证确定性。 */
export function compareSnapshotRows(a: ProjectsRow, b: ProjectsRow): number {
  const ta = typeof a.updatedAt === 'string' ? Date.parse(a.updatedAt) : NaN;
  const tb = typeof b.updatedAt === 'string' ? Date.parse(b.updatedAt) : NaN;
  if (Number.isFinite(ta) && Number.isFinite(tb) && ta !== tb) return ta - tb;
  const ia = typeof a.id === 'string' ? a.id : '';
  const ib = typeof b.id === 'string' ? b.id : '';
  return ia < ib ? -1 : ia > ib ? 1 : 0;
}
