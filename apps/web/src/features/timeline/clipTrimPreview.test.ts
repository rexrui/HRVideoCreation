/**
 * M1.5-A1 视频片段边缘修剪纯函数测试（PRD §B2.4）：
 * 左缘改 sourceStart、右缘改 sourceEnd；提交 ≥200ms；ready 上界/占位 5000。
 */
import { describe, expect, it } from 'vitest';
import type { Clip, MediaRef } from '@hrvs/core';

import {
  projectTrimmedClips,
  resolveTrimEdge,
  resolveTrimEdgePreview,
  TRIM_GESTURE_MIN_SOURCE_MS,
} from './clipTrimPreview';

const clip: Clip = {
  id: 'clip-1' as Clip['id'],
  kind: 'video',
  name: 'a.mp4',
  trim: { sourceStartMs: 1000, sourceEndMs: 5000 },
  mediaId: 'media-1' as Clip['mediaId'],
  aiPrompt: null,
  trimState: 'confirmed',
  trimAdjustedByProbe: false,
  clipVolume: 100,
  clipMuted: false,
};

const readyAsset: MediaRef = {
  mediaId: 'media-1' as MediaRef['mediaId'],
  name: 'a.mp4',
  mime: 'video/mp4',
  size: 1,
  ext: 'mp4',
  probeState: 'ready',
  durationMs: 8000,
  width: null,
  height: null,
  createdAt: 0,
};

describe('resolveTrimEdge（提交口径，≥200ms）', () => {
  it('左缘：平移并钳 [0, end−200]；右缘：钳 [start+200, 素材上界]', () => {
    expect(resolveTrimEdge(clip, 'start', 500, readyAsset)).toEqual({
      sourceStartMs: 1500,
      sourceEndMs: 5000,
    });
    expect(resolveTrimEdge(clip, 'start', 9000, readyAsset)).toEqual({
      sourceStartMs: 4800,
      sourceEndMs: 5000,
    });
    expect(resolveTrimEdge(clip, 'start', -5000, readyAsset)).toEqual({
      sourceStartMs: 0,
      sourceEndMs: 5000,
    });
    expect(resolveTrimEdge(clip, 'end', 4000, readyAsset)).toEqual({
      sourceStartMs: 1000,
      sourceEndMs: 8000,
    });
    expect(resolveTrimEdge(clip, 'end', -9000, readyAsset)).toEqual({
      sourceStartMs: 1000,
      sourceEndMs: 1200,
    });
  });

  it('非 ready 资产上界取 5000ms 占位', () => {
    const pending: MediaRef = {
      ...readyAsset,
      probeState: 'pending',
      durationMs: null,
    };
    expect(resolveTrimEdge(clip, 'end', 9000, pending)).toEqual({
      sourceStartMs: 1000,
      sourceEndMs: 5000,
    });
    expect(resolveTrimEdge(clip, 'end', 9000, null)).toEqual({
      sourceStartMs: 1000,
      sourceEndMs: 5000,
    });
  });

  it('preview 允许拖到 1ms（视觉），提交口径最小 200ms', () => {
    expect(TRIM_GESTURE_MIN_SOURCE_MS).toBe(200);
    expect(resolveTrimEdgePreview(clip, 'end', -9000, readyAsset)).toEqual({
      sourceStartMs: 1000,
      sourceEndMs: 1001,
    });
  });
});

describe('projectTrimmedClips（ripple 投影）', () => {
  it('仅替换目标片段 trim，其余引用不变，派生偏移由选择器重算', () => {
    const c2: Clip = { ...clip, id: 'clip-2' as Clip['id'] };
    const projected = projectTrimmedClips([clip, c2], clip.id, {
      sourceStartMs: 0,
      sourceEndMs: 3000,
    });
    expect(projected[0]?.trim).toEqual({
      sourceStartMs: 0,
      sourceEndMs: 3000,
    });
    expect(projected[1]).toBe(c2);
  });
});
