/**
 * 裁剪/片段不变量校验（数据契约 §1.2；FR-07-3；裁决 1 整数毫秒）。
 * 非法组合拒绝：文档不变、无历史条目（工厂返回 { ok:false }）。
 */
import { PROVISIONAL_DURATION_MS, TIME_TOLERANCE_MS } from '@hrvs/constants';
import type { MediaRef } from '../model/media';
import type { Trim } from '../model/project';

export interface TrimValidationError {
  readonly code:
    'negative-start' | 'empty-range' | 'end-exceeds-duration' | 'non-integer';
  readonly message: string;
}
export type TrimValidationResult =
  | { readonly ok: true; readonly trim: Trim }
  | { readonly ok: false; readonly error: TrimValidationError };

/**
 * UI 裁剪输入栅格：0.1s = 100ms（契约 §0.1-1，FR-07-2）。
 * 栅格只存在于 UI 边界；内核不强制命令值对齐到 100ms——splitFloor
 * 会产生 3500/3501 等任意整数毫秒区间。
 */
export const TRIM_GRID_STEP_MS = 100;

/** 把 UI 秒输入（0.1s 步进）换算出的毫秒值吸附到 100ms 栅格。 */
export function snapToTrimGrid(rawMs: number): number {
  if (!Number.isFinite(rawMs)) return 0;
  return Math.round(rawMs / TRIM_GRID_STEP_MS) * TRIM_GRID_STEP_MS;
}

function fail(
  code: TrimValidationError['code'],
  message: string,
): TrimValidationResult {
  return { ok: false, error: { code, message } };
}

/**
 * @param trim 待应用裁剪（整数毫秒；UI 边界经 roundToMs/snapToTrimGrid）
 * @param asset 资产描述符；ready 时上限 durationMs(+1ms 唯一容差)，
 *   pending/unknown-duration/failed 或 null 时上限 5000 占位（契约 §1.2 不变量 2）
 */
export function validateTrim(
  trim: Trim,
  asset: MediaRef | null,
): TrimValidationResult {
  const start = trim.sourceStartMs;
  const end = trim.sourceEndMs;

  // NaN/Infinity/小数一律拒绝（Number.isInteger 对非有限值为 false）。
  if (!Number.isInteger(start) || !Number.isInteger(end)) {
    return fail(
      'non-integer',
      `裁剪时间必须为整数毫秒，收到 start=${String(start)} end=${String(end)}`,
    );
  }
  if (start < 0) {
    return fail('negative-start', `裁剪起点不能为负：${String(start)}`);
  }
  // 整数域下合法区间长度至少 1ms（契约 §1.2 不变量 1）。
  if (end <= start) {
    return fail(
      'empty-range',
      `裁剪区间为空或倒置：[${String(start)}, ${String(end)}]`,
    );
  }

  // 容差 +1ms 仅适用于 ready 资产的真实时长比较（契约 §1.2 不变量 2）；
  // pending/unknown/failed/null 的 5000 占位上限是产品硬边界（TC-IMP-016
  // 「可按占位上限裁剪」即恰为 5000），不附加容差。
  const isReady =
    asset !== null &&
    asset.probeState === 'ready' &&
    typeof asset.durationMs === 'number';
  const upperBound = isReady ? asset.durationMs : PROVISIONAL_DURATION_MS;
  const allowedEnd = isReady ? upperBound + TIME_TOLERANCE_MS : upperBound;

  if (end > allowedEnd) {
    const toleranceNote = isReady
      ? `（容差 ${String(TIME_TOLERANCE_MS)}ms）`
      : '（占位时长）';
    return fail(
      'end-exceeds-duration',
      `裁剪终点 ${String(end)}ms 超过素材可用上限 ${String(upperBound)}ms${toleranceNote}`,
    );
  }

  return { ok: true, trim: { sourceStartMs: start, sourceEndMs: end } };
}

export { PROVISIONAL_DURATION_MS };
