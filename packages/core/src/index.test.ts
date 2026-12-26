/**
 * 公开出口冒烟：@hrvs/core barrel 必须可加载且导出 DEV1-02 交付的全部
 * 内核符号（同时覆盖 index.ts 的 re-export 语句，防止合并冲突丢导出）。
 */
import { describe, expect, it } from 'vitest';
import { DEFAULT_CAPTION_TEXT } from '@hrvs/constants';
import * as core from './index';

describe('@hrvs/core 公开出口（DEV1-02 表面）', () => {
  it('命令/历史/composite/会话/瞬态/内核工厂均为可用函数', () => {
    const functions = [
      'createEditorKernel',
      'createHistoryEngine',
      'composite',
      'applyChildren',
      'collectCommandMediaIds',
      'createAddClipsCommand',
      'createDeleteClipsCommand',
      'createTrimClipCommand',
      'createSplitClipCommand',
      'createReorderClipsCommand',
      'createAddMusicBlockCommand',
      'createSetMusicBlockTrackCommand',
      'createAddAudioBlockCommand',
      'createAddCaptionBlockCommand',
      'createMoveBlockCommand',
      'createResizeBlockCommand',
      'createSetProjectNameCommand',
      'reanchorBlocks',
      'revalidateClipAfterProbe',
      'totalMs',
      'offsetMs',
      'clipAtTime',
      'selectMaterialPool',
      'selectCanDelete',
      'selectMoveBounds',
      'clampPlayheadMs',
      'validateTrim',
      'snapToTrimGrid',
    ] as const;
    for (const name of functions) {
      expect(typeof core[name], `导出 ${name} 应为 function`).toBe('function');
    }
  });

  it('常量与类型伴生值存在（constants 为独立包，core 仅再导出占位/栅格常量）', () => {
    expect(DEFAULT_CAPTION_TEXT).toBe('好生意 · 看得见');
    expect(core.PROVISIONAL_DURATION_MS).toBe(5000);
    expect(core.TRIM_GRID_STEP_MS).toBe(100);
  });

  it('内核端到端最小闭环：建内核→addClips→undo 全经公开出口', () => {
    const kernel = core.createEditorKernel();
    expect(kernel.getDocument().clips).toEqual([]);
    const clip: core.Clip = {
      id: 'clip_11111111-1111-4111-8111-111111111111',
      kind: 'video',
      name: 'a.mp4',
      trim: { sourceStartMs: 0, sourceEndMs: 5000 },
      mediaId: 'media_22222222-2222-4222-8222-222222222222',
      aiPrompt: null,
      trimState: 'untrimmed',
      clipVolume: 100,
      clipMuted: false,
      trimAdjustedByProbe: false,
    };
    const cmd = core.createAddClipsCommand([clip]);
    expect(cmd.ok).toBe(true);
    if (cmd.ok) kernel.dispatch(cmd.command);
    expect(kernel.getDocument().clips).toHaveLength(1);
    expect(kernel.canUndo()).toBe(true);
    kernel.undo();
    expect(kernel.getDocument().clips).toEqual([]);
    expect(kernel.canRedo()).toBe(true);
  });
});
