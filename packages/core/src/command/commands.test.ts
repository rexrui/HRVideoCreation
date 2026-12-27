/**
 * 命令 / composite / EditSession / 瞬态通道 / 会话投影单测
 * （契约 §7；ADR-0006 §2.2 第 1–18 项）。
 *
 * M1.5-A1：M1 兼容四命令（setMusic/setVolume/setCaptionText/setCaptionStyle）
 * 已删除，原 6/7/9 用例由 blocks.test.ts 块命令家族与 app CaptionPanel 测试承载。
 * 测试全部走真实命令工厂 + 真实 createEditorKernel 历史引擎，无空断言。
 */
import { describe, expect, it } from 'vitest';
import { DEFAULT_CAPTION_TEXT, FX_STYLES, MUSIC_TRACKS } from '@hrvs/constants';
import { createEditorKernel } from '../kernel';
import type { KernelInstance } from '../kernel';
import type { Clip, Project } from '../model/project';
import type { BlockId, ClipId, MediaId, ProjectId } from '../model/ids';
import {
  createAddClipsCommand,
  createDeleteClipsCommand,
  createReorderClipsCommand,
  createSplitClipCommand,
  createTrimClipCommand,
  type DeleteClipsCommand,
  type SplitClipCommand,
} from './structural';
import { createSetProjectNameCommand, normalizeProjectName } from './settings';
import {
  createAddMusicBlockCommand,
  createSetBlockVolumeCommand,
  createSetCaptionBlockStyleCommand,
  createSetCaptionBlockTextCommand,
  createSetMusicBlockTrackCommand,
} from './blocks';
import { collectCommandMediaIds, composite } from './composite';
import type { DocumentCommand } from './commands';
import type { MediaRef } from '../model/media';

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

const FX_STYLE_IDS = FX_STYLES.map((style) => style.id);
const MUSIC_BLOCK_ID = 'blk_aaaaaaaa-0000-4000-8000-000000000001' as BlockId;
const CAPTION_BLOCK_ID = 'blk_aaaaaaaa-0000-4000-8000-000000000002' as BlockId;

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

  it('8 setCaptionBlockText EditSession：begin→change 不入栈（预览可见）→commit 1 条；Esc cancel 回退文本不留栈', () => {
    // 块已由显式 addCaptionBlock 添加（空文本占位）；会话按 blockId 精准作用。
    const kernel = createEditorKernel({
      doc: makeDocWithCaption([clip(C1)], ''),
    });
    const blockId = must(kernel.getDocument().captionBlocks[0]).id;
    const session = kernel.beginEdit('setCaptionBlockText', { blockId });
    expect(session).toEqual({
      kind: 'setCaptionBlockText',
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

    // Esc cancel：文本回到会话起点（块保留，空文本占位仍在），无历史。
    const esc = createEditorKernel({
      doc: makeDocWithCaption([clip(C1)], ''),
    });
    const escBlockId = must(esc.getDocument().captionBlocks[0]).id;
    const s2 = esc.beginEdit('setCaptionBlockText', { blockId: escBlockId });
    esc.changeEdit(s2, '临时输入');
    expect(esc.getDocument().captionBlocks[0]?.text).toBe('临时输入');
    esc.cancelEdit(s2);
    expect(esc.getDocument().captionBlocks[0]?.text).toBe('');
    expect(esc.getHistoryDepth()).toEqual({ past: 0, future: 0 });
  });

  it('9 空文本块点样式：app 侧按序派发文本(默认文案)+样式两条，各自独立可撤销（FR-11-4）', () => {
    const style0 = must(FX_STYLE_IDS[0]);
    const style1 = must(FX_STYLE_IDS[1]);

    const kernel = createEditorKernel({
      doc: makeDocWithCaption([clip(C1)], '已有文案'),
    });
    const blockId = must(kernel.getDocument().captionBlocks[0]).id;
    // 非空文本：仅 1 条样式命令。
    const one = createSetCaptionBlockStyleCommand(kernel.getDocument(), {
      blockId,
      next: style1,
      prev: null,
    });
    expect(one.ok).toBe(true);
    if (one.ok) kernel.dispatch(one.command);
    expect(kernel.getDocument().captionBlocks[0]?.styleId).toBe(style1);
    expect(kernel.getHistoryDepth().past).toBe(1);

    // 空文本（显式占位块已存在）：app 先写默认文案、再写样式，两条独立历史。
    const emptyKernel = createEditorKernel({
      doc: makeDocWithCaption([clip(C1)], ''),
    });
    const emptyBlockId = must(emptyKernel.getDocument().captionBlocks[0]).id;
    const textCmd = createSetCaptionBlockTextCommand(
      emptyKernel.getDocument(),
      {
        blockId: emptyBlockId,
        prev: '',
        next: DEFAULT_CAPTION_TEXT,
      },
    );
    const styleDoc = textCmd.ok
      ? textCmd.command.apply(emptyKernel.getDocument())
      : emptyKernel.getDocument();
    const styleCmd = createSetCaptionBlockStyleCommand(styleDoc, {
      blockId: emptyBlockId,
      next: style0,
      prev: null,
    });
    if (textCmd.ok) emptyKernel.dispatch(textCmd.command);
    if (styleCmd.ok) emptyKernel.dispatch(styleCmd.command);
    expect(emptyKernel.getDocument().captionBlocks[0]?.text).toBe(
      DEFAULT_CAPTION_TEXT,
    );
    expect(emptyKernel.getDocument().captionBlocks[0]?.styleId).toBe(style0);
    expect(emptyKernel.getHistoryDepth().past).toBe(2);
    emptyKernel.undo(); // 撤样式
    expect(emptyKernel.getDocument().captionBlocks[0]?.styleId).toBeNull();
    emptyKernel.undo(); // 撤默认文案（块保留为空文本占位）
    expect(emptyKernel.getDocument().captionBlocks[0]?.text).toBe('');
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

    // 隐式 commit 排序：改名会话中派发配乐块添加 → [setProjectName, addMusicBlock]。
    const implicit = createEditorKernel({ doc: makeDoc([clip(C1)]) });
    const s = implicit.beginEdit('setProjectName');
    implicit.changeEdit(s, '新名字');
    const music = must(MUSIC_TRACKS[2]);
    const musicCmd = createAddMusicBlockCommand(implicit.getDocument(), {
      id: MUSIC_BLOCK_ID,
      kind: 'music',
      musicId: music.id,
      startMs: 0,
      durationMs: 5000,
      volume: 35,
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
    const docWithTrim = [
      clip(C1, { trim: { sourceStartMs: 0, sourceEndMs: 7001 } }),
    ];
    const music = createAddMusicBlockCommand(docWithClip, {
      id: MUSIC_BLOCK_ID,
      kind: 'music',
      musicId: must(MUSIC_TRACKS[0]).id,
      startMs: 0,
      durationMs: 5000,
      volume: 35,
    });
    // 音量/文本/样式命令需要块已在文档中：直接构造含块文档。
    const docWithMusic = makeDocWithMusic(docWithTrim);
    const volume = createSetBlockVolumeCommand(docWithMusic, {
      kind: 'music',
      blockId: MUSIC_BLOCK_ID,
      next: 40,
      prev: 35,
      gestureId: 'g',
    });
    const captionStyleDoc = makeDocWithCaption(docWithTrim, '已有');
    const captionText = createSetCaptionBlockTextCommand(captionStyleDoc, {
      blockId: CAPTION_BLOCK_ID,
      next: '文案',
      prev: '已有',
    });
    const captionStyle = createSetCaptionBlockStyleCommand(captionStyleDoc, {
      blockId: CAPTION_BLOCK_ID,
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
    if (music.ok) kernel.dispatch(music.command);
    const entry = kernel.getHistoryDepth();
    expect(entry.past).toBe(1);
  });
});

describe('composite（契约 §7.3；ADR-0003 §2.10）', () => {
  it('12 顺序 apply、逆序 undo，历史恰增 1 条', () => {
    // 配乐块（换曲+音量）与字幕块（文本）均已存在；三条块命令合为一条历史。
    const initial: Project = {
      ...makeDocWithMusic([clip(C1)], must(MUSIC_TRACKS[1]).id),
      captionBlocks: [
        {
          id: CAPTION_BLOCK_ID,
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
    const music = createSetMusicBlockTrackCommand(initial, {
      blockId: MUSIC_BLOCK_ID,
      next: must(MUSIC_TRACKS[2]).id,
      prev: must(MUSIC_TRACKS[1]).id,
    });
    const volume = createSetBlockVolumeCommand(initial, {
      kind: 'music',
      blockId: MUSIC_BLOCK_ID,
      next: 80,
      prev: 35,
      gestureId: 'g',
    });
    const text = createSetCaptionBlockTextCommand(initial, {
      blockId: CAPTION_BLOCK_ID,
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
    const base = makeDocWithCaption([clip(C1)], '');
    const goodResult = createSetCaptionBlockTextCommand(base, {
      blockId: CAPTION_BLOCK_ID,
      next: '先写入',
      prev: '',
    });
    const afterResult = createSetCaptionBlockTextCommand(base, {
      blockId: CAPTION_BLOCK_ID,
      next: '不应到达',
      prev: '',
    });
    expect(goodResult.ok).toBe(true);
    expect(afterResult.ok).toBe(true);
    const exploding: DocumentCommand = {
      kind: 'setProjectName',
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
    const original = makeDocWithCaption([clip(C1)], '');

    // 纯折叠：抛错且原文档引用未被修改（不可变更新无半截；空文本块保留原文）。
    expect(() => batch.apply(original)).toThrow('boom-mid-composite');
    expect(original.captionBlocks[0]?.text).toBe('');

    const kernel = createEditorKernel({ doc: original });
    let notifications = 0;
    kernel.subscribeDocument(() => {
      notifications += 1;
    });
    expect(() => {
      kernel.dispatch(batch);
    }).toThrow('boom-mid-composite');
    expect(kernel.getHistoryDepth()).toEqual({ past: 0, future: 0 });
    expect(kernel.getDocument().captionBlocks[0]?.text).toBe('');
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
    // 先制造 past=1（配乐块添加）。
    const music = createAddMusicBlockCommand(kernel.getDocument(), {
      id: MUSIC_BLOCK_ID,
      kind: 'music',
      musicId: must(MUSIC_TRACKS[0]).id,
      startMs: 0,
      durationMs: 5000,
      volume: 35,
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
    const volume = createSetBlockVolumeCommand(kernel.getDocument(), {
      kind: 'music',
      blockId: MUSIC_BLOCK_ID,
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
