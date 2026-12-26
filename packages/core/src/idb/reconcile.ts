/**
 * 信封 media[] 与 assets store 双源对账纯函数（数据契约 §11.8，甲SA P1-2 定稿）。
 *
 * 权威规则：
 * 1. Blob 有无以 assets store 为准：信封有描述符但 assets 无可用记录/Blob → 缺失占位
 *    （标黄 + 重导引导，§11.6-3）；禁止用信封描述符伪造可播放 URL。
 * 2. 描述符字段以 assets store 为权威：8 个字段不一致 → 取 assets 值并逐字段发
 *    asset-descriptor-mismatch；createdAt 同源 Clock，冲突静默以 assets 重建（§11.8-5）。
 * 3. assets 有而信封 media[] 无 → 不删 Blob，以 assets 记录补投影（随下次自动保存收敛），
 *    发 field:'media[]' 的 mismatch 哨兵；是否按孤立资产 GC 归启动全量对账（§11.4/§11.8-3）。
 * 4. 单源损坏/单条异常不拖垮全量：逐条防御，坏条目跳过，其余正常恢复。
 *
 * 本函数零 DOM/零 IDB；storage 物理实现（读 Blob、事务、GC）归 DEV4-03。
 */
import type { MediaId } from '../model/ids';
import type { MediaRef } from '../model/media';
import type { ContractWarning, WarningSink } from '../warnings';
import type { MediaAssetRecord } from './records';

/** assets store 一侧的单条恢复输入（storage 层读出；blob 物理字段只在 storage 包）。 */
export interface ReconcileAssetSource {
  readonly record: MediaAssetRecord;
  /** assets store 中完整 Blob 可取；false=缺失占位（§11.6/§11.8-1）。 */
  readonly blobPresent: boolean;
}

export type ReconcileAuthority = 'assets' | 'envelope-fallback';

export interface ReconciledMediaEntry {
  readonly mediaId: MediaId;
  /**
   * 恢复用描述符：assets 有记录时为 assets 权威值；assets 无记录时回退信封描述符
   * （仅供名称/诊断/占位 UI，禁止据此构造可播放 URL 或 ObjectURL）。
   */
  readonly descriptor: MediaRef;
  readonly assetRecordPresent: boolean;
  readonly blobPresent: boolean;
  /** 缺失占位态：信封引用但 assets 无可用 Blob（UI 标黄 + 重导引导）。 */
  readonly missing: boolean;
  readonly authority: ReconcileAuthority;
  /** assets 有记录但信封 media[] 无描述符（Blob 多；补投影/GC 候选，§11.8-3）。 */
  readonly extraInAssets: boolean;
}

export interface ReconcileMediaResult {
  /** 信封 media[] 顺序优先（去重保首次），其后追加 assets 多出的条目。 */
  readonly entries: readonly ReconciledMediaEntry[];
  readonly byMediaId: ReadonlyMap<MediaId, ReconciledMediaEntry>;
  readonly missingMediaIds: readonly MediaId[];
  readonly extraAssetMediaIds: readonly MediaId[];
  readonly warnings: readonly ContractWarning[];
}

export interface ReconcileMediaSourcesInput {
  /** 保存信封内的冗余投影 media[]（§1.6）。 */
  readonly envelopeMedia: readonly MediaRef[];
  /** assets store 读出的记录 + Blob 可用性（DEV4-03 恢复路径提供）。 */
  readonly assets: readonly ReconcileAssetSource[];
  /** 可选内核告警面；省略时告警仅落在 result.warnings（纯函数测试用）。 */
  readonly sink?: WarningSink;
}

/** §11.8-2 逐字段对账的 8 个描述符字段（createdAt 除外，见 §11.8-5）。 */
const AUTHORITY_FIELDS = [
  'probeState',
  'durationMs',
  'width',
  'height',
  'mime',
  'size',
  'ext',
  'name',
] as const;

function recordToMediaRef(record: MediaAssetRecord): MediaRef {
  return {
    mediaId: record.mediaId,
    name: record.name,
    mime: record.mime,
    size: record.size,
    ext: record.ext,
    probeState: record.probeState,
    durationMs: record.durationMs,
    width: record.width,
    height: record.height,
    createdAt: record.createdAt,
  };
}

/**
 * 运行时防御：IDB 记录可能因单条损坏/读取异常形态不全（§11.8-4）。
 * 不可用条目返回 null 由调用方跳过；blobPresent 缺省按 false（安全侧=不伪造可播放）。
 */
function normalizeAssetSource(value: unknown): ReconcileAssetSource | null {
  if (typeof value !== 'object' || value === null) return null;
  const candidate = value as {
    record?: unknown;
    blobPresent?: unknown;
  };
  const record = candidate.record;
  if (typeof record !== 'object' || record === null) return null;
  const mediaId = (record as { mediaId?: unknown }).mediaId;
  if (typeof mediaId !== 'string' || mediaId.length === 0) return null;
  return {
    record: record as MediaAssetRecord,
    blobPresent: candidate.blobPresent === true,
  };
}

/**
 * 双源对账（纯函数；同一输入确定输出，不修改入参）。
 */
export function reconcileMediaSources(
  input: ReconcileMediaSourcesInput,
): ReconcileMediaResult {
  const warnings: ContractWarning[] = [];
  const emit = (warning: ContractWarning): void => {
    warnings.push(warning);
    input.sink?.emit(warning);
  };

  // assets 按 mediaId 索引；重复 mediaId 以首次为准（同 mediaId put 幂等，§1.8）。
  const assetById = new Map<MediaId, ReconcileAssetSource>();
  for (const rawSource of input.assets) {
    const source = normalizeAssetSource(rawSource);
    if (source === null) continue;
    if (!assetById.has(source.record.mediaId)) {
      assetById.set(source.record.mediaId, source);
    }
  }

  const entries: ReconciledMediaEntry[] = [];
  const seenInEnvelope = new Set<MediaId>();
  const missingMediaIds: MediaId[] = [];

  // 根 A：信封 media[] 逐条对账（入参类型为已解析 MediaRef；单条损坏的运行时
  // 防御在 assets 侧 normalizeAssetSource，信封侧损坏由 parseProjectEnvelope 拦截）。
  for (const envelopeRef of input.envelopeMedia) {
    const mediaId = envelopeRef.mediaId;
    if (seenInEnvelope.has(mediaId)) continue; // 冗余投影去重，保首次出现序。
    seenInEnvelope.add(mediaId);

    const source = assetById.get(mediaId);
    if (source === undefined) {
      // §11.8-1：assets 无记录（写一半被卸载/单记录读取失败）→ 缺失占位。
      entries.push({
        mediaId,
        descriptor: envelopeRef,
        assetRecordPresent: false,
        blobPresent: false,
        missing: true,
        authority: 'envelope-fallback',
        extraInAssets: false,
      });
      missingMediaIds.push(mediaId);
      emit({ type: 'missing-asset', mediaId, name: envelopeRef.name });
      continue;
    }

    const { record, blobPresent } = source;

    // §11.8-2：8 字段不一致 → assets 胜 + 逐字段 warning。
    for (const field of AUTHORITY_FIELDS) {
      const assetValue: unknown = record[field];
      const envelopeValue: unknown = envelopeRef[field];
      if (assetValue !== envelopeValue) {
        emit({
          type: 'asset-descriptor-mismatch',
          mediaId,
          field,
        });
      }
    }

    const missing = !blobPresent;
    entries.push({
      mediaId,
      descriptor: recordToMediaRef(record),
      assetRecordPresent: true,
      blobPresent,
      missing,
      authority: 'assets',
      extraInAssets: false,
    });
    if (missing) {
      // 记录在但 Blob 不可读：同 §11.6-3/§11.8-1 缺失占位路径。
      missingMediaIds.push(mediaId);
      emit({ type: 'missing-asset', mediaId, name: record.name });
    }
  }

  // 根 B：assets 多出（信封 media[] 缺投影）→ 不删、补投影、mismatch 哨兵告警。
  const extraAssetMediaIds: MediaId[] = [];
  for (const [mediaId, source] of assetById) {
    if (seenInEnvelope.has(mediaId)) continue;
    extraAssetMediaIds.push(mediaId);
    entries.push({
      mediaId,
      descriptor: recordToMediaRef(source.record),
      assetRecordPresent: true,
      blobPresent: source.blobPresent,
      missing: !source.blobPresent,
      authority: 'assets',
      extraInAssets: true,
    });
    emit({
      type: 'asset-descriptor-mismatch',
      mediaId,
      field: 'media[]',
    });
  }

  const byMediaId = new Map<MediaId, ReconciledMediaEntry>(
    entries.map((entry) => [entry.mediaId, entry]),
  );

  return {
    entries,
    byMediaId,
    missingMediaIds,
    extraAssetMediaIds,
    warnings,
  };
}
