/**
 * 导出 DTO 校验（TC-PER-012/013/014；M1.5 schema v2）：
 * - 零三方依赖执行 Schema 子集解释器，加载随包 JSON Schema（export-project-dto-v2）；
 * - 递归扫描运行时 DTO 的 File/Blob/URL/dataURL；
 * - 顶层字段 = schemaVersion/name/clips/musicBlocks/audioBlocks/captionBlocks；
 * - 块数组剥除内部字段：id（块 id）与 linkedClipId；
 * - 枚举 id 除冻结 15 曲目名单；整数毫秒。
 *
 * 不引 ajv：写入边界只允许 core 解析类与常量（ADR-0010 运行时依赖白名单，
 * e2e/ 与 e2e/qa2 测试工具不在该白名单——此处为测试侧独立实现）。
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { FX_IDS, MUSIC_IDS } from './selectors';

const SCHEMA_PATH = resolve(
  process.cwd(),
  'packages/core/src/dto/schemas/export-project-dto-v2.schema.json',
);

interface JsonSchema {
  type?: string;
  const?: unknown;
  required?: string[];
  properties?: Record<string, JsonSchema>;
  items?: JsonSchema;
  additionalProperties?: boolean | JsonSchema;
  pattern?: string;
  minLength?: number;
  maxLength?: number;
  minimum?: number;
  maximum?: number;
  enum?: unknown[];
}

export interface ValidatedExport {
  dto: Record<string, unknown>;
  text: string;
}

/** TC-PER-014：保存信封与导出 DTO 的字段集 diff（M1.5 v2）。 */
export const EXPORT_ONLY_KEYS = [
  'schemaVersion',
  'name',
  'clips',
  'musicBlocks',
  'audioBlocks',
  'captionBlocks',
] as const;
export const ENVELOPE_INTERNAL_KEYS = [
  'id',
  'kind',
  'merchant',
  'createdAt',
  'updatedAt',
  'media',
  'linkedClipId',
] as const;
export const EXPORT_CLIP_FORBIDDEN_KEYS = [
  'id',
  'mediaId',
  'aiPrompt',
  'trimState',
  'trimAdjustedByProbe',
  'probeState',
  'clipVolume',
  'clipMuted',
] as const;
export const EXPORT_BLOCK_FORBIDDEN_KEYS = ['id', 'linkedClipId'] as const;

const MUSIC_IDS_SET = new Set<string>(MUSIC_IDS);
const FX_IDS_SET = new Set<string>(FX_IDS);

/** TC-PER-014：枚举下标规则保留（块内枚举 id）。 */
function isMusicId(value: unknown): value is string {
  return typeof value === 'string' && MUSIC_IDS_SET.has(value);
}

function isFxId(value: unknown): value is string {
  return typeof value === 'string' && FX_IDS_SET.has(value);
}

/* ───────────── 零依赖 JSON Schema Draft 2020-12 子集解释器 ───────────── */

function asSchemaObject(value: unknown): JsonSchema | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return null;
  }
  return value as JsonSchema;
}

function typeMatches(value: unknown, type: unknown): boolean {
  const types = Array.isArray(type) ? type : [type];
  return types.some((entry) => {
    switch (entry) {
      case 'object':
        return (
          typeof value === 'object' && value !== null && !Array.isArray(value)
        );
      case 'array':
        return Array.isArray(value);
      case 'string':
        return typeof value === 'string';
      case 'integer':
        return typeof value === 'number' && Number.isInteger(value);
      case 'number':
        return typeof value === 'number';
      case 'boolean':
        return typeof value === 'boolean';
      case 'null':
        return value === null;
      default:
        return true;
    }
  });
}

export function validateNode(
  instance: unknown,
  schema: unknown,
  path = '$',
): string[] {
  const errors: string[] = [];
  walkNode(instance, schema, path, errors);
  return errors;
}

function walkNode(
  value: unknown,
  schemaRaw: unknown,
  path: string,
  errors: string[],
): void {
  const schema = asSchemaObject(schemaRaw);
  if (schema === null) return;

  if (Object.prototype.hasOwnProperty.call(schema, 'const')) {
    if (!Object.is(value, schema.const)) {
      errors.push(`${path}: 期望 const ${JSON.stringify(schema.const)}`);
    }
    return;
  }

  const enumValues = schema.enum;
  if (Array.isArray(enumValues)) {
    if (!enumValues.some((entry: unknown) => Object.is(value, entry))) {
      errors.push(`${path}: 值不在 enum 内`);
    }
  }

  if (schema.type !== undefined && !typeMatches(value, schema.type)) {
    errors.push(`${path}: 类型期望 ${JSON.stringify(schema.type)}`);
    return;
  }

  if (typeof value === 'string') {
    if (
      typeof schema.minLength === 'number' &&
      value.length < schema.minLength
    ) {
      errors.push(`${path}: 短于 minLength=${String(schema.minLength)}`);
    }
    if (
      typeof schema.maxLength === 'number' &&
      value.length > schema.maxLength
    ) {
      errors.push(`${path}: 超过 maxLength=${String(schema.maxLength)}`);
    }
    if (
      typeof schema.pattern === 'string' &&
      !new RegExp(schema.pattern).test(value)
    ) {
      errors.push(`${path}: 不匹配 pattern ${schema.pattern}`);
    }
  }

  if (typeof value === 'number') {
    if (typeof schema.minimum === 'number' && value < schema.minimum) {
      errors.push(`${path}: 小于 minimum=${String(schema.minimum)}`);
    }
    if (typeof schema.maximum === 'number' && value > schema.maximum) {
      errors.push(`${path}: 大于 maximum=${String(schema.maximum)}`);
    }
  }

  if (Array.isArray(value)) {
    if (schema.items !== undefined) {
      value.forEach((item, index) => {
        walkNode(item, schema.items, `${path}[${String(index)}]`, errors);
      });
    }
    return;
  }

  if (typeMatches(value, 'object')) {
    const obj = value as Record<string, unknown>;
    const required: unknown = schema.required;
    if (Array.isArray(required)) {
      for (const key of required as unknown[]) {
        if (
          typeof key === 'string' &&
          !Object.prototype.hasOwnProperty.call(obj, key)
        ) {
          errors.push(`${path}: 缺必填字段 ${key}`);
        }
      }
    }
    const properties = schema.properties ?? {};
    for (const [key, child] of Object.entries(obj)) {
      if (Object.prototype.hasOwnProperty.call(properties, key)) {
        walkNode(child, properties[key], `${path}.${key}`, errors);
      } else if (schema.additionalProperties === false) {
        errors.push(`${path}.${key}: additionalProperties:false`);
      } else if (asSchemaObject(schema.additionalProperties) !== null) {
        walkNode(child, schema.additionalProperties, `${path}.${key}`, errors);
      }
    }
  }
}

/**
 * 递归纯 JSON 红线（TC-PER-006/012）：信封与导出 DTO 都不得携带
 * File/Blob/objectURL/dataURL（键名或字符串值）。内部字段（id/merchant/
 * linkedClipId 等）仅在「导出 DTO」语境拦截：由 validateExportJsonText 的
 * additionalProperties:false schema + 显式 EXPORT_*_FORBIDDEN_KEYS 清单负责；
 * 保存信封合法携带这些字段，不能在此递归禁用。
 */
export function assertPureJson(value: unknown, path = '$'): void {
  const forbiddenKeys = new Set(['file', 'blob', 'objecturl', 'dataurl']);
  const walk = (node: unknown, nodePath: string): void => {
    if (Array.isArray(node)) {
      node.forEach((item, index) => {
        walk(item, `${nodePath}[${String(index)}]`);
      });
      return;
    }
    if (node !== null && typeof node === 'object') {
      for (const [key, child] of Object.entries(
        node as Record<string, unknown>,
      )) {
        if (forbiddenKeys.has(key.toLowerCase())) {
          throw new Error(`${nodePath}.${key}: DTO 出现 File/Blob/URL 字段`);
        }
        if (typeof child === 'string' && /^(data:|blob:)/i.test(child)) {
          throw new Error(`${nodePath}.${key}: DTO 出现 data:/blob: 值`);
        }
        walk(child, `${nodePath}.${key}`);
      }
    }
  };
  walk(value, path);
}

export function validateExportJsonText(text: string): ValidatedExport {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text) as unknown;
  } catch (error) {
    throw new Error(`导出文件不是合法 JSON：${String(error)}`, {
      cause: error,
    });
  }
  const schemaRaw = JSON.parse(readFileSync(SCHEMA_PATH, 'utf8')) as unknown;
  const errors = validateNode(parsed, schemaRaw);
  if (errors.length > 0) {
    throw new Error(`导出 DTO 校验失败：\n- ${errors.join('\n- ')}`);
  }
  const dto = parsed as Record<string, unknown>;
  assertPureJson(dto);

  // 顶层六字段（M1.5 v2）。
  const onlyKeys = new Set([
    'schemaVersion',
    'name',
    'clips',
    'musicBlocks',
    'audioBlocks',
    'captionBlocks',
  ]);
  for (const key of Object.keys(dto)) {
    if (!onlyKeys.has(key)) {
      throw new Error(`导出 DTO 顶层非法字段：${key}`);
    }
  }
  if (dto.schemaVersion !== 2) {
    throw new Error('导出 DTO schemaVersion 必须为 2');
  }

  const musicBlocks = (dto.musicBlocks ?? []) as Array<Record<string, unknown>>;
  for (const [i, block] of musicBlocks.entries()) {
    if (!isMusicId(block.musicId)) {
      throw new Error(`musicBlocks[${String(i)}].musicId 不在冻结 15 曲目名单`);
    }
  }
  const captionBlocks = (dto.captionBlocks ?? []) as Array<
    Record<string, unknown>
  >;
  for (const [i, block] of captionBlocks.entries()) {
    if (block.styleId !== null && !isFxId(block.styleId)) {
      throw new Error(
        `captionBlocks[${String(i)}].styleId 不在冻结 15 花字名单`,
      );
    }
  }
  return { dto, text };
}
