/**
 * Inspector 裁剪表单的纯函数边界（FR-07-2/3；Q1-03 v0.9 INSP-07～10）。
 *
 * 职责切分：
 * - UI 在秒域编辑，NumberInput step=0.1（100ms 栅格仅存在于 UI 边界）；
 * - 提交时把秒值换算/吸附为整数毫秒，合法性由 core 工厂
 *   `createTrimClipCommand` + `validateTrim` 在毫秒域裁决；
 * - 本模块不持有 React、不写文档态、不直接操作 video。
 */
import { snapToTrimGrid } from '@hrvs/core';
import type { MediaRef } from '@hrvs/core';

/** UI 步长（秒）：FR-07-2 / Q1-03 INSP-07（0.1s = 100ms）。 */
export const TRIM_STEP_SECONDS = 0.1;

/**
 * 非 ready 资产（pending / unknown-duration / failed）与 AI 占位片段的
 * 终点占位上限（毫秒，契约 §1.2 不变量 2、FR-03-4 c、Q1-03 INSP-08）。
 *
 * 与 `@hrvs/constants` 的 `PROVISIONAL_DURATION_MS` 同值（5000）；apps/web
 * 未在 package.json 直接声明 @hrvs/constants 依赖（经 @hrvs/core 传递），
 * 故在 UI 边界镜像该字面量；常量调整时须与 core 校验/契约同步（G1 核对项）。
 */
export const PROVISIONAL_END_BOUND_MS = 5_000;

/** 内核整数毫秒 → NumberInput 展示秒值（不做舍入，保留 7001ms 种子等任意整数）。 */
export function msToInputSeconds(ms: number): number {
  return ms / 1000;
}

/**
 * NumberInput 秒值 → 提交毫秒：先 `Math.round` 消除 0.1 浮点误差
 * （如 1.2*1000=1200.0000000000002），再吸附到 100ms 栅格
 * （core `snapToTrimGrid`，契约 §0.1-1 / FR-07-2）。
 */
export function inputSecondsToGridMs(seconds: number): number {
  if (!Number.isFinite(seconds)) return 0;
  return snapToTrimGrid(Math.round(seconds * 1000));
}

/**
 * 终点输入的 max 上界（毫秒，Q1-03 INSP-08）：
 * - ready 资产取真实 `durationMs`（UI max 不加 +1ms 容差；+1ms 唯一容差
 *   仅保留在 core `validateTrim` 裁决中）；
 * - pending / unknown-duration / failed / 无描述符（AI 片段，或描述符尚未经
 *   `dispatchTransient('descriptor-updated')` 注册）一律 5000ms 占位上限。
 */
export function resolveEndUpperBoundMs(asset: MediaRef | null): number {
  if (
    asset !== null &&
    asset.probeState === 'ready' &&
    typeof asset.durationMs === 'number'
  ) {
    return asset.durationMs;
  }
  return PROVISIONAL_END_BOUND_MS;
}

export type TrimFieldErrorField = 'start' | 'end' | 'form';

export interface TrimFieldError {
  readonly field: TrimFieldErrorField;
  readonly message: string;
}

/**
 * `createTrimClipCommand` 失败 reason → INSP-10 字段级错误
 * （`studio-trim-field-error[data-field]`）。
 * reason 集合由 core `validation/trim.ts` 与 `command/structural.ts` 冻结：
 * negative-start / empty-range / end-exceeds-duration / non-integer /
 * trimClip-clip-not-found:<id>。
 */
export function mapTrimRejection(reason: string): TrimFieldError {
  switch (reason) {
    case 'negative-start':
      return { field: 'start', message: '起点不能为负数。' };
    case 'end-exceeds-duration':
      return { field: 'end', message: '终点不能超过素材时长。' };
    case 'empty-range':
      return { field: 'form', message: '裁剪区间无效：起点需小于终点。' };
    case 'non-integer':
      return { field: 'form', message: '裁剪时间必须为整数毫秒。' };
    default:
      // trimClip-clip-not-found 等防御性失败：表单级错误，不暴露内部 id 给用户。
      return { field: 'form', message: '请输入有效裁剪范围。' };
  }
}
