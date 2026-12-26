/**
 * M1.5-A2 timelineActions.deleteBlockSelection 返回值单测（PRD §B6.4）：
 * linked 音频块删除走 restoreClipAudio composite 并报告 restoredLinkedAudio，
 * 供 EditorShell/TimelineKernel 弹「已恢复原视频声音」Toast；unlinked/配乐/字幕
 * 为普通删除，不报告恢复。
 */
import { describe, expect, it } from 'vitest';

import { createEditorKernel } from '@hrvs/core';
import type {
  AudioBlock,
  BlockId,
  Clip,
  ClipId,
  MediaId,
  MusicBlock,
  Project,
  ProjectId,
} from '@hrvs/core';

import { deleteBlockSelection } from './timelineActions';

const PROJECT_ID = 'proj_cccccccc-0000-4000-8000-000000000001' as ProjectId;
const M1 = 'media_33333333-3333-4333-8333-333333333333' as MediaId;
const C1 = 'clip_cccccccc-0001-4000-8000-000000000001' as ClipId;
const A1 = 'blk_cccccccc-0001-4000-8000-000000000001' as BlockId;
const A2 = 'blk_cccccccc-0002-4000-8000-000000000002' as BlockId;
const MU1 = 'blk_cccccccc-0003-4000-8000-000000000003' as BlockId;

function clip(overrides: Partial<Clip> = {}): Clip {
  return {
    id: C1,
    kind: 'video',
    name: 'A.mp4',
    trim: { sourceStartMs: 0, sourceEndMs: 5000 },
    mediaId: M1,
    aiPrompt: null,
    trimState: 'confirmed',
    trimAdjustedByProbe: false,
    clipVolume: 100,
    clipMuted: true,
    ...overrides,
  };
}

function audioBlock(id: BlockId, linkedClipId: ClipId | null): AudioBlock {
  return {
    id,
    kind: 'audio',
    mediaId: M1,
    linkedClipId,
    sourceStartMs: 0,
    sourceEndMs: 5000,
    startMs: 0,
    durationMs: 5000,
    volume: 100,
    muted: false,
  };
}

function musicBlock(): MusicBlock {
  return {
    id: MU1,
    kind: 'music',
    musicId: 'music-brand-prelude',
    startMs: 0,
    durationMs: 5000,
    volume: 35,
  };
}

function doc(
  clips: Clip[],
  audioBlocks: AudioBlock[],
  musicBlocks: MusicBlock[] = [],
): Project {
  return {
    id: PROJECT_ID,
    name: 'actions',
    clips,
    musicBlocks,
    audioBlocks,
    captionBlocks: [],
  };
}

describe('deleteBlockSelection（B6.4 恢复原音报告）', () => {
  it('删除 linked 音频块：restoreClipAudio composite，报告 restoredLinkedAudio=true', () => {
    const kernel = createEditorKernel({
      doc: doc([clip()], [audioBlock(A1, C1)]),
    });
    const result = deleteBlockSelection(kernel, { kind: 'audio', id: A1 });
    expect(result).toEqual({ dispatched: true, restoredLinkedAudio: true });
    const next = kernel.getDocument();
    expect(next.audioBlocks).toHaveLength(0);
    expect(next.clips[0]?.clipMuted).toBe(false);
    // composite 一条历史，undo 原子恢复块与静音态。
    expect(kernel.getHistoryDepth().past).toBe(1);
    kernel.undo();
    const restored = kernel.getDocument();
    expect(restored.audioBlocks).toHaveLength(1);
    expect(restored.clips[0]?.clipMuted).toBe(true);
  });

  it('删除 unlinked 音频块：普通删除，不报告恢复，不改 clipMuted', () => {
    const kernel = createEditorKernel({
      doc: doc([clip({ clipMuted: false })], [audioBlock(A2, null)]),
    });
    const result = deleteBlockSelection(kernel, { kind: 'audio', id: A2 });
    expect(result).toEqual({ dispatched: true, restoredLinkedAudio: false });
    expect(kernel.getDocument().audioBlocks).toHaveLength(0);
    expect(kernel.getDocument().clips[0]?.clipMuted).toBe(false);
  });

  it('删除配乐块：普通删除，restoredLinkedAudio=false', () => {
    const kernel = createEditorKernel({
      doc: doc([clip()], [], [musicBlock()]),
    });
    const result = deleteBlockSelection(kernel, { kind: 'music', id: MU1 });
    expect(result).toEqual({ dispatched: true, restoredLinkedAudio: false });
    expect(kernel.getDocument().musicBlocks).toHaveLength(0);
  });

  it('块不存在/工厂拒绝：dispatched=false', () => {
    const kernel = createEditorKernel({ doc: doc([clip()], []) });
    const result = deleteBlockSelection(kernel, { kind: 'audio', id: A1 });
    expect(result.dispatched).toBe(false);
  });
});
