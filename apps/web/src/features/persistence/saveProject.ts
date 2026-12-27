/**
 * 显式「保存作品」动作（FR-13-3/13-5；TC-PER-004/005/008）。
 *
 * 纯动作、不碰 React/Toast：返回类型化结果，由 UI 钩子据此发精确文案 Toast
 * （成功「已保存编辑方案至我的作品」；空工程阻止「请先添加视频」；失败不出成功反馈）。
 * 存储端口实现（@hrvs/storage）负责新 uuid + LRU-20 同事务淘汰/GC。
 */
import { StorageError } from '@hrvs/core';
import type { ProjectStoragePort } from '@hrvs/core';

import type { AutosaveController } from './autosave';
import type { EnvelopeBuilder } from './types';

/** TC-PER-004 冻结成功文案（Q1-03 FB-03）。 */
export const SAVE_SUCCESS_TOAST = '已保存编辑方案至我的作品';
/** TC-PER-005 空工程阻止等价文案（验收单允许「请先添加视频」）。 */
export const EMPTY_PROJECT_TOAST = '请先添加视频';
/** TC-PER-008 配额/失败 Toast（D-4：失败必须显式，不出现「已保存」）。 */
export const SAVE_QUOTA_ERROR_TOAST =
  '保存失败：浏览器本地存储空间不足，请清理空间后重试';
export const SAVE_IO_ERROR_TOAST = '保存失败，请稍后重试';

export interface SaveProjectDeps {
  readonly storage: ProjectStoragePort;
  readonly autosave: Pick<AutosaveController, 'flush'>;
  readonly buildEnvelope: EnvelopeBuilder;
}

export type SaveProjectResult =
  | { readonly ok: true; readonly id: string }
  | {
      readonly ok: false;
      readonly reason: 'empty' | 'error';
      readonly message: string;
      readonly error?: unknown;
    };

/** 空工程判定：无片段即阻止（FR-01-6；媒体清单存在但 clips 空同样视为空）。 */
export function isEmptyEnvelope(
  envelope: {
    readonly clips: readonly unknown[];
  } | null,
): boolean {
  return envelope === null || envelope.clips.length === 0;
}

export function saveErrorMessage(error: unknown): string {
  if (error instanceof StorageError && error.kind === 'quota') {
    return SAVE_QUOTA_ERROR_TOAST;
  }
  return SAVE_IO_ERROR_TOAST;
}

export async function saveCurrentProject(
  deps: SaveProjectDeps,
): Promise<SaveProjectResult> {
  const envelope = deps.buildEnvelope();
  if (envelope === null || isEmptyEnvelope(envelope)) {
    return { ok: false, reason: 'empty', message: EMPTY_PROJECT_TOAST };
  }
  const snapshotEnvelope = envelope;

  // 显式保存前先 flush 当前槽（best-effort：flush 失败不阻断快照尝试，
  // 快照写自身的配额/IO 错误会被下面捕获并显式报错）。
  try {
    await deps.autosave.flush();
  } catch {
    // AutosaveController 已落 failed 状态/横幅；继续尝试快照。
  }

  try {
    const meta = await deps.storage.saveSnapshot(snapshotEnvelope);
    return { ok: true, id: meta.id };
  } catch (error) {
    return {
      ok: false,
      reason: 'error',
      message: saveErrorMessage(error),
      error,
    };
  }
}
