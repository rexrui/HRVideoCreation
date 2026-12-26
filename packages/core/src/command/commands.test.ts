/* eslint-disable @typescript-eslint/no-deprecated -- M1.5 A0 兼容层：单例块命令/选择器在 A1 删除，A0 故意保留使用 */
/**
 * 十类命令 / composite / EditSession / 瞬态通道 / 会话投影单测
 * （契约 §7；ADR-0006 §2.2 第 1–18 项）。
 *
 * 每条 it 对应 SA-02 映射 §1.1 的一条 it.todo 转正（标题保留要点）。
 * 测试全部走真实命令工厂 + 真实 createEditorKernel 历史引擎，无空断言。
 */
import { describe, expect, it } from 'vitest';
import { FX_STYLES, MUSIC_TRACKS } from '@hrvs/constants';
import { createEditorKernel } from '../kernel';
import type { KernelInstance } from '../kernel';
import type { Clip, Project } from '../model/project';
import { createSequentialIdGenerator } from '../model/ids';
import type { ClipId, MediaId, ProjectId } from '../model/ids';
import { DEFAULT_CAPTION_TEXT } from '@hrvs/constants';
import {
  createAddClipsCommand,
  createDeleteClipsCommand,
  createReorderClipsCommand,
  createSplitClipCommand,
  createTrimClipCommand,
  type DeleteClipsCommand,
  type SplitClipCommand,
} from './structural';
import {
  createSetCaptionStyleCommand,
  createSetCaptionTextCommand,
  createSetMusicCommand,
  createSetProjectNameCommand,
  createSetVolumeCommand,
  normalizeProjectName,
  planCaptionStyleCommands,
} from './settings';
import { collectCommandMediaIds, composite } from './composite';
import type { DocumentCommand } from './commands';
import type { MediaRef } from '../model/media';

/** 测试用顺序 id 生成器（裸 uuid，工厂自行拼前缀）。 */
function testIds() {
  return createSequentialIdGenerator(1);
}

const PROJECT_ID = 'proj_aaaaaaaa-0000-4000-8000-000000000001' as ProjectId;
const M1 = 'media_11111111-1111-4111-8111-111111111111' as MediaId;
const M2 = 'media_22222222-2222-4222-8222-222222222222' as MediaId;

function must<T>(value: T | null | undefined): T {
  if (value === null || value === undefined) {
    throw new Error('测试夹具取到空值');
  }
  return value;
}

function clip(id: ClipId, overrides: Partial<Clip> = {}): Clip {
  return {
    id,
    kind: 'video',
    name: `${id}.mp4`,
    trim: { sourceStartMs: 0, sourceEndMs: 5000 },
    mediaId: M1,
    aiPrompt: null,
    trimState: 'untrimmed',
    trimAdjustedByProbe: false,
    clipVolume: 100,
    clipMuted: false,
    ...overrides,
  };
}

function aiClip(id: ClipId): Clip {
  return clip(id, {
    kind: 'ai-placeholder',
    mediaId: null,
    aiPrompt: 'AI 示例',
    name: 'AI 片段',
  });
}

function makeDoc(clips: readonly Clip[]): Project {
  return {
    id: PROJECT_ID,
    name: '测试工程',
    clips,
    musicBlocks: [],
    audioBlocks: [],
    captionBlocks: [],
  };
}

/** 含一个全宽配乐块的文档（setVolume/setMusic 换曲测试用）。 */
function makeDocWithMusic(
  clips: readonly Clip[],
  musicId: string = must(MUSIC_TRACKS[1]).id,
): Project {
  const doc = makeDoc(clips);
  const total = clips.reduce(
    (sum, item) => sum + (item.trim.sourceEndMs - item.trim.sourceStartMs),
    0,
  );
  return {
    ...doc,
    musicBlocks: [
      {
        id: 'blk_aaaaaaaa-0000-4000-8000-000000000001',
        kind: 'music',
        musicId: musicId as never,
        startMs: 0,
        durationMs: Math.max(total, 200),
        volume: 35,
      },
    ],
  };
}

/** 含一个全宽字幕块的文档（样式命令测试用）。 */
function makeDocWithCaption(clips: readonly Clip[], text: string): Project {
  const doc = makeDoc(clips);
  const total = clips.reduce(
    (sum, item) => sum + (item.trim.sourceEndMs - item.trim.sourceStartMs),
    0,
  );
  return {
    ...doc,
    captionBlocks: [
      {
        id: 'blk_aaaaaaaa-0000-4000-8000-000000000002',
        kind: 'caption',
        text,
        styleId: null,
        startMs: 0,
        durationMs: Math.max(total, 3000),
        posX: 0.5,
        posY: 0.78,
      },
    ],
  };
}

function readyAsset(durationMs: number): MediaRef {
  return {
    mediaId: M1,
    name: 'a.mp4',
    mime: 'video/mp4',
    size: 100,
    ext: 'mp4',
    probeState: 'ready',
    durationMs,
    width: null,
    height: null,
    createdAt: 1,
  };
}

const C1 = 'clip_aaaaaaaa-0001-4000-8000-000000000001' as ClipId;
const C2 = 'clip_aaaaaaaa-0002-4000-8000-000000000002' as ClipId;
const C3 = 'clip_aaaaaaaa-0003-4000-8000-000000000003' as ClipId;
const L1 = 'clip_bbbbbbbb-0001-4000-8000-000000000001' as ClipId;
const R1 = 'clip_bbbbbbbb-0002-4000-8000-000000000002' as ClipId;

/** 断言命令可 JSON 往返：数据字段不丢、无 File/Blob/URL/data 泄漏。 */
function expectCommandJsonRoundTrip(command: DocumentCommand): void {
  const serialized = JSON.stringify(command);
  expect(serialized).not.toContain('blob:');
  expect(serialized).not.toContain('data:');
  const parsed: unknown = JSON.parse(serialized);
  expect(typeof parsed).toBe('object');
  const record = parsed as Record<string, unknown>;
  expect(record.kind).toBe(command.kind);
  expect(record.coalesceKey).toBe(command.coalesceKey);
  if ('payload' in command) {
    expect(record.payload).toEqual(
      (command as unknown as { payload: unknown }).payload,
    );
  }
  const forbiddenKeys = new Set(['file', 'blob', 'objecturl', 'url']);
  const walk = (value: unknown): void => {
    if (Array.isArray(value)) {
      value.forEach(walk);
      return;
    }
    if (value !== null && typeof value === 'object') {
      for (const [key, child] of Object.entries(
        value as Record<string, unknown>,
      )) {
        expect(forbiddenKeys.has(key.toLowerCase())).toBe(false);
        if (typeof child === 'string') {
          expect(child.startsWith('blob:')).toBe(false);
          expect(child.startsWith('data:')).toBe(false);
        } else {
          walk(child);
        }
      }
    }
  };
  walk(parsed);
}

describe('十类命令 do/undo/redo（契约 §7.2）', () => {
  it('1 addClips：多选导入 1 条命令、保序、选中最后新片段、一次 undo 全撤', () => {
    const kernel = createEditorKernel({ doc: makeDoc([]) });
    const items = [clip(C1), aiClip(C2), clip(C3, { mediaId: M2 })];
    const created = createAddClipsCommand(items);
    expect(created.ok).toBe(true);
    if (!created.ok) return;

    kernel.dispatch(created.command);
    expect(kernel.getDocument().clips.map((c) => c.id)).toEqual([C1, C2, C3]);
    expect(kernel.getSession().selectedClipId).toBe(C3);
    expect(kernel.getHistoryDepth()).toEqual({ past: 1, future: 0 });

    kernel.undo();
    expect(kernel.getDocument().clips).toEqual([]);
    expect(kernel.getSession().selectedClipId).toBeNull();
    expect(kernel.getHistoryDepth()).toEqual({ past: 0, future: 1 });

    kernel.redo();
    expect(kernel.getDocument().clips.map((c) => c.id)).toEqual([C1, C2, C3]);
    expect(kernel.getSession().selectedClipId).toBe(C3);
  });

  it('2 deleteClips：首/中/末夹紧（后邻→前邻→null）、原位插回、选中恢复', () => {
    // 删首段 → 后邻 C2
    const k1 = createEditorKernel({
      doc: makeDoc([clip(C1), clip(C2), clip(C3)]),
      session: { selectedClipId: C1 },
    });
    const d1 = createDeleteClipsCommand(k1.getDocument(), [C1]);
    expect(d1.ok).toBe(true);
    if (d1.ok) {
      expect((d1.command as DeleteClipsCommand).selectionAfter).toBe(C2);
      k1.dispatch(d1.command);
      expect(k1.getDocument().clips.map((c) => c.id)).toEqual([C2, C3]);
      expect(k1.getSession().selectedClipId).toBe(C2);
      k1.undo();
      expect(k1.getDocument().clips.map((c) => c.id)).toEqual([C1, C2, C3]);
      expect(k1.getSession().selectedClipId).toBe(C1);
    }

    // 删中段 → 后邻 C3
    const k2 = createEditorKernel({
      doc: makeDoc([clip(C1), clip(C2), clip(C3)]),
      session: { selectedClipId: C2 },
    });
    const d2 = createDeleteClipsCommand(k2.getDocument(), [C2]);
    if (d2.ok) {
      expect((d2.command as DeleteClipsCommand).selectionAfter).toBe(C3);
      k2.dispatch(d2.command);
      expect(k2.getSession().selectedClipId).toBe(C3);
      k2.undo();
      expect(k2.getSession().selectedClipId).toBe(C2);
    }

    // 删末段 → 前邻 C2；删光 → null
    const k3 = createEditorKernel({
      doc: makeDoc([clip(C1), clip(C2), clip(C3)]),
      session: { selectedClipId: C3 },
    });
    const d3 = createDeleteClipsCommand(k3.getDocument(), [C3]);
    if (d3.ok) {
      expect((d3.command as DeleteClipsCommand).selectionAfter).toBe(C2);
      k3.dispatch(d3.command);
      expect(k3.getSession().selectedClipId).toBe(C2);
      k3.undo();
    }
    const k4 = createEditorKernel({
      doc: makeDoc([clip(C1)]),
      session: { selectedClipId: C1 },
    });
    const d4 = createDeleteClipsCommand(k4.getDocument(), [C1]);
    if (d4.ok) {
      expect((d4.command as DeleteClipsCommand).selectionAfter).toBeNull();
      k4.dispatch(d4.command);
      expect(k4.getDocument().clips).toEqual([]);
      expect(k4.getSession().selectedClipId).toBeNull();
      k4.undo();
      expect(k4.getDocument().clips.map((c) => c.id)).toEqual([C1]);
    }
  });

  it('3 trimClip：合法 apply；非法（负/空/超时长/非整数）拒绝且无历史条目', () => {
    const kernel = createEditorKernel({
      doc: makeDoc([
        clip(C1, { trim: { sourceStartMs: 0, sourceEndMs: 5000 } }),
      ]),
      session: { selectedClipId: C1 },
    });
    const ok = createTrimClipCommand(
      kernel.getDocument(),
      {
        clipId: C1,
        prev: { sourceStartMs: 0, sourceEndMs: 5000 },
        next: { sourceStartMs: 0, sourceEndMs: 4000 },
      },
      readyAsset(12000),
    );
    expect(ok.ok).toBe(true);
    if (ok.ok) {
      kernel.dispatch(ok.command);
      const updated = must(kernel.getDocument().clips[0]);
      expect(updated.trim).toEqual({ sourceStartMs: 0, sourceEndMs: 4000 });
      expect(updated.trimState).toBe('confirmed');
      expect(updated.trimAdjustedByProbe).toBe(false);
      kernel.undo();
      expect(must(kernel.getDocument().clips[0]).trim).toEqual({
        sourceStartMs: 0,
        sourceEndMs: 5000,
      });
    }

    const invalidCases = [
      { sourceStartMs: -1, sourceEndMs: 100 },
      { sourceStartMs: 0, sourceEndMs: 0 },
      { sourceStartMs: 100, sourceEndMs: 50 },
      { sourceStartMs: 0, sourceEndMs: 99_999 },
      { sourceStartMs: 0.5, sourceEndMs: 100 },
    ] as const;
    for (const next of invalidCases) {
      const result = createTrimClipCommand(
        kernel.getDocument(),
        {
          clipId: C1,
          prev: { sourceStartMs: 0, sourceEndMs: 5000 },
          next: { ...next },
        },
        readyAsset(3000),
      );
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(typeof result.reason).toBe('string');
        expect(result.reason.length).toBeGreaterThan(0);
      }
    }
    // 合法 trim 已 undo（past 0/future 1）；全部非法尝试均未入栈。
    expect(kernel.getHistoryDepth()).toEqual({ past: 0, future: 1 });
  });

  it('4 splitClip：开区间内分割；端点/越界 floor 中点（7001→3500/3501）；共享 mediaId；选中 leftId', () => {
    const doc7001 = makeDoc([
      clip(C1, {
        trim: { sourceStartMs: 0, sourceEndMs: 7001 },
        trimState: 'confirmed',
      }),
    ]);
    // 请求点越界（99999）→ 回退 floor 中点 3500，右段 3501。
    const fallback = createSplitClipCommand(doc7001, C1, 99_999, L1, R1);
    expect(fallback.ok).toBe(true);
    if (fallback.ok) {
      expect((fallback.command as SplitClipCommand).payload.resolvedAtMs).toBe(
        3500,
      );
      const kernel = createEditorKernel({ doc: doc7001 });
      kernel.dispatch(fallback.command);
      const clips = kernel.getDocument().clips;
      expect(clips).toHaveLength(2);
      expect(must(clips[0]).id).toBe(L1);
      expect(must(clips[0]).trim).toEqual({
        sourceStartMs: 0,
        sourceEndMs: 3500,
      });
      expect(must(clips[1]).id).toBe(R1);
      expect(must(clips[1]).trim).toEqual({
        sourceStartMs: 3500,
        sourceEndMs: 7001,
      });
      expect(must(clips[0]).mediaId).toBe(M1);
      expect(must(clips[1]).mediaId).toBe(M1);
      expect(kernel.getSession().selectedClipId).toBe(L1);
      kernel.undo();
      expect(kernel.getDocument().clips.map((c) => c.id)).toEqual([C1]);
      expect(must(kernel.getDocument().clips[0]).trim).toEqual({
        sourceStartMs: 0,
        sourceEndMs: 7001,
      });
    }

    // 开区间内请求点 2000 → roundToMs 语义取整 2000。
    const inside = createSplitClipCommand(doc7001, C1, 2000, L1, R1);
    if (inside.ok)
      expect((inside.command as SplitClipCommand).payload.resolvedAtMs).toBe(
        2000,
      );

    // 恰在端点（0）→ 回退中点，不产生 0 长度左段。
    const atEndpoint = createSplitClipCommand(doc7001, C1, 0, L1, R1);
    if (atEndpoint.ok)
      expect(
        (atEndpoint.command as SplitClipCommand).payload.resolvedAtMs,
      ).toBe(3500);
  });

  it('5 reorderClips：前移后移/拖拽单条命令、基于 id、no-op 不入栈、逆排列 undo', () => {
    const kernel = createEditorKernel({
      doc: makeDoc([clip(C1), clip(C2), clip(C3)]),
      session: { selectedClipId: C1 },
    });
    // 把 C1 移到末尾（拖拽单次落点 / 后移）。
    const moved = createReorderClipsCommand(kernel.getDocument(), C1, 2);
    expect(moved.ok).toBe(true);
    if (moved.ok) {
      kernel.dispatch(moved.command);
      expect(kernel.getDocument().clips.map((c) => c.id)).toEqual([C2, C3, C1]);
      expect(kernel.getSession().selectedClipId).toBe(C1);
      kernel.undo();
      expect(kernel.getDocument().clips.map((c) => c.id)).toEqual([C1, C2, C3]);
      kernel.redo();
      expect(kernel.getDocument().clips.map((c) => c.id)).toEqual([C2, C3, C1]);
    }

    // no-op：redo 后顺序为 [C2,C3,C1]，C2 当前下标 0；from===to → ok:false 不入栈。
    const noop = createReorderClipsCommand(kernel.getDocument(), C2, 0);
    expect(noop.ok).toBe(false);
    // 越界 → 拒绝。
    const oob = createReorderClipsCommand(kernel.getDocument(), C2, 99);
    expect(oob.ok).toBe(false);
    // 未知 id → 拒绝。
    const missing = 'clip_99999999-9999-4999-8999-999999999999' as ClipId;
    expect(createReorderClipsCommand(kernel.getDocument(), missing, 0).ok).toBe(
      false,
    );
    // 合法移动已 redo（past 1/future 0）；no-op/越界/未知 id 均未入栈。
    expect(kernel.getHistoryDepth()).toEqual({ past: 1, future: 0 });
  });

  it('6 setMusic（@deprecated 单例块）：选曲建块/换曲/取消删块、prev 逆数据', () => {
    const first = must(MUSIC_TRACKS[0]);
    const second = must(MUSIC_TRACKS[1]);
    const ids = testIds();
    // 选曲发生在 5000ms 片段上：建全宽块。
    const kernel = createEditorKernel({ doc: makeDoc([clip(C1)]) });

    const choose = createSetMusicCommand(kernel.getDocument(), ids, {
      next: second.id,
      prev: null,
    });
    if (choose.ok) {
      kernel.dispatch(choose.command);
      expect(kernel.getDocument().musicBlocks[0]?.musicId).toBe(second.id);
      expect(kernel.getDocument().musicBlocks[0]?.volume).toBe(35);
      kernel.undo();
      expect(kernel.getDocument().musicBlocks).toEqual([]);
      kernel.redo();
    }
    // A0 兼容：选曲前已调音量，建块时可带 volume（TC-AUD-007）。
    const volumeFirstKernel = createEditorKernel({ doc: makeDoc([clip(C1)]) });
    const withVolume = createSetMusicCommand(
      volumeFirstKernel.getDocument(),
      testIds(),
      { next: 'music-soft-ambient', prev: null, volume: 80 },
    );
    if (withVolume.ok) volumeFirstKernel.dispatch(withVolume.command);
    expect(volumeFirstKernel.getDocument().musicBlocks[0]?.volume).toBe(80);
    // 非法 volume 回退默认 35。
    const badBase = makeDoc([clip(C1)]);
    const badVolume = createSetMusicCommand(badBase, testIds(), {
      next: 'music-soft-ambient',
      prev: null,
      volume: 999,
    });
    expect(badVolume.ok).toBe(true);
    if (badVolume.ok) {
      expect(badVolume.command.apply(badBase).musicBlocks[0]?.volume).toBe(35);
    }

    // 换曲：prev=上一首 second，仅替换首个块 musicId。
    const change = createSetMusicCommand(kernel.getDocument(), ids, {
      next: first.id,
      prev: second.id,
    });
    expect(change.ok).toBe(true);
    if (change.ok) kernel.dispatch(change.command);
    expect(kernel.getDocument().musicBlocks[0]?.musicId).toBe(first.id);
    // 取消选曲 → 删首块，undo 插回 first。
    const clear = createSetMusicCommand(kernel.getDocument(), ids, {
      next: null,
      prev: first.id,
    });
    if (clear.ok) {
      kernel.dispatch(clear.command);
      expect(kernel.getDocument().musicBlocks).toEqual([]);
      kernel.undo();
      expect(kernel.getDocument().musicBlocks[0]?.musicId).toBe(first.id);
    }
  });

  it('7 setVolume（@deprecated 单例块）：50 次 input 经 coalesceKey 合并 1 条、undo 回手势起点；无块 no-op；键盘步进不合并', () => {
    // 指针拖拽：同一 gestureId 的 50 次 input（块已存在）。
    const kernel = createEditorKernel({
      doc: makeDocWithMusic([clip(C1)]),
    });
    const GESTURE = 'gesture-pointer-1';
    for (let i = 0; i < 50; i += 1) {
      const next = 35 + i; // 35..84，均在 0..100
      const cmd = createSetVolumeCommand(kernel.getDocument(), {
        next,
        prev: 35,
        gestureId: GESTURE,
      });
      if (cmd.ok) kernel.dispatch(cmd.command);
    }
    expect(kernel.getDocument().musicBlocks[0]?.volume).toBe(84);
    expect(kernel.getHistoryDepth()).toEqual({ past: 1, future: 0 });
    kernel.undo();
    expect(kernel.getDocument().musicBlocks[0]?.volume).toBe(35);
    expect(kernel.getHistoryDepth()).toEqual({ past: 0, future: 1 });

    // 键盘步进：每次独立 gestureId（离散手势），三条不合并。
    const kb = createEditorKernel({ doc: makeDocWithMusic([clip(C1)]) });
    const steps: ReadonlyArray<readonly [number, number, string]> = [
      [36, 35, 'kb-1'],
      [37, 36, 'kb-2'],
      [38, 37, 'kb-3'],
    ];
    for (const [next, prev, gid] of steps) {
      const cmd = createSetVolumeCommand(kb.getDocument(), {
        next,
        prev,
        gestureId: gid,
      });
      if (cmd.ok) kb.dispatch(cmd.command);
    }
    expect(kb.getHistoryDepth()).toEqual({ past: 3, future: 0 });
    kb.undo();
    kb.undo();
    kb.undo();
    expect(kb.getDocument().musicBlocks[0]?.volume).toBe(35);
    expect(kb.getHistoryDepth()).toEqual({ past: 0, future: 3 });

    // 非法音量拒绝；无配乐块为 no-op（不写历史）。
    expect(
      createSetVolumeCommand(kernel.getDocument(), {
        next: 101,
        prev: 35,
        gestureId: 'x',
      }).ok,
    ).toBe(false);
    expect(
      createSetVolumeCommand(kernel.getDocument(), {
        next: 1.5,
        prev: 35,
        gestureId: 'x',
      }).ok,
    ).toBe(false);
    expect(
      createSetVolumeCommand(makeDoc([]), {
        next: 40,
        prev: 35,
        gestureId: 'x',
      }).ok,
    ).toBe(false);
  });

  it('8 setCaptionText：begin→change 不入栈（预览可见）→commit 1 条；Esc cancel 不留痕', () => {
    const kernel = createEditorKernel({ doc: makeDoc([clip(C1)]) });
    const session = kernel.beginEdit('setCaptionText');
    expect(session).toEqual({
      kind: 'setCaptionText',
      prev: '',
      provisional: false,
    });

    const changed = kernel.changeEdit(session, '好生意');
    expect(changed.provisional).toBe(true);
    expect(kernel.getDocument().captionBlocks[0]?.text).toBe('好生意');
    expect(kernel.getHistoryDepth()).toEqual({ past: 0, future: 0 });
    expect(kernel.canUndo()).toBe(false); // 栈空撤销入口仍禁用

    kernel.changeEdit(changed, '好生意 · 看得见');
    kernel.commitEdit(changed);
    expect(kernel.getDocument().captionBlocks[0]?.text).toBe('好生意 · 看得见');
    expect(kernel.getHistoryDepth()).toEqual({ past: 1, future: 0 });

    kernel.undo();
    expect(kernel.getDocument().captionBlocks[0]?.text ?? '').toBe('');
    kernel.redo();
    expect(kernel.getDocument().captionBlocks[0]?.text).toBe('好生意 · 看得见');

    // Esc cancel：预建块被静默移除，无历史。
    const esc = createEditorKernel({ doc: makeDoc([clip(C1)]) });
    const s2 = esc.beginEdit('setCaptionText');
    esc.changeEdit(s2, '临时输入');
    expect(esc.getDocument().captionBlocks[0]?.text).toBe('临时输入');
    esc.cancelEdit(s2);
    expect(esc.getDocument().captionBlocks).toEqual([]);
    expect(esc.getHistoryDepth()).toEqual({ past: 0, future: 0 });
  });

  it('9 setCaptionStyle：每点 1 条；空文本点样式 → 文本+样式两条（FR-11-4）', () => {
    const style0 = must(FX_STYLES[0]);
    const style1 = must(FX_STYLES[1]);
    const ids = testIds();

    // 非空文本：仅 1 条样式命令。
    const kernel = createEditorKernel({
      doc: makeDocWithCaption([clip(C1)], '已有文案'),
    });
    const one = planCaptionStyleCommands(kernel.getDocument(), ids, style1.id);
    expect(one).toHaveLength(1);
    for (const command of one) kernel.dispatch(command);
    expect(kernel.getDocument().captionBlocks[0]?.styleId).toBe(style1.id);
    expect(kernel.getHistoryDepth().past).toBe(1);

    // 空文本：规划出 [setCaptionText(默认文案), setCaptionStyle] 两条。
    const emptyKernel = createEditorKernel({ doc: makeDoc([clip(C1)]) });
    const planned = planCaptionStyleCommands(
      emptyKernel.getDocument(),
      ids,
      style0.id,
    );
    expect(planned).toHaveLength(2);
    expect(planned[0]?.kind).toBe('setCaptionText');
    expect(planned[1]?.kind).toBe('setCaptionStyle');
    for (const command of planned) emptyKernel.dispatch(command);
    expect(emptyKernel.getDocument().captionBlocks[0]?.text).toBe(
      DEFAULT_CAPTION_TEXT,
    );
    expect(emptyKernel.getDocument().captionBlocks[0]?.styleId).toBe(style0.id);
    expect(emptyKernel.getHistoryDepth().past).toBe(2);
    emptyKernel.undo(); // 撤样式
    expect(emptyKernel.getDocument().captionBlocks[0]?.styleId).toBeNull();
    expect(emptyKernel.getDocument().captionBlocks[0]?.text).toBe(
      DEFAULT_CAPTION_TEXT,
    );
    emptyKernel.undo(); // 撤默认文案（建块命令撤销=删块）
    expect(emptyKernel.getDocument().captionBlocks).toEqual([]);

    // 编辑会话进行中点样式：隐式 commit 文本，再入样式，顺序 [文本, 样式]。
    const implicit = createEditorKernel({ doc: makeDoc([clip(C1)]) });
    const session = implicit.beginEdit('setCaptionText');
    implicit.changeEdit(session, '正在输入');
    const styleCmd = createSetCaptionStyleCommand(implicit.getDocument(), {
      next: style1.id,
      prev: null,
    });
    if (styleCmd.ok) implicit.dispatch(styleCmd.command);
    expect(implicit.getHistoryDepth().past).toBe(2);
    expect(implicit.getDocument().captionBlocks[0]?.text).toBe('正在输入');
    expect(implicit.getDocument().captionBlocks[0]?.styleId).toBe(style1.id);
  });

  it('10 setProjectName：一手势 1 条；trim 空/超 50 拒绝；隐式 commit 排序', () => {
    const kernel = createEditorKernel({ doc: makeDoc([]) });
    expect(kernel.getDocument().name).toBe('测试工程');
    const session = kernel.beginEdit('setProjectName');
    kernel.changeEdit(session, '  我的作品  ');
    expect(kernel.getDocument().name).toBe('  我的作品  '); // provisional 原样可见
    kernel.commitEdit(session);
    expect(kernel.getDocument().name).toBe('我的作品'); // commit 时 trim
    expect(kernel.getHistoryDepth().past).toBe(1);
    kernel.undo();
    expect(kernel.getDocument().name).toBe('测试工程');

    // 校验纯函数与工厂拒绝。
    expect(normalizeProjectName('   ').ok).toBe(false);
    expect(normalizeProjectName('字'.repeat(51)).ok).toBe(false);
    expect(normalizeProjectName('字'.repeat(50)).ok).toBe(true);
    expect(createSetProjectNameCommand({ next: '   ', prev: 'x' }).ok).toBe(
      false,
    );
    expect(
      createSetProjectNameCommand({ next: '字'.repeat(51), prev: 'x' }).ok,
    ).toBe(false);
    expect(createSetProjectNameCommand({ next: '同名', prev: '同名' }).ok).toBe(
      false,
    );

    // 隐式 commit 排序：改名会话中派发配乐 → [setProjectName, setMusic]。
    const implicit = createEditorKernel({ doc: makeDoc([clip(C1)]) });
    const s = implicit.beginEdit('setProjectName');
    implicit.changeEdit(s, '新名字');
    const music = must(MUSIC_TRACKS[2]);
    const musicCmd = createSetMusicCommand(implicit.getDocument(), testIds(), {
      next: music.id,
      prev: null,
    });
    if (musicCmd.ok) implicit.dispatch(musicCmd.command);
    expect(implicit.getHistoryDepth().past).toBe(2);
    expect(implicit.getDocument().name).toBe('新名字');
    expect(implicit.getDocument().musicBlocks[0]?.musicId).toBe(music.id);
    implicit.undo(); // 撤配乐
    implicit.undo(); // 撤改名
    expect(implicit.getDocument().name).toBe('测试工程');
    expect(implicit.getDocument().musicBlocks).toEqual([]);
  });

  it('11 十类命令 JSON.stringify 往返不丢字段、载荷无 File/Blob/URL（ADR-0006 §2.2-12）', () => {
    const docWithClip = makeDoc([
      clip(C1, { trim: { sourceStartMs: 0, sourceEndMs: 7001 } }),
    ]);
    const kernel = createEditorKernel({ doc: docWithClip });

    const add = createAddClipsCommand([clip(C2)]);
    const del = createDeleteClipsCommand(docWithClip, [C1]);
    const trim = createTrimClipCommand(
      docWithClip,
      {
        clipId: C1,
        prev: { sourceStartMs: 0, sourceEndMs: 7001 },
        next: { sourceStartMs: 0, sourceEndMs: 3500 },
      },
      readyAsset(12000),
    );
    const split = createSplitClipCommand(docWithClip, C1, 3500, L1, R1);
    const reorder = createReorderClipsCommand(
      makeDoc([clip(C1), clip(C2)]),
      C1,
      1,
    );
    const ids = testIds();
    const music = createSetMusicCommand(docWithClip, ids, {
      next: must(MUSIC_TRACKS[0]).id,
      prev: null,
    });
    // 音量命令需要块已在文档中：直接构造含块文档。
    const docWithMusic = makeDocWithMusic([
      clip(C1, { trim: { sourceStartMs: 0, sourceEndMs: 7001 } }),
    ]);
    const volume = createSetVolumeCommand(docWithMusic, {
      next: 40,
      prev: 35,
      gestureId: 'g',
    });
    const captionText = createSetCaptionTextCommand(docWithClip, ids, {
      next: '文案',
      prev: '',
    });
    const captionStyleDoc = makeDocWithCaption(
      [clip(C1, { trim: { sourceStartMs: 0, sourceEndMs: 7001 } })],
      '已有',
    );
    const captionStyle = createSetCaptionStyleCommand(captionStyleDoc, {
      next: must(FX_STYLES[0]).id,
      prev: null,
    });
    const name = createSetProjectNameCommand({
      next: '作品名',
      prev: '测试工程',
    });

    const commands = [
      add.ok ? add.command : null,
      del.ok ? del.command : null,
      trim.ok ? trim.command : null,
      split.ok ? split.command : null,
      reorder.ok ? reorder.command : null,
      music.ok ? music.command : null,
      volume.ok ? volume.command : null,
      captionText.ok ? captionText.command : null,
      captionStyle.ok ? captionStyle.command : null,
      name.ok ? name.command : null,
    ];
    expect(commands).toHaveLength(10);
    for (const command of commands) {
      expect(command).not.toBeNull();
      expectCommandJsonRoundTrip(command as DocumentCommand);
    }
    // 内核历史中的命令同样可序列化（无函数外的不可序列化字段）。
    kernel.dispatch(must(volume.ok ? volume.command : null));
    const entry = kernel.getHistoryDepth();
    expect(entry.past).toBe(1);
  });
});

describe('composite（契约 §7.3；ADR-0003 §2.10）', () => {
  it('12 顺序 apply、逆序 undo，历史恰增 1 条', () => {
    const ids = testIds();
    // 配乐已选（音量命令作用首块）；字幕块已存在（文本命令作用首块）。
    const withMusic = makeDocWithMusic([clip(C1)], must(MUSIC_TRACKS[1]).id);
    const initial: Project = {
      ...withMusic,
      captionBlocks: [
        {
          id: 'blk_aaaaaaaa-0000-4000-8000-000000000002',
          kind: 'caption',
          text: '',
          styleId: null,
          startMs: 0,
          durationMs: 5000,
          posX: 0.5,
          posY: 0.78,
        },
      ],
    };
    const music = createSetMusicCommand(initial, ids, {
      next: must(MUSIC_TRACKS[2]).id,
      prev: must(MUSIC_TRACKS[1]).id,
    });
    const volume = createSetVolumeCommand(initial, {
      next: 80,
      prev: 35,
      gestureId: 'g',
    });
    const text = createSetCaptionTextCommand(initial, ids, {
      next: '复合文案',
      prev: '',
    });
    const children: DocumentCommand[] = [];
    if (music.ok) children.push(music.command);
    if (volume.ok) children.push(volume.command);
    if (text.ok) children.push(text.command);
    expect(children).toHaveLength(3);

    const batch = composite(children, null);
    expect(batch.kind).toBe('composite');
    expect(batch.coalesceKey).toBeNull();

    const kernel = createEditorKernel({ doc: initial });
    kernel.dispatch(batch);
    expect(kernel.getHistoryDepth()).toEqual({ past: 1, future: 0 });
    expect(kernel.getDocument().musicBlocks[0]?.musicId).toBe(
      must(MUSIC_TRACKS[2]).id,
    );
    expect(kernel.getDocument().musicBlocks[0]?.volume).toBe(80);
    expect(kernel.getDocument().captionBlocks[0]?.text).toBe('复合文案');

    kernel.undo();
    expect(kernel.getHistoryDepth()).toEqual({ past: 0, future: 1 });
    expect(kernel.getDocument().musicBlocks[0]?.musicId).toBe(
      must(MUSIC_TRACKS[1]).id,
    );
    expect(kernel.getDocument().musicBlocks[0]?.volume).toBe(35);
    expect(kernel.getDocument().captionBlocks[0]?.text).toBe('');

    kernel.redo();
    expect(kernel.getHistoryDepth()).toEqual({ past: 1, future: 0 });
    expect(kernel.getDocument().captionBlocks[0]?.text).toBe('复合文案');
  });

  it('13 中途校验/执行失败整体不生效（无半截文档），失败 dispatch 不入栈不通知', () => {
    const ids = testIds();
    const base = makeDoc([clip(C1)]);
    const goodResult = createSetCaptionTextCommand(base, ids, {
      next: '先写入',
      prev: '',
    });
    const afterResult = createSetCaptionTextCommand(base, ids, {
      next: '不应到达',
      prev: '',
    });
    expect(goodResult.ok).toBe(true);
    expect(afterResult.ok).toBe(true);
    const exploding: DocumentCommand = {
      kind: 'setMusic',
      coalesceKey: null,
      apply(): Project {
        throw new Error('boom-mid-composite');
      },
      undo(doc: Project): Project {
        return doc;
      },
    };
    const good = goodResult.ok ? goodResult.command : exploding;
    const after = afterResult.ok ? afterResult.command : exploding;
    const batch = composite([good, exploding, after], null);
    const original = makeDoc([clip(C1)]);

    // 纯折叠：抛错且原文档引用未被修改（不可变更新无半截）。
    expect(() => batch.apply(original)).toThrow('boom-mid-composite');
    expect(original.captionBlocks).toEqual([]);

    const kernel = createEditorKernel({ doc: original });
    let notifications = 0;
    kernel.subscribeDocument(() => {
      notifications += 1;
    });
    expect(() => {
      kernel.dispatch(batch);
    }).toThrow('boom-mid-composite');
    expect(kernel.getHistoryDepth()).toEqual({ past: 0, future: 0 });
    expect(kernel.getDocument().captionBlocks).toEqual([]);
    expect(notifications).toBe(0);
  });

  it('14 一次订阅通知；coalesceKey 恒 null；子命令 assetId 递归计入 GC 根', () => {
    const add = createAddClipsCommand([
      clip(C1, { mediaId: M1 }),
      clip(C2, { mediaId: M2 }),
    ]);
    const del = createDeleteClipsCommand(makeDoc([clip(C1, { mediaId: M1 })]), [
      C1,
    ]);
    const children: DocumentCommand[] = [];
    if (add.ok) children.push(add.command);
    if (del.ok) children.push(del.command);
    expect(children).toHaveLength(2);

    // 嵌套一层 composite：构造时打平，GC 递归仍能取到全部 mediaId。
    const inner = composite([must(children[0])], null);
    const outer = composite([inner, must(children[1])], C2);
    expect(outer.children).toHaveLength(2); // 打平后 add + delete
    expect(outer.coalesceKey).toBeNull();
    expect(outer.selectionAfter).toBe(C2);

    const roots = collectCommandMediaIds(outer);
    expect(roots.has(M1)).toBe(true);
    expect(roots.has(M2)).toBe(true);
    expect(roots.size).toBe(2);

    const kernel = createEditorKernel({
      doc: makeDoc([clip(C1, { mediaId: M1 })]),
    });
    let notifications = 0;
    kernel.subscribeDocument(() => {
      notifications += 1;
    });
    kernel.dispatch(outer);
    expect(notifications).toBe(1); // 一次 dispatch 恰通知一次
    expect(kernel.getHistoryDepth().past).toBe(1);
  });
});

describe('dispatchTransient（契约 §7.5）', () => {
  it('15 descriptor-updated/revalidate-clip 两步前后 past/future 长度不变', () => {
    const kernel = createEditorKernel({
      doc: makeDoc([
        clip(C1, { trim: { sourceStartMs: 0, sourceEndMs: 5000 } }),
      ]),
    });
    // 先制造 past=1。
    const music = createSetMusicCommand(kernel.getDocument(), testIds(), {
      next: must(MUSIC_TRACKS[0]).id,
      prev: null,
    });
    if (music.ok) kernel.dispatch(music.command);
    expect(kernel.getHistoryDepth()).toEqual({ past: 1, future: 0 });

    kernel.dispatchTransient({
      type: 'descriptor-updated',
      media: {
        mediaId: M1,
        name: 'a.mp4',
        mime: 'video/mp4',
        size: 1,
        ext: 'mp4',
        probeState: 'ready',
        durationMs: 8000,
        width: null,
        height: null,
        createdAt: 1,
      },
    });
    kernel.dispatchTransient({
      type: 'revalidate-clip',
      clipId: C1,
      realDurationMs: 8000,
      generation: 1,
    });
    expect(kernel.getHistoryDepth()).toEqual({ past: 1, future: 0 });
    expect(must(kernel.getDocument().clips[0]).trim).toEqual({
      sourceStartMs: 0,
      sourceEndMs: 8000,
    });

    // undo 制造 future=1 后再走瞬态：past/future 仍不被通道改动。
    kernel.undo();
    expect(kernel.getHistoryDepth()).toEqual({ past: 0, future: 1 });
    kernel.dispatchTransient({
      type: 'revalidate-clip',
      clipId: C1,
      realDurationMs: 8000,
      generation: 2,
    });
    expect(kernel.getHistoryDepth()).toEqual({ past: 0, future: 1 });
  });

  it('16 过期 generation 的 action 丢弃（旧代际迟到结果不覆盖新状态）', () => {
    const kernel = createEditorKernel({
      doc: makeDoc([
        clip(C1, { trim: { sourceStartMs: 0, sourceEndMs: 5000 } }),
      ]),
    });
    // 新一代 gen=5 先到：同步为 8000。
    kernel.dispatchTransient({
      type: 'revalidate-clip',
      clipId: C1,
      realDurationMs: 8000,
      generation: 5,
    });
    expect(must(kernel.getDocument().clips[0]).trim.sourceEndMs).toBe(8000);

    // 旧代际 gen=3 迟到（携带 3000 的钳制）：必须整体丢弃。
    kernel.dispatchTransient({
      type: 'revalidate-clip',
      clipId: C1,
      realDurationMs: 3000,
      generation: 3,
    });
    expect(must(kernel.getDocument().clips[0]).trim.sourceEndMs).toBe(8000);
    expect(kernel.getHistoryDepth()).toEqual({ past: 0, future: 0 });
  });
});

describe('会话态与播放头投影（契约 §7.6；FR-16-4）', () => {
  it('17 undo/redo 后 playhead 超出新总时长钳到 totalMs（空工程 0），不入栈不触发播放', () => {
    // 初始 [C1=3000]，加入 C2=5000 → total 8000；播放头走到 7000；
    // undo 加入 → total 3000，播放头钳到 3000。
    const kernel = createEditorKernel({
      doc: makeDoc([
        clip(C1, { trim: { sourceStartMs: 0, sourceEndMs: 3000 } }),
      ]),
      session: { playheadMs: 2500 },
    });
    const add = createAddClipsCommand([
      clip(C2, { trim: { sourceStartMs: 0, sourceEndMs: 5000 } }),
    ]);
    if (add.ok) kernel.dispatch(add.command);
    expect(kernel.getDocument().clips).toHaveLength(2);
    kernel.setPlayhead(7000);
    expect(kernel.getSession().playheadMs).toBe(7000);
    expect(kernel.getSession().playing).toBe(false);

    kernel.undo();
    expect(kernel.getDocument().clips).toHaveLength(1);
    expect(kernel.getSession().playheadMs).toBe(3000);
    expect(kernel.getSession().playing).toBe(false); // 钳制不触发播放
    expect(kernel.getHistoryDepth()).toEqual({ past: 0, future: 1 });

    // 空工程路径：加入后再撤销到空，播放头钳 0。
    const empty = createEditorKernel({ doc: makeDoc([]) });
    const addOne = createAddClipsCommand([clip(C1)]);
    if (addOne.ok) empty.dispatch(addOne.command);
    empty.setPlayhead(4000);
    empty.undo();
    expect(empty.getDocument().clips).toEqual([]);
    expect(empty.getSession().playheadMs).toBe(0);
    expect(empty.getSession().playing).toBe(false);
  });

  it('18 zoom/ratio/activeTab 在任何历史操作中不被改动', () => {
    const kernel: KernelInstance = createEditorKernel({
      doc: makeDocWithMusic([clip(C1), clip(C2)]),
    });
    kernel.setZoom(2);
    kernel.setRatio('1:1');
    kernel.setActiveTab('music');
    kernel.setPlaying(true);

    const add = createAddClipsCommand([clip(C3)]);
    if (add.ok) kernel.dispatch(add.command);
    const volume = createSetVolumeCommand(kernel.getDocument(), {
      next: 60,
      prev: 35,
      gestureId: 'g',
    });
    if (volume.ok) kernel.dispatch(volume.command);
    kernel.undo();
    kernel.undo();
    kernel.redo();

    expect(kernel.getSession().zoom).toBe(2);
    expect(kernel.getSession().ratio).toBe('1:1');
    expect(kernel.getSession().activeTab).toBe('music');
    // playing 同样不被历史操作重置。
    expect(kernel.getSession().playing).toBe(true);
    // 只有选中态允许被历史原子改写。
    expect([C1, C2, C3, null]).toContain(kernel.getSession().selectedClipId);
  });
});
