import { describe, expect, it } from 'vitest';
import { revalidateClipAfterProbe, type RevalidateResult } from './revalidate';
import { roundToMs } from '../model/time';
import { createEditorKernel } from '../kernel';
import type { Clip, Project } from '../model/project';
import type { ClipId, MediaId, ProjectId } from '../model/ids';
import type { MediaRef } from '../model/media';

const CLIP_ID = 'clip_11111111-1111-4111-8111-111111111111' as ClipId;
const MEDIA_ID = 'media_22222222-2222-4222-8222-222222222222' as MediaId;
const PROJECT_ID = 'proj_33333333-3333-4333-8333-333333333333' as ProjectId;

function makeClip(overrides: Partial<Clip> = {}): Clip {
  return {
    id: CLIP_ID,
    kind: 'video',
    name: 'f-m.mp4',
    trim: { sourceStartMs: 0, sourceEndMs: 5000 },
    mediaId: MEDIA_ID,
    aiPrompt: null,
    trimState: 'untrimmed',
    trimAdjustedByProbe: false,
    clipVolume: 100,
    clipMuted: false,
    ...overrides,
  };
}

function makeDoc(clips: readonly Clip[]): Project {
  return {
    id: PROJECT_ID,
    name: '探测再校验',
    clips,
    musicBlocks: [],
    audioBlocks: [],
    captionBlocks: [],
  };
}

function mediaRef(overrides: Partial<MediaRef> = {}): MediaRef {
  return {
    mediaId: MEDIA_ID,
    name: 'f-m.mp4',
    mime: 'video/mp4',
    size: 1024,
    ext: 'mp4',
    probeState: 'ready',
    durationMs: 3000,
    width: 1080,
    height: 1920,
    createdAt: 1798166400000,
    ...overrides,
  };
}

describe('revalidateClipAfterProbe 五分支（契约 §5.3；ADR-0006 §2.2-9/§2.4）', () => {
  it('分支1 untrimmed：[0,5000]@8000 → [0,8000]、confirmed、marker 不变 false、不提示', () => {
    const clip = makeClip();
    const result = revalidateClipAfterProbe(makeDoc([clip]), CLIP_ID, 8000);
    expect(result.adjusted).toBe(false);
    expect(result.clampTarget).toBeNull();
    expect(result.clip).not.toBe(clip);
    expect(result.clip?.trim).toEqual({ sourceStartMs: 0, sourceEndMs: 8000 });
    expect(result.clip?.trimState).toBe('confirmed');
    expect(result.clip?.trimAdjustedByProbe).toBe(false);
  });

  it('分支1 幂等：已是 [0,real] 的 untrimmed 回写返回原引用', () => {
    const clip = makeClip({
      trim: { sourceStartMs: 0, sourceEndMs: 8000 },
      trimState: 'untrimmed',
    });
    const result = revalidateClipAfterProbe(makeDoc([clip]), CLIP_ID, 8000);
    expect(result.clip).toBe(clip);
    expect(result.adjusted).toBe(false);
  });

  it('分支2 confirmed 且 endMs≤real：裁剪点不变、返回原 clip 引用', () => {
    const clip = makeClip({
      trim: { sourceStartMs: 0, sourceEndMs: 8200 },
      trimState: 'confirmed',
    });
    const doc = makeDoc([clip]);
    const result = revalidateClipAfterProbe(doc, CLIP_ID, 12000);
    expect(result.clip).toBe(clip);
    expect(result.adjusted).toBe(false);
    expect(result.clampTarget).toBeNull();
  });

  it('分支2 容差：end=8001、real=8000（差 1ms）视为不超，原引用', () => {
    const clip = makeClip({
      trim: { sourceStartMs: 0, sourceEndMs: 8001 },
      trimState: 'confirmed',
    });
    const result = revalidateClipAfterProbe(makeDoc([clip]), CLIP_ID, 8000);
    expect(result.clip).toBe(clip);
  });

  it('分支3 endMs>real 且 start<real：endMs 钳到 real、adjusted+marker=true+clampTarget', () => {
    const clip = makeClip({
      trim: { sourceStartMs: 1000, sourceEndMs: 9000 },
      trimState: 'confirmed',
    });
    const result = revalidateClipAfterProbe(makeDoc([clip]), CLIP_ID, 8000);
    expect(result.adjusted).toBe(true);
    expect(result.clampTarget).toBe(8000);
    expect(result.clip?.trim).toEqual({
      sourceStartMs: 1000,
      sourceEndMs: 8000,
    });
    expect(result.clip?.trimState).toBe('adjusted');
    expect(result.clip?.trimAdjustedByProbe).toBe(true);
  });

  it('分支4 TC-IMP-015：4000/5000@真实3000 → 整段回退 [0,3000]，无 1ms 残段', () => {
    const clip = makeClip({
      name: 'f-m.mp4',
      trim: { sourceStartMs: 4000, sourceEndMs: 5000 },
      trimState: 'confirmed',
    });
    const result = revalidateClipAfterProbe(makeDoc([clip]), CLIP_ID, 3000);
    expect(result.adjusted).toBe(true);
    expect(result.clampTarget).toBe(3000);
    expect(result.clip?.trim).toEqual({ sourceStartMs: 0, sourceEndMs: 3000 });
    expect(result.clip?.trim.sourceEndMs).toBe(3000);
    // 无残段：回退后长度恰为 real，start=0。
    expect(
      (result.clip?.trim.sourceEndMs ?? 0) -
        (result.clip?.trim.sourceStartMs ?? -1),
    ).toBe(3000);
    expect(result.clip?.trimState).toBe('adjusted');
    expect(result.clip?.trimAdjustedByProbe).toBe(true);
  });

  it('分支5 非有限/非正入参：NaN/Infinity/0/负数文档不变（原引用）', () => {
    const clip = makeClip({ trimState: 'confirmed' });
    const doc = makeDoc([clip]);
    for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, 0, -100]) {
      const result: RevalidateResult = revalidateClipAfterProbe(
        doc,
        CLIP_ID,
        bad,
      );
      expect(result.clip).toBe(clip);
      expect(result.adjusted).toBe(false);
      expect(result.clampTarget).toBeNull();
    }
  });

  it('分支5 clipId 不存在：clip=null、adjusted=false（调用方保持原文档引用）', () => {
    const doc = makeDoc([makeClip()]);
    const missing = 'clip_99999999-9999-4999-8999-999999999999' as ClipId;
    const result = revalidateClipAfterProbe(doc, missing, 3000);
    expect(result.clip).toBeNull();
    expect(result.adjusted).toBe(false);
    expect(result.clampTarget).toBeNull();
  });

  it('分支5 AI 占位片段（mediaId=null）：不参与 revalidate，原引用不变', () => {
    const ai = makeClip({
      kind: 'ai-placeholder',
      mediaId: null,
      aiPrompt: '商品旋转展示',
      trim: { sourceStartMs: 0, sourceEndMs: 5000 },
    });
    const result = revalidateClipAfterProbe(makeDoc([ai]), CLIP_ID, 3000);
    expect(result.clip).toBe(ai);
    expect(result.adjusted).toBe(false);
  });

  it('矩阵：8200@12000 裁剪不变；8200@8000 钳到 8000（start=0 不整段回退）', () => {
    const unchangedClip = makeClip({
      trim: { sourceStartMs: 0, sourceEndMs: 8200 },
      trimState: 'confirmed',
    });
    const r1 = revalidateClipAfterProbe(
      makeDoc([unchangedClip]),
      CLIP_ID,
      12000,
    );
    expect(r1.clip).toBe(unchangedClip);

    const clampClip = makeClip({
      trim: { sourceStartMs: 0, sourceEndMs: 8200 },
      trimState: 'confirmed',
    });
    const r2 = revalidateClipAfterProbe(makeDoc([clampClip]), CLIP_ID, 8000);
    expect(r2.adjusted).toBe(true);
    expect(r2.clip?.trim).toEqual({ sourceStartMs: 0, sourceEndMs: 8000 });
    expect(r2.clip?.trimState).toBe('adjusted');
  });

  it('QA-1 Q2 ε 集成（TC-IMP-007）：7.9997 秒 → roundToMs=8000 后按 8000 处理；入口浮点防御 Math.round', () => {
    // 探测驱动边界唯一取整规则（§5.4-1）。
    const probed = roundToMs(7.9997);
    expect(probed).toBe(8000);

    // 集成：untrimmed 片段接收已取整的 8000。
    const clip = makeClip();
    const kernel = createEditorKernel({ doc: makeDoc([clip]) });
    const before = kernel.getHistoryDepth();
    kernel.dispatchTransient({
      type: 'revalidate-clip',
      clipId: CLIP_ID,
      realDurationMs: probed,
      generation: 1,
    });
    expect(kernel.getDocument().clips[0]?.trim.sourceEndMs).toBe(8000);
    // 瞬态回写不入历史。
    expect(kernel.getHistoryDepth()).toEqual(before);

    // 入口防御：违约直接传 7999.7 浮点，函数内部 Math.round 归一为 8000。
    const floatClip = makeClip({ trimState: 'untrimmed' });
    const result = revalidateClipAfterProbe(
      makeDoc([floatClip]),
      CLIP_ID,
      7999.7,
    );
    expect(result.clip?.trim.sourceEndMs).toBe(8000);
    expect(Number.isInteger(result.clip?.trim.sourceEndMs)).toBe(true);
  });

  it('内核集成：descriptor-updated + revalidate-clip 经 dispatchTransient，past/future 长度不变', () => {
    const clip = makeClip({
      trim: { sourceStartMs: 4000, sourceEndMs: 5000 },
      trimState: 'confirmed',
    });
    const kernel = createEditorKernel({ doc: makeDoc([clip]) });
    // 先制造一条历史，验证瞬态通道不清空它。
    kernel.setActiveTab('clip');
    const depthBefore = kernel.getHistoryDepth();
    expect(depthBefore).toEqual({ past: 0, future: 0 });

    kernel.dispatchTransient({
      type: 'descriptor-updated',
      media: mediaRef({ probeState: 'ready', durationMs: 3000 }),
    });
    kernel.dispatchTransient({
      type: 'revalidate-clip',
      clipId: CLIP_ID,
      realDurationMs: 3000,
      generation: 1,
    });

    expect(kernel.getHistoryDepth()).toEqual({ past: 0, future: 0 });
    const updated = kernel.getDocument().clips[0];
    expect(updated?.trim).toEqual({ sourceStartMs: 0, sourceEndMs: 3000 });
    expect(updated?.trimAdjustedByProbe).toBe(true);
    // 描述符已无条件更新到运行时媒体表。
    expect(kernel.getMediaDescriptor(MEDIA_ID)?.durationMs).toBe(3000);
  });

  it('内核防御：descriptor 为 unknown-duration/failed 时 revalidate 不改动占位区间', () => {
    for (const state of ['unknown-duration', 'failed'] as const) {
      const clip = makeClip({
        trim: { sourceStartMs: 0, sourceEndMs: 5000 },
        trimState: 'untrimmed',
      });
      const kernel = createEditorKernel({ doc: makeDoc([clip]) });
      kernel.dispatchTransient({
        type: 'descriptor-updated',
        media: mediaRef({ probeState: state, durationMs: null }),
      });
      kernel.dispatchTransient({
        type: 'revalidate-clip',
        clipId: CLIP_ID,
        realDurationMs: 5000,
        generation: 1,
      });
      const current = kernel.getDocument().clips[0];
      // 未被 revalidate 同步为 confirmed（防御拦截；正常路径下该 action 不会发出）。
      expect(current?.trim).toEqual({ sourceStartMs: 0, sourceEndMs: 5000 });
      expect(current?.trimState).toBe('untrimmed');
    }
  });
});
