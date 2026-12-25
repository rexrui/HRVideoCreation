/**
 * 显式保存动作单测（TC-PER-004/005/008；FR-13-5 每次新 uuid 由存储端口保证）。
 */
import { describe, expect, it, vi } from 'vitest';

import { StorageError } from '@hrvs/core';

import {
  EMPTY_PROJECT_TOAST,
  SAVE_SUCCESS_TOAST,
  saveCurrentProject,
} from './saveProject';
import {
  makeEnvelope,
  makeFakeStorage,
  makeNonEmptyEnvelope,
} from './testHelpers';

describe('saveCurrentProject', () => {
  it('空工程阻止：不 flush、不写快照，返回 empty + 冻结文案（TC-PER-005）', async () => {
    const fake = makeFakeStorage();
    const flush = vi.fn(async () => undefined);
    const result = await saveCurrentProject({
      storage: fake.storage,
      autosave: { flush },
      buildEnvelope: () => makeEnvelope({ clips: [] }),
    });
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error('应当阻止');
    expect(result.reason).toBe('empty');
    expect(result.message).toBe(EMPTY_PROJECT_TOAST);
    expect(flush).not.toHaveBeenCalled();
    expect(fake.saveSnapshot).not.toHaveBeenCalled();
  });

  it('null 信封同样按空工程阻止', async () => {
    const fake = makeFakeStorage();
    const result = await saveCurrentProject({
      storage: fake.storage,
      autosave: { flush: async () => undefined },
      buildEnvelope: () => null,
    });
    expect(result.ok).toBe(false);
  });

  it('非空：先 flush 当前槽再写快照，返回新 id（TC-PER-004 动作侧）', async () => {
    const fake = makeFakeStorage();
    const order: string[] = [];
    const flush = vi.fn(async () => {
      order.push('flush');
    });
    fake.saveSnapshot.mockImplementationOnce(async () => {
      order.push('snapshot');
      return {
        id: 'proj_22222222-2222-4222-8222-222222222222',
        updatedAt: new Date().toISOString(),
        evictedSnapshotIds: [],
      };
    });

    const result = await saveCurrentProject({
      storage: fake.storage,
      autosave: { flush },
      buildEnvelope: () => makeNonEmptyEnvelope(),
    });

    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error('应当成功');
    expect(result.id).toMatch(/^proj_/);
    expect(order).toEqual(['flush', 'snapshot']);
    expect(fake.saveSnapshot).toHaveBeenCalledTimes(1);
    expect(SAVE_SUCCESS_TOAST).toBe('已保存编辑方案至我的作品');
  });

  it('快照配额失败：返回 error + 配额文案，不返回成功（TC-PER-008）', async () => {
    const fake = makeFakeStorage();
    fake.saveSnapshot.mockRejectedValueOnce(
      new StorageError('quota', 'QuotaExceededError'),
    );
    const result = await saveCurrentProject({
      storage: fake.storage,
      autosave: { flush: async () => undefined },
      buildEnvelope: () => makeNonEmptyEnvelope(),
    });
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error('应当失败');
    expect(result.reason).toBe('error');
    expect(result.message).toContain('存储空间不足');
  });

  it('快照 IO 失败：通用失败文案', async () => {
    const fake = makeFakeStorage();
    fake.saveSnapshot.mockRejectedValueOnce(new Error('boom'));
    const result = await saveCurrentProject({
      storage: fake.storage,
      autosave: { flush: async () => undefined },
      buildEnvelope: () => makeNonEmptyEnvelope(),
    });
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error('应当失败');
    expect(result.message).toBe('保存失败，请稍后重试');
  });

  it('flush 失败不阻断快照尝试（自动保存故障与显式保存解耦）', async () => {
    const fake = makeFakeStorage();
    const result = await saveCurrentProject({
      storage: fake.storage,
      autosave: {
        flush: async () => {
          throw new Error('autosave quota');
        },
      },
      buildEnvelope: () => makeNonEmptyEnvelope(),
    });
    expect(result.ok).toBe(true);
    expect(fake.saveSnapshot).toHaveBeenCalledTimes(1);
  });
});
