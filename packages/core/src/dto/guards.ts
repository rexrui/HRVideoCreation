/**
 * 手写类型守卫（数据契约 §4.3；不引第三方校验库，ADR-0010 运行时依赖白名单）。
 * 与 dto/schemas/*.json 同源：合法/缺字段/错类型/额外字段四类用例在 dto.test.ts
 * 同时跑守卫与 schema 子集解释器，结论一致。
 *
 * 严格性口径：isProjectDTO/isExportProjectDTO 做完整结构校验（含 id 形状、枚举 id
 * 成员、整数范围、additionalProperties:false 精确键集）。未知枚举 id 的「回退首项 +
 * warning」是解析期策略（§6.3），由 mappers.parseProjectEnvelope 先修复再入本守卫，
 * 因此本守卫可保持对 ProjectDTO 字面量联合的诚实类型谓词。
 */
import { FX_STYLES, MUSIC_TRACKS } from '@hrvs/constants';
import type { ExportProjectDTO, ProjectDTO } from './types';

/**
 * id 形状在 DTO 边界以随包 JSON Schema 的 pattern 为同源准绳（§4.3）：
 * 前缀 + 36 个十六进制/连字符。注意此处不直接复用 model/ids 的 isUuid——后者额外
 * 强制 RFC 4122 variant 位（[89ab]），而契约 §13.1 逐字示例的 media id 第三/四段为
 * `4ddd-eeee`（variant 位 e 不在 [89ab]），JSON Schema pattern 也只校验十六进制形状；
 * 持久化/导入边界按 schema 宽容读取，新生成 id 仍由 IdGenerator 产出真 v4（§0.2）。
 * 该 §13.1 示例 variant 位与 RFC 的细微出入已作为契约勘误提请乙SA/甲SA G1 知悉。
 */
const PROJECT_DTO_ID_RE = /^proj_[0-9a-f-]{36}(?:-batch-\d+)?$/;
const CLIP_DTO_ID_RE = /^clip_[0-9a-f-]{36}$/;
const MEDIA_DTO_ID_RE = /^media_[0-9a-f-]{36}$/;

const MUSIC_IDS: ReadonlySet<string> = new Set(
  MUSIC_TRACKS.map((track) => track.id),
);
const FX_IDS: ReadonlySet<string> = new Set(FX_STYLES.map((style) => style.id));

const CLIP_KINDS = new Set(['video', 'ai-placeholder']);
const TRIM_STATES = new Set(['untrimmed', 'confirmed', 'adjusted']);
const PROBE_STATES = new Set([
  'pending',
  'ready',
  'unknown-duration',
  'failed',
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isString(value: unknown): value is string {
  return typeof value === 'string';
}

function isBoolean(value: unknown): value is boolean {
  return typeof value === 'boolean';
}

function isInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value);
}

function isNonNegInteger(value: unknown): value is number {
  return isInteger(value) && value >= 0;
}

function isPositiveInteger(value: unknown): value is number {
  return isInteger(value) && value >= 1;
}

function isNull(value: unknown): value is null {
  return value === null;
}

/** 契约时间戳：ISO 8601 UTC（§1.6 示例 `…Z`；mapper 只产出该形态）。 */
function isIsoUtcString(value: unknown): value is string {
  if (!isString(value)) return false;
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/.test(value)) {
    return false;
  }
  return Number.isFinite(Date.parse(value));
}

function checkExactKeys(
  obj: Record<string, unknown>,
  allowed: ReadonlySet<string>,
  path: string,
  errors: string[],
): void {
  for (const key of Object.keys(obj)) {
    if (!allowed.has(key)) {
      errors.push(
        `${path}.${key} 是未允许的额外字段（additionalProperties:false）`,
      );
    }
  }
}

const MERCHANT_KEYS = new Set(['id', 'name']);
const CLIP_DTO_KEYS = new Set([
  'id',
  'kind',
  'name',
  'startMs',
  'endMs',
  'mediaId',
  'aiPrompt',
  'trimState',
  'trimAdjustedByProbe',
]);
const MEDIA_REF_KEYS = new Set([
  'mediaId',
  'name',
  'mime',
  'size',
  'ext',
  'probeState',
  'durationMs',
  'width',
  'height',
  'createdAt',
]);
const PROJECT_DTO_KEYS = new Set([
  'schemaVersion',
  'kind',
  'id',
  'name',
  'merchant',
  'clips',
  'media',
  'musicId',
  'volume',
  'caption',
  'styleId',
  'createdAt',
  'updatedAt',
]);
const EXPORT_CLIP_KEYS = new Set(['name', 'durationMs', 'startMs', 'endMs']);
const EXPORT_PROJECT_KEYS = new Set([
  'schemaVersion',
  'name',
  'clips',
  'musicId',
  'volume',
  'caption',
  'styleId',
]);

function checkMerchant(value: unknown, path: string, errors: string[]): void {
  if (!isRecord(value)) {
    errors.push(`${path} 必须是 merchant 对象 {id,name}`);
    return;
  }
  checkExactKeys(value, MERCHANT_KEYS, path, errors);
  if (!isString(value.id) || value.id.length < 1) {
    errors.push(`${path}.id 必须是非空字符串`);
  }
  if (!isString(value.name) || value.name.length < 1) {
    errors.push(`${path}.name 必须是非空字符串`);
  }
}

function checkClipDto(value: unknown, path: string, errors: string[]): void {
  if (!isRecord(value)) {
    errors.push(`${path} 必须是 ClipDTO 对象`);
    return;
  }
  checkExactKeys(value, CLIP_DTO_KEYS, path, errors);

  if (!isString(value.id) || !CLIP_DTO_ID_RE.test(value.id)) {
    errors.push(`${path}.id 必须匹配 ^clip_[0-9a-f-]{36}$`);
  }
  if (!isString(value.kind) || !CLIP_KINDS.has(value.kind)) {
    errors.push(`${path}.kind 必须是 video|ai-placeholder`);
  }
  if (
    !isString(value.name) ||
    value.name.length < 1 ||
    value.name.length > 255
  ) {
    errors.push(`${path}.name 必须是 1..255 字符字符串`);
  }
  if (!isNonNegInteger(value.startMs)) {
    errors.push(`${path}.startMs 必须是非负整数毫秒`);
  }
  if (!isPositiveInteger(value.endMs)) {
    errors.push(`${path}.endMs 必须是 ≥1 整数毫秒`);
  }
  if (!(
    isNull(value.mediaId) ||
    (isString(value.mediaId) && MEDIA_DTO_ID_RE.test(value.mediaId))
  )) {
    errors.push(`${path}.mediaId 必须匹配 ^media_[0-9a-f-]{36}$ 或 null`);
  }
  if (!(
    isNull(value.aiPrompt) ||
    (isString(value.aiPrompt) && value.aiPrompt.length <= 500)
  )) {
    errors.push(`${path}.aiPrompt 必须是 ≤500 字符串或 null`);
  }
  if (!isString(value.trimState) || !TRIM_STATES.has(value.trimState)) {
    errors.push(`${path}.trimState 必须是 untrimmed|confirmed|adjusted`);
  }
  if (!isBoolean(value.trimAdjustedByProbe)) {
    errors.push(`${path}.trimAdjustedByProbe 必须是 boolean`);
  }
}

function checkMediaRef(value: unknown, path: string, errors: string[]): void {
  if (!isRecord(value)) {
    errors.push(`${path} 必须是 MediaRef 对象`);
    return;
  }
  checkExactKeys(value, MEDIA_REF_KEYS, path, errors);

  if (!isString(value.mediaId) || !MEDIA_DTO_ID_RE.test(value.mediaId)) {
    errors.push(`${path}.mediaId 必须匹配 ^media_[0-9a-f-]{36}$`);
  }
  if (!isString(value.name) || value.name.length < 1) {
    errors.push(`${path}.name 必须是非空字符串`);
  }
  if (!isString(value.mime) || !value.mime.startsWith('video/')) {
    errors.push(`${path}.mime 必须匹配 ^video/`);
  }
  if (!isNonNegInteger(value.size)) {
    errors.push(`${path}.size 必须是非负整数`);
  }
  if (!isString(value.ext) || !/^[a-z0-9]*$/.test(value.ext)) {
    errors.push(`${path}.ext 必须是小写无点扩展名（可 ''）`);
  }
  if (!isString(value.probeState) || !PROBE_STATES.has(value.probeState)) {
    errors.push(
      `${path}.probeState 必须是 pending|ready|unknown-duration|failed`,
    );
  }
  if (!(isNull(value.durationMs) || isPositiveInteger(value.durationMs))) {
    errors.push(`${path}.durationMs 必须是 ≥1 整数或 null`);
  }
  if (!(isNull(value.width) || isPositiveInteger(value.width))) {
    errors.push(`${path}.width 必须是 ≥1 整数或 null`);
  }
  if (!(isNull(value.height) || isPositiveInteger(value.height))) {
    errors.push(`${path}.height 必须是 ≥1 整数或 null`);
  }
  if (!isNonNegInteger(value.createdAt)) {
    errors.push(`${path}.createdAt 必须是非负整数 epoch ms`);
  }
}

/** 收集 ProjectDTO v1 的全部结构错误（空数组 = 合法）。 */
export function listProjectDtoErrors(value: unknown): string[] {
  const errors: string[] = [];
  if (!isRecord(value)) {
    return ['ProjectDTO 必须是平铺对象（信封即 DTO，无 doc 嵌套）'];
  }
  checkExactKeys(value, PROJECT_DTO_KEYS, '$', errors);

  if (value.schemaVersion !== 1) {
    errors.push('$.schemaVersion 必须 const 1（高版本由迁移/隔离路径处理）');
  }
  if (value.kind !== 'editor') {
    errors.push("$.kind 必须 const 'editor'（quarantine 记录不是工程信封）");
  }
  if (!isString(value.id) || !PROJECT_DTO_ID_RE.test(value.id)) {
    errors.push('$.id 必须匹配 ^proj_[0-9a-f-]{36}(-batch-\\d+)?$');
  }
  if (
    !isString(value.name) ||
    value.name.length < 1 ||
    value.name.length > 50
  ) {
    errors.push('$.name 必须是 trim 后 1..50 字符字符串');
  }
  checkMerchant(value.merchant, '$.merchant', errors);

  if (!Array.isArray(value.clips)) {
    errors.push('$.clips 必须是数组（空工程为 []）');
  } else {
    value.clips.forEach((clip, index) => {
      checkClipDto(clip, `$.clips[${String(index)}]`, errors);
    });
  }

  if (!Array.isArray(value.media)) {
    errors.push('$.media 必须是 MediaRef 数组');
  } else {
    value.media.forEach((media, index) => {
      checkMediaRef(media, `$.media[${String(index)}]`, errors);
    });
  }

  if (!(
    isNull(value.musicId) ||
    (isString(value.musicId) && MUSIC_IDS.has(value.musicId))
  )) {
    errors.push(
      '$.musicId 必须是 15 个合法配乐 id 之一或 null（未知 id 走解析回退）',
    );
  }
  if (!isInteger(value.volume) || value.volume < 0 || value.volume > 100) {
    errors.push('$.volume 必须是 0..100 整数');
  }
  if (!isString(value.caption)) {
    errors.push('$.caption 必须是字符串（空串 = 无字幕，字段保留）');
  }
  if (!(
    isNull(value.styleId) ||
    (isString(value.styleId) && FX_IDS.has(value.styleId))
  )) {
    errors.push(
      '$.styleId 必须是 15 个合法花字 id 之一或 null（未知 id 走解析回退）',
    );
  }
  if (!isIsoUtcString(value.createdAt)) {
    errors.push('$.createdAt 必须是 ISO 8601 UTC 字符串');
  }
  if (!isIsoUtcString(value.updatedAt)) {
    errors.push('$.updatedAt 必须是 ISO 8601 UTC 字符串');
  }
  return errors;
}

export function isProjectDTO(value: unknown): value is ProjectDTO {
  return listProjectDtoErrors(value).length === 0;
}

function checkExportClip(value: unknown, path: string, errors: string[]): void {
  if (!isRecord(value)) {
    errors.push(`${path} 必须是 ExportClipDTO 对象`);
    return;
  }
  checkExactKeys(value, EXPORT_CLIP_KEYS, path, errors);
  if (!isString(value.name) || value.name.length < 1) {
    errors.push(`${path}.name 必须是非空字符串`);
  }
  if (!isPositiveInteger(value.durationMs)) {
    errors.push(`${path}.durationMs 必须是 ≥1 整数毫秒（占位 5000）`);
  }
  if (!isNonNegInteger(value.startMs)) {
    errors.push(`${path}.startMs 必须是非负整数毫秒`);
  }
  if (!isPositiveInteger(value.endMs)) {
    errors.push(`${path}.endMs 必须是 ≥1 整数毫秒`);
  }
}

/** 收集 ExportProjectDTO v1 的全部结构错误（空数组 = 合法）。 */
export function listExportProjectDtoErrors(value: unknown): string[] {
  const errors: string[] = [];
  if (!isRecord(value)) {
    return ['ExportProjectDTO 必须是对象'];
  }
  checkExactKeys(value, EXPORT_PROJECT_KEYS, '$', errors);

  if (value.schemaVersion !== 1) {
    errors.push('$.schemaVersion 必须 const 1');
  }
  if (
    !isString(value.name) ||
    value.name.length < 1 ||
    value.name.length > 50
  ) {
    errors.push('$.name 必须是 1..50 字符字符串');
  }
  if (!Array.isArray(value.clips)) {
    errors.push('$.clips 必须是数组（允许空工程 []）');
  } else {
    value.clips.forEach((clip, index) => {
      checkExportClip(clip, `$.clips[${String(index)}]`, errors);
    });
  }
  if (!(
    isNull(value.musicId) ||
    (isString(value.musicId) && MUSIC_IDS.has(value.musicId))
  )) {
    errors.push('$.musicId 必须是合法配乐 id 或 null');
  }
  if (!isInteger(value.volume) || value.volume < 0 || value.volume > 100) {
    errors.push('$.volume 必须是 0..100 整数');
  }
  if (!isString(value.caption)) {
    errors.push('$.caption 必须是字符串');
  }
  if (!(
    isNull(value.styleId) ||
    (isString(value.styleId) && FX_IDS.has(value.styleId))
  )) {
    errors.push('$.styleId 必须是合法花字 id 或 null');
  }
  return errors;
}

export function isExportProjectDTO(value: unknown): value is ExportProjectDTO {
  return listExportProjectDtoErrors(value).length === 0;
}

/**
 * 枚举 id 收窄（契约 §3/§6.3）：已知 id 原样返回；null/未知 id/非字符串 → null。
 * 调用方区分 null（合法保留）与未知字符串（发 warning + 回退首项）。
 */
export function narrowMusicId(value: unknown): string | null {
  return isString(value) && MUSIC_IDS.has(value) ? value : null;
}

export function narrowFxId(value: unknown): string | null {
  return isString(value) && FX_IDS.has(value) ? value : null;
}
