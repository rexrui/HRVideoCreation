/**
 * 探测后裁剪再校验纯函数（数据契约 §5.3；PRD v1.3 FR-03-4；TC-IMP-015）。
 * 纯函数、零 DOM、不入 undo 栈；由内核在瞬态通道内调用。
 */
import { notImplemented } from '../not-implemented';
import type { ClipId } from '../model/ids';
import type { Clip, Project } from '../model/project';

export interface RevalidateResult {
  /** 新区间/状态的片段；无变化时返回原引用。 */
  readonly clip: Clip;
  /** 是否发生钳制/整段回退（驱动同一 Toast）。 */
  readonly adjusted: boolean;
  /** 钳制/回退后的 endMs（诊断用）；未调整为 null。 */
  readonly clampTarget: number | null;
}

/**
 * 五分支语义（契约 §5.3 表；取整边界见 §5.4 / QA-1 Q2）：
 * 1 untrimmed        → endMs=realDurationMs，confirmed，不提示；
 * 2 confirmed 且 endMs ≤ real（1ms 容差）→ 不变；
 * 3 endMs > real 且钳制后 startMs < real → endMs=real，adjusted+marker+Toast；
 * 4 钳制后 startMs ≥ endMs（4000/5000@3000）→ 整段回退 [0,real]，无 1ms 残段；
 * 5 非有限正整数/片段不存在/AI 占位 → 文档不变。
 *
 * @param realDurationMs 探测边界已 Math.round(seconds*1000) 的整数毫秒（§5.4-3）；
 *   DEV1-02 实现入口对非整数入参再做一次 Math.round 防御归一，所有比较只用 1ms 容差。
 *   ε 素材：浏览器报 7999.7 秒→取整 8000，本函数只接收 8000（TC-IMP-007 期望）。
 */
export function revalidateClipAfterProbe(
  doc: Project,
  clipId: ClipId,
  realDurationMs: number,
): RevalidateResult {
  return notImplemented(
    'revalidateClipAfterProbe',
    'DEV1-02',
    doc,
    clipId,
    realDurationMs,
  );
}
