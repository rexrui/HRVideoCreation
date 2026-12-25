/**
 * 文档级选择器单测（契约 §8；ADR-0006 §2.2 第 5 项；ADR-0004）。
 * DEV1-02 转正前 6 条（含 1.1-17 接线依赖的 clampPlayheadMs）；
 * 虚拟化 3 条（selectVisibleTicks/Clips/TimelineWindow）归 DEV1-03，保持 todo。
 */
import { describe, expect, it } from 'vitest';
import {
  clampPlayheadMs,
  clipAtTime,
  offsetMs,
  selectCanDelete,
  selectMaterialPool,
  selectMoveBounds,
  totalMs,
} from './index';
import type { Clip, Project } from '../model/project';
import type { ClipId, MediaId, ProjectId } from '../model/ids';

const PROJECT_ID = 'proj_aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa' as ProjectId;
const C1 = 'clip_11111111-1111-4111-8111-111111111111' as ClipId;
const C2 = 'clip_22222222-2222-4222-8222-222222222222' as ClipId;
const C3 = 'clip_33333333-3333-4333-8333-333333333333' as ClipId;
const M1 = 'media_44444444-4444-4444-8444-444444444444' as MediaId;
const M2 = 'media_55555555-5555-4555-8555-555555555555' as MediaId;

function videoClip(
  id: ClipId,
  start: number,
  end: number,
  mediaId: MediaId,
): Clip {
  return {
    id,
    kind: 'video',
    name: `${id}.mp4`,
    trim: { sourceStartMs: start, sourceEndMs: end },
    mediaId,
    aiPrompt: null,
    trimState: 'confirmed',
    trimAdjustedByProbe: false,
  };
}

function aiClip(id: ClipId, end = 5000): Clip {
  return {
    id,
    kind: 'ai-placeholder',
    name: 'AI 片段',
    trim: { sourceStartMs: 0, sourceEndMs: end },
    mediaId: null,
    aiPrompt: '展示',
    trimState: 'untrimmed',
    trimAdjustedByProbe: false,
  };
}

function doc(clips: readonly Clip[]): Project {
  return {
    id: PROJECT_ID,
    name: '选择器',
    clips,
    music: { musicId: null, volume: 35 },
    caption: { text: '', styleId: null },
  };
}

describe('时间投影（DEV1-02）', () => {
  it('totalMs = Σ(end−start)；空工程 0；含 AI 片段 5000 同样计入', () => {
    expect(totalMs(doc([]))).toBe(0);
    // 非 0 起点裁剪片段按轨道时长（end−start）计，不是源绝对 end。
    const d = doc([
      videoClip(C1, 1000, 3000, M1), // 2000
      videoClip(C2, 0, 7001, M2), // 7001
      aiClip(C3), // 5000
    ]);
    expect(totalMs(d)).toBe(2000 + 7001 + 5000);
  });

  it('offsetMs：逐片段累加轨道时长；不存在 clipId → null', () => {
    const d = doc([
      videoClip(C1, 1000, 3000, M1), // dur 2000 → offset 0
      videoClip(C2, 0, 7001, M2), // dur 7001 → offset 2000
      aiClip(C3), // dur 5000 → offset 9001
    ]);
    expect(offsetMs(d, C1)).toBe(0);
    expect(offsetMs(d, C2)).toBe(2000);
    expect(offsetMs(d, C3)).toBe(9001);
    const missing = 'clip_99999999-9999-4999-8999-999999999999' as ClipId;
    expect(offsetMs(d, missing)).toBeNull();
    expect(offsetMs(doc([]), C1)).toBeNull();
  });

  it('clipAtTime：左闭右开归属；空工程/越界/负时间 → null；边界相等确定', () => {
    const d = doc([videoClip(C1, 0, 2000, M1), videoClip(C2, 0, 3000, M2)]);
    // [0,2000) → C1
    expect(clipAtTime(d, 0)).toBe(C1);
    expect(clipAtTime(d, 1999)).toBe(C1);
    // 边界 2000 归属右侧 C2（左闭右开）
    expect(clipAtTime(d, 2000)).toBe(C2);
    expect(clipAtTime(d, 4999)).toBe(C2);
    // 恰在总时长终点 5000 → 不属于任何片段
    expect(clipAtTime(d, 5000)).toBeNull();
    expect(clipAtTime(d, 99999)).toBeNull();
    expect(clipAtTime(d, -1)).toBeNull();
    expect(clipAtTime(doc([]), 0)).toBeNull();
  });

  it('selectMaterialPool：mediaId 去重、首次出现序、usedByClipIds、AI 不入池', () => {
    const d = doc([
      videoClip(C1, 0, 1000, M1),
      aiClip(C2),
      videoClip(C3, 0, 1000, M1), // 同 M1 第二次使用
      videoClip('clip_44444444-4444-4444-8444-444444444444', 0, 1000, M2),
    ]);
    const pool = selectMaterialPool(d);
    expect(pool.map((item) => item.mediaId)).toEqual([M1, M2]);
    expect(pool[0]?.usedByClipIds).toEqual([C1, C3]);
    expect(pool[1]?.usedByClipIds).toEqual([
      'clip_44444444-4444-4444-8444-444444444444',
    ]);
    // AI 片段 id 不出现在任何 usedByClipIds。
    const allUsed = pool.flatMap((item) => [...item.usedByClipIds]);
    expect(allUsed).not.toContain(C2);
    expect(selectMaterialPool(doc([]))).toEqual([]);
  });

  it('selectCanDelete/selectMoveBounds：空工程与首末片段禁用态', () => {
    expect(selectCanDelete(doc([]), null)).toBe(false);
    expect(selectCanDelete(doc([]), C1)).toBe(false);

    const three = doc([
      videoClip(C1, 0, 1000, M1),
      videoClip(C2, 0, 1000, M2),
      aiClip(C3),
    ]);
    expect(selectCanDelete(three, C1)).toBe(true);
    expect(selectCanDelete(three, null)).toBe(false);
    const missing = 'clip_99999999-9999-4999-8999-999999999999' as ClipId;
    expect(selectCanDelete(three, missing)).toBe(false);

    expect(selectMoveBounds(doc([]), null)).toEqual({
      canMoveLeft: false,
      canMoveRight: false,
    });
    expect(selectMoveBounds(three, null)).toEqual({
      canMoveLeft: false,
      canMoveRight: false,
    });
    expect(selectMoveBounds(three, C1)).toEqual({
      canMoveLeft: false,
      canMoveRight: true,
    });
    expect(selectMoveBounds(three, C2)).toEqual({
      canMoveLeft: true,
      canMoveRight: true,
    });
    expect(selectMoveBounds(three, C3)).toEqual({
      canMoveLeft: true,
      canMoveRight: false,
    });
    expect(selectMoveBounds(three, missing)).toEqual({
      canMoveLeft: false,
      canMoveRight: false,
    });
  });

  it('clampPlayheadMs：超长钳 totalMs、负值/NaN 归 0、空工程 0（FR-16-4）', () => {
    const d = doc([videoClip(C1, 0, 2000, M1), aiClip(C2, 3000)]);
    expect(totalMs(d)).toBe(5000);
    expect(clampPlayheadMs(d, 99999)).toBe(5000);
    expect(clampPlayheadMs(d, 5000)).toBe(5000);
    expect(clampPlayheadMs(d, 2500)).toBe(2500);
    expect(clampPlayheadMs(d, -10)).toBe(0);
    expect(clampPlayheadMs(d, Number.NaN)).toBe(0);
    expect(clampPlayheadMs(doc([]), 1234)).toBe(0);
  });
});

describe('虚拟化（ADR-0004 §2.3/2.4）——DEV1-03，保持 todo', () => {
  it.todo(
    'selectVisibleTicks：仅视窗+overscan(1 视口)；zoom 三档；任意滚动总数 ≤3000',
  );
  it.todo('selectVisibleClips：相交片段 + 两侧 overscan 2 个；二分查找');
  it.todo(
    'selectTimelineWindow：contentWidthMs/pxPerMs/ticks/clips 一次投影一致',
  );
});
