/**
 * 批量槽位校验（数据契约 §10.2/§10.3；FR-15-4/15-11；TC-BAT-005/009）。
 */
import { BATCH_DURATION_MARGIN_MS } from '@hrvs/constants';
import { notImplemented } from '../not-implemented';
import type { ProbeResult } from '../model/media';
import type { ClipKind } from '../model/project';
import type { BatchTemplate } from './template';

export type SlotErrorCode =
  'empty' | 'probing' | 'probe-failed' | 'duration-insufficient';

export interface BatchSlot {
  readonly groupIndex: number;
  readonly clipIndex: number;
  readonly templateKind: ClipKind;
  /** media 包收窄为 File；core 只见抽象句柄（零 DOM）。null=未选文件。 */
  readonly file: unknown;
  /** null=未探测/读取中。 */
  readonly probe: ProbeResult | null;
}

export interface SlotValidationIssue {
  readonly groupIndex: number;
  readonly clipIndex: number;
  readonly code: SlotErrorCode;
  /** 所需源时长 = 模板片段 endMs（绝对值，D5 裁决）。 */
  readonly requiredMs: number;
  readonly actualMs: number;
}

export type BatchValidationResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly issues: readonly SlotValidationIssue[] };

/**
 * 时长是否达标（契约 §10.2，Owner 2026-12-25 D5 裁决：source-relative 绝对值口径）。
 *
 * requiredMs = **模板片段 endMs（绝对值）**，不是 endMs−startMs 裁剪长度：
 * 套版片段继承模板源区间 [startMs,endMs]（FR-15-5），替换后播放新素材的同一绝对区间，
 * 替换素材必须覆盖到模板源终点。原型 runBatch（L1134）`duration + .01 ≥ c.end` 正确。
 *
 * 通过条件：actualDurationMs + BATCH_DURATION_MARGIN_MS(10) ≥ requiredEndMs。
 * 边界（TC-BAT-005）：endMs=10000 时 9980 → 9990<10000 失败；10000 → 通过。
 * 非 0 起点反例：模板 [4000,10000] 配 9000ms 素材——长度模型（end−start=6000）会误放行，
 * 绝对模型 9000<10000 必须拒绝（否则 seek 到不存在的第 10 秒）。
 */
export function isSlotDurationSufficient(
  actualDurationMs: number,
  requiredEndMs: number,
  marginMs: number = BATCH_DURATION_MARGIN_MS,
): boolean {
  return actualDurationMs + marginMs >= requiredEndMs;
}

/**
 * 逐组逐槽位校验，任一不满足整体中止并精确报错到组/槽。
 * AI 占位模板片段（kind='ai-placeholder'）生成同口径槽位，必须真实视频替换，
 * 无「保留占位/无素材」豁免（FR-15-11；空选报 empty，TC-BAT-009）。
 * 时长所需值取模板片段 endMs 绝对值（D5），DEV1-05 实现时单测必须含非 0 起点模板。
 */
export function validateBatchSlots(
  template: BatchTemplate,
  groups: readonly (readonly BatchSlot[])[],
): BatchValidationResult {
  return notImplemented('validateBatchSlots', 'DEV1-05', template, groups);
}
