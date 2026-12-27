/**
 * 视频片段边缘修剪的纯函数（M1.5-A1；PRD §B2.4）。
 *
 * - 左缘拖改 trim.sourceStartMs、右缘拖改 trim.sourceEndMs（ripple：后序片段
 *   偏移由派生模型天然重算，视觉投影用 {@link projectTrimmedClips} 整体替换）；
 * - 边缘手势是 UX 层：视觉允许拖到极短（渲染最小 2px，内核 1ms 红线），
 *   **提交钳源区间 ≥200ms**（MIN_BLOCK_DURATION_MS，Inspector 仍 100ms 栅格）；
 * - ready 素材上界取真实时长，其余（pending/unknown-duration/failed/无描述符）
 *   取 5000ms 占位上界（与 Inspector resolveEndUpperBoundMs 同口径）。
 * 本文件不碰内核/文档；松手时的唯一写路径仍是 core createTrimClipCommand。
 */
import {
  MIN_BLOCK_DURATION_MS,
  PROVISIONAL_DURATION_MS,
} from '@hrvs/constants';
import type { Clip, MediaRef, Project, Trim } from '@hrvs/core';

/** 提交用最小源区间（边缘手势 UX 值，内核 1ms 红线不变）。 */
export const TRIM_GESTURE_MIN_SOURCE_MS = MIN_BLOCK_DURATION_MS;
/** 视觉拖拽的最小源区间（渲染层另钳 2px 宽；仅保证整数/非空）。 */
const TRIM_PREVIEW_MIN_SOURCE_MS = 1;

function resolveUpperBoundMs(asset: MediaRef | null): number {
  if (
    asset !== null &&
    asset.probeState === 'ready' &&
    typeof asset.durationMs === 'number'
  ) {
    return asset.durationMs;
  }
  return PROVISIONAL_DURATION_MS;
}

function clamp(value: number, min: number, max: number): number {
  if (max < min) return min;
  return Math.min(Math.max(value, min), max);
}

/**
 * 边缘拖拽后的源区间。
 * @param minSourceMs 视觉预览传 1；松手提交传 {@link TRIM_GESTURE_MIN_SOURCE_MS}。
 */
export function resolveTrimEdge(
  clip: Clip,
  edge: 'start' | 'end',
  deltaMs: number,
  asset: MediaRef | null,
  minSourceMs: number = TRIM_GESTURE_MIN_SOURCE_MS,
): Trim {
  const current = clip.trim;
  if (edge === 'start') {
    const nextStart = clamp(
      Math.round(current.sourceStartMs + deltaMs),
      0,
      current.sourceEndMs - minSourceMs,
    );
    return {
      sourceStartMs: nextStart,
      sourceEndMs: current.sourceEndMs,
    };
  }
  const nextEnd = clamp(
    Math.round(current.sourceEndMs + deltaMs),
    current.sourceStartMs + minSourceMs,
    resolveUpperBoundMs(asset),
  );
  return {
    sourceStartMs: current.sourceStartMs,
    sourceEndMs: nextEnd,
  };
}

/** 预览用最小宽度钳制（可拖到 1ms，DOM 宽度另钳 2px）。 */
export function resolveTrimEdgePreview(
  clip: Clip,
  edge: 'start' | 'end',
  deltaMs: number,
  asset: MediaRef | null,
): Trim {
  return resolveTrimEdge(
    clip,
    edge,
    deltaMs,
    asset,
    TRIM_PREVIEW_MIN_SOURCE_MS,
  );
}

/** 把一个片段替换为预览 trim，返回新 clips（其余片段引用不变）。 */
export function projectTrimmedClips(
  clips: readonly Clip[],
  clipId: Clip['id'],
  trim: Trim,
): readonly Clip[] {
  return clips.map((clip) => (clip.id === clipId ? { ...clip, trim } : clip));
}

/** 带预览片段的文档（供 selectVisibleClips 视窗化与位置/宽度投影）。 */
export function projectTrimmedDoc(
  doc: Project,
  clipId: Clip['id'],
  trim: Trim,
): Project {
  return { ...doc, clips: projectTrimmedClips(doc.clips, clipId, trim) };
}
