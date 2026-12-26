/**
 * DTO/守卫/迁移/枚举回退/双源对账单测 schema v2（M1.5；契约 §4/§6/§11.8）。
 *
 * 覆盖：
 * 1-3 mapper/无泄漏；4-6 守卫 + 双 JSON Schema 同源；7 版本/高版本；
 * 8 迁移注册表机制 + 1→2 真实迁移（典型 v1 信封/空工程/无配乐/坏 shape/冻结 id）；
 * 9 损坏 JSON；10-11 块内枚举回退/round-trip；12-14 §11.8 双源对账三场景。
 */
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_VOLUME,
  FALLBACK_FX_ID,
  FALLBACK_MUSIC_ID,
  FX_STYLES,
  MUSIC_TRACKS,
} from '@hrvs/constants';
import type { ClipId, MediaId, ProjectId } from '../model/ids';
import { createSequentialIdGenerator } from '../model/ids';
import type { MediaRef } from '../model/media';
import type { Clip, MerchantInfo, Project } from '../model/project';
import type { MediaAssetRecord } from '../idb/records';
import {
  reconcileMediaSources,
  type ReconcileAssetSource,
} from '../idb/reconcile';
import type { ContractWarning, WarningSink } from '../warnings';
import {
  isExportProjectDTO,
  isProjectDTO,
  listExportProjectDtoErrors,
  listProjectDtoErrors,
  narrowFxId,
  narrowMusicId,
} from './guards';
import {
  parseProjectEnvelope,
  parseProjectEnvelopeText,
  toExportProjectDTO,
  toProjectEnvelope,
  toProjectFromEnvelope,
} from './mappers';
import {
  createDefaultDtoMigrationRegistry,
  createDtoMigrationRegistry,
  createV1ToV2Migration,
} from './migrate';
import {
  EXPORT_DTO_IS_JSON_SAFE,
  EXPORT_HAS_NO_PROBE_STATE,
  PROJECT_DTO_IS_JSON_SAFE,
} from './types';
import projectSchemaV1 from './schemas/project-dto-v1.schema.json';
import projectSchema from './schemas/project-dto-v2.schema.json';
import exportSchema from './schemas/export-project-dto-v2.schema.json';

/* ───────────────────────── 固定夹具（v2；id 形状沿用契约 §13.1 宽松形态） ───────────────────────── */

const PROJECT_ID = 'proj_018f3b2c-7a1e-4d9b-8c2e-1a2b3c4d5e6f' as ProjectId;
const CLIP_VIDEO_ID = 'clip_9c11a8d2-1111-4aaa-bbbb-222222222222' as ClipId;
const CLIP_AI_ID = 'clip_a2e7eeee-5555-4fff-9999-666666666666' as ClipId;
const MEDIA_ID = 'media_5d02cccc-3333-4ddd-eeee-444444444444' as MediaId;
const MEDIA_ID_2 = 'media_66666666-6666-4666-8666-666666666666' as MediaId;
const MEDIA_ID_3 = 'media_77777777-7777-4777-8777-777777777777' as MediaId;
const MUSIC_BLOCK_ID = 'blk_b1111111-1111-4111-8111-111111111111';
const CAPTION_BLOCK_ID = 'blk_b2222222-2222-4222-8222-222222222222';
const MUSIC_ID = 'music-upbeat-commerce';
const STYLE_ID = 'fx-explosive-pop';

/** 总时长 8200+5000=13200（块全宽时长）。 */
const TOTAL_MS = 13_200;

const NOW_ISO = '2026-12-25T08:05:00.000Z';
const CREATED_ISO = '2026-12-25T08:00:00.000Z';
const NOW_MS = Date.parse(NOW_ISO);

const MERCHANT: MerchantInfo = { id: 'demo', name: '演示商家' };

function readyMediaRef(overrides: Partial<MediaRef> = {}): MediaRef {
  return {
    mediaId: MEDIA_ID,
    name: 'opening.mp4',
    mime: 'video/mp4',
    size: 184320,
    ext: 'mp4',
    probeState: 'ready',
    durationMs: 12300,
    width: 1080,
    height: 1920,
    createdAt: 1798166400000,
    ...overrides,
  };
}

function makeDoc(): Project {
  const videoClip: Clip = {
    id: CLIP_VIDEO_ID,
    kind: 'video',
    name: 'opening.mp4',
    trim: { sourceStartMs: 0, sourceEndMs: 8200 },
    mediaId: MEDIA_ID,
    aiPrompt: null,
    trimState: 'confirmed',
    trimAdjustedByProbe: false,
    clipVolume: 100,
    clipMuted: false,
  };
  const aiClip: Clip = {
    id: CLIP_AI_ID,
    kind: 'ai-placeholder',
    name: '商品旋转展示',
    trim: { sourceStartMs: 0, sourceEndMs: 5000 },
    mediaId: null,
    aiPrompt: '商品旋转展示',
    trimState: 'untrimmed',
    trimAdjustedByProbe: false,
    clipVolume: 100,
    clipMuted: false,
  };
  return {
    id: PROJECT_ID,
    name: '商品展示 v2',
    clips: [videoClip, aiClip],
    musicBlocks: [
      {
        id: MUSIC_BLOCK_ID,
        kind: 'music',
        musicId: MUSIC_ID,
        startMs: 0,
        durationMs: TOTAL_MS,
        volume: 35,
      },
    ],
    audioBlocks: [],
    captionBlocks: [
      {
        id: CAPTION_BLOCK_ID,
        kind: 'caption',
        text: '好生意 · 看得见',
        styleId: STYLE_ID,
        startMs: 0,
        durationMs: TOTAL_MS,
        posX: 0.5,
        posY: 0.78,
      },
    ],
  };
}

/** 契约 §13.1 v2 保存 DTO（同时作为 schema/守卫/round-trip 夹具）。 */
function saveEnvelopeObject(): Record<string, unknown> {
  return {
    schemaVersion: 2,
    kind: 'editor',
    id: 'proj_018f3b2c-7a1e-4d9b-8c2e-1a2b3c4d5e6f',
    name: '商品展示 v2',
    merchant: { id: 'demo', name: '演示商家' },
    createdAt: CREATED_ISO,
    updatedAt: NOW_ISO,
    clips: [
      {
        id: 'clip_9c11a8d2-1111-4aaa-bbbb-222222222222',
        kind: 'video',
        name: 'opening.mp4',
        startMs: 0,
        endMs: 8200,
        mediaId: 'media_5d02cccc-3333-4ddd-eeee-444444444444',
        aiPrompt: null,
        trimState: 'confirmed',
        trimAdjustedByProbe: false,
        clipVolume: 100,
        clipMuted: false,
      },
      {
        id: 'clip_a2e7eeee-5555-4fff-9999-666666666666',
        kind: 'ai-placeholder',
        name: '商品旋转展示',
        startMs: 0,
        endMs: 5000,
        mediaId: null,
        aiPrompt: '商品旋转展示',
        trimState: 'untrimmed',
        trimAdjustedByProbe: false,
        clipVolume: 100,
        clipMuted: false,
      },
    ],
    media: [
      {
        mediaId: 'media_5d02cccc-3333-4ddd-eeee-444444444444',
        name: 'opening.mp4',
        mime: 'video/mp4',
        size: 184320,
        ext: 'mp4',
        probeState: 'ready',
        durationMs: 12300,
        width: 1080,
        height: 1920,
        createdAt: 1798166400000,
      },
    ],
    musicBlocks: [
      {
        id: MUSIC_BLOCK_ID,
        kind: 'music',
        musicId: MUSIC_ID,
        startMs: 0,
        durationMs: TOTAL_MS,
        volume: 35,
      },
    ],
    audioBlocks: [],
    captionBlocks: [
      {
        id: CAPTION_BLOCK_ID,
        kind: 'caption',
        text: '好生意 · 看得见',
        styleId: STYLE_ID,
        startMs: 0,
        durationMs: TOTAL_MS,
        posX: 0.5,
        posY: 0.78,
      },
    ],
  };
}

/** 契约 §13.1 v1 保存 DTO（迁移输入；迁移测试的冻结夹具）。 */
function v1EnvelopeObject(): Record<string, unknown> {
  return {
    schemaVersion: 1,
    kind: 'editor',
    id: 'proj_018f3b2c-7a1e-4d9b-8c2e-1a2b3c4d5e6f',
    name: '商品展示 v2',
    merchant: { id: 'demo', name: '演示商家' },
    createdAt: CREATED_ISO,
    updatedAt: NOW_ISO,
    clips: [
      {
        id: 'clip_9c11a8d2-1111-4aaa-bbbb-222222222222',
        kind: 'video',
        name: 'opening.mp4',
        startMs: 0,
        endMs: 8200,
        mediaId: 'media_5d02cccc-3333-4ddd-eeee-444444444444',
        aiPrompt: null,
        trimState: 'confirmed',
        trimAdjustedByProbe: false,
      },
      {
        id: 'clip_a2e7eeee-5555-4fff-9999-666666666666',
        kind: 'ai-placeholder',
        name: '商品旋转展示',
        startMs: 0,
        endMs: 5000,
        mediaId: null,
        aiPrompt: '商品旋转展示',
        trimState: 'untrimmed',
        trimAdjustedByProbe: false,
      },
    ],
    media: [],
    musicId: MUSIC_ID,
    volume: 40,
    caption: '好生意 · 看得见',
    styleId: STYLE_ID,
  };
}

/** 契约 §13.2 v2 导出 DTO（三块数组；块 id/linkedClipId 不导出）。 */
function exportExampleObject(): Record<string, unknown> {
  return {
    schemaVersion: 2,
    name: '商品展示 v2',
    clips: [
      { name: 'opening.mp4', durationMs: 12300, startMs: 0, endMs: 8200 },
      { name: '商品旋转展示', durationMs: 5000, startMs: 0, endMs: 5000 },
    ],
    musicBlocks: [
      { musicId: MUSIC_ID, startMs: 0, durationMs: TOTAL_MS, volume: 35 },
    ],
    audioBlocks: [],
    captionBlocks: [
      {
        text: '好生意 · 看得见',
        styleId: STYLE_ID,
        startMs: 0,
        durationMs: TOTAL_MS,
        posX: 0.5,
        posY: 0.78,
      },
    ],
  };
}

class CollectingSink implements WarningSink {
  readonly warnings: ContractWarning[] = [];
  emit(warning: ContractWarning): void {
    this.warnings.push(warning);
  }
}

function cloneJson<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

/** 取夹具数组中的对象元素（替代非空断言，满足 noUncheckedIndexedAccess）。 */
function recordAt(value: unknown, index: number): Record<string, unknown> {
  if (!Array.isArray(value)) throw new Error('期望数组夹具');
  const item: unknown = value[index];
  if (typeof item !== 'object' || item === null) {
    throw new Error('期望对象数组元素');
  }
  return item as Record<string, unknown>;
}

/* ───────────── 零依赖 JSON Schema 子集解释器（仅测试；ajv 被 ADR-0010 禁） ───────────── */

function asSchemaObject(schema: unknown): Record<string, unknown> | null {
  if (typeof schema !== 'object' || schema === null || Array.isArray(schema)) {
    return null;
  }
  return schema as Record<string, unknown>;
}

function schemaTypeMatches(value: unknown, type: unknown): boolean {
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

const ISO_UTC_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/;

function validateSchema(
  instance: unknown,
  schema: unknown,
  path = '$',
): string[] {
  const errors: string[] = [];
  walkSchema(instance, schema, path, errors);
  return errors;
}

function walkSchema(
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

  const enumValues: unknown = schema.enum;
  if (Array.isArray(enumValues)) {
    if (!enumValues.some((entry: unknown) => Object.is(value, entry))) {
      errors.push(`${path}: 值不在 enum 内`);
    }
  }

  if (schema.type !== undefined && !schemaTypeMatches(value, schema.type)) {
    errors.push(`${path}: 类型不匹配 ${JSON.stringify(schema.type)}`);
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
    if (
      schema.format === 'date-time' &&
      (!ISO_UTC_RE.test(value) || !Number.isFinite(Date.parse(value)))
    ) {
      errors.push(`${path}: 不是 ISO UTC date-time`);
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
        walkSchema(item, schema.items, `${path}[${String(index)}]`, errors);
      });
    }
    return;
  }

  if (schemaTypeMatches(value, 'object')) {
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
    const properties = asSchemaObject(schema.properties) ?? {};
    for (const [key, child] of Object.entries(obj)) {
      if (Object.prototype.hasOwnProperty.call(properties, key)) {
        walkSchema(child, properties[key], `${path}.${key}`, errors);
      } else if (schema.additionalProperties === false) {
        errors.push(`${path}.${key}: additionalProperties:false`);
      } else if (asSchemaObject(schema.additionalProperties) !== null) {
        walkSchema(
          child,
          schema.additionalProperties,
          `${path}.${key}`,
          errors,
        );
      }
    }
  }
}

/** 递归扫描 JSON 结果中的禁用键/值（契约 §4.2/§1.7；ADR-0006 §2.2-7）。 */
function collectLeakViolations(value: unknown): string[] {
  const violations: string[] = [];
  const forbiddenKey = /file|blob|objecturl|dataurl/i;
  const walk = (node: unknown, path: string): void => {
    if (Array.isArray(node)) {
      node.forEach((item, index) => {
        walk(item, `${path}[${String(index)}]`);
      });
      return;
    }
    if (node !== null && typeof node === 'object') {
      for (const [key, child] of Object.entries(
        node as Record<string, unknown>,
      )) {
        if (forbiddenKey.test(key)) {
          violations.push(`${path}.${key}: 禁用键名`);
        }
        if (typeof child === 'string' && /^(data:|blob:)/i.test(child)) {
          violations.push(`${path}.${key}: 禁用 data:/blob: 值`);
        } else {
          walk(child, `${path}.${key}`);
        }
      }
    }
  };
  walk(value, '$');
  return violations;
}

/* ──────────────────────────────── 测试组 ──────────────────────────────── */

describe('toProjectEnvelope v2：三块数组/ISO/media[]/双 mapper（契约 §4.2/§1.6）', () => {
  it('Project → v2 信封，与夹具逐字相等', () => {
    const envelope = toProjectEnvelope({
      doc: makeDoc(),
      media: [readyMediaRef()],
      merchant: MERCHANT,
      now: NOW_MS,
      createdAt: CREATED_ISO,
    });
    expect(envelope).toEqual(saveEnvelopeObject());
    expect(envelope.clips[0]?.clipVolume).toBe(100);
    expect(envelope.clips[0]?.clipMuted).toBe(false);
    expect(envelope.musicBlocks[0]?.musicId).toBe(MUSIC_ID);
    expect(envelope.captionBlocks[0]?.posX).toBe(0.5);
    expect(envelope.clips[0]?.startMs).toBe(0);
    expect(envelope.clips[0]?.endMs).toBe(8200);
    expect(envelope.media[0]?.probeState).toBe('ready');
  });

  it('epoch ms → ISO UTC；createdAt 缺省由 now 生成，显式值优先', () => {
    const generated = toProjectEnvelope({
      doc: makeDoc(),
      media: [],
      merchant: MERCHANT,
      now: NOW_MS,
    });
    expect(generated.createdAt).toBe(NOW_ISO);
    expect(generated.updatedAt).toBe(NOW_ISO);

    const fixed = toProjectEnvelope({
      doc: makeDoc(),
      media: [],
      merchant: MERCHANT,
      now: NOW_MS,
      createdAt: CREATED_ISO,
    });
    expect(fixed.createdAt).toBe(CREATED_ISO);
    expect(fixed.updatedAt).toBe(NOW_ISO);
  });

  it('id 缺省取 doc.id；快照可注入新 ProjectId', () => {
    const current = toProjectEnvelope({
      doc: makeDoc(),
      media: [],
      merchant: MERCHANT,
      now: NOW_MS,
    });
    expect(current.id).toBe(PROJECT_ID);

    const snapshotId = 'proj_99999999-9999-4999-8999-999999999999' as ProjectId;
    const snapshot = toProjectEnvelope({
      doc: makeDoc(),
      media: [],
      merchant: MERCHANT,
      now: NOW_MS,
      id: snapshotId,
    });
    expect(snapshot.id).toBe(snapshotId);
  });

  it('双 mapper 逆映射还原三块数组且 Project 往返相等', () => {
    const sink = new CollectingSink();
    const parsed = parseProjectEnvelope(saveEnvelopeObject(), sink);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) throw new Error(parsed.detail);

    const restored = toProjectFromEnvelope(parsed.envelope);
    expect(restored).toEqual(makeDoc());
    expect(restored.musicBlocks[0]?.musicId).toBe(MUSIC_ID);
    expect(restored.captionBlocks[0]?.text).toBe('好生意 · 看得见');

    const reEnveloped = toProjectEnvelope({
      doc: restored,
      media: [readyMediaRef()],
      merchant: MERCHANT,
      now: Date.parse(NOW_ISO),
      createdAt: CREATED_ISO,
    });
    expect(reEnveloped).toEqual(saveEnvelopeObject());
  });
});

describe('toExportProjectDTO v2：三块数组剥除块 id/linkedClipId + durationMs 三分支', () => {
  it('逐字等于 §13.2 v2 示例（ready 真实源时长；AI=5000）', () => {
    const mediaMap = new Map<MediaId, MediaRef>([[MEDIA_ID, readyMediaRef()]]);
    const dto = toExportProjectDTO(makeDoc(), mediaMap);
    expect(dto).toEqual(exportExampleObject());
    // PM 口径：块 id 与 linkedClipId 不导出。
    expect(JSON.stringify(dto)).not.toContain(MUSIC_BLOCK_ID);
    expect(JSON.stringify(dto)).not.toContain(CAPTION_BLOCK_ID);
    expect(JSON.stringify(dto)).not.toContain('linkedClipId');
  });

  it('分离音频块导出业务字段但不带 id/linkedClipId', () => {
    const doc: Project = {
      ...makeDoc(),
      audioBlocks: [
        {
          id: 'blk_a1111111-1111-4111-8111-111111111111',
          kind: 'audio',
          mediaId: MEDIA_ID,
          linkedClipId: CLIP_VIDEO_ID,
          sourceStartMs: 0,
          sourceEndMs: 8200,
          startMs: 0,
          durationMs: 8200,
          volume: 100,
          muted: false,
        },
      ],
    };
    const dto = toExportProjectDTO(doc, new Map([[MEDIA_ID, readyMediaRef()]]));
    expect(dto.audioBlocks).toEqual([
      {
        mediaId: MEDIA_ID,
        sourceStartMs: 0,
        sourceEndMs: 8200,
        startMs: 0,
        durationMs: 8200,
        volume: 100,
        muted: false,
      },
    ]);
    expect(isExportProjectDTO(dto)).toBe(true);
  });

  it('video 片段：pending/unknown-duration/failed/缺描述符 → 5000 占位；ready 取真实值', () => {
    const doc = makeDoc();
    const states: ReadonlyArray<MediaRef['probeState']> = [
      'pending',
      'unknown-duration',
      'failed',
    ];
    for (const probeState of states) {
      const map = new Map<MediaId, MediaRef>([
        [MEDIA_ID, readyMediaRef({ probeState, durationMs: null })],
      ]);
      expect(toExportProjectDTO(doc, map).clips[0]?.durationMs).toBe(5000);
    }
    expect(toExportProjectDTO(doc, new Map()).clips[0]?.durationMs).toBe(5000);
    const readyMap = new Map<MediaId, MediaRef>([
      [MEDIA_ID, readyMediaRef({ durationMs: 12300 })],
    ]);
    expect(toExportProjectDTO(doc, readyMap).clips[0]?.durationMs).toBe(12300);
  });

  it('空工程三块数组为空、clips=[] 允许导出', () => {
    const empty: Project = {
      ...makeDoc(),
      clips: [],
      musicBlocks: [],
      audioBlocks: [],
      captionBlocks: [],
    };
    const dto = toExportProjectDTO(empty, new Map());
    expect(dto.clips).toEqual([]);
    expect(dto.musicBlocks).toEqual([]);
    expect(dto.audioBlocks).toEqual([]);
    expect(dto.captionBlocks).toEqual([]);
    expect(isExportProjectDTO(dto)).toBe(true);
  });
});

describe('递归无 file/blob/objectURL/data: 键值 + 类型层 JSON 安全', () => {
  it('保存信封与导出 DTO 序列化后递归扫描零违规，且 JSON 往返不丢字段', () => {
    const envelope = toProjectEnvelope({
      doc: makeDoc(),
      media: [readyMediaRef()],
      merchant: MERCHANT,
      now: NOW_MS,
      createdAt: CREATED_ISO,
    });
    const exportDto = toExportProjectDTO(
      makeDoc(),
      new Map([[MEDIA_ID, readyMediaRef()]]),
    );

    for (const dto of [envelope, exportDto]) {
      const serialized = JSON.stringify(dto);
      expect(collectLeakViolations(JSON.parse(serialized))).toEqual([]);
      expect(serialized).not.toContain('data:');
      expect(serialized).not.toContain('blob:');
      expect(JSON.parse(JSON.stringify(dto))).toEqual(dto);
    }
  });

  it('类型层断言：两份 DTO 递归 JSON 安全且导出 DTO 不含 probeState', () => {
    expect(PROJECT_DTO_IS_JSON_SAFE).toBe(true);
    expect(EXPORT_DTO_IS_JSON_SAFE).toBe(true);
    expect(EXPORT_HAS_NO_PROBE_STATE).toBe(true);
  });
});

describe('parseProjectEnvelope v2 + isProjectDTO：合法/缺字段/错类型/额外字段', () => {
  it('v2 合法信封解析 ok、深相等、零 warning', () => {
    const sink = new CollectingSink();
    const result = parseProjectEnvelope(saveEnvelopeObject(), sink);
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.envelope).toEqual(saveEnvelopeObject());
    expect(sink.warnings).toEqual([]);
    expect(isProjectDTO(saveEnvelopeObject())).toBe(true);
    expect(listProjectDtoErrors(saveEnvelopeObject())).toEqual([]);
  });

  const invalidCases: ReadonlyArray<{
    name: string;
    mutate: (clone: Record<string, unknown>) => void;
    errorFragment: string;
  }> = [
    {
      name: '缺必填 musicBlocks',
      mutate: (c) => {
        delete c.musicBlocks;
      },
      errorFragment: 'musicBlocks',
    },
    {
      name: '块音量错类型（字符串）',
      mutate: (c) => {
        recordAt(c.musicBlocks, 0).volume = '35';
      },
      errorFragment: 'volume',
    },
    {
      name: '根额外字段（additionalProperties:false）',
      mutate: (c) => {
        c.unexpectedRoot = 1;
      },
      errorFragment: 'unexpectedRoot',
    },
    {
      name: 'clip 额外字段',
      mutate: (c) => {
        recordAt(c.clips, 0).bogus = true;
      },
      errorFragment: 'bogus',
    },
    {
      name: 'clip 缺 clipVolume（v2 新字段）',
      mutate: (c) => {
        delete recordAt(c.clips, 0).clipVolume;
      },
      errorFragment: 'clipVolume',
    },
    {
      name: '非法 project id',
      mutate: (c) => {
        c.id = 'not-a-project-id';
      },
      errorFragment: 'id',
    },
    {
      name: '块 startMs 非整数',
      mutate: (c) => {
        recordAt(c.musicBlocks, 0).startMs = 1.5;
      },
      errorFragment: 'startMs',
    },
    {
      name: '配乐块时长 <200',
      mutate: (c) => {
        recordAt(c.musicBlocks, 0).durationMs = 199;
      },
      errorFragment: 'durationMs',
    },
    {
      name: '字幕块 posX 越界',
      mutate: (c) => {
        recordAt(c.captionBlocks, 0).posX = 1.5;
      },
      errorFragment: 'posX',
    },
    {
      name: 'linkedClipId 引用不存在的 clip',
      mutate: (c) => {
        c.audioBlocks = [
          {
            id: 'blk_aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
            kind: 'audio',
            mediaId: MEDIA_ID,
            linkedClipId: 'clip_deadbeef-0000-4000-8000-000000000000',
            sourceStartMs: 0,
            sourceEndMs: 1000,
            startMs: 0,
            durationMs: 1000,
            volume: 100,
            muted: false,
          },
        ];
      },
      errorFragment: 'linkedClipId',
    },
    {
      name: 'media[].probeState 非法枚举',
      mutate: (c) => {
        recordAt(c.media, 0).probeState = 'weird-state';
      },
      errorFragment: 'probeState',
    },
    {
      name: 'createdAt 非 ISO 字符串',
      mutate: (c) => {
        c.createdAt = 1798166400000;
      },
      errorFragment: 'createdAt',
    },
    {
      name: 'merchant 缺 name',
      mutate: (c) => {
        c.merchant = { id: 'demo' };
      },
      errorFragment: 'name',
    },
  ];

  for (const testCase of invalidCases) {
    it(`守卫拒绝：${testCase.name}；parse 返回 shape-invalid 不抛穿`, () => {
      const clone = cloneJson(saveEnvelopeObject());
      testCase.mutate(clone);
      expect(isProjectDTO(clone)).toBe(false);
      expect(listProjectDtoErrors(clone).join('\n')).toContain(
        testCase.errorFragment,
      );

      const sink = new CollectingSink();
      const result = parseProjectEnvelope(clone, sink);
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.reason).toBe('shape-invalid');
    });
  }

  it('同 clip 两个 linked 音频块被守卫拒绝', () => {
    const clone = cloneJson(saveEnvelopeObject());
    clone.audioBlocks = [
      {
        id: 'blk_aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
        kind: 'audio',
        mediaId: MEDIA_ID,
        linkedClipId: CLIP_VIDEO_ID,
        sourceStartMs: 0,
        sourceEndMs: 500,
        startMs: 0,
        durationMs: 500,
        volume: 100,
        muted: false,
      },
      {
        id: 'blk_aaaaaaa1-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
        kind: 'audio',
        mediaId: MEDIA_ID,
        linkedClipId: CLIP_VIDEO_ID,
        sourceStartMs: 500,
        sourceEndMs: 1000,
        startMs: 500,
        durationMs: 500,
        volume: 100,
        muted: false,
      },
    ];
    expect(isProjectDTO(clone)).toBe(false);
    expect(listProjectDtoErrors(clone).join('\n')).toContain('linked');
  });

  it('非对象输入（null/数组/原始值）一律 shape-invalid 且不抛', () => {
    for (const raw of [null, undefined, 42, 'text', true, []]) {
      const result = parseProjectEnvelope(raw, new CollectingSink());
      expect(result.ok, String(raw)).toBe(false);
      if (!result.ok) expect(result.reason).toBe('shape-invalid');
    }
  });

  it('isExportProjectDTO v2 接受示例并给出错误清单；块 id 泄漏被拒', () => {
    expect(isExportProjectDTO(exportExampleObject())).toBe(true);
    expect(listExportProjectDtoErrors(exportExampleObject())).toEqual([]);
    const bad = cloneJson(exportExampleObject());
    bad.clips = [{ name: 'x' }];
    expect(isExportProjectDTO(bad)).toBe(false);
    expect(listExportProjectDtoErrors(bad).length).toBeGreaterThan(0);

    const leakedId = cloneJson(exportExampleObject());
    recordAt(leakedId.musicBlocks, 0).id = MUSIC_BLOCK_ID;
    expect(isExportProjectDTO(leakedId)).toBe(false);
    expect(listExportProjectDtoErrors(leakedId).join('\n')).toContain('id');
  });
});

describe('JSON Schema v2 同源：示例通过；违禁字段被 schema 拒绝', () => {
  it('v2 示例通过 project/export schema', () => {
    expect(validateSchema(saveEnvelopeObject(), projectSchema)).toEqual([]);
    expect(validateSchema(exportExampleObject(), exportSchema)).toEqual([]);
    expect(projectSchema.$schema).toContain('2020-12');
    expect(exportSchema.$schema).toContain('2020-12');
  });

  it('v1 夹具仍通过 project-dto-v1 schema（迁移输入留档）', () => {
    expect(validateSchema(v1EnvelopeObject(), projectSchemaV1)).toEqual([]);
  });

  it('缺字段/错类型/额外字段在守卫与 schema 两侧同时被拒（同源）', () => {
    const missing = cloneJson(saveEnvelopeObject());
    delete missing.media;
    expect(listProjectDtoErrors(missing).length).toBeGreaterThan(0);
    expect(validateSchema(missing, projectSchema).length).toBeGreaterThan(0);

    const wrongType = cloneJson(saveEnvelopeObject());
    recordAt(wrongType.musicBlocks, 0).volume = '35';
    expect(isProjectDTO(wrongType)).toBe(false);
    expect(validateSchema(wrongType, projectSchema).length).toBeGreaterThan(0);

    const extra = cloneJson(saveEnvelopeObject());
    extra.doc = { nested: '废弃嵌套层' };
    expect(isProjectDTO(extra)).toBe(false);
    expect(validateSchema(extra, projectSchema).length).toBeGreaterThan(0);
  });

  it('导出 DTO 含 id/merchant/块 id 任一字段 → export schema 与守卫双拒绝（FR-14-3）', () => {
    for (const forbiddenKey of ['id', 'merchant'] as const) {
      const leaked = cloneJson(exportExampleObject());
      leaked[forbiddenKey] = forbiddenKey === 'id' ? PROJECT_ID : MERCHANT;
      expect(isExportProjectDTO(leaked), forbiddenKey).toBe(false);
      const schemaErrors = validateSchema(leaked, exportSchema);
      expect(schemaErrors.length, forbiddenKey).toBeGreaterThan(0);
      expect(schemaErrors.join('\n')).toContain(forbiddenKey);
    }
  });
});

describe('schemaVersion：v2 合法；高版本 schema-unsupported-high 拒绝', () => {
  it('schemaVersion=2 合法解析', () => {
    const result = parseProjectEnvelope(
      saveEnvelopeObject(),
      new CollectingSink(),
    );
    expect(result.ok).toBe(true);
  });

  it('schemaVersion=3/999 → schema-unsupported-high（回滚旧版本会把 v2 判高版本隔离）', () => {
    for (const high of [3, 999]) {
      const raw = cloneJson(saveEnvelopeObject());
      raw.schemaVersion = high;
      const sink = new CollectingSink();
      const result = parseProjectEnvelope(raw, sink);
      expect(result.ok, String(high)).toBe(false);
      if (!result.ok) {
        expect(result.reason).toBe('schema-unsupported-high');
        expect(result.detail).toContain(String(high));
      }
      expect(sink.warnings).toEqual([]);
    }
  });

  it('schemaVersion 缺失/非整数/<1 → shape-invalid', () => {
    for (const version of [undefined, '2', 2.5, 0, -3]) {
      const raw = cloneJson(saveEnvelopeObject());
      if (version === undefined) delete raw.schemaVersion;
      else raw.schemaVersion = version;
      const result = parseProjectEnvelope(raw, new CollectingSink());
      expect(result.ok, String(version)).toBe(false);
      if (!result.ok) expect(result.reason).toBe('shape-invalid');
    }
  });
});

describe('1→2 迁移（PRD §B2.3；注册表首条）', () => {
  it('典型 v1 信封（配乐+字幕）→ 两块、clips 补 clipVolume/clipMuted、id 顺序冻结', () => {
    const ids = createSequentialIdGenerator(1);
    const migration = createV1ToV2Migration(ids);
    const out = migration.migrate(v1EnvelopeObject());
    expect(out.schemaVersion).toBe(2);
    expect(out.clipVolume).toBeUndefined(); // 平铺顶层无此字段
    const clips = out.clips as Array<Record<string, unknown>>;
    expect(clips[0]?.clipVolume).toBe(100);
    expect(clips[0]?.clipMuted).toBe(false);
    expect(clips[1]?.clipVolume).toBe(100);
    expect(out.musicBlocks).toEqual([
      {
        id: 'blk_00000000-0000-4000-8000-000000000001',
        kind: 'music',
        musicId: MUSIC_ID,
        startMs: 0,
        durationMs: TOTAL_MS,
        volume: 40,
      },
    ]);
    expect(out.captionBlocks).toEqual([
      {
        id: 'blk_00000000-0000-4000-8000-000000000002',
        kind: 'caption',
        text: '好生意 · 看得见',
        styleId: STYLE_ID,
        startMs: 0,
        durationMs: TOTAL_MS,
        posX: 0.5,
        posY: 0.78,
      },
    ]);
    expect(out.audioBlocks).toEqual([]);
    expect('musicId' in out).toBe(false);
    expect('volume' in out).toBe(false);
    expect('caption' in out).toBe(false);
    expect('styleId' in out).toBe(false);
  });

  it('空工程（totalMs=0）：不产块但三块数组为空；写出版本=2', () => {
    const raw = {
      ...v1EnvelopeObject(),
      clips: [],
      musicId: MUSIC_ID,
      caption: '空工程字幕',
    };
    const out = createV1ToV2Migration(createSequentialIdGenerator()).migrate(
      raw,
    );
    expect(out.musicBlocks).toEqual([]);
    expect(out.captionBlocks).toEqual([]);
    expect(out.audioBlocks).toEqual([]);
    expect(out.schemaVersion).toBe(2);
  });

  it('无配乐/空白字幕：只产非空块', () => {
    const raw = {
      ...v1EnvelopeObject(),
      musicId: null,
      volume: 999,
      caption: '   ',
    };
    const out = createV1ToV2Migration(createSequentialIdGenerator()).migrate(
      raw,
    );
    expect(out.musicBlocks).toEqual([]);
    expect(out.captionBlocks).toEqual([]);
  });

  it('S3：有效 musicId + 坏 volume（越界/非整数）真正走到回退分支 → 35', () => {
    // G1 S3：旧用例配了 musicId:null，回退分支从未执行；这里必须有块产出。
    for (const badVolume of [999, -1, 35.5, '80']) {
      const raw = { ...v1EnvelopeObject(), volume: badVolume };
      const out = createV1ToV2Migration(createSequentialIdGenerator()).migrate(
        raw,
      );
      const music = (out.musicBlocks as Array<Record<string, unknown>>)[0];
      expect(music?.musicId).toBe(MUSIC_ID);
      expect(music?.volume).toBe(DEFAULT_VOLUME);
    }
    // 合法 volume 仍继承，不被回退。
    const inherited = createV1ToV2Migration(
      createSequentialIdGenerator(),
    ).migrate({ ...v1EnvelopeObject(), volume: 72 });
    expect(
      (inherited.musicBlocks as Array<Record<string, unknown>>)[0]?.volume,
    ).toBe(72);
  });

  it('短于 3000ms 的 v1 工程：字幕块时长取 max(total,3000)', () => {
    const source = v1EnvelopeObject();
    const sourceClips = source.clips as unknown[];
    const raw = {
      ...source,
      clips: [
        {
          ...(sourceClips[0] as Record<string, unknown>),
          startMs: 0,
          endMs: 1000,
        },
      ],
      volume: 35,
    };
    const out = createV1ToV2Migration(createSequentialIdGenerator()).migrate(
      raw,
    );
    const music = (out.musicBlocks as Array<Record<string, unknown>>)[0];
    const caption = (out.captionBlocks as Array<Record<string, unknown>>)[0];
    expect(music?.durationMs).toBe(1000);
    expect(caption?.durationMs).toBe(3000);
  });

  it('迁移后信封可直接通过 parseProjectEnvelope（默认注册表 + 顺序 ids）', () => {
    const sink = new CollectingSink();
    const result = parseProjectEnvelope(
      v1EnvelopeObject(),
      sink,
      createSequentialIdGenerator(),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error(result.detail);
    expect(result.envelope.schemaVersion).toBe(2);
    expect(result.envelope.musicBlocks).toHaveLength(1);
    expect(result.envelope.captionBlocks).toHaveLength(1);
    expect(sink.warnings).toEqual([]);
    expect(toProjectFromEnvelope(result.envelope).musicBlocks[0]?.volume).toBe(
      40,
    );
  });

  it('默认注册表 latest=2 且注册 1→2；连续迁移占位（fake v2→v3）机制仍可用', () => {
    const registry = createDefaultDtoMigrationRegistry();
    expect(registry.latest).toBe(2);
    const out = registry.migrate({ schemaVersion: 2 });
    expect(out.ok).toBe(true);
    if (out.ok) expect(out.migratedFrom).toBe(2);

    const fake = createDtoMigrationRegistry(3);
    fake.register({
      from: 1,
      to: 2,
      migrate: (raw) => createV1ToV2Migration().migrate(raw),
    });
    fake.register({
      from: 2,
      to: 3,
      migrate: (raw) => ({ ...raw, schemaVersion: 3 }),
    });
    expect(fake.migrate(v1EnvelopeObject()).ok).toBe(true);
  });

  it('链中缺环（latest=3 仅注册 1→2）→ shape-invalid；高版本拒绝；非记录拒绝', () => {
    const registry = createDtoMigrationRegistry(3);
    registry.register({
      from: 1,
      to: 2,
      migrate: (raw) => ({ ...raw, schemaVersion: 2 }),
    });
    expect(registry.migrate({ schemaVersion: 1 }).ok).toBe(false);
    expect(registry.migrate({ schemaVersion: 4 }).ok).toBe(false);
    expect(registry.migrate(null).ok).toBe(false);
  });

  it('非法注册（非连续/to 越界/重复）抛编程错误', () => {
    const registry = createDtoMigrationRegistry(2);
    expect(() => {
      registry.register({ from: 1, to: 3, migrate: (r) => r });
    }).toThrow();
    expect(() => {
      registry.register({ from: 2, to: 3, migrate: (r) => r });
    }).toThrow();
    registry.register({ from: 1, to: 2, migrate: (r) => r });
    expect(() => {
      registry.register({ from: 1, to: 2, migrate: (r) => r });
    }).toThrow();
    expect(() => createDtoMigrationRegistry(0)).toThrow();
  });
});

describe('损坏 JSON 安全降级：parse-error 不抛穿、UI 不白屏（TC-PER-009）', () => {
  it('截断/语法损坏文本 → parse-error；合法文本 → ok；标量 JSON → shape-invalid', () => {
    const broken = parseProjectEnvelopeText(
      '{ "schemaVersion": 2, "clips": [',
      new CollectingSink(),
    );
    expect(broken.ok).toBe(false);
    if (broken.ok) throw new Error('应失败');
    expect(broken.reason).toBe('parse-error');
    expect(broken.detail.length).toBeGreaterThan(0);

    const okText = parseProjectEnvelopeText(
      JSON.stringify(saveEnvelopeObject()),
      new CollectingSink(),
    );
    expect(okText.ok).toBe(true);

    const scalar = parseProjectEnvelopeText('123', new CollectingSink());
    expect(scalar.ok).toBe(false);
    if (!scalar.ok) expect(scalar.reason).toBe('shape-invalid');

    const highText = parseProjectEnvelopeText(
      JSON.stringify({ ...saveEnvelopeObject(), schemaVersion: 7 }),
      new CollectingSink(),
    );
    if (!highText.ok) expect(highText.reason).toBe('schema-unsupported-high');
  });

  it('parseProjectEnvelope 对损坏/怪异输入矩阵全部类型化返回（无异常逃逸）', () => {
    const weird: unknown[] = [
      null,
      undefined,
      NaN,
      Infinity,
      0n,
      () => 1,
      Symbol('s'),
      {
        get schemaVersion() {
          throw new Error('getter 爆炸');
        },
      },
    ];
    for (const raw of weird) {
      expect(() =>
        parseProjectEnvelope(raw, new CollectingSink()),
      ).not.toThrow();
      const result = parseProjectEnvelope(raw, new CollectingSink());
      expect(result.ok).toBe(false);
    }
  });
});

describe('未知枚举 id 回退首项 + warning（契约 §6.3；M1.5 扩展到块内）', () => {
  it('v2 块内未知 musicId/styleId → 首项 + 每条一个 warning', () => {
    const raw = cloneJson(saveEnvelopeObject());
    recordAt(raw.musicBlocks, 0).musicId = 'music-not-exist';
    recordAt(raw.captionBlocks, 0).styleId = 'fx-not-exist';
    const sink = new CollectingSink();
    const result = parseProjectEnvelope(raw, sink);

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.envelope.musicBlocks[0]?.musicId).toBe(FALLBACK_MUSIC_ID);
      expect(result.envelope.captionBlocks[0]?.styleId).toBe(FALLBACK_FX_ID);
    }
    expect(sink.warnings).toHaveLength(2);
    expect(
      sink.warnings.find(
        (w) => w.type === 'unknown-enum-id' && w.domain === 'music',
      ),
    ).toMatchObject({
      badId: 'music-not-exist',
      fallbackId: FALLBACK_MUSIC_ID,
    });
    expect(
      sink.warnings.find(
        (w) => w.type === 'unknown-enum-id' && w.domain === 'fx',
      ),
    ).toMatchObject({ badId: 'fx-not-exist', fallbackId: FALLBACK_FX_ID });
  });

  it('迁移后的 v1 未知枚举同样在修复阶段回退（TC-PER-010 扩展）', () => {
    const raw = {
      ...v1EnvelopeObject(),
      musicId: 'music-unknown-99',
      styleId: 'fx-nope',
    };
    const sink = new CollectingSink();
    const result = parseProjectEnvelope(raw, sink);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.envelope.musicBlocks[0]?.musicId).toBe(FALLBACK_MUSIC_ID);
      expect(result.envelope.captionBlocks[0]?.styleId).toBe(FALLBACK_FX_ID);
    }
    expect(sink.warnings).toHaveLength(2);
  });

  it('合法块内枚举/null 保留且不告警', () => {
    const raw = cloneJson(saveEnvelopeObject());
    recordAt(raw.captionBlocks, 0).styleId = null;
    const sink = new CollectingSink();
    const result = parseProjectEnvelope(raw, sink);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.envelope.captionBlocks[0]?.styleId).toBeNull();
      expect(result.envelope.musicBlocks[0]?.musicId).toBe(MUSIC_ID);
    }
    expect(sink.warnings).toEqual([]);
  });
});

describe('合法枚举 id round-trip 不变（15+15 全量）；narrow 守卫', () => {
  it('全部 15 个 MUSIC_TRACKS id 经迁移形态解析后逐字不变、零 warning', () => {
    expect(MUSIC_TRACKS).toHaveLength(15);
    for (const track of MUSIC_TRACKS) {
      const raw = cloneJson(saveEnvelopeObject());
      recordAt(raw.musicBlocks, 0).musicId = track.id;
      const sink = new CollectingSink();
      const result = parseProjectEnvelope(raw, sink);
      expect(result.ok, track.id).toBe(true);
      if (result.ok)
        expect(result.envelope.musicBlocks[0]?.musicId, track.id).toBe(
          track.id,
        );
      expect(sink.warnings, track.id).toEqual([]);
    }
  });

  it('全部 15 个 FX_STYLES id 解析后逐字不变、零 warning', () => {
    expect(FX_STYLES).toHaveLength(15);
    for (const style of FX_STYLES) {
      const raw = cloneJson(saveEnvelopeObject());
      recordAt(raw.captionBlocks, 0).styleId = style.id;
      const sink = new CollectingSink();
      const result = parseProjectEnvelope(raw, sink);
      expect(result.ok, style.id).toBe(true);
      if (result.ok)
        expect(result.envelope.captionBlocks[0]?.styleId, style.id).toBe(
          style.id,
        );
      expect(sink.warnings, style.id).toEqual([]);
    }
  });

  it('narrowMusicId/narrowFxId：已知原样、未知/null/非字符串 → null', () => {
    expect(narrowMusicId(FALLBACK_MUSIC_ID)).toBe(FALLBACK_MUSIC_ID);
    expect(narrowMusicId('music-upbeat-commerce')).toBe(
      'music-upbeat-commerce',
    );
    expect(narrowMusicId('nope')).toBeNull();
    expect(narrowMusicId(null)).toBeNull();
    expect(narrowMusicId(42)).toBeNull();

    expect(narrowFxId(FALLBACK_FX_ID)).toBe(FALLBACK_FX_ID);
    expect(narrowFxId('fx-explosive-pop')).toBe('fx-explosive-pop');
    expect(narrowFxId('nope')).toBeNull();
    expect(narrowFxId(undefined)).toBeNull();
    expect(narrowFxId({ id: 'x' })).toBeNull();
  });
});

/* ───────────── §1.4-12/13/14 §11.8 信封 media[] × assets 双源对账 ───────────── */

function assetRecord(
  overrides: Partial<MediaAssetRecord> = {},
): MediaAssetRecord {
  return {
    mediaId: MEDIA_ID,
    name: 'opening.mp4',
    mime: 'video/mp4',
    size: 184320,
    ext: 'mp4',
    durationMs: 12300,
    width: 1080,
    height: 1920,
    probeState: 'ready',
    createdAt: 1798166400000,
    orphanedAt: null,
    ...overrides,
  };
}

function assetSource(
  overrides: Partial<ReconcileAssetSource> = {},
): ReconcileAssetSource {
  return { record: assetRecord(), blobPresent: true, ...overrides };
}

describe('§1.4-12 对账场景①：两源一致直接恢复，无 warning', () => {
  it('信封描述符与 assets 记录逐字段相同 + Blob 可用 → assets 权威条目、零告警', () => {
    const sink = new CollectingSink();
    const result = reconcileMediaSources({
      envelopeMedia: [readyMediaRef()],
      assets: [assetSource()],
      sink,
    });

    expect(result.warnings).toEqual([]);
    expect(sink.warnings).toEqual([]);
    expect(result.missingMediaIds).toEqual([]);
    expect(result.extraAssetMediaIds).toEqual([]);
    expect(result.entries).toHaveLength(1);

    const entry = result.byMediaId.get(MEDIA_ID);
    expect(entry).toBeDefined();
    expect(entry?.authority).toBe('assets');
    expect(entry?.assetRecordPresent).toBe(true);
    expect(entry?.blobPresent).toBe(true);
    expect(entry?.missing).toBe(false);
    expect(entry?.extraInAssets).toBe(false);
    expect(entry?.descriptor).toEqual(readyMediaRef());
  });
});

describe('§1.4-13 对账场景②：信封新于/异于 assets 或 assets 无记录 → assets 胜 + 缺失占位', () => {
  it('字段冲突：采用 assets 值，按 8 字段逐字段发 mismatch（createdAt 静默）', () => {
    const envelopeRef = readyMediaRef({
      name: 'old-name.mp4',
      durationMs: 12000,
      width: 720,
      createdAt: 1,
    });
    const source = assetSource({
      record: assetRecord({
        name: 'new-name.mp4',
        durationMs: 9000,
        width: 1080,
        createdAt: 1798166400000,
      }),
    });

    const result = reconcileMediaSources({
      envelopeMedia: [envelopeRef],
      assets: [source],
    });

    expect(result.warnings).toHaveLength(3);
    const mismatchFields = result.warnings
      .filter((w) => w.type === 'asset-descriptor-mismatch')
      .map((w) => w.field);
    expect(mismatchFields).toEqual(['durationMs', 'width', 'name']);

    const entry = result.byMediaId.get(MEDIA_ID);
    expect(entry?.authority).toBe('assets');
    expect(entry?.descriptor.name).toBe('new-name.mp4');
    expect(entry?.descriptor.durationMs).toBe(9000);
    expect(entry?.descriptor.width).toBe(1080);
    expect(entry?.descriptor.createdAt).toBe(1798166400000);
    expect(entry?.missing).toBe(false);
  });

  it('probeState 冲突以 assets 为准（信封 ready vs assets failed/null 时长）', () => {
    const result = reconcileMediaSources({
      envelopeMedia: [
        readyMediaRef({ probeState: 'ready', durationMs: 12300 }),
      ],
      assets: [
        assetSource({
          record: assetRecord({
            probeState: 'failed',
            durationMs: null,
            width: null,
            height: null,
          }),
        }),
      ],
    });
    const mismatchFields = result.warnings.map((w) =>
      w.type === 'asset-descriptor-mismatch' ? w.field : w.type,
    );
    expect(mismatchFields).toContain('probeState');
    expect(mismatchFields).toContain('durationMs');
    expect(result.byMediaId.get(MEDIA_ID)?.descriptor.probeState).toBe(
      'failed',
    );
    expect(result.byMediaId.get(MEDIA_ID)?.descriptor.durationMs).toBeNull();
  });

  it('信封有描述符但 assets 无记录 → 缺失占位：不伪造可播放、missing-asset 告警', () => {
    const sink = new CollectingSink();
    const result = reconcileMediaSources({
      envelopeMedia: [readyMediaRef({ name: 'missing.mp4' })],
      assets: [],
      sink,
    });

    expect(result.missingMediaIds).toEqual([MEDIA_ID]);
    const entry = result.byMediaId.get(MEDIA_ID);
    expect(entry?.missing).toBe(true);
    expect(entry?.blobPresent).toBe(false);
    expect(entry?.assetRecordPresent).toBe(false);
    expect(entry?.authority).toBe('envelope-fallback');
    expect(entry?.descriptor.name).toBe('missing.mp4');
    expect(JSON.stringify(entry)).not.toMatch(/blob:|data:|https?:/);

    expect(result.warnings).toHaveLength(1);
    expect(result.warnings[0]).toMatchObject({
      type: 'missing-asset',
      mediaId: MEDIA_ID,
      name: 'missing.mp4',
    });
    expect(sink.warnings).toEqual(result.warnings);
  });

  it('assets 记录在但 Blob 不可读（blobPresent=false）→ 同样缺失占位', () => {
    const result = reconcileMediaSources({
      envelopeMedia: [readyMediaRef()],
      assets: [assetSource({ blobPresent: false })],
    });
    const entry = result.byMediaId.get(MEDIA_ID);
    expect(entry?.assetRecordPresent).toBe(true);
    expect(entry?.blobPresent).toBe(false);
    expect(entry?.missing).toBe(true);
    expect(result.missingMediaIds).toEqual([MEDIA_ID]);
    expect(result.warnings.map((w) => w.type)).toEqual(['missing-asset']);
  });
});

describe('§1.4-14 对账场景③：assets 有、信封无描述符（Blob 多）→ 不删/补投影/告警', () => {
  it('多余 asset 保留并补投影，发 field=media[] mismatch 哨兵，列入 extraAssetMediaIds', () => {
    const sink = new CollectingSink();
    const assets = [assetSource()];
    const result = reconcileMediaSources({ envelopeMedia: [], assets, sink });

    expect(result.extraAssetMediaIds).toEqual([MEDIA_ID]);
    expect(result.entries).toHaveLength(1);
    const entry = result.byMediaId.get(MEDIA_ID);
    expect(entry?.extraInAssets).toBe(true);
    expect(entry?.authority).toBe('assets');
    expect(entry?.descriptor).toEqual(readyMediaRef());
    expect(entry?.missing).toBe(false);
    expect(assets).toHaveLength(1);
    expect(assets[0]?.record.mediaId).toBe(MEDIA_ID);

    expect(result.warnings).toHaveLength(1);
    expect(result.warnings[0]).toMatchObject({
      type: 'asset-descriptor-mismatch',
      mediaId: MEDIA_ID,
      field: 'media[]',
    });
    expect(sink.warnings[0]).toEqual(result.warnings[0]);
  });
});

describe('§11.8-4 韧性：单源损坏/重复/混合态不拖垮全量恢复', () => {
  it('assets 混入 null/坏记录被跳过；一致/缺失/多余混合时其余条目正常', () => {
    const envelopeMedia: MediaRef[] = [
      readyMediaRef(),
      readyMediaRef({ mediaId: MEDIA_ID_2, name: 'only-envelope.mp4' }),
    ];
    const assets: ReconcileAssetSource[] = [
      null as unknown as ReconcileAssetSource,
      undefined as unknown as ReconcileAssetSource,
      {} as unknown as ReconcileAssetSource,
      { record: null } as unknown as ReconcileAssetSource,
      { record: { mediaId: 123 } } as unknown as ReconcileAssetSource,
      assetSource(),
      assetSource({
        record: assetRecord({ mediaId: MEDIA_ID_3, name: 'only-assets.mp4' }),
      }),
    ];

    expect(() =>
      reconcileMediaSources({ envelopeMedia, assets }),
    ).not.toThrow();
    const result = reconcileMediaSources({ envelopeMedia, assets });

    expect(result.entries.map((e) => e.mediaId).sort()).toEqual(
      [MEDIA_ID, MEDIA_ID_2, MEDIA_ID_3].sort(),
    );
    expect(result.missingMediaIds).toEqual([MEDIA_ID_2]);
    expect(result.extraAssetMediaIds).toEqual([MEDIA_ID_3]);
    expect(result.warnings).toHaveLength(2);
    expect(result.warnings.map((w) => w.type).sort()).toEqual(
      ['asset-descriptor-mismatch', 'missing-asset'].sort(),
    );
  });

  it('信封 media[] 重复 mediaId 去重保首次；空输入确定性返回空结果', () => {
    const duplicated = reconcileMediaSources({
      envelopeMedia: [readyMediaRef(), readyMediaRef({ size: 1 })],
      assets: [assetSource()],
    });
    expect(duplicated.entries).toHaveLength(1);
    expect(duplicated.entries[0]?.descriptor.size).toBe(184320);

    const empty = reconcileMediaSources({ envelopeMedia: [], assets: [] });
    expect(empty.entries).toEqual([]);
    expect(empty.byMediaId.size).toBe(0);
    expect(empty.warnings).toEqual([]);
  });
});

/* ───────────── 守卫逐字段分支补全（§4.3：错类型/范围分支真实断言） ───────────── */

describe('守卫逐字段分支：ProjectDTO/ExportProjectDTO v2 每个非法维度都有错误', () => {
  function projectErrors(
    mutate: (clone: Record<string, unknown>) => void,
  ): string[] {
    const clone = cloneJson(saveEnvelopeObject());
    mutate(clone);
    return listProjectDtoErrors(clone);
  }

  it('ClipDTO 非法值（含 v2 clipVolume/clipMuted）', () => {
    expect(
      projectErrors((c) => {
        recordAt(c.clips, 0).kind = 'slow-mo';
      }).join('\n'),
    ).toContain('kind');
    expect(
      projectErrors((c) => {
        recordAt(c.clips, 0).name = '';
      }).join('\n'),
    ).toContain('name');
    expect(
      projectErrors((c) => {
        recordAt(c.clips, 0).endMs = 0;
      }).join('\n'),
    ).toContain('endMs');
    expect(
      projectErrors((c) => {
        recordAt(c.clips, 0).mediaId = 'media-bad';
      }).join('\n'),
    ).toContain('mediaId');
    expect(
      projectErrors((c) => {
        recordAt(c.clips, 1).aiPrompt = 'x'.repeat(501);
      }).join('\n'),
    ).toContain('aiPrompt');
    expect(
      projectErrors((c) => {
        recordAt(c.clips, 0).trimState = 'manual';
      }).join('\n'),
    ).toContain('trimState');
    expect(
      projectErrors((c) => {
        recordAt(c.clips, 0).trimAdjustedByProbe = 'yes';
      }).join('\n'),
    ).toContain('trimAdjustedByProbe');
    expect(
      projectErrors((c) => {
        recordAt(c.clips, 0).clipVolume = 101;
      }).join('\n'),
    ).toContain('clipVolume');
    expect(
      projectErrors((c) => {
        recordAt(c.clips, 0).clipMuted = 'no';
      }).join('\n'),
    ).toContain('clipMuted');
  });

  it('块 DTO 非法值：kind/musicId/volume/id/源区间/坐标/额外字段', () => {
    expect(
      projectErrors((c) => {
        recordAt(c.musicBlocks, 0).kind = 'audio';
      }).join('\n'),
    ).toContain('kind');
    expect(
      projectErrors((c) => {
        recordAt(c.musicBlocks, 0).musicId = 'music-bad';
      }).join('\n'),
    ).toContain('musicId');
    expect(
      projectErrors((c) => {
        recordAt(c.musicBlocks, 0).id = 'blk-bad';
      }).join('\n'),
    ).toContain('id');
    expect(
      projectErrors((c) => {
        recordAt(c.musicBlocks, 0).extra = 1;
      }).join('\n'),
    ).toContain('extra');
    expect(
      projectErrors((c) => {
        recordAt(c.captionBlocks, 0).styleId = 'fx-bad';
      }).join('\n'),
    ).toContain('styleId');
    expect(
      projectErrors((c) => {
        recordAt(c.captionBlocks, 0).posY = -0.1;
      }).join('\n'),
    ).toContain('posY');
    expect(
      projectErrors((c) => {
        c.audioBlocks = [
          {
            id: 'blk_aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
            kind: 'audio',
            mediaId: MEDIA_ID,
            linkedClipId: null,
            sourceStartMs: 100,
            sourceEndMs: 600,
            startMs: 0,
            durationMs: 400,
            volume: 100,
            muted: false,
          },
        ];
      }).join('\n'),
    ).toContain('源区间长度必须等于');
  });

  it('MediaRef 九类非法值', () => {
    const mediaMutation = (
      mutate: (media: Record<string, unknown>) => void,
    ): string[] =>
      projectErrors((c) => {
        mutate(recordAt(c.media, 0));
      });

    expect(
      mediaMutation((m) => (m.mediaId = 'media-bad')).join('\n'),
    ).toContain('mediaId');
    expect(mediaMutation((m) => (m.name = '')).join('\n')).toContain('name');
    expect(mediaMutation((m) => (m.mime = 'audio/mp3')).join('\n')).toContain(
      'mime',
    );
    expect(mediaMutation((m) => (m.size = -1)).join('\n')).toContain('size');
    expect(mediaMutation((m) => (m.ext = 'MP4')).join('\n')).toContain('ext');
    expect(mediaMutation((m) => (m.durationMs = 0)).join('\n')).toContain(
      'durationMs',
    );
    expect(mediaMutation((m) => (m.width = 0)).join('\n')).toContain('width');
    expect(mediaMutation((m) => (m.height = '1920')).join('\n')).toContain(
      'height',
    );
    expect(mediaMutation((m) => (m.createdAt = -1)).join('\n')).toContain(
      'createdAt',
    );
  });

  it('根字段：name/数组类型/merchant', () => {
    expect(projectErrors((c) => (c.name = '')).join('\n')).toContain('name');
    expect(projectErrors((c) => (c.clips = {})).join('\n')).toContain('clips');
    expect(projectErrors((c) => (c.media = null)).join('\n')).toContain(
      'media',
    );
    expect(projectErrors((c) => (c.audioBlocks = null)).join('\n')).toContain(
      'audioBlocks',
    );
    expect(
      projectErrors((c) => {
        c.merchant = { id: '', name: '演示商家' };
      }).join('\n'),
    ).toContain('merchant');
  });

  it('ExportProjectDTO 各非法维度（含块字段）', () => {
    const exportErrors = (
      mutate: (clone: Record<string, unknown>) => void,
    ): string[] => {
      const clone = cloneJson(exportExampleObject());
      mutate(clone);
      return listExportProjectDtoErrors(clone);
    };
    expect(exportErrors((c) => (c.name = '')).join('\n')).toContain('name');
    expect(exportErrors((c) => (c.schemaVersion = 1)).join('\n')).toContain(
      'schemaVersion',
    );
    expect(exportErrors((c) => (c.clips = {})).join('\n')).toContain('clips');
    expect(
      exportErrors((c) => {
        recordAt(c.clips, 0).name = '';
      }).join('\n'),
    ).toContain('name');
    expect(
      exportErrors((c) => {
        recordAt(c.musicBlocks, 0).volume = 101;
      }).join('\n'),
    ).toContain('volume');
    expect(
      exportErrors((c) => {
        recordAt(c.captionBlocks, 0).posX = 2;
      }).join('\n'),
    ).toContain('posX');
    expect(
      exportErrors((c) => {
        c.audioBlocks = [
          {
            mediaId: MEDIA_ID,
            sourceStartMs: 0,
            sourceEndMs: 500,
            startMs: 0,
            durationMs: 500,
            volume: 100,
            muted: false,
            linkedClipId: CLIP_VIDEO_ID,
          },
        ];
      }).join('\n'),
    ).toContain('linkedClipId');
    expect(isExportProjectDTO(null)).toBe(false);
    expect(listExportProjectDtoErrors('x').length).toBeGreaterThan(0);
  });
});

describe('防御分支补全：迁移返回非对象；Sink 抛异常被 catch-all 收口', () => {
  it('迁移函数返回非记录 → shape-invalid', () => {
    const registry = createDtoMigrationRegistry(2);
    registry.register({
      from: 1,
      to: 2,
      migrate: () => null as unknown as Record<string, unknown>,
    });
    const out = registry.migrate({ schemaVersion: 1 });
    expect(out.ok).toBe(false);
    if (!out.ok) expect(out.reason).toBe('shape-invalid');
  });

  it('WarningSink 抛异常时 parseProjectEnvelope 不抛穿，返回 parse-error', () => {
    const throwingSink: WarningSink = {
      emit() {
        throw new Error('sink 爆炸');
      },
    };
    const raw = cloneJson(saveEnvelopeObject());
    recordAt(raw.musicBlocks, 0).musicId = 'unknown-track-trigger-emit';
    const result = parseProjectEnvelope(raw, throwingSink);
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error('应失败');
    expect(result.reason).toBe('parse-error');
    expect(result.detail).toContain('sink 爆炸');
  });
});
