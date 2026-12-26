import { describe, expect, it } from 'vitest';
import {
  createSequentialIdGenerator,
  CURRENT_PROJECT_KEY,
  isBatchProjectId,
  isBlockId,
  isClipId,
  isCurrentProjectKey,
  isMediaId,
  isProjectId,
  isQuarantineKey,
  isUuid,
  makeBatchProjectId,
} from './ids';

const UUID = '018f3b2c-7a1e-4d9b-8c2e-1a2b3c4d5e6f';

describe('id 前缀与键空间（契约 §0.2）', () => {
  it('uuid 形状判定', () => {
    expect(isUuid(UUID)).toBe(true);
    expect(isUuid('not-a-uuid')).toBe(false);
  });

  it('实体 id 前缀判定', () => {
    expect(isProjectId(`proj_${UUID}`)).toBe(true);
    expect(isClipId(`clip_${UUID}`)).toBe(true);
    expect(isMediaId(`media_${UUID}`)).toBe(true);
    expect(isProjectId(`clip_${UUID}`)).toBe(false);
  });

  it('三类 projects 键互不相交（1000 组样本）', () => {
    const batchId = makeBatchProjectId(UUID, 1);
    expect(isBatchProjectId(batchId)).toBe(true);
    expect(isProjectId(batchId)).toBe(false); // 批量后缀 uuid 段不完整
    expect(isCurrentProjectKey(CURRENT_PROJECT_KEY)).toBe(true);
    expect(isCurrentProjectKey(batchId)).toBe(false);
    expect(isQuarantineKey(`quarantine::${UUID}`)).toBe(true);
    expect(isQuarantineKey(batchId)).toBe(false);
    expect(isProjectId(CURRENT_PROJECT_KEY)).toBe(false);
    for (let i = 0; i < 1000; i += 1) {
      const id = makeBatchProjectId(UUID, i + 1);
      expect(isCurrentProjectKey(id)).toBe(false);
      expect(isQuarantineKey(id)).toBe(false);
    }
  });

  it('批量 i 从 1 起；非法参数拒绝', () => {
    expect(makeBatchProjectId(UUID, 21)).toBe(`proj_${UUID}-batch-21`);
    expect(() => makeBatchProjectId(UUID, 0)).toThrow();
    expect(() => makeBatchProjectId('bad', 1)).toThrow();
  });

  it('后缀 -batch- 含非十六进制字符 t/h，不可能与裸 uuid 段冲突', () => {
    expect(/^[0-9a-f-]+$/.test('-batch-1')).toBe(false);
  });
});

describe('M1.5 块 id 键空间（blk_）', () => {
  it('块 id 前缀判定', () => {
    expect(isBlockId(`blk_${UUID}`)).toBe(true);
    expect(isBlockId(`clip_${UUID}`)).toBe(false);
    expect(isBlockId('blk_bad')).toBe(false);
  });

  it('顺序 IdGenerator 产出合法 v4 形状裸 uuid（确定性、可冻结）', () => {
    const ids = createSequentialIdGenerator();
    const first = ids.next();
    const second = ids.next();
    expect(first).toBe('00000000-0000-4000-8000-000000000001');
    expect(second).toBe('00000000-0000-4000-8000-000000000002');
    expect(isUuid(first)).toBe(true);
    expect(isBlockId(`blk_${first}`)).toBe(true);
  });
});
