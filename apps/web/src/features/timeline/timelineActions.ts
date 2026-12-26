/**
 * 时间轴 app 层动作收口（M1.5-A3）：全局快捷键（features/shell）与
 * TimelineKernel 共用同一条命令/seek 通道，避免壳层私算第二套语义。
 *
 * - deleteBlockSelection：删除当前选中块（music/caption 普通删除；audio linked
 *   走 restoreClipAudio composite，B6.4），工厂 ok:false 一律不 dispatch；
 * - seekTimeline：刻度尺/双击/方向键共用 seek——clipAtTime 左闭右开定位并
 *   同步选中，再经唯一 PlaybackState 缝（FSM seek 保持播放/暂停态不变）。
 */
import {
  clipAtTime,
  createDeleteAudioBlockCommand,
  createDeleteCaptionBlockCommand,
  createDeleteMusicBlockCommand,
  createRestoreClipAudioCommand,
} from '@hrvs/core';
import type { KernelInstance } from '@hrvs/core';

import type { BlockSelection } from './blockSelection';
import type { TimelinePlaybackSeam } from './playbackSeam';

/** 删除块结果：dispatched=是否实际派发；restoredLinkedAudio=本次是否走了恢复原音 composite。 */
export interface DeleteBlockResult {
  readonly dispatched: boolean;
  readonly restoredLinkedAudio: boolean;
}

const NOT_DISPATCHED: DeleteBlockResult = {
  dispatched: false,
  restoredLinkedAudio: false,
};

/**
 * 删除选中块；返回是否实际派发命令及是否触发「恢复原音」语义。
 * 与 TimelineKernel.handleDeleteBlock 同源：linked 音频块删除=恢复原音 composite
 * （PRD §B6.4，调用方据此 Toast「已恢复原视频声音」）。
 */
export function deleteBlockSelection(
  kernel: KernelInstance,
  selection: BlockSelection,
): DeleteBlockResult {
  const current = kernel.getDocument();
  if (selection.kind === 'music') {
    const result = createDeleteMusicBlockCommand(current, selection.id);
    if (!result.ok) return NOT_DISPATCHED;
    kernel.dispatch(result.command);
    return { dispatched: true, restoredLinkedAudio: false };
  }
  if (selection.kind === 'caption') {
    const result = createDeleteCaptionBlockCommand(current, selection.id);
    if (!result.ok) return NOT_DISPATCHED;
    kernel.dispatch(result.command);
    return { dispatched: true, restoredLinkedAudio: false };
  }
  const block = current.audioBlocks.find((item) => item.id === selection.id);
  const isLinked = block !== undefined && block.linkedClipId !== null;
  const result = isLinked
    ? createRestoreClipAudioCommand(current, selection.id)
    : createDeleteAudioBlockCommand(current, selection.id);
  if (!result.ok) return NOT_DISPATCHED;
  kernel.dispatch(result.command);
  return { dispatched: true, restoredLinkedAudio: isLinked };
}

/** 块选中是否仍指向文档中存在的块（删除/undo 后悬空清理）。 */
export function blockSelectionExists(
  kernel: KernelInstance,
  selection: BlockSelection,
): boolean {
  const doc = kernel.getDocument();
  const list =
    selection.kind === 'music'
      ? doc.musicBlocks
      : selection.kind === 'audio'
        ? doc.audioBlocks
        : doc.captionBlocks;
  return list.some((block) => block.id === selection.id);
}

/**
 * 全局 seek：空工程无效；跨片段同步选中（FR-08-5），再经同一播放缝。
 * 无播放适配层（独立挂载/组件测试）时回退 kernel.setPlayhead 会话镜像。
 */
export function seekTimeline(
  kernel: KernelInstance,
  playback: TimelinePlaybackSeam | null | undefined,
  globalMs: number,
): void {
  const currentDoc = kernel.getDocument();
  if (currentDoc.clips.length === 0) return;
  const locatedClipId = clipAtTime(currentDoc, globalMs);
  if (
    locatedClipId !== null &&
    locatedClipId !== kernel.getSession().selectedClipId
  ) {
    kernel.setSelectedClip(locatedClipId);
  }
  if (playback !== null && playback !== undefined) {
    playback.seekGlobal(globalMs);
  } else {
    kernel.setPlayhead(globalMs);
  }
}
