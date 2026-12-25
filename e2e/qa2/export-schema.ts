/**
 * 导出 DTO 校验（TC-PER-012/013/014）：
 * - 零三方依赖执行冻结 JSON Schema（packages/core/src/dto/schemas/export-project-dto-v1.schema.json）
 *   的结构子集校验（type/required/properties/additionalProperties/const/pattern/数值与字符串边界）；
 * - 枚举 id 除 schema pattern 外，再核对 Q1-03/FR-10-2/FR-11-5 冻结 15+15 名单；
 * - 递归红线：不存在 file/blob/objectURL/dataURL 等运行时字段或 File/Blob 实例；
 * - 缩进形态：JSON.stringify(dto, null, 2)（TC-PER-012）。
 *
 * 不引 ajv：写入边界只允许 e2e/ 与 e2e/qa2 测试工具，避免改根 package.json/lockfile。
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { FX_IDS, MUSIC_IDS } from './selectors';

const SCHEMA_PATH = resolve(
  process.cwd(),
  'packages/core/src/dto/schemas/export-project-dto-v1.schema.json',
);

interface JsonSchema {
  type?: string | string[];
  const?: unknown;
  pattern?: string;
  minLength?: number;
  maxLength?: number;
  minimum?: number;
  maximum?: number;
  required?: string[];
  properties?: Record<string, JsonSchema>;
  additionalProperties?: boolean | JsonSchema;
  items?: JsonSchema;
}

let cachedSchema: JsonSchema | null = null;

export function loadExportSchema(): JsonSchema {
  if (cachedSchema) return cachedSchema;
  cachedSchema = JSON.parse(readFileSync(SCHEMA_PATH, 'utf8')) as JsonSchema;
  return cachedSchema;
}

function typeOf(value: unknown): string {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'array';
  if (Number.isInteger(value)) return 'integer';
  return typeof value;
}

function validateNode(
  instance: unknown,
  schema: JsonSchema,
  path: string,
  errors: string[],
): void {
  if (schema.const !== undefined && instance !== schema.const) {
    errors.push(`${path}: 期望 const=${JSON.stringify(schema.const)}`);
  }
  if (schema.type !== undefined) {
    const allowed = Array.isArray(schema.type) ? schema.type : [schema.type];
    if (!allowed.includes(typeOf(instance))) {
      errors.push(
        `${path}: 类型期望 ${allowed.join('|')}，实际 ${typeOf(instance)}`,
      );
      return;
    }
  }
  if (typeof instance === 'string') {
    if (schema.minLength !== undefined && instance.length < schema.minLength) {
      errors.push(`${path}: 字符串短于 minLength=${schema.minLength}`);
    }
    if (schema.maxLength !== undefined && instance.length > schema.maxLength) {
      errors.push(`${path}: 字符串长于 maxLength=${schema.maxLength}`);
    }
    if (
      schema.pattern !== undefined &&
      !new RegExp(schema.pattern).test(instance)
    ) {
      errors.push(`${path}: 不匹配 pattern ${schema.pattern}：${instance}`);
    }
  }
  if (typeof instance === 'number') {
    if (schema.minimum !== undefined && instance < schema.minimum) {
      errors.push(`${path}: 小于 minimum=${schema.minimum}`);
    }
    if (schema.maximum !== undefined && instance > schema.maximum) {
      errors.push(`${path}: 大于 maximum=${schema.maximum}`);
    }
  }
  if (Array.isArray(instance) && schema.items) {
    instance.forEach((item, i) =>
      validateNode(item, schema.items as JsonSchema, `${path}[${i}]`, errors),
    );
  }
  if (instance && typeof instance === 'object' && !Array.isArray(instance)) {
    const obj = instance as Record<string, unknown>;
    for (const key of schema.required ?? []) {
      if (!(key in obj)) errors.push(`${path}: 缺必填字段 ${key}`);
    }
    const props = schema.properties ?? {};
    for (const [key, value] of Object.entries(obj)) {
      if (props[key]) {
        validateNode(value, props[key] as JsonSchema, `${path}.${key}`, errors);
      } else if (schema.additionalProperties === false) {
        errors.push(
          `${path}: 出现 additionalProperties=false 之外的字段 ${key}`,
        );
      }
    }
  }
}

/** 递归扫描运行时/二进制泄漏（TC-PER-006/012；导出 DTO 必须是纯 JSON）。 */
export function assertPureJson(value: unknown, path = '$'): void {
  if (value instanceof Blob || value instanceof File) {
    throw new Error(`${path}: 导出 JSON 中出现 File/Blob 实例`);
  }
  if (value && typeof value === 'object') {
    if (Array.isArray(value)) {
      value.forEach((v, i) => assertPureJson(v, `${path}[${i}]`));
      return;
    }
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (/file|blob|objecturl|dataurl/i.test(k)) {
        throw new Error(`${path}.${k}: 字段名命中 File/Blob/URL 红线`);
      }
      if (typeof v === 'string' && /^(blob:|data:)/i.test(v)) {
        throw new Error(`${path}.${k}: 值为 blob:/data: URL`);
      }
      assertPureJson(v, `${path}.${k}`);
    }
  }
}

export interface ValidatedExport {
  dto: Record<string, unknown>;
  text: string;
}

/** 完整校验下载文本：JSON 可解析 + Schema + 枚举名单 + 纯 JSON + 2 空格缩进。 */
export function validateExportJsonText(text: string): ValidatedExport {
  const errors: string[] = [];
  let dto: Record<string, unknown>;
  try {
    dto = JSON.parse(text) as Record<string, unknown>;
  } catch (e) {
    throw new Error(`导出文件不是合法 JSON：${(e as Error).message}`, {
      cause: e,
    });
  }
  validateNode(dto, loadExportSchema(), '$', errors);

  const musicId = dto.musicId;
  if (typeof musicId === 'string' && !MUSIC_IDS.includes(musicId as never)) {
    errors.push(`$.musicId 不在冻结 15 曲目枚举：${musicId}`);
  }
  const styleId = dto.styleId;
  if (typeof styleId === 'string' && !FX_IDS.includes(styleId as never)) {
    errors.push(`$.styleId 不在冻结 15 花字枚举：${styleId}`);
  }
  assertPureJson(dto);

  // TC-PER-012：stringify(data, null, 2) 缩进形态（顶层第一个键前两空格）。
  if (!/\n {2}"schemaVersion"/.test(text)) {
    errors.push(
      '导出 JSON 不是 2 空格缩进形态（JSON.stringify(dto, null, 2)）',
    );
  }

  if (errors.length > 0) {
    throw new Error(`导出 DTO 校验失败：\n- ${errors.join('\n- ')}`);
  }
  return { dto, text };
}

/** TC-PER-014：保存信封与导出 DTO 字段集 diff（导出无内部 id/kind/merchant/时间戳/clip id/mediaId/aiPrompt）。 */
export const EXPORT_ONLY_KEYS = [
  'schemaVersion',
  'name',
  'clips',
  'musicId',
  'volume',
  'caption',
  'styleId',
] as const;
export const ENVELOPE_INTERNAL_KEYS = [
  'id',
  'kind',
  'merchant',
  'createdAt',
  'updatedAt',
] as const;
export const EXPORT_CLIP_FORBIDDEN_KEYS = [
  'id',
  'mediaId',
  'aiPrompt',
  'kind',
  'trimState',
  'trimAdjustedByProbe',
] as const;
