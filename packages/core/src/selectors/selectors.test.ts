/**
 * 文档级选择器单测骨架（契约 §8；ADR-0006 §2.2 第 5 项；ADR-0004）。
 */
import { describe, it } from 'vitest';

describe('时间投影（DEV1-02/03）', () => {
  it.todo('totalMs = Σ(endMs−startMs)；空工程 0；含 AI 片段 5000');
  it.todo('offsetMs：逐片段累加；不存在 clipId → null');
  it.todo('clipAtTime：左闭右开归属；空工程/越界 → null；边界相等确定');
  it.todo(
    'selectMaterialPool：mediaId 去重、首次出现序、usedByClipIds、AI 片段不入池',
  );
  it.todo('selectCanDelete/selectMoveBounds：空工程与首末片段禁用态');
  it.todo('clampPlayheadMs：超出钳 totalMs、空工程 0');
});

describe('虚拟化（ADR-0004 §2.3/2.4）', () => {
  it.todo(
    'selectVisibleTicks：仅视窗+overscan(1 视口)；zoom 三档；任意滚动总数 ≤3000',
  );
  it.todo('selectVisibleClips：相交片段 + 两侧 overscan 2 个；二分查找');
  it.todo(
    'selectTimelineWindow：contentWidthMs/pxPerMs/ticks/clips 一次投影一致',
  );
});
