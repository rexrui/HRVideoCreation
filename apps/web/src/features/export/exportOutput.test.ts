/**
 * M1.5-C3 B-4：写盘/配额错误分类单测（guardingWritable/classifyWriteError）。
 * 不触 DOM/mp4-muxer：只验证 File System Access 写/关失败统一转 write-quota
 * 冻结文案，成功调用原样透传。
 */
import { describe, expect, it, vi } from 'vitest';

import { ExportError } from './exportError';
import {
  classifyWriteError,
  guardingWritable,
  WRITE_QUOTA_MESSAGE,
} from './exportOutput';
import type { ExportWritableFileStream } from './exportOutput';

describe('classifyWriteError（B-4 PRD B1.4 写盘/配额）', () => {
  it('普通错误（含 QuotaExceededError 包装）→ write-quota + 冻结文案 + cause', () => {
    const quota = new DOMException(
      'The quota has been exceeded.',
      'QuotaExceededError',
    );
    const classified = classifyWriteError(quota);
    expect(classified).toBeInstanceOf(ExportError);
    expect(classified.kind).toBe('write-quota');
    expect(classified.message).toBe(WRITE_QUOTA_MESSAGE);
    expect(classified.message).toBe('视频文件写入失败，请检查磁盘空间后重试。');
    expect(classified.details.cause).toBe(quota);

    const generic = classifyWriteError(new Error('disk full'));
    expect(generic.kind).toBe('write-quota');
    expect(generic.message).toBe(WRITE_QUOTA_MESSAGE);
  });

  it('已是 ExportError（含 cancelled）原样返回，不被改写成 write-quota', () => {
    const cancelled = new ExportError('cancelled', '导出已取消。');
    expect(classifyWriteError(cancelled)).toBe(cancelled);
    const mux = new ExportError('mux', '封装失败');
    expect(classifyWriteError(mux)).toBe(mux);
  });
});

describe('guardingWritable', () => {
  it('write/close 成功时透传参数与调用', async () => {
    const write = vi.fn(async () => undefined);
    const close = vi.fn(async () => undefined);
    const raw: ExportWritableFileStream = { write, close };
    const guarded = guardingWritable(raw);

    const payload = new Uint8Array([1, 2, 3]);
    await guarded.write(payload);
    await guarded.close();
    expect(write).toHaveBeenCalledWith(payload);
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('write 拒绝（配额/磁盘）→ reject write-quota ExportError', async () => {
    const raw: ExportWritableFileStream = {
      write: async () => {
        throw new DOMException('quota', 'QuotaExceededError');
      },
      close: async () => undefined,
    };
    await expect(
      guardingWritable(raw).write(new Uint8Array()),
    ).rejects.toMatchObject({
      name: 'ExportError',
      kind: 'write-quota',
      message: WRITE_QUOTA_MESSAGE,
    });
  });

  it('close 拒绝 → reject write-quota ExportError', async () => {
    const raw: ExportWritableFileStream = {
      write: async () => undefined,
      close: async () => {
        throw new Error('close EIO');
      },
    };
    await expect(guardingWritable(raw).close()).rejects.toMatchObject({
      kind: 'write-quota',
    });
  });
});
