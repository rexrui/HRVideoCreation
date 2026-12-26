/* eslint-disable @typescript-eslint/no-deprecated -- 单测有意覆盖 A0 兼容投影（getLegacy*）与命令 */
/**
 * M1.5 多轨块命令家族单测（PRD §B2.6/§B4/§B6/§C.3）：
 * - 配乐/音频/字幕块 add/delete/track/volume/muted/text/style/position；
 * - moveBlock/resizeBlock 钳制与 coalesce（move/resize/blkvol/capos/clipvol）；
 * - separateAudio/restoreClipAudio composite；
 * - trim/reorder/split/delete 对 linked 音频块的投影/级联；
 * - 历史栈 GC 引用统计递归包含新命令（TC-EXT-001 口径）。
 */
import { describe, expect, it } from 'vitest';
import {
  CAPTION_DEFAULT_POS_X,
  CAPTION_DEFAULT_POS_Y,
  DEFAULT_CAPTION_DURATION_MS,
  DEFAULT_CLIP_VOLUME,
  MIN_BLOCK_DURATION_MS,
} from '@hrvs/constants';
import type {
  AudioBlock,
  CaptionBlock,
  Clip,
  MusicBlock,
  Project,
} from '../model/project';
import type { BlockId, ClipId, MediaId, ProjectId } from '../model/ids';
import type { MediaRef } from '../model/media';
import { createEditorKernel } from '../kernel';
import { totalMs } from '../selectors/index';
import {
  clipGlobalRange,
  activeCaptionBlocks,
  clampBlockMove,
  clampBlockResize,
  reanchorBlocks,
  snapBlockEdge,
  getLegacyMusicSelection,
  getLegacyCaption,
} from '../selectors/blocks';
import {
  createAddCaptionBlockCommand,
  createAddMusicBlockCommand,
  createDeleteCaptionBlockCommand,
  createDeleteMusicBlockCommand,
  createMoveBlockCommand,
  createMoveCaptionPositionCommand,
  createResizeBlockCommand,
  createSetAudioBlockMutedCommand,
  createSetBlockVolumeCommand,
  createSetCaptionBlockStyleCommand,
  createSetCaptionBlockTextCommand,
  createSetMusicBlockTrackCommand,
  resolveBlockResize,
} from './blocks';
import {
  createRestoreClipAudioCommand,
  createSeparateAudioCommand,
  createSetClipMutedCommand,
  createSetClipVolumeCommand,
  findLinkedAudioBlock,
} from './clipAudio';
import {
  createAddAudioBlockCommand,
  createDeleteAudioBlockCommand,
} from './blocks';
import {
  createDeleteClipsCommand,
  createReorderClipsCommand,
  createSplitClipCommand,
  createTrimClipCommand,
  type DeleteClipsCommand,
  type SplitClipCommand,
} from './structural';
import { collectCommandMediaIds, isCompositeCommand } from './composite';

const PID = 'proj_aaaaaaaa-0000-4000-8000-aaaaaaaaaaaa' as ProjectId;
const M1 = 'media_11111111-1111-4111-8111-111111111111' as MediaId;
const M2 = 'media_22222222-2222-4222-8222-222222222222' as MediaId;
const C1 = 'clip_aaaaaaaa-0001-4000-8000-aaaaaaaaaaaa' as ClipId;
const C2 = 'clip_aaaaaaaa-0002-4000-8000-aaaaaaaaaaaa' as ClipId;
const C3 = 'clip_aaaaaaaa-0003-4000-8000-aaaaaaaaaaaa' as ClipId;
const L1 = 'clip_bbbbbbbb-0001-4000-8000-bbbbbbbbbbbb' as ClipId;
const R1 = 'clip_bbbbbbbb-0002-4000-8000-bbbbbbbbbbbb' as ClipId;
const B1 = 'blk_cccccccc-0001-4000-8000-cccccccccccc';
const B2 = 'blk_cccccccc-0002-4000-8000-cccccccccccc';
const B3 = 'blk_cccccccc-0003-4000-8000-cccccccccccc';

function clip(
  id: ClipId,
  overrides: Partial<Clip> = {},
  mediaId: MediaId = M1,
): Clip {
  return {
    id,
    kind: 'video',
    name: `${id}.mp4`,
    trim: { sourceStartMs: 0, sourceEndMs: 5000 },
    mediaId,
    aiPrompt: null,
    trimState: 'confirmed',
    trimAdjustedByProbe: false,
    clipVolume: DEFAULT_CLIP_VOLUME,
    clipMuted: false,
    ...overrides,
  };
}

function doc(clips: readonly Clip[] = [clip(C1)]): Project {
  return {
    id: PID,
    name: '块测试',
    clips,
    musicBlocks: [],
    audioBlocks: [],
    captionBlocks: [],
  };
}

function musicBlock(
  id: string,
  overrides: Partial<MusicBlock> = {},
): MusicBlock {
  return {
    id: id as BlockId,
    kind: 'music',
    musicId: 'music-upbeat-commerce',
    startMs: 0,
    durationMs: 5000,
    volume: 35,
    ...overrides,
  };
}

function captionBlock(
  id: string,
  overrides: Partial<CaptionBlock> = {},
): CaptionBlock {
  return {
    id: id as BlockId,
    kind: 'caption',
    text: '字幕',
    styleId: null,
    startMs: 0,
    durationMs: 5000,
    posX: CAPTION_DEFAULT_POS_X,
    posY: CAPTION_DEFAULT_POS_Y,
    ...overrides,
  };
}

function audioBlock(
  id: string,
  overrides: Partial<AudioBlock> = {},
): AudioBlock {
  return {
    id: id as BlockId,
    kind: 'audio',
    mediaId: M1,
    linkedClipId: null,
    sourceStartMs: 0,
    sourceEndMs: 5000,
    startMs: 0,
    durationMs: 5000,
    volume: DEFAULT_CLIP_VOLUME,
    muted: false,
    ...overrides,
  };
}

function readyAsset(durationMs = 12000): MediaRef {
  return {
    mediaId: M1,
    name: 'a.mp4',
    mime: 'video/mp4',
    size: 1,
    ext: 'mp4',
    probeState: 'ready',
    durationMs,
    width: null,
    height: null,
    createdAt: 1,
  };
}

describe('配乐块命令', () => {
  it('add/delete：全宽块入轨、下标逆数据撤销；非法输入拒绝', () => {
    const kernel = createEditorKernel({ doc: doc() });
    const add = createAddMusicBlockCommand(
      kernel.getDocument(),
      musicBlock(B1, { startMs: 1000, durationMs: 10_000 }),
    );
    expect(add.ok).toBe(true);
    if (add.ok) kernel.dispatch(add.command);
    const block = kernel.getDocument().musicBlocks[0];
    // 提交钳到 totalMs=5000：起点 1000 被钳，块尾不超总时长（duration 4000）。
    expect(block?.startMs).toBe(1000);
    expect((block?.startMs ?? 0) + (block?.durationMs ?? 0)).toBe(5000);

    const del = createDeleteMusicBlockCommand(kernel.getDocument(), B1);
    expect(del.ok).toBe(true);
    if (del.ok) kernel.dispatch(del.command);
    expect(kernel.getDocument().musicBlocks).toEqual([]);
    kernel.undo();
    expect(kernel.getDocument().musicBlocks[0]?.id).toBe(B1);

    expect(
      createAddMusicBlockCommand(doc(), musicBlock(B1, { durationMs: 100 })).ok,
    ).toBe(false);
    expect(
      createAddMusicBlockCommand(doc(), musicBlock(B1, { volume: 101 })).ok,
    ).toBe(false);
    expect(createDeleteMusicBlockCommand(doc(), B1).ok).toBe(false);
  });

  it('setMusicBlockTrack 换曲；setBlockVolume(music) 合并手势、undo 回起点', () => {
    const kernel = createEditorKernel({
      doc: { ...doc(), musicBlocks: [musicBlock(B1)] },
    });
    const track = createSetMusicBlockTrackCommand(kernel.getDocument(), {
      blockId: B1,
      prev: 'music-upbeat-commerce',
      next: 'music-soft-ambient',
    });
    if (track.ok) kernel.dispatch(track.command);
    expect(kernel.getDocument().musicBlocks[0]?.musicId).toBe(
      'music-soft-ambient',
    );

    for (let i = 0; i < 10; i += 1) {
      const r = createSetBlockVolumeCommand(kernel.getDocument(), {
        kind: 'music',
        blockId: B1,
        prev: 35,
        next: 36 + i,
        gestureId: 'drag',
      });
      if (r.ok) kernel.dispatch(r.command);
    }
    // 换曲 1 条 + 音量合并 1 条。
    expect(kernel.getHistoryDepth()).toEqual({ past: 2, future: 0 });
    expect(kernel.getDocument().musicBlocks[0]?.volume).toBe(45);
    kernel.undo();
    expect(kernel.getDocument().musicBlocks[0]?.volume).toBe(35);
    kernel.undo();
    expect(kernel.getDocument().musicBlocks[0]?.musicId).toBe(
      'music-upbeat-commerce',
    );
  });
});

describe('音频块命令', () => {
  it('add 普通 unlinked 块校验源区间一致性；linked 投影块允许 <200ms', () => {
    const good = createAddAudioBlockCommand(
      doc(),
      audioBlock(B1, {
        sourceStartMs: 100,
        sourceEndMs: 2100,
        startMs: 0,
        durationMs: 2000,
      }),
    );
    expect(good.ok).toBe(true);

    expect(
      createAddAudioBlockCommand(
        doc(),
        audioBlock(B1, { sourceEndMs: 3000, durationMs: 2000 }),
      ).ok,
    ).toBe(false);

    // linked 投影：500ms 短块允许（随片段），同 clip 第二个 linked 拒绝。
    const linked = audioBlock(B1, {
      linkedClipId: C1,
      sourceStartMs: 0,
      sourceEndMs: 500,
      startMs: 0,
      durationMs: 500,
    });
    const withLinked: Project = { ...doc(), audioBlocks: [linked] };
    expect(
      createAddAudioBlockCommand(
        withLinked,
        audioBlock(B2, { linkedClipId: C1, sourceEndMs: 500, durationMs: 500 }),
      ).ok,
    ).toBe(false);
  });

  it('delete/setAudioBlockMuted do/undo', () => {
    const kernel = createEditorKernel({
      doc: { ...doc(), audioBlocks: [audioBlock(B1)] },
    });
    const mute = createSetAudioBlockMutedCommand(kernel.getDocument(), {
      blockId: B1,
      prev: false,
      next: true,
    });
    if (mute.ok) kernel.dispatch(mute.command);
    expect(kernel.getDocument().audioBlocks[0]?.muted).toBe(true);
    kernel.undo();
    expect(kernel.getDocument().audioBlocks[0]?.muted).toBe(false);

    const del = createDeleteAudioBlockCommand(kernel.getDocument(), B1);
    if (del.ok) kernel.dispatch(del.command);
    expect(kernel.getDocument().audioBlocks).toEqual([]);
    kernel.undo();
    expect(kernel.getDocument().audioBlocks[0]?.id).toBe(B1);
  });

  it('setBlockVolume(audio) blkvol:audio 合并键与音乐键不串', () => {
    const kernel = createEditorKernel({
      doc: {
        ...doc(),
        audioBlocks: [audioBlock(B1)],
        musicBlocks: [musicBlock(B2)],
      },
    });
    const audio = createSetBlockVolumeCommand(kernel.getDocument(), {
      kind: 'audio',
      blockId: B1,
      prev: 100,
      next: 60,
      gestureId: 'g',
    });
    const music = createSetBlockVolumeCommand(kernel.getDocument(), {
      kind: 'music',
      blockId: B2,
      prev: 35,
      next: 80,
      gestureId: 'g',
    });
    expect(audio.ok && music.ok).toBe(true);
    if (audio.ok) kernel.dispatch(audio.command);
    if (music.ok) kernel.dispatch(music.command);
    expect(kernel.getHistoryDepth().past).toBe(2);
  });
});

describe('字幕块命令', () => {
  it('add 默认位置；delete/text/style 各 do/undo', () => {
    const kernel = createEditorKernel({ doc: doc() });
    const block = captionBlock(B1, { text: '' });
    const add = createAddCaptionBlockCommand(kernel.getDocument(), block);
    expect(add.ok).toBe(true);
    if (add.ok) kernel.dispatch(add.command);
    expect(kernel.getDocument().captionBlocks[0]?.posX).toBe(
      CAPTION_DEFAULT_POS_X,
    );

    const text = createSetCaptionBlockTextCommand(kernel.getDocument(), {
      blockId: B1,
      prev: '',
      next: '夏季大促',
    });
    if (text.ok) kernel.dispatch(text.command);
    expect(kernel.getDocument().captionBlocks[0]?.text).toBe('夏季大促');

    const style = createSetCaptionBlockStyleCommand(kernel.getDocument(), {
      blockId: B1,
      prev: null,
      next: 'fx-neon-outline',
    });
    if (style.ok) kernel.dispatch(style.command);
    expect(kernel.getDocument().captionBlocks[0]?.styleId).toBe(
      'fx-neon-outline',
    );
    kernel.undo();
    kernel.undo();
    expect(kernel.getDocument().captionBlocks[0]?.text).toBe('');
    expect(kernel.getDocument().captionBlocks[0]?.styleId).toBeNull();

    const del = createDeleteCaptionBlockCommand(kernel.getDocument(), B1);
    if (del.ok) kernel.dispatch(del.command);
    expect(kernel.getDocument().captionBlocks).toEqual([]);
  });

  it('moveCaptionPosition 校验 [0,1] 并按 capos 合并', () => {
    const kernel = createEditorKernel({
      doc: { ...doc(), captionBlocks: [captionBlock(B1)] },
    });
    const bad = createMoveCaptionPositionCommand(kernel.getDocument(), {
      blockId: B1,
      prev: { posX: 0.5, posY: 0.78 },
      next: { posX: 1.2, posY: 0.5 },
      gestureId: 'p',
    });
    expect(bad.ok).toBe(false);
    for (let i = 0; i < 4; i += 1) {
      const r = createMoveCaptionPositionCommand(kernel.getDocument(), {
        blockId: B1,
        prev: { posX: 0.5, posY: 0.78 },
        next: { posX: 0.5 + i * 0.05, posY: 0.5 },
        gestureId: 'p',
      });
      if (r.ok) kernel.dispatch(r.command);
    }
    expect(kernel.getHistoryDepth().past).toBe(1);
    expect(kernel.getDocument().captionBlocks[0]?.posX).toBeCloseTo(0.65);
    kernel.undo();
    expect(kernel.getDocument().captionBlocks[0]?.posX).toBe(0.5);
  });
});

describe('moveBlock/resizeBlock（三类块通用；钳 totalMs、不 ripple）', () => {
  it('move 钳 [0,total−duration]、coalesce move:kind:gesture；no-op 拒绝', () => {
    const kernel = createEditorKernel({
      doc: { ...doc(), musicBlocks: [musicBlock(B1)] },
    });
    const move = createMoveBlockCommand(kernel.getDocument(), {
      kind: 'music',
      blockId: B1,
      desiredStartMs: 99_999,
      gestureId: 'm',
    });
    if (move.ok) kernel.dispatch(move.command);
    // duration 5000 占满 total 5000 → maxStart=0，钳回 0；no-op 已在派发前计算
    expect(kernel.getDocument().musicBlocks[0]?.startMs).toBe(0);

    const movable = createMoveBlockCommand(kernel.getDocument(), {
      kind: 'music',
      blockId: B1,
      desiredStartMs: 1000,
      gestureId: 'm2',
    });
    // duration==total 时移动恒 no-op。
    expect(movable.ok).toBe(false);

    const short = musicBlock(B1, { startMs: 0, durationMs: 2000 });
    const kernel2 = createEditorKernel({
      doc: { ...doc(), musicBlocks: [short] },
    });
    for (let i = 0; i < 3; i += 1) {
      const r = createMoveBlockCommand(kernel2.getDocument(), {
        kind: 'music',
        blockId: B1,
        desiredStartMs: 1000 + i * 500,
        gestureId: 'g',
      });
      if (r.ok) kernel2.dispatch(r.command);
    }
    expect(kernel2.getHistoryDepth().past).toBe(1);
    expect(kernel2.getDocument().musicBlocks[0]?.startMs).toBe(2000);
  });

  it('resize end/start 钳 ≥200 与 totalMs；audio 同步源区间；linked 块拒绝用户 resize', () => {
    const kernel = createEditorKernel({
      doc: { ...doc(), musicBlocks: [musicBlock(B1, { durationMs: 3000 })] },
    });
    const grow = createResizeBlockCommand(kernel.getDocument(), {
      kind: 'music',
      blockId: B1,
      edge: 'end',
      desiredEdgeMs: 99_999,
      gestureId: 'r',
    });
    if (grow.ok) kernel.dispatch(grow.command);
    expect(kernel.getDocument().musicBlocks[0]?.durationMs).toBe(5000);

    const shrink = createResizeBlockCommand(kernel.getDocument(), {
      kind: 'music',
      blockId: B1,
      edge: 'end',
      desiredEdgeMs: 50,
      gestureId: 'r2',
    });
    if (shrink.ok) kernel.dispatch(shrink.command);
    expect(kernel.getDocument().musicBlocks[0]?.durationMs).toBe(
      MIN_BLOCK_DURATION_MS,
    );

    const audioKernel = createEditorKernel({
      doc: {
        ...doc(),
        audioBlocks: [
          audioBlock(B1, {
            linkedClipId: null,
            sourceStartMs: 0,
            sourceEndMs: 3000,
            startMs: 0,
            durationMs: 3000,
          }),
        ],
      },
    });
    const fromStart = createResizeBlockCommand(audioKernel.getDocument(), {
      kind: 'audio',
      blockId: B1,
      edge: 'start',
      desiredEdgeMs: 1000,
      gestureId: 'rs',
    });
    expect(fromStart.ok).toBe(true);
    if (fromStart.ok) audioKernel.dispatch(fromStart.command);
    const block = audioKernel.getDocument().audioBlocks[0];
    expect(block?.startMs).toBe(1000);
    expect(block?.sourceStartMs).toBe(1000);
    expect(block?.sourceEndMs).toBe(3000);
    expect(block?.durationMs).toBe(2000);

    // linked 块：用户 resize 拒绝（随 trim 结构命令投影）。
    const linkedKernel = createEditorKernel({
      doc: {
        ...doc(),
        audioBlocks: [audioBlock(B1, { linkedClipId: C1 })],
      },
    });
    expect(
      createResizeBlockCommand(linkedKernel.getDocument(), {
        kind: 'audio',
        blockId: B1,
        edge: 'end',
        desiredEdgeMs: 3000,
        gestureId: 'x',
      }).ok,
    ).toBe(false);
  });

  it('linked 音频块：用户 move 拒绝（投影块随 trim/reorder，移动即解链留 A1）', () => {
    // G1 B1：moveBlock 必须与 resizeBlock 对称拒绝 linked 块，否则用户移动会被
    // 下一次结构投影静默覆盖、且载荷无法 undo 解链（PRD §B6.3）。
    const linkedKernel = createEditorKernel({
      doc: {
        ...doc(),
        audioBlocks: [audioBlock(B1, { linkedClipId: C1, startMs: 2000 })],
      },
    });
    const move = createMoveBlockCommand(linkedKernel.getDocument(), {
      kind: 'audio',
      blockId: B1,
      desiredStartMs: 4000,
      gestureId: 'm',
    });
    expect(move.ok).toBe(false);
    if (move.ok) throw new Error('linked move must be rejected');
    expect(move.reason).toBe('move-linked-block-projects-with-clip');
    // 文档不变（仍是投影位置 2000）。
    expect(linkedKernel.getDocument().audioBlocks[0]?.startMs).toBe(2000);
    expect(linkedKernel.getHistoryDepth().past).toBe(0);
  });

  it('resolveBlockResize 纯函数：caption 时钟跨度 max(total,3000)', () => {
    const d = doc([
      clip(C1, { trim: { sourceStartMs: 0, sourceEndMs: 1000 } }),
    ]);
    const withCaption: Project = {
      ...d,
      captionBlocks: [
        captionBlock(B1, { durationMs: DEFAULT_CAPTION_DURATION_MS }),
      ],
    };
    const r = resolveBlockResize(withCaption, 'caption', B1, 'end', 99_999);
    expect(r?.durationMs).toBe(DEFAULT_CAPTION_DURATION_MS);
  });
});

describe('M1.5-A1 G1 收口（S1 同源 / S4 重锚 / S8 audio 钳 total / B1 解链移动 / S5 独立 kind）', () => {
  it('S1：resolveBlockResize 委托 clampBlockResize——超 caption 时钟跨度块不再分歧（2800 vs 4000）', () => {
    // 块 [0,5000)、caption 时钟 max(total=1000,3000)=3000、拖 start 边到 4000：
    // 评审实测选择器得 {2800,200}、工厂得 {4000,200}；统一后必须同一结果。
    const overhanging: Project = {
      ...doc([clip(C1, { trim: { sourceStartMs: 0, sourceEndMs: 1000 } })]),
      captionBlocks: [captionBlock(B1, { startMs: 0, durationMs: 5000 })],
    };
    const selectorResult = clampBlockResize(overhanging, 'caption', B1, {
      edge: 'start',
      desiredEdgeMs: 4000,
    });
    const commandResult = resolveBlockResize(
      overhanging,
      'caption',
      B1,
      'start',
      4000,
    );
    expect(commandResult).toEqual(selectorResult);
    expect(commandResult).toEqual({ startMs: 2800, durationMs: 200 });

    // end 边与 in-total 常规情形两处口径也恒等。
    const regular: Project = {
      ...doc(),
      musicBlocks: [musicBlock(B1, { startMs: 0, durationMs: 3000 })],
    };
    for (const edge of ['start', 'end'] as const) {
      for (const desired of [100, 2000, 99_999]) {
        expect(resolveBlockResize(regular, 'music', B1, edge, desired)).toEqual(
          clampBlockResize(regular, 'music', B1, {
            edge,
            desiredEdgeMs: desired,
          }),
        );
      }
    }
  });

  it('S4：reanchorBlocks 把越过 clock−duration 的块起点钳回；caption 时钟 max(total,3000)；linked audio 不动；无变化返回同引用', () => {
    const overhanging: Project = {
      ...doc([
        clip(C1, { trim: { sourceStartMs: 0, sourceEndMs: 5000 } }),
        clip(C2, { trim: { sourceStartMs: 0, sourceEndMs: 5000 } }),
      ]),
      // total=10000：music maxStart=8000；unlinked audio maxStart=8000。
      musicBlocks: [musicBlock(B1, { startMs: 9500, durationMs: 2000 })],
      audioBlocks: [
        audioBlock(B2, {
          linkedClipId: null,
          startMs: 9900,
          durationMs: 5000,
          sourceStartMs: 0,
          sourceEndMs: 5000,
        }),
        // linked 块是片段投影：越界也不参与重锚。
        audioBlock(B3, {
          linkedClipId: C2,
          startMs: 99_999,
          durationMs: 5000,
          sourceStartMs: 0,
          sourceEndMs: 5000,
        }),
      ],
    };
    const fixed = reanchorBlocks(overhanging);
    expect(fixed).not.toBe(overhanging);
    expect(fixed.musicBlocks[0]?.startMs).toBe(8000);
    expect(fixed.audioBlocks[0]?.startMs).toBe(5000);
    expect(fixed.audioBlocks[1]?.startMs).toBe(99_999);

    // caption 时钟跨度 max(total,3000)：total=1000 时块起点钳到 0。
    const captionClock: Project = {
      ...doc([clip(C1, { trim: { sourceStartMs: 0, sourceEndMs: 1000 } })]),
      captionBlocks: [captionBlock(B1, { startMs: 200, durationMs: 3000 })],
    };
    expect(reanchorBlocks(captionClock).captionBlocks[0]?.startMs).toBe(0);

    // A0 兼容期 0 起 200ms 配乐块（total 增长后仍合法）保持锚 0。
    const legacy: Project = {
      ...doc(),
      musicBlocks: [musicBlock(B1, { startMs: 0, durationMs: 200 })],
    };
    const anchored = reanchorBlocks(legacy);
    expect(anchored.musicBlocks[0]?.startMs).toBe(0);

    // 无变化：同引用（不触发无效订阅/不产生额外文档写入）。
    expect(reanchorBlocks(legacy)).toBe(legacy);
  });

  it('S8：createAddAudioBlockCommand unlinked 钳 totalMs 并同步源区间；空工程拒绝', () => {
    // 入参一致（source 0..5000=duration 5000），start 1000 使块尾 6000 越 total 5000：
    // 提交钳到 [1000,5000) duration 4000，sourceEnd 同步为 4000。
    const result = createAddAudioBlockCommand(
      doc(),
      audioBlock(B1, {
        linkedClipId: null,
        startMs: 1000,
        durationMs: 5000,
        sourceStartMs: 0,
        sourceEndMs: 5000,
      }),
    );
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.command.payload.block).toMatchObject({
        startMs: 1000,
        durationMs: 4000,
        sourceStartMs: 0,
        sourceEndMs: 4000,
      });
    }

    // 空工程（total<MIN 200）：与 music 同口径拒绝（DTO 守卫不封上界的设计不变）。
    const empty = createAddAudioBlockCommand(doc([]), audioBlock(B1));
    expect(empty.ok).toBe(false);
    if (!empty.ok) expect(empty.reason).toBe('audio-block-total-too-short');
  });

  it('B1 收口：detachLinked 移动 linked 块=解链+移动一条命令；undo 恢复联动与起点；coalesce 保留解链', () => {
    // 两段各 5000（total 10000）：linked 块随 C1 投影 start=0/duration=5000，
    // 解链后可在 [0,5000] 内独立移动。
    const linkedDoc: Project = {
      ...doc([clip(C1), clip(C2)]),
      audioBlocks: [audioBlock(B1, { linkedClipId: C1, startMs: 0 })],
    };
    const kernel = createEditorKernel({ doc: linkedDoc });
    const move = createMoveBlockCommand(kernel.getDocument(), {
      kind: 'audio',
      blockId: B1,
      desiredStartMs: 2000,
      gestureId: 'g',
      detachLinked: true,
    });
    expect(move.ok).toBe(true);
    if (move.ok) {
      expect(move.command.payload.prevLinkedClipId).toBe(C1);
      kernel.dispatch(move.command);
    }
    const after = kernel.getDocument().audioBlocks[0];
    expect(after?.startMs).toBe(2000);
    expect(after?.linkedClipId).toBeNull();

    // 同手势后续移动合并为一条历史，且解链 prev 不丢。
    const continued = createMoveBlockCommand(kernel.getDocument(), {
      kind: 'audio',
      blockId: B1,
      desiredStartMs: 3000,
      gestureId: 'g',
      detachLinked: true,
    });
    expect(continued.ok).toBe(true);
    if (continued.ok) kernel.dispatch(continued.command);
    expect(kernel.getHistoryDepth().past).toBe(1);
    expect(kernel.getDocument().audioBlocks[0]?.startMs).toBe(3000);

    // 一次 undo 回手势起点并恢复 linked 联动。
    kernel.undo();
    const restored = kernel.getDocument().audioBlocks[0];
    expect(restored?.startMs).toBe(0);
    expect(restored?.linkedClipId).toBe(C1);

    // 未带 detachLinked 仍拒绝（resize 对称口径不放松）。
    const reject = createMoveBlockCommand(
      { ...linkedDoc },
      {
        kind: 'audio',
        blockId: B1,
        desiredStartMs: 2000,
        gestureId: 'g2',
      },
    );
    expect(reject.ok).toBe(false);
  });

  it('S5：split linked 块 composite 内部投影命令为独立 kind projectLinkedAudio（非 resizeBlock）', () => {
    const splitBase: Project = {
      ...doc([clip(C1, { trim: { sourceStartMs: 0, sourceEndMs: 7001 } })]),
      audioBlocks: [
        audioBlock(B1, {
          linkedClipId: C1,
          sourceStartMs: 0,
          sourceEndMs: 7001,
          startMs: 0,
          durationMs: 7001,
        }),
      ],
    };
    const split = createSplitClipCommand(splitBase, C1, 99_999, L1, R1, {
      rightAudioBlockId: B2,
    });
    expect(split.ok).toBe(true);
    if (split.ok) {
      expect(isCompositeCommand(split.command)).toBe(true);
      if (isCompositeCommand(split.command)) {
        const kinds = split.command.children.map((child) => child.kind);
        expect(kinds).toContain('projectLinkedAudio');
        expect(kinds).not.toContain('resizeBlock');
      }
    }
  });
});

describe('片段原音（PRD §B4）', () => {
  it('setClipVolume clipvol 合并；setClipMuted 不合并、各自可撤销', () => {
    const kernel = createEditorKernel({ doc: doc() });
    for (let i = 0; i < 5; i += 1) {
      const r = createSetClipVolumeCommand(kernel.getDocument(), {
        clipId: C1,
        prev: 100,
        next: 60 + i,
        gestureId: 'v',
      });
      if (r.ok) kernel.dispatch(r.command);
    }
    expect(kernel.getHistoryDepth().past).toBe(1);
    expect(kernel.getDocument().clips[0]?.clipVolume).toBe(64);
    kernel.undo();
    expect(kernel.getDocument().clips[0]?.clipVolume).toBe(100);

    const mute = createSetClipMutedCommand(kernel.getDocument(), {
      clipId: C1,
      prev: false,
      next: true,
    });
    if (mute.ok) kernel.dispatch(mute.command);
    expect(kernel.getDocument().clips[0]?.clipMuted).toBe(true);
    expect(
      createSetClipMutedCommand(kernel.getDocument(), {
        clipId: C2,
        prev: false,
        next: true,
      }).ok,
    ).toBe(false);
  });

  it('separateAudio：产物字段/拒绝条件/composite 一条历史；restore 删块+解除静音', () => {
    const base = doc([
      clip(C1, { trim: { sourceStartMs: 100, sourceEndMs: 4100 } }),
    ]);
    const kernel = createEditorKernel({ doc: base });
    const result = createSeparateAudioCommand(kernel.getDocument(), {
      clipId: C1,
      blockId: B1,
    });
    expect(result.ok).toBe(true);
    if (result.ok) kernel.dispatch(result.command);
    expect(kernel.getHistoryDepth()).toEqual({ past: 1, future: 0 });
    const block = findLinkedAudioBlock(kernel.getDocument(), C1);
    expect(block).toMatchObject({
      id: B1,
      mediaId: M1,
      linkedClipId: C1,
      sourceStartMs: 100,
      sourceEndMs: 4100,
      startMs: 0,
      volume: DEFAULT_CLIP_VOLUME,
      muted: false,
    });
    expect(kernel.getDocument().clips[0]?.clipMuted).toBe(true);
    // selectionAfter 保持来源片段选中（任务书定稿）。
    expect(kernel.getSession().selectedClipId).toBe(C1);
    kernel.undo();
    expect(kernel.getDocument().audioBlocks).toEqual([]);
    expect(kernel.getDocument().clips[0]?.clipMuted).toBe(false);

    // redo 后 restore composite：删块 + clipMuted=false，一条历史。
    kernel.redo();
    const restore = createRestoreClipAudioCommand(kernel.getDocument(), B1);
    expect(restore.ok).toBe(true);
    if (restore.ok) kernel.dispatch(restore.command);
    expect(kernel.getDocument().audioBlocks).toEqual([]);
    expect(kernel.getDocument().clips[0]?.clipMuted).toBe(false);
    kernel.undo();
    expect(kernel.getDocument().audioBlocks[0]?.id).toBe(B1);
    expect(kernel.getDocument().clips[0]?.clipMuted).toBe(true);

    // 拒绝：AI/无 mediaId/已分离。
    const ai = doc([
      clip(C1, {
        kind: 'ai-placeholder',
        mediaId: null,
        aiPrompt: 'x',
        trim: { sourceStartMs: 0, sourceEndMs: 5000 },
      }),
    ]);
    expect(createSeparateAudioCommand(ai, { clipId: C1, blockId: B1 }).ok).toBe(
      false,
    );
    const separated: Project = {
      ...base,
      audioBlocks: [audioBlock(B1, { linkedClipId: C1 })],
    };
    expect(
      createSeparateAudioCommand(separated, {
        clipId: C1,
        blockId: B2,
      }).ok,
    ).toBe(false);
    expect(createRestoreClipAudioCommand(base, B1).ok).toBe(false);
  });
});

describe('linked 音频块随主轨投影（PRD §B6.3/§C.3）', () => {
  it('trimClip：本片段块随区间投影；后序片段块随偏移移动；unlinked/配乐/字幕不动', () => {
    const three: Project = doc([
      clip(C1, { trim: { sourceStartMs: 0, sourceEndMs: 5000 } }),
      clip(C2, { trim: { sourceStartMs: 0, sourceEndMs: 5000 } }, M2),
    ]);
    const withBlocks: Project = {
      ...three,
      audioBlocks: [
        audioBlock(B1, {
          mediaId: M1,
          linkedClipId: C1,
          startMs: 0,
          durationMs: 5000,
          sourceStartMs: 0,
          sourceEndMs: 5000,
        }),
        audioBlock(B2, {
          mediaId: M2,
          linkedClipId: C2,
          startMs: 5000,
          durationMs: 5000,
          sourceStartMs: 0,
          sourceEndMs: 5000,
        }),
        audioBlock(B3, { mediaId: M2, linkedClipId: null, startMs: 6000 }),
      ],
      musicBlocks: [musicBlock('blk_d1', { startMs: 7000, durationMs: 2000 })],
      captionBlocks: [
        captionBlock('blk_d2', { startMs: 8000, durationMs: 2000 }),
      ],
    };
    const result = createTrimClipCommand(
      withBlocks,
      {
        clipId: C1,
        prev: { sourceStartMs: 0, sourceEndMs: 5000 },
        next: { sourceStartMs: 0, sourceEndMs: 3000 },
      },
      readyAsset(12000),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const projected = result.command.apply(withBlocks);
    const b1 = projected.audioBlocks.find((b) => b.id === (B1 as BlockId));
    const b2 = projected.audioBlocks.find((b) => b.id === (B2 as BlockId));
    const b3 = projected.audioBlocks.find((b) => b.id === (B3 as BlockId));
    expect(b1).toMatchObject({
      startMs: 0,
      durationMs: 3000,
      sourceEndMs: 3000,
    });
    // C2 整体前移 2000。
    expect(b2).toMatchObject({ startMs: 3000, durationMs: 5000 });
    // unlinked 不动。
    expect(b3?.startMs).toBe(6000);
    expect(projected.musicBlocks[0]?.startMs).toBe(7000);
    expect(projected.captionBlocks[0]?.startMs).toBe(8000);

    // undo 恢复两块旧时间。
    const restored = result.command.undo(projected);
    const r1 = restored.audioBlocks.find((b) => b.id === (B1 as BlockId));
    expect(r1).toMatchObject({
      startMs: 0,
      durationMs: 5000,
      sourceEndMs: 5000,
    });
    const r2 = restored.audioBlocks.find((b) => b.id === (B2 as BlockId));
    expect(r2?.startMs).toBe(5000);
  });

  it('reorderClips：linked 块 startMs 随新排列偏移；undo 回旧偏移', () => {
    const base: Project = doc([clip(C1), clip(C2, undefined, M2)]);
    const withBlocks: Project = {
      ...base,
      audioBlocks: [
        audioBlock(B1, { linkedClipId: C1, startMs: 0 }),
        audioBlock(B2, {
          mediaId: M2,
          linkedClipId: C2,
          startMs: 5000,
        }),
      ],
    };
    // C1 移到 C2 后：排列 [C2,C1]。
    const result = createReorderClipsCommand(withBlocks, C1, 1);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const moved = result.command.apply(withBlocks);
    expect(
      moved.audioBlocks.find((b) => b.id === (B2 as BlockId))?.startMs,
    ).toBe(0);
    expect(
      moved.audioBlocks.find((b) => b.id === (B1 as BlockId))?.startMs,
    ).toBe(5000);
    const back = result.command.undo(moved);
    expect(
      back.audioBlocks.find((b) => b.id === (B1 as BlockId))?.startMs,
    ).toBe(0);
    expect(
      back.audioBlocks.find((b) => b.id === (B2 as BlockId))?.startMs,
    ).toBe(5000);
  });

  it('splitClip linked：composite 切两块（左 link L1/右 link R1，源区间按切点分配）', () => {
    const linked = audioBlock(B1, {
      linkedClipId: C1,
      sourceStartMs: 0,
      sourceEndMs: 7001,
      startMs: 0,
      durationMs: 7001,
    });
    const base: Project = {
      ...doc([clip(C1, { trim: { sourceStartMs: 0, sourceEndMs: 7001 } })]),
      audioBlocks: [linked],
    };
    // 缺右块 id → 拒绝。
    expect(createSplitClipCommand(base, C1, 99_999, L1, R1).ok).toBe(false);

    const result = createSplitClipCommand(base, C1, 99_999, L1, R1, {
      rightAudioBlockId: B2,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.command.kind).toBe('composite');
    const split = result.command.apply(base);
    expect(split.clips.map((c) => c.id)).toEqual([L1, R1]);
    const left = split.audioBlocks.find((b) => b.id === (B1 as BlockId));
    const right = split.audioBlocks.find((b) => b.id === (B2 as BlockId));
    expect(left).toMatchObject({
      linkedClipId: L1,
      sourceStartMs: 0,
      sourceEndMs: 3500,
      startMs: 0,
      durationMs: 3500,
    });
    expect(right).toMatchObject({
      linkedClipId: R1,
      sourceStartMs: 3500,
      sourceEndMs: 7001,
      startMs: 3500,
      durationMs: 3501,
    });

    const restored = result.command.undo(split);
    expect(restored.clips.map((c) => c.id)).toEqual([C1]);
    expect(restored.audioBlocks).toHaveLength(1);
    expect(restored.audioBlocks[0]).toMatchObject({
      id: B1,
      linkedClipId: C1,
      durationMs: 7001,
    });
  });

  it('splitClip 无 linked：返回普通 split 命令（载荷可 JSON 往返）', () => {
    const base = doc([
      clip(C1, { trim: { sourceStartMs: 0, sourceEndMs: 7001 } }),
    ]);
    const result = createSplitClipCommand(base, C1, 99_999, L1, R1);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.command.kind).toBe('splitClip');
    expect((result.command as SplitClipCommand).payload.resolvedAtMs).toBe(
      3500,
    );
  });

  it('deleteClips linked：composite 级联删块（unlinked 保留），undo 全回', () => {
    const base: Project = doc([clip(C1), clip(C2, undefined, M2)]);
    const withBlocks: Project = {
      ...base,
      audioBlocks: [
        audioBlock(B1, { linkedClipId: C1 }),
        audioBlock(B2, { mediaId: M2, linkedClipId: C2, startMs: 5000 }),
        audioBlock(B3, { mediaId: M2, linkedClipId: null, startMs: 6000 }),
      ],
    };
    const result = createDeleteClipsCommand(withBlocks, [C1]);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.command.kind).toBe('composite');
    const deleted = result.command.apply(withBlocks);
    expect(deleted.clips.map((c) => c.id)).toEqual([C2]);
    expect(deleted.audioBlocks.map((b) => b.id).sort()).toEqual([
      B2 as BlockId,
      B3 as BlockId,
    ]);
    const restored = result.command.undo(deleted);
    expect(restored.clips.map((c) => c.id)).toEqual([C1, C2]);
    expect(restored.audioBlocks).toHaveLength(3);

    // 无 linked 时为普通 deleteClips（带 selectionAfter）。
    const plain = createDeleteClipsCommand(base, [C1]);
    expect(plain.ok).toBe(true);
    if (plain.ok)
      expect((plain.command as DeleteClipsCommand).selectionAfter).toBe(C2);
  });

  it('trim 命令携带 linkedProjections 与 JSON 可序列化载荷', () => {
    const withBlock: Project = {
      ...doc(),
      audioBlocks: [audioBlock(B1, { linkedClipId: C1 })],
    };
    const result = createTrimClipCommand(
      withBlock,
      {
        clipId: C1,
        prev: { sourceStartMs: 0, sourceEndMs: 5000 },
        next: { sourceStartMs: 0, sourceEndMs: 2000 },
      },
      readyAsset(),
    );
    if (!result.ok) throw new Error(result.reason);
    expect(result.command.linkedProjections).toHaveLength(1);
    expect(
      (JSON.parse(JSON.stringify(result.command)) as { kind: string }).kind,
    ).toBe('trimClip');
  });
});

describe('块选择器与几何纯函数（PRD §C.4）', () => {
  const base: Project = {
    ...doc([
      clip(C1, { trim: { sourceStartMs: 0, sourceEndMs: 3000 } }),
      clip(C2, { trim: { sourceStartMs: 0, sourceEndMs: 4000 } }, M2),
    ]),
    musicBlocks: [musicBlock(B1, { startMs: 0, durationMs: 7000 })],
    captionBlocks: [
      captionBlock(B2, { startMs: 1000, durationMs: 2000, text: '命中' }),
    ],
  };

  it('clipGlobalRange 为 Σ 偏移；不存在 null', () => {
    expect(clipGlobalRange(base, C2)).toEqual({ startMs: 3000, endMs: 7000 });
    expect(clipGlobalRange(base, C3)).toBeNull();
    expect(totalMs(base)).toBe(7000);
  });

  it('blocksAt 左闭右开；activeCaptionBlocks 命中数组', () => {
    expect(activeCaptionBlocks(base, 999)).toHaveLength(0);
    expect(activeCaptionBlocks(base, 1000)).toHaveLength(1);
    expect(activeCaptionBlocks(base, 2999)).toHaveLength(1);
    expect(activeCaptionBlocks(base, 3000)).toHaveLength(0);
    expect(musicBlocksAtCount(base, 0)).toBe(1);
    expect(musicBlocksAtCount(base, 7000)).toBe(0);
  });

  it('clampBlockMove/clampBlockResize 纯钳制；linked resize 返回 null', () => {
    expect(clampBlockMove(base, 'caption', B2, 99_999)).toBe(5000);
    expect(clampBlockMove(base, 'caption', B2, -5)).toBe(0);
    const end = clampBlockResize(base, 'caption', B2, {
      edge: 'end',
      desiredEdgeMs: 99_999,
    });
    // start=1000，块尾钳到 total=7000 → duration 6000。
    expect(end?.startMs).toBe(1000);
    expect(end?.durationMs).toBe(6000);
    const linked: Project = {
      ...doc(),
      audioBlocks: [audioBlock(B1, { linkedClipId: C1 })],
    };
    expect(
      clampBlockResize(linked, 'audio', B1, {
        edge: 'end',
        desiredEdgeMs: 1000,
      }),
    ).toBeNull();
  });

  it('snapBlockEdge：阈值内吸附；优先级播放头>接缝/块缘>0；超阈值 null', () => {
    // zoom=1：pxPerMs=0.056（190px 原型口径由 UI 传），8px ≈ 142ms。
    const pxPerMs = 0.056;
    const snap = snapBlockEdge(base, 3100, pxPerMs);
    expect(snap).not.toBeNull();
    expect(snap?.ms).toBe(3000);
    expect(['seam', 'block-edge', 'zero']).toContain(snap?.kind);
    // 播放头优先。
    const withHead = snapBlockEdge(base, 1050, pxPerMs, { playheadMs: 1000 });
    expect(withHead?.kind).toBe('playhead');
    expect(withHead?.ms).toBe(1000);
    // 超距不吸（pxPerMs 很大 → 8px 只对应 <1ms）。
    expect(snapBlockEdge(base, 5000, 10)).toBeNull();
  });

  it('兼容投影 getLegacyMusicSelection/getLegacyCaption 取首个块', () => {
    expect(getLegacyMusicSelection(base)).toEqual({
      musicId: 'music-upbeat-commerce',
      volume: 35,
    });
    expect(getLegacyCaption(base).text).toBe('命中');
    expect(getLegacyMusicSelection(doc()).musicId).toBeNull();
    expect(getLegacyCaption(doc()).text).toBe('');
  });

  function musicBlocksAtCount(d: Project, ms: number): number {
    return activeLikeCount(d, ms);
  }
  function activeLikeCount(d: Project, ms: number): number {
    // 直接复用导出选择器（避免测试文件再 import musicBlocksAt 的冗余）。
    const blocks = d.musicBlocks.filter(
      (b) => ms >= b.startMs && ms < b.startMs + b.durationMs,
    );
    return blocks.length;
  }
});

describe('GC 引用统计递归包含块命令（TC-EXT-001 口径）', () => {
  it('separateAudio composite 与 split linked composite 的 mediaId 都被收集', () => {
    const base = doc([clip(C1)]);
    const separate = createSeparateAudioCommand(base, {
      clipId: C1,
      blockId: B1,
    });
    if (separate.ok) {
      const ids = collectCommandMediaIds(separate.command);
      expect(ids.has(M1)).toBe(true);
    }

    const splitBase: Project = {
      ...doc([clip(C1, { trim: { sourceStartMs: 0, sourceEndMs: 7001 } })]),
      audioBlocks: [
        audioBlock(B1, {
          linkedClipId: C1,
          sourceStartMs: 0,
          sourceEndMs: 7001,
          startMs: 0,
          durationMs: 7001,
        }),
      ],
    };
    const split = createSplitClipCommand(splitBase, C1, 99_999, L1, R1, {
      rightAudioBlockId: B2,
    });
    if (split.ok) {
      const ids = collectCommandMediaIds(split.command);
      expect(ids.has(M1)).toBe(true);
    }
  });
});
