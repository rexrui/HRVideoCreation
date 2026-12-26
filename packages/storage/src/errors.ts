/**
 * IDB 错误统一分类（契约 §11.7；core StorageError 的 storage 侧映射）。
 * QA addInitScript 注入的 QuotaExceededError 与浏览器真实配额错误同名，
 * 本分类对两条路径一致生效。
 */
import { StorageError, type StorageErrorKind } from '@hrvs/core';

function domErrorName(error: unknown): string {
  if (typeof error === 'object' && error !== null) {
    const name = (error as { name?: unknown }).name;
    if (typeof name === 'string') return name;
    const code = (error as { code?: unknown }).code;
    if (code === 22) return 'QuotaExceededError';
  }
  return '';
}

export function isQuotaError(error: unknown): boolean {
  const name = domErrorName(error);
  return (
    name === 'QuotaExceededError' ||
    name === 'NS_ERROR_DOM_QUOTA_REACHED' ||
    name === 'W3CException_DOM_QUOTA_REACHED'
  );
}

export function isBlockedError(error: unknown): boolean {
  return domErrorName(error) === 'VersionError';
}

/** 任意 IDB 抛出值 → 类型化 StorageError（quota/io/blocked）。 */
export function toStorageError(error: unknown): StorageError {
  if (error instanceof StorageError) return error;
  const message = error instanceof Error ? error.message : String(error);
  let kind: StorageErrorKind = 'io';
  if (isQuotaError(error)) kind = 'quota';
  else if (isBlockedError(error)) kind = 'blocked';
  return new StorageError(kind, `IndexedDB 操作失败（${kind}）：${message}`);
}
