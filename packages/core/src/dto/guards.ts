/**
 * 手写类型守卫 schema v2（数据契约 §4.3；不引第三方校验库，ADR-0010 运行时依赖白名单）。
 * 与 dto/schemas/*.json 同源：合法/缺字段/错类型/额外字段四类用例在 dto.test.ts
 * 同时跑守卫与 schema 子集解释器，结论一致。
 *
 * 严格性口径：isProjectDTO/isExportProjectDTO 做完整结构校验（含 id 形状、枚举 id
 * 成员、整数范围、块时间约束、linkedClipId 引用存在性、additionalProperties:false
 * 精确键集）。未知枚举 id 的「回退首项 + warning」是解析期策略（§6.3），由
 * mappers.parseProjectEnvelope 先迁移/修复再入本守卫。
 */
import {
  FX_STYLES,
  MIN_BLOCK_DURATION_MS,
  MUSIC_TRACKS,
} from '@hrvs/constants';
import type { ExportProjectDTO, ProjectDTO } from './types';

/**
 * id 形状在 DTO 边界以随包 JSON Schema 的 pattern 为同源准绳（§4.3）：
 * 前缀 + 36 个十六进制/连字符。注意此处不直接复用 model/ids 的 isUuid——后者
 * 强制 RFC 4122 variant 位，而历史信封/JSON Schema pattern 只校验十六进制形状；
 * 持久化/导入边界按 schema 宽容读取，新生成 id 仍由 IdGenerator 产出真 v4（§0.2）。
 */
const PROJECT_DTO_ID_RE = /^proj_[0-9a-f-]{36}(?:-batch-\d+)?$/;
const CLIP_DTO_ID_RE = /^clip_[0-9a-f-]{36}$/;
const MEDIA_DTO_ID_RE = /^media_[0-9a-f-]{36}$/;
const BLOCK_DTO_ID_RE = /^blk_[0-9a-f-]{36}$/;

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
  'clipVolume',
  'clipMuted',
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
const MUSIC_BLOCK_KEYS = new Set([
  'id',
  'kind',
  'musicId',
  'startMs',
  'durationMs',
  'volume',
]);
const AUDIO_BLOCK_KEYS = new Set([
  'id',
  'kind',
  'mediaId',
  'linkedClipId',
  'sourceStartMs',
  'sourceEndMs',
  'startMs',
  'durationMs',
  'volume',
  'muted',
]);
const CAPTION_BLOCK_KEYS = new Set([
  'id',
  'kind',
  'text',
  'styleId',
  'startMs',
  'durationMs',
  'posX',
  'posY',
]);
const PROJECT_DTO_KEYS = new Set([
  'schemaVersion',
  'kind',
  'id',
  'name',
  'merchant',
  'clips',
  'media',
  'musicBlocks',
  'audioBlocks',
  'captionBlocks',
  'createdAt',
  'updatedAt',
]);
const EXPORT_CLIP_KEYS = new Set(['name', 'durationMs', 'startMs', 'endMs']);
const EXPORT_MUSIC_BLOCK_KEYS = new Set([
  'musicId',
  'startMs',
  'durationMs',
  'volume',
]);
const EXPORT_AUDIO_BLOCK_KEYS = new Set([
  'mediaId',
  'sourceStartMs',
  'sourceEndMs',
  'startMs',
  'durationMs',
  'volume',
  'muted',
]);
const EXPORT_CAPTION_BLOCK_KEYS = new Set([
  'text',
  'styleId',
  'startMs',
  'durationMs',
  'posX',
  'posY',
]);
const EXPORT_PROJECT_KEYS = new Set([
  'schemaVersion',
  'name',
  'clips',
  'musicBlocks',
  'audioBlocks',
  'captionBlocks',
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
  if (
    !isInteger(value.clipVolume) ||
    value.clipVolume < 0 ||
    value.clipVolume > 100
  ) {
    errors.push(`${path}.clipVolume 必须是 0..100 整数`);
  }
  if (!isBoolean(value.clipMuted)) {
    errors.push(`${path}.clipMuted 必须是 boolean`);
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

function checkTiming(
  value: Record<string, unknown>,
  path: string,
  errors: string[],
): void {
  if (!isNonNegInteger(value.startMs)) {
    errors.push(`${path}.startMs 必须是非负整数毫秒`);
  }
  if (
    !isInteger(value.durationMs) ||
    value.durationMs < MIN_BLOCK_DURATION_MS
  ) {
    errors.push(
      `${path}.durationMs 必须是 ≥${String(MIN_BLOCK_DURATION_MS)} 整数毫秒（linked 投影块例外由迁移/命令保证）`,
    );
  }
}

function checkVolume0to100(
  value: unknown,
  path: string,
  errors: string[],
): void {
  if (!isInteger(value) || value < 0 || value > 100) {
    errors.push(`${path} 必须是 0..100 整数`);
  }
}

function checkMusicBlockDto(
  value: unknown,
  path: string,
  errors: string[],
): void {
  if (!isRecord(value)) {
    errors.push(`${path} 必须是 MusicBlockDTO 对象`);
    return;
  }
  checkExactKeys(value, MUSIC_BLOCK_KEYS, path, errors);
  if (!isString(value.id) || !BLOCK_DTO_ID_RE.test(value.id)) {
    errors.push(`${path}.id 必须匹配 ^blk_[0-9a-f-]{36}$`);
  }
  if (value.kind !== 'music') errors.push(`${path}.kind 必须 const music`);
  if (!(isString(value.musicId) && MUSIC_IDS.has(value.musicId))) {
    errors.push(`${path}.musicId 必须是 15 个合法配乐 id 之一`);
  }
  checkTiming(value, path, errors);
  checkVolume0to100(value.volume, `${path}.volume`, errors);
}

function checkAudioBlockDto(
  value: unknown,
  path: string,
  errors: string[],
  clipIds: ReadonlySet<string>,
): void {
  if (!isRecord(value)) {
    errors.push(`${path} 必须是 AudioBlockDTO 对象`);
    return;
  }
  checkExactKeys(value, AUDIO_BLOCK_KEYS, path, errors);
  if (!isString(value.id) || !BLOCK_DTO_ID_RE.test(value.id)) {
    errors.push(`${path}.id 必须匹配 ^blk_[0-9a-f-]{36}$`);
  }
  if (value.kind !== 'audio') errors.push(`${path}.kind 必须 const audio`);
  if (!(isString(value.mediaId) && MEDIA_DTO_ID_RE.test(value.mediaId))) {
    errors.push(`${path}.mediaId 必须匹配 ^media_[0-9a-f-]{36}$`);
  }
  if (!(
    isNull(value.linkedClipId) ||
    (isString(value.linkedClipId) &&
      CLIP_DTO_ID_RE.test(value.linkedClipId) &&
      clipIds.has(value.linkedClipId))
  )) {
    errors.push(
      `${path}.linkedClipId 必须是本信封 clips[] 中存在的 clip id 或 null`,
    );
  }
  if (!isNonNegInteger(value.sourceStartMs)) {
    errors.push(`${path}.sourceStartMs 必须是非负整数毫秒`);
  }
  if (!isPositiveInteger(value.sourceEndMs)) {
    errors.push(`${path}.sourceEndMs 必须是 ≥1 整数毫秒`);
  }
  // linked 音频块是片段投影：允许短至 1ms（随片段长度），仅音乐/字幕块强制 ≥200。
  if (!isNonNegInteger(value.startMs)) {
    errors.push(`${path}.startMs 必须是非负整数毫秒`);
  }
  if (!isPositiveInteger(value.durationMs)) {
    errors.push(`${path}.durationMs 必须是 ≥1 整数毫秒（投影块随片段长度）`);
  }
  if (
    isInteger(value.sourceEndMs) &&
    isInteger(value.sourceStartMs) &&
    isInteger(value.durationMs) &&
    value.sourceEndMs - value.sourceStartMs !== value.durationMs
  ) {
    errors.push(`${path} 源区间长度必须等于 durationMs`);
  }
  checkVolume0to100(value.volume, `${path}.volume`, errors);
  if (!isBoolean(value.muted)) errors.push(`${path}.muted 必须是 boolean`);
}

function checkCaptionBlockDto(
  value: unknown,
  path: string,
  errors: string[],
): void {
  if (!isRecord(value)) {
    errors.push(`${path} 必须是 CaptionBlockDTO 对象`);
    return;
  }
  checkExactKeys(value, CAPTION_BLOCK_KEYS, path, errors);
  if (!isString(value.id) || !BLOCK_DTO_ID_RE.test(value.id)) {
    errors.push(`${path}.id 必须匹配 ^blk_[0-9a-f-]{36}$`);
  }
  if (value.kind !== 'caption') errors.push(`${path}.kind 必须 const caption`);
  if (!isString(value.text))
    errors.push(`${path}.text 必须是字符串（空串=空文本块）`);
  if (!(
    isNull(value.styleId) ||
    (isString(value.styleId) && FX_IDS.has(value.styleId))
  )) {
    errors.push(`${path}.styleId 必须是 15 个合法花字 id 之一或 null`);
  }
  checkTiming(value, path, errors);
  for (const key of ['posX', 'posY'] as const) {
    if (
      typeof value[key] !== 'number' ||
      !Number.isFinite(value[key]) ||
      value[key] < 0 ||
      value[key] > 1
    ) {
      errors.push(`${path}.${key} 必须是 [0,1] 有限数`);
    }
  }
}

/** 收集 ProjectDTO v2 的全部结构错误（空数组 = 合法）。 */
export function listProjectDtoErrors(value: unknown): string[] {
  const errors: string[] = [];
  if (!isRecord(value)) {
    return ['ProjectDTO 必须是平铺对象（信封即 DTO，无 doc 嵌套）'];
  }
  checkExactKeys(value, PROJECT_DTO_KEYS, '$', errors);

  if (value.schemaVersion !== 2) {
    errors.push('$.schemaVersion 必须 const 2（v1 由迁移注册表升至 2）');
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
  }
  const clipIds = new Set<string>();
  if (Array.isArray(value.clips)) {
    value.clips.forEach((clip, index) => {
      checkClipDto(clip, `$.clips[${String(index)}]`, errors);
      if (isRecord(clip) && isString(clip.id)) clipIds.add(clip.id);
    });
  }

  if (!Array.isArray(value.media)) {
    errors.push('$.media 必须是 MediaRef 数组');
  } else {
    value.media.forEach((media, index) => {
      checkMediaRef(media, `$.media[${String(index)}]`, errors);
    });
  }

  const blockArrays: ReadonlyArray<{
    readonly key: 'musicBlocks' | 'audioBlocks' | 'captionBlocks';
    readonly label: string;
  }> = [
    { key: 'musicBlocks', label: 'MusicBlock' },
    { key: 'audioBlocks', label: 'AudioBlock' },
    { key: 'captionBlocks', label: 'CaptionBlock' },
  ];
  const blockIds = new Set<string>();
  for (const { key, label } of blockArrays) {
    if (!Array.isArray(value[key])) {
      errors.push(`$.${key} 必须是 ${label}DTO 数组（空为 []）`);
      continue;
    }
    value[key].forEach((block, index) => {
      const path = `$.${key}[${String(index)}]`;
      if (key === 'musicBlocks') checkMusicBlockDto(block, path, errors);
      if (key === 'audioBlocks')
        checkAudioBlockDto(block, path, errors, clipIds);
      if (key === 'captionBlocks') checkCaptionBlockDto(block, path, errors);
      if (isRecord(block) && isString(block.id)) {
        if (blockIds.has(block.id)) {
          errors.push(`${path}.id 块 id 在三条块轨内重复：${block.id}`);
        }
        blockIds.add(block.id);
      }
    });
  }

  // 同一 clip 至多一个 linked audioBlock（PRD §B2.2）。
  if (Array.isArray(value.audioBlocks)) {
    const linked = new Set<string>();
    for (const block of value.audioBlocks) {
      if (!isRecord(block) || !isString(block.linkedClipId)) continue;
      if (linked.has(block.linkedClipId)) {
        errors.push(
          `$.audioBlocks 同一 clip 至多一个 linked 块：${block.linkedClipId}`,
        );
      }
      linked.add(block.linkedClipId);
    }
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

function checkExportMusicBlock(
  value: unknown,
  path: string,
  errors: string[],
): void {
  if (!isRecord(value)) {
    errors.push(`${path} 必须是导出配乐块对象`);
    return;
  }
  checkExactKeys(value, EXPORT_MUSIC_BLOCK_KEYS, path, errors);
  if (!(isString(value.musicId) && MUSIC_IDS.has(value.musicId))) {
    errors.push(`${path}.musicId 必须是合法配乐 id`);
  }
  checkTiming(value, path, errors);
  checkVolume0to100(value.volume, `${path}.volume`, errors);
}

function checkExportAudioBlock(
  value: unknown,
  path: string,
  errors: string[],
): void {
  if (!isRecord(value)) {
    errors.push(`${path} 必须是导出音频块对象`);
    return;
  }
  checkExactKeys(value, EXPORT_AUDIO_BLOCK_KEYS, path, errors);
  // PM 口径：块 id 与 linkedClipId 均为内部字段，不进导出 DTO。
  if ('id' in value || 'linkedClipId' in value) {
    errors.push(`${path} 不得含内部字段 id/linkedClipId`);
  }
  if (!(isString(value.mediaId) && MEDIA_DTO_ID_RE.test(value.mediaId))) {
    errors.push(`${path}.mediaId 必须匹配 ^media_[0-9a-f-]{36}$`);
  }
  if (!isNonNegInteger(value.sourceStartMs)) {
    errors.push(`${path}.sourceStartMs 必须是非负整数毫秒`);
  }
  if (!isPositiveInteger(value.sourceEndMs)) {
    errors.push(`${path}.sourceEndMs 必须是 ≥1 整数毫秒`);
  }
  // linked 音频块是片段投影：允许短至 1ms（随片段长度），仅音乐/字幕块强制 ≥200。
  if (!isNonNegInteger(value.startMs)) {
    errors.push(`${path}.startMs 必须是非负整数毫秒`);
  }
  if (!isPositiveInteger(value.durationMs)) {
    errors.push(`${path}.durationMs 必须是 ≥1 整数毫秒（投影块随片段长度）`);
  }
  if (
    isInteger(value.sourceEndMs) &&
    isInteger(value.sourceStartMs) &&
    isInteger(value.durationMs) &&
    value.sourceEndMs - value.sourceStartMs !== value.durationMs
  ) {
    errors.push(`${path} 源区间长度必须等于 durationMs`);
  }
  checkVolume0to100(value.volume, `${path}.volume`, errors);
  if (!isBoolean(value.muted)) errors.push(`${path}.muted 必须是 boolean`);
}

function checkExportCaptionBlock(
  value: unknown,
  path: string,
  errors: string[],
): void {
  if (!isRecord(value)) {
    errors.push(`${path} 必须是导出字幕块对象`);
    return;
  }
  checkExactKeys(value, EXPORT_CAPTION_BLOCK_KEYS, path, errors);
  if ('id' in value) errors.push(`${path} 不得含内部字段 id`);
  if (!isString(value.text)) errors.push(`${path}.text 必须是字符串`);
  if (!(
    isNull(value.styleId) ||
    (isString(value.styleId) && FX_IDS.has(value.styleId))
  )) {
    errors.push(`${path}.styleId 必须是合法花字 id 或 null`);
  }
  checkTiming(value, path, errors);
  for (const key of ['posX', 'posY'] as const) {
    if (
      typeof value[key] !== 'number' ||
      !Number.isFinite(value[key]) ||
      value[key] < 0 ||
      value[key] > 1
    ) {
      errors.push(`${path}.${key} 必须是 [0,1] 有限数`);
    }
  }
}

/** 收集 ExportProjectDTO v2 的全部结构错误（空数组 = 合法）。 */
export function listExportProjectDtoErrors(value: unknown): string[] {
  const errors: string[] = [];
  if (!isRecord(value)) {
    return ['ExportProjectDTO 必须是对象'];
  }
  checkExactKeys(value, EXPORT_PROJECT_KEYS, '$', errors);

  if (value.schemaVersion !== 2) {
    errors.push('$.schemaVersion 必须 const 2');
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
  const blockArrays: ReadonlyArray<{
    readonly key: 'musicBlocks' | 'audioBlocks' | 'captionBlocks';
    readonly check: (v: unknown, p: string, e: string[]) => void;
  }> = [
    { key: 'musicBlocks', check: checkExportMusicBlock },
    { key: 'audioBlocks', check: checkExportAudioBlock },
    { key: 'captionBlocks', check: checkExportCaptionBlock },
  ];
  for (const { key, check } of blockArrays) {
    if (!Array.isArray(value[key])) {
      errors.push(`$.${key} 必须是数组（空为 []）`);
      continue;
    }
    value[key].forEach((block, index) => {
      check(block, `$.${key}[${String(index)}]`, errors);
    });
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
