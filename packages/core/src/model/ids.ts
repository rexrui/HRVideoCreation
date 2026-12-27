/**
 * id 策略与键空间（数据契约 §0.2）。
 * uuid 由注入的 IdGenerator seam 产生（ports/seams），本模块只做前缀/形状判定。
 */

export const ID_PREFIXES = {
  project: 'proj_',
  clip: 'clip_',
  media: 'media_',
  block: 'blk_',
} as const;

/** 当前工程自动恢复单例键（独立槽位，不计数、不淘汰）。 */
export const CURRENT_PROJECT_KEY = '__current__';

/** RFC 4122 uuid（十六进制字母表 0-9a-f + 连字符）。 */
const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export type ProjectId = `proj_${string}`;
export type ClipId = `clip_${string}`;
export type MediaId = `media_${string}`;
/** M1.5 多轨块（music/audio/caption 三类共用，kind 判别）。 */
export type BlockId = `blk_${string}`;
/** 批量结果 id：proj_<uuid>-batch-<i>（i 从 1 起的数字串）。 */
export type BatchProjectId = `proj_${string}-batch-${string}`;
export type QuarantineKey = `quarantine::${string}`;
/** projects store 全部合法键。 */
export type ProjectStoreKey =
  typeof CURRENT_PROJECT_KEY | ProjectId | QuarantineKey;

export function isUuid(value: string): boolean {
  return UUID_RE.test(value);
}

export function isProjectId(value: string): value is ProjectId {
  // 批量 id 是 ProjectId 的特化，用 isBatchProjectId 区分
  return (
    value.startsWith(ID_PREFIXES.project) &&
    isUuid(value.slice(ID_PREFIXES.project.length))
  );
}

export function isClipId(value: string): value is ClipId {
  return (
    value.startsWith(ID_PREFIXES.clip) &&
    isUuid(value.slice(ID_PREFIXES.clip.length))
  );
}

export function isMediaId(value: string): value is MediaId {
  return (
    value.startsWith(ID_PREFIXES.media) &&
    isUuid(value.slice(ID_PREFIXES.media.length))
  );
}

export function isBlockId(value: string): value is BlockId {
  return (
    value.startsWith(ID_PREFIXES.block) &&
    isUuid(value.slice(ID_PREFIXES.block.length))
  );
}

/**
 * 顺序 IdGenerator（契约 §9.7 seam 结构形状 { next(): string }；单测/迁移确定性 id 用）。
 * 产出裸 uuid（无前缀），调用方按 ids.ts 前缀拼；计数器格式为合法 v4 形状
 * （版本位 4、变体位 8），可通过 isUuid/isBlockId 形状校验。
 */
export function createSequentialIdGenerator(start = 1): { next(): string } {
  let sequence = start;
  return {
    next(): string {
      const n = sequence;
      sequence += 1;
      const hex = n.toString(16).padStart(12, '0').slice(-12);
      return `00000000-0000-4000-8000-${hex}`;
    },
  };
}

/** 批量后缀：-batch- 含 t/h（非十六进制字符），不可能与裸 uuid 段冲突。 */
const BATCH_SUFFIX_RE = /^proj_(.+)-batch-(\d+)$/;

export function isBatchProjectId(value: string): value is BatchProjectId {
  const m = BATCH_SUFFIX_RE.exec(value);
  return m !== null && Number(m[2]) >= 1 && isUuid(m[1] ?? '');
}

export function isQuarantineKey(value: string): value is QuarantineKey {
  return (
    value.startsWith('quarantine::') &&
    isUuid(value.slice('quarantine::'.length))
  );
}

export function isCurrentProjectKey(
  value: string,
): value is typeof CURRENT_PROJECT_KEY {
  return value === CURRENT_PROJECT_KEY;
}

/** 批量记录 id 构造（i 从 1 起，契约 §10.4）。 */
export function makeBatchProjectId(
  baseUuid: string,
  indexOneBased: number,
): BatchProjectId {
  if (!isUuid(baseUuid) || indexOneBased < 1) {
    throw new Error(`非法批量 id 参数: ${baseUuid} / ${String(indexOneBased)}`);
  }
  return `${ID_PREFIXES.project}${baseUuid}-batch-${String(indexOneBased)}`;
}
