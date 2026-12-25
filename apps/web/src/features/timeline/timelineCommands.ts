/**
 * 时间轴命令交互的纯函数助手（DEV2-02；FR-08-8）。
 *
 * 命令工厂本身全部在 @hrvs/core（createSplitClipCommand 等）；本文件只承载
 * 时间轴 UI 特有的「全局播放头毫秒 → splitClip 源域毫秒」换算与 clip id 兜底
 * 生成，保持 TimelineKernel 组件轻薄、换算可单测。
 */
import { clipDurationMs, clampPlayheadMs, offsetMs } from '@hrvs/core';
import type { ClipId, Project } from '@hrvs/core';

/**
 * 全局播放头毫秒 → splitClip 工厂要求的**素材源域**毫秒
 *（工厂用 trim.sourceStartMs/sourceEndMs 开区间校验，FR-08-8）。
 *
 * 片段在时间轴上按拼接偏移摆放：globalMs = offset + localMs，
 * 而源域 currentTime = sourceStartMs + localMs。
 *
 * 播放头不在选中片段的全局开区间 `(offset, offset+duration)` 时（等于起/终点、
 * 落在别的片段、空态）返回 NaN：core resolveSplitAtMs 对非开区间值统一回退
 * 中点（TC-TL-003），避免把别的片段时间误映射进本片段源区间。
 */
export function resolveSplitRequestedSourceMs(
  doc: Project,
  clipId: ClipId,
  rawGlobalMs: number,
): number {
  const clip = doc.clips.find((item) => item.id === clipId);
  if (clip === undefined) {
    return Number.NaN;
  }
  const globalMs = clampPlayheadMs(doc, rawGlobalMs);
  const offset = offsetMs(doc, clipId);
  if (offset === null) {
    return Number.NaN;
  }
  const duration = clipDurationMs(clip);
  if (globalMs > offset && globalMs < offset + duration) {
    return clip.trim.sourceStartMs + (globalMs - offset);
  }
  return Number.NaN;
}

let fallbackSequence = 0;

/**
 * 未注入 IdGenerator 时的兜底 clip id（合法 `clip_<uuid>` 形状）。
 * 生产组合根 DEV5-04 应注入 @hrvs/ports IdGenerator（与工程文档同一 uuid 源）；
 * 组件测试/独立 harness 用本兜底，crypto.randomUUID 不可用时退化为定形伪 uuid。
 */
export function defaultCreateTimelineClipId(): ClipId {
  fallbackSequence += 1;
  const randomUuid = globalThis.crypto?.randomUUID?.();
  const uuid =
    randomUuid ??
    `00000000-0000-4000-8000-${String(fallbackSequence).padStart(12, '0')}`;
  return `clip_${uuid}` as ClipId;
}
