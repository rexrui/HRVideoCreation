/**
 * 文档级选择器单测（契约 §8；ADR-0006 §2.2 第 5 项；ADR-0004）。
 * DEV1-02 转正前 6 条（含 1.1-17 接线依赖的 clampPlayheadMs）；
 * 虚拟化 3 条（selectVisibleTicks/Clips/TimelineWindow）由 DEV1-03 转正。
 */
import { TICK_HARD_LIMIT } from '@hrvs/constants';
import { describe, expect, it } from 'vitest';
import {
  clampPlayheadMs,
  clipAtTime,
  offsetMs,
  selectCanDelete,
  selectMaterialPool,
  selectMoveBounds,
  selectTimelineWindow,
  selectVisibleClips,
  selectVisibleTicks,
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
    clipVolume: 100,
    clipMuted: false,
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
    clipVolume: 100,
    clipMuted: false,
  };
}

function doc(clips: readonly Clip[]): Project {
  return {
    id: PROJECT_ID,
    name: '选择器',
    clips,
    musicBlocks: [],
    audioBlocks: [],
    captionBlocks: [],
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

describe('selectVisibleTicks 刻度虚拟化（ADR-0004 §2.3）', () => {
  it('zoom 三档密度：相邻刻度差恒为 4000/2000/1000，首格从 0 全局起算', () => {
    const d = doc([]);
    const cases = [
      { zoom: 0.5, spacing: 4000 },
      { zoom: 0.7499, spacing: 4000 },
      { zoom: 1, spacing: 2000 },
      { zoom: 2, spacing: 2000 },
      { zoom: 2.0001, spacing: 1000 },
      { zoom: 4, spacing: 1000 },
    ] as const;
    for (const { zoom, spacing } of cases) {
      const ticks = selectVisibleTicks(d, zoom, 0, 10_000);
      expect(ticks.length).toBeGreaterThan(0);
      expect(ticks[0]?.startMs).toBe(0); // scroll=0 时 overscan 区间为负，负刻度不生成
      for (let i = 1; i < ticks.length; i += 1) {
        const current = ticks[i];
        const previous = ticks[i - 1];
        expect(
          current !== undefined && previous !== undefined
            ? current.startMs - previous.startMs
            : Number.NaN,
        ).toBe(spacing);
      }
    }
  });

  it('overscan=1 视口宽：生成集合恰为与 [left-width, left+2width] 相交的全局格点', () => {
    const d = doc([videoClip(C1, 0, 3000, M1)]);
    const zoom = 1; // spacing 2000
    const width = 10_000;
    const left = 20_000;
    const ticks = selectVisibleTicks(d, zoom, left, width);

    const spacing = 2000;
    const firstK = Math.max(0, Math.ceil((left - width) / spacing));
    const lastK = Math.floor((left + 2 * width) / spacing);
    const expected = Array.from(
      { length: lastK - firstK + 1 },
      (_, i) => (firstK + i) * spacing,
    );
    expect(ticks.map((t) => t.startMs)).toEqual(expected);
    // 两侧各覆盖一个完整视口的 overscan：首刻度不晚于 left、末刻度不早于 left+width。
    expect(ticks[0]?.startMs ?? Number.NaN).toBeLessThanOrEqual(left);
    expect(
      ticks[ticks.length - 1]?.startMs ?? Number.NaN,
    ).toBeGreaterThanOrEqual(left + width);
  });

  it('major 只由全局格序号决定（每 5 格），滚动窗口变化不改变同一刻度的 major', () => {
    const d = doc([]);
    const a = selectVisibleTicks(d, 1, 0, 10_000);
    const b = selectVisibleTicks(d, 1, 8_000, 10_000);
    const majorOf = new Map(a.map((t) => [t.startMs, t.major]));
    for (const t of b) {
      if (majorOf.has(t.startMs)) {
        expect(t.major).toBe(majorOf.get(t.startMs));
      }
    }
    // k=0 为 major；窗口首格 k=5（10000ms）同样为 major（5 的倍数）。
    expect(a[0]).toEqual({ startMs: 0, major: true });
    expect(a.find((t) => t.startMs === 10_000)?.major).toBe(true);
    expect(a.find((t) => t.startMs === 2_000)?.major).toBe(false);
  });

  it('任意 zoom/scroll/width（含异常超大值）总数永远 ≤ TICK_HARD_LIMIT(3000)', () => {
    const d = doc([]);
    const zooms = [0.5, 0.75, 1, 2, 4, 0.01, 99];
    const scrolls = [
      0,
      1,
      999,
      10_000,
      1_234_567,
      1e12,
      Number.MAX_SAFE_INTEGER,
    ];
    const widths = [0, 1, 10_000, 1_800_000, 1e12, Number.MAX_SAFE_INTEGER];
    let cases = 0;
    for (const zoom of zooms) {
      const spacing = zoom < 0.75 ? 4000 : zoom > 2 ? 1000 : 2000;
      for (const scroll of scrolls) {
        for (const width of widths) {
          const ticks = selectVisibleTicks(d, zoom, scroll, width);
          cases += 1;
          // 热循环内用原生断言（避免数十万次 vitest matcher 开销）。
          if (ticks.length > TICK_HARD_LIMIT) {
            throw new Error(`tick cap exceeded: ${String(ticks.length)}`);
          }
          let prev = -1;
          for (const t of ticks) {
            if (
              !Number.isFinite(t.startMs) ||
              t.startMs < 0 ||
              (prev >= 0 && t.startMs - prev !== spacing)
            ) {
              throw new Error(
                `bad tick at zoom=${String(zoom)} scroll=${String(scroll)} w=${String(width)}`,
              );
            }
            prev = t.startMs;
          }
        }
      }
    }
    expect(cases).toBe(zooms.length * scrolls.length * widths.length);
    // 非有限入参防御：NaN/Infinity 不抛错且仍受上限约束。
    expect(
      selectVisibleTicks(d, Number.NaN, Number.NaN, Number.POSITIVE_INFINITY)
        .length,
    ).toBeLessThanOrEqual(TICK_HARD_LIMIT);
  });
});

describe('selectVisibleClips 片段窗口化（ADR-0004 §2.4）', () => {
  function uniformDoc(count: number, duration = 1000): Project {
    const clips: Clip[] = Array.from({ length: count }, (_, i) =>
      videoClip(
        `clip_${String(i + 1).padStart(8, '0')}-1111-4111-8111-${String(
          i + 1,
        ).padStart(12, '0')}` as ClipId,
        0,
        duration,
        M1,
      ),
    );
    return doc(clips);
  }

  it('空工程 → []；投影含 clipId/index/offsetMs/durationMs', () => {
    expect(selectVisibleClips(doc([]), 0, 10_000)).toEqual([]);
    const d = doc([videoClip(C1, 1000, 3000, M1)]); // duration 2000
    expect(selectVisibleClips(d, 0, 10_000)).toEqual([
      { clipId: C1, index: 0, offsetMs: 0, durationMs: 2000 },
    ]);
  });

  it('100 片段：视口 [45000,55000) 相交 45..54，两侧各扩 overscan 2 → 43..56 共 14 个', () => {
    const d = uniformDoc(100);
    const visible = selectVisibleClips(d, 45_000, 10_000);
    expect(visible.map((c) => c.index)).toEqual(
      Array.from({ length: 14 }, (_, i) => 43 + i),
    );
    expect(visible[0]).toMatchObject({
      index: 43,
      offsetMs: 43_000,
      durationMs: 1000,
    });
    expect(visible[visible.length - 1]).toMatchObject({
      index: 56,
      offsetMs: 56_000,
    });
    // 视口内相交集合（不含 overscan）为 45..54：边界左闭右开。
    const inside = visible.filter(
      (c) => c.offsetMs < 55_000 && c.offsetMs + c.durationMs > 45_000,
    );
    expect(inside.map((c) => c.index)).toEqual(
      Array.from({ length: 10 }, (_, i) => 45 + i),
    );
  });

  it('边界相等按左闭右开：scroll=2000 时起点恰为 2000 的片段计入相交', () => {
    const d = doc([
      videoClip(C1, 0, 2000, M1),
      videoClip(C2, 0, 3000, M2),
      videoClip(C3, 0, 1000, M1),
    ]);
    // offsets: C1=0(dur2000) C2=2000(dur3000) C3=5000(dur1000)
    const visible = selectVisibleClips(d, 2000, 1);
    expect(visible.map((c) => c.clipId)).toContain(C2);
    expect(visible[0]?.index).toBe(0); // 左侧 overscan 2（只有 1 个）
  });

  it('视口在整片终点之后 → 回退末端 2 个；在原点之前（零宽）→ 首端 2 个', () => {
    const d = uniformDoc(100);
    const pastEnd = selectVisibleClips(d, 500_000, 10_000);
    expect(pastEnd.map((c) => c.index)).toEqual([98, 99]);
    const beforeStart = selectVisibleClips(d, 0, 0);
    expect(beforeStart.map((c) => c.index)).toEqual([0, 1]);
  });

  it('随机窗口与 O(n) 参考实现一致（二分边界正确性）', () => {
    const d = uniformDoc(37, 137); // 非均匀累计：37*137=5069
    const clips = d.clips;
    const offsets: number[] = [];
    let acc = 0;
    for (const c of clips) {
      offsets.push(acc);
      acc += c.trim.sourceEndMs - c.trim.sourceStartMs;
    }
    for (let trial = 0; trial < 200; trial += 1) {
      const left = ((trial * 7919) % 6000) - 500; // 含负/越界
      const width = 500 + ((trial * 104729) % 6000);
      const actual = selectVisibleClips(d, left, width).map((c) => c.index);
      const l = Math.max(0, left);
      const r = l + Math.max(0, width);
      const intersect: number[] = [];
      clips.forEach((c, i) => {
        const start = offsets[i] ?? 0;
        const end = start + (c.trim.sourceEndMs - c.trim.sourceStartMs);
        if (end > l && start < r) intersect.push(i);
      });
      let expected: number[];
      if (intersect.length > 0) {
        const first = intersect[0] ?? 0;
        const last = intersect[intersect.length - 1] ?? first;
        const from = Math.max(0, first - 2);
        const to = Math.min(clips.length - 1, last + 2);
        expected = Array.from({ length: to - from + 1 }, (_, k) => from + k);
      } else {
        // 本随机域无相交只可能是 l >= total（视口在整片之后）：锚到末尾，取末端 2 个。
        const anchor = clips.length;
        const from = Math.max(0, anchor - 2);
        const to = Math.min(clips.length - 1, anchor + 1);
        expected = Array.from({ length: to - from + 1 }, (_, k) => from + k);
      }
      expect(actual).toEqual(expected);
    }
  });
});

describe('selectTimelineWindow 一帧投影（ADR-0004 §2.5）', () => {
  it('四要素同源一次算出且与各子选择器一致', () => {
    const d = doc([videoClip(C1, 0, 3000, M1), videoClip(C2, 1000, 6000, M2)]);
    // total = 3000 + 5000 = 8000
    const zoom = 1.5;
    const left = 2000;
    const width = 12_000;
    const win = selectTimelineWindow(d, zoom, left, width);
    expect(win.contentWidthMs).toBe(Math.max(16_000, 8000, width));
    expect(win.pxPerMs).toBeCloseTo(0.056 * zoom, 10);
    expect(win.ticks).toEqual(selectVisibleTicks(d, zoom, left, width));
    expect(win.clips).toEqual(selectVisibleClips(d, left, width));
  });

  it('timeline-100 压力形态：100 片段 + 长轴窗口投影规模与单次窗口一致', () => {
    const clips: Clip[] = Array.from({ length: 100 }, (_, i) =>
      videoClip(
        `clip_${String(i + 1).padStart(8, '0')}-2222-4222-8222-${String(
          i + 1,
        ).padStart(12, '0')}` as ClipId,
        0,
        18_000,
        M1,
      ),
    );
    const d = doc(clips); // total 1,800,000ms = 30 分钟
    const win = selectTimelineWindow(d, 1, 800_000, 12_000);
    expect(win.contentWidthMs).toBe(1_800_000);
    expect(win.clips.length).toBeLessThanOrEqual(20); // 视口 12s≈1 个 18s 片段 + overscan 4
    expect(win.ticks.length).toBeLessThanOrEqual(TICK_HARD_LIMIT);
    // 高频 rAF 态：连续 600 次（10s@60fps）同窗口投影结果稳定、无异常。
    let last = win;
    for (let f = 0; f < 600; f += 1) {
      last = selectTimelineWindow(d, 1, 800_000, 12_000);
    }
    expect(last).toEqual(win);
  });
});
