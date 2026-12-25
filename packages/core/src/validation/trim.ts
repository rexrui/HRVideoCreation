/**
 * 裁剪/片段不变量校验（数据契约 §1.2；FR-07-3）。
 * 非法组合拒绝：文档不变、无历史条目。
 */
import { notImplemented } from '../not-implemented';
import type { MediaRef } from '../model/media';
import type { Trim } from '../model/project';
import { PROVISIONAL_DURATION_MS } from '@hrvs/constants';

export interface TrimValidationError {
  readonly code:
    'negative-start' | 'empty-range' | 'end-exceeds-duration' | 'non-integer';
  readonly message: string;
}
export type TrimValidationResult =
  | { readonly ok: true; readonly trim: Trim }
  | { readonly ok: false; readonly error: TrimValidationError };

/**
 * @param trim 待应用裁剪
 * @param asset 资产描述符；ready 时上限 durationMs，其余状态上限 5000 占位
 */
export function validateTrim(
  trim: Trim,
  asset: MediaRef | null,
): TrimValidationResult {
  return notImplemented('validateTrim', 'DEV1-02', trim, asset);
}

export { PROVISIONAL_DURATION_MS };
