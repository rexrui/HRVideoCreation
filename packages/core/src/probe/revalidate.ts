/**
 * 探测后裁剪再校验纯函数（数据契约 §5.3；PRD v1.3 FR-03-4；TC-IMP-007/014/015）。
 * 纯函数、零 DOM、不读媒体层（调用方只传整数时长）；由内核在瞬态通道内调用并以
 * 不可变方式写回文档；不入 undo 栈、不产生历史条目。
 *
 * 取整边界（§5.4 / QA-1 Q2）：探测驱动边界已 Math.round(seconds*1000)；
 * 本函数入口对违约的浮点入参再做一次 Math.round 防御归一；非有限/≤0 不处理。
 */
import { TIME_TOLERANCE_MS } from '@hrvs/constants';
import type { ClipId } from '../model/ids';
import type { Clip, Project } from '../model/project';

export interface RevalidateResult {
  /**
   * 新区间/状态的片段；无变化时返回原引用。
   * clipId 不存在（§5.3 防御性 no-op）时为 null，调用方保持原文档引用。
   */
  readonly clip: Clip | null;
  /** 是否发生钳制/整段回退（驱动同一 Toast）。 */
  readonly adjusted: boolean;
  /** 钳制/回退后的 endMs（诊断用）；未调整为 null。 */
  readonly clampTarget: number | null;
}

function unchanged(clip: Clip): RevalidateResult {
  return { clip, adjusted: false, clampTarget: null };
}

function adjustedResult(clip: Clip, endMs: number): RevalidateResult {
  return { clip, adjusted: true, clampTarget: endMs };
}

/**
 * 五分支语义（契约 §5.3 表；取整 §5.4）：
 * 1 untrimmed        → endMs=real（start=0），confirmed，不提示；
 * 2 已确认且 end≤real（1ms 容差）→ 原引用不变；
 * 3 end>real 且钳制后 start<real → end=real，adjusted+marker+Toast；
 * 4 钳制后 start≥end（4000/5000@3000）→ 整段回退 [0,real]，无 1ms 残段；
 * 5 非有限正整数/片段不存在/AI 占位 → 文档不变。
 *
 * unknown-duration/failed 资产按契约不触发本调用（§5.3 行5）；内核瞬态
 * 通道另按 MediaRef.probeState 做防御性拦截。
 */
export function revalidateClipAfterProbe(
  doc: Project,
  clipId: ClipId,
  realDurationMs: number,
): RevalidateResult {
  // §5.4-3 入口防御：浮点入参归一为整数毫秒。
  const real = Math.round(realDurationMs);
  if (!Number.isFinite(real) || real <= 0) {
    const existing = doc.clips.find((clip) => clip.id === clipId) ?? null;
    return existing === null
      ? { clip: null, adjusted: false, clampTarget: null }
      : unchanged(existing);
  }

  const clip = doc.clips.find((item) => item.id === clipId);
  // 分支 5：片段不存在 / AI 占位（无 mediaId，不参与 revalidate）。
  if (
    clip === undefined ||
    clip.kind === 'ai-placeholder' ||
    clip.mediaId === null
  ) {
    return clip === undefined
      ? { clip: null, adjusted: false, clampTarget: null }
      : unchanged(clip);
  }

  const start = clip.trim.sourceStartMs;
  const end = clip.trim.sourceEndMs;

  // 分支 1：用户从未裁剪，探测 ready 同步占位区间 [0,5000] → [0,real]。
  if (clip.trimState === 'untrimmed') {
    if (start === 0 && end === real && !clip.trimAdjustedByProbe) {
      // 幂等：已是目标态（重复 ready 回写），返回原引用、不产生新对象。
      return unchanged(clip);
    }
    return {
      clip: {
        ...clip,
        trim: { sourceStartMs: 0, sourceEndMs: real },
        trimState: 'confirmed',
        trimAdjustedByProbe: false,
      },
      adjusted: false,
      clampTarget: null,
    };
  }

  // 分支 2：confirmed/adjusted 且终点未超真实时长（1ms 容差，裁决 1）→ 不变。
  // compareMs(end,real)!==1 等价 end ≤ real+TIME_TOLERANCE_MS；唯一容差常量口径
  //（N1 fixup：原字面量 +1 改为引用 TIME_TOLERANCE_MS，行为不变，甲SA G1 轻量复核）。
  if (end <= real + TIME_TOLERANCE_MS) {
    return unchanged(clip);
  }

  // end > real（超出容差）：分支 3 局部钳制；分支 4 整段回退。
  if (start < real) {
    const next: Clip = {
      ...clip,
      trim: { sourceStartMs: start, sourceEndMs: real },
      trimState: 'adjusted',
      trimAdjustedByProbe: true,
    };
    return adjustedResult(next, real);
  }

  // start >= real：钳制会产生空/倒置区间（如 [4000,5000]@3000），
  // 整段回退到 [0,real]，不残留 1ms 片段（TC-IMP-015）。
  const fallback: Clip = {
    ...clip,
    trim: { sourceStartMs: 0, sourceEndMs: real },
    trimState: 'adjusted',
    trimAdjustedByProbe: true,
  };
  return adjustedResult(fallback, real);
}
