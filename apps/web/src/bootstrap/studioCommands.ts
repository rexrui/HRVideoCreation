/**
 * 时间轴片段命令的应用层薄编排（DEV5-04 集成胶水）。
 *
 * 全部写路径唯一经过 @hrvs/core 命令工厂 → kernel.dispatch：
 * - 删除/分割/移动的逆数据、选择夹紧、非法输入拒绝均由 core 工厂裁定，
 *   本层不做任何文档突变（ADR-0003）；
 * - 分割点取会话态 playheadMs（毫秒全局时间轴），几何解析/中点回退由
 *   core resolveSplitAtMs 完成；DEV2-02 落地后 seek/拖拽分割交互在其
 *   组件内收敛，本命令面保持不变；
 * - 新片段 id 经注入的 IdGenerator 预分配（前缀 clip_ 在本层拼）。
 *
 * 播放器红线（G1 msg_9f0d25cd181a / PR#23 集成约束）：本模块**不得**
 * 调用 kernel.setPlaying/setPlayhead——播放态唯一写路径是
 * DEV3-01 PlaybackController 的 kernelSink（FSM 为源、kernel 为镜像）。
 */
import {
  createDeleteClipsCommand,
  createReorderClipsCommand,
  createSplitClipCommand,
} from '@hrvs/core';
import type { ClipId, IdGenerator, KernelInstance } from '@hrvs/core';

export type StudioCommandResult =
  { readonly ok: true } | { readonly ok: false; readonly reason: string };

export interface StudioCommandsDeps {
  readonly kernel: KernelInstance;
  readonly ids: IdGenerator;
}

export interface StudioCommands {
  /** 删除当前选中片段；无选中/命令工厂拒绝返回 ok:false。 */
  deleteSelected(): StudioCommandResult;
  /** 相对当前位置前移（-1）/后移（+1）一条；边界 no-op 返回 ok:false。 */
  moveSelected(delta: -1 | 1): StudioCommandResult;
  /** 在播放头位置分割当前选中片段（core 负责端点/过短回退与拒绝）。 */
  splitAtPlayhead(): StudioCommandResult;
}

/** 组合根命令面工厂；无 React、无 DOM。 */
export function createStudioCommands(deps: StudioCommandsDeps): StudioCommands {
  const { kernel, ids } = deps;

  function deleteSelected(): StudioCommandResult {
    const clipId = kernel.getSession().selectedClipId;
    if (clipId === null) {
      return { ok: false, reason: 'deleteClips-empty-selection' };
    }
    const result = createDeleteClipsCommand(kernel.getDocument(), [clipId]);
    if (!result.ok) {
      return { ok: false, reason: result.reason };
    }
    kernel.dispatch(result.command);
    return { ok: true };
  }

  function moveSelected(delta: -1 | 1): StudioCommandResult {
    const clipId = kernel.getSession().selectedClipId;
    if (clipId === null) {
      return { ok: false, reason: 'reorderClips-no-selection' };
    }
    const fromIndex = kernel
      .getDocument()
      .clips.findIndex((clip) => clip.id === clipId);
    const result = createReorderClipsCommand(
      kernel.getDocument(),
      clipId,
      fromIndex + delta,
    );
    if (!result.ok) {
      return { ok: false, reason: result.reason };
    }
    kernel.dispatch(result.command);
    return { ok: true };
  }

  function splitAtPlayhead(): StudioCommandResult {
    const clipId = kernel.getSession().selectedClipId;
    if (clipId === null) {
      return { ok: false, reason: 'splitClip-no-selection' };
    }
    const leftId = `clip_${ids.next()}` as ClipId;
    const rightId = `clip_${ids.next()}` as ClipId;
    // M1.5：linked 音频块在场时右新块 id；工厂对无 linked 场景忽略。
    const rightAudioBlockId = `blk_${ids.next()}` as never;
    const result = createSplitClipCommand(
      kernel.getDocument(),
      clipId,
      kernel.getSession().playheadMs,
      leftId,
      rightId,
      { rightAudioBlockId },
    );
    if (!result.ok) {
      return { ok: false, reason: result.reason };
    }
    kernel.dispatch(result.command);
    return { ok: true };
  }

  return { deleteSelected, moveSelected, splitAtPlayhead };
}
