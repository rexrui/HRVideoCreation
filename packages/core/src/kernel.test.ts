/**
 * EditorKernel 组合根补充单测：会话态 setter、WarningSink fan-out、
 * 媒体描述符订阅、过期 EditSession 句柄防御。
 * 命令/历史/瞬态主路径见 command/commands.test.ts 与 probe/revalidate.test.ts。
 */
import { describe, expect, it } from 'vitest';
import { createEditorKernel } from './kernel';
import type { ContractWarning } from './warnings';
import type { Clip, Project } from './model/project';
import type { ClipId, MediaId, ProjectId } from './model/ids';

const C1 = 'clip_aaaaaaaa-0001-4000-8000-000000000001' as ClipId;
const M1 = 'media_11111111-1111-4111-8111-111111111111' as MediaId;
const PID = 'proj_aaaaaaaa-0000-4000-8000-000000000001' as ProjectId;

function doc(): Project {
  const clip: Clip = {
    id: C1,
    kind: 'video',
    name: 'a.mp4',
    trim: { sourceStartMs: 0, sourceEndMs: 4000 },
    mediaId: M1,
    aiPrompt: null,
    trimState: 'confirmed',
    trimAdjustedByProbe: false,
    clipVolume: 100,
    clipMuted: false,
  };
  return {
    id: PID,
    name: 'K',
    clips: [clip],
    musicBlocks: [],
    audioBlocks: [],
    captionBlocks: [],
  };
}

describe('EditorKernel 会话态 setter（契约 §7.6，不入历史）', () => {
  it('setSelectedClip/setPlayhead/setPlaying/setZoom/setRatio/setActiveTab 只通知会话订阅者', () => {
    const kernel = createEditorKernel({ doc: doc() });
    let docNotifications = 0;
    let sessionNotifications = 0;
    kernel.subscribeDocument(() => {
      docNotifications += 1;
    });
    kernel.subscribeSession(() => {
      sessionNotifications += 1;
    });

    // 初始选中即 C1（首片段），同值 setSelectedClip 不产生通知。
    expect(kernel.getSession().selectedClipId).toBe(C1);
    kernel.setSelectedClip(null);
    expect(kernel.getSession().selectedClipId).toBeNull();
    kernel.setSelectedClip(C1);
    expect(kernel.getSession().selectedClipId).toBe(C1);
    kernel.setPlayhead(1234);
    expect(kernel.getSession().playheadMs).toBe(1234);
    kernel.setPlaying(true);
    expect(kernel.getSession().playing).toBe(true);
    kernel.setZoom(2);
    expect(kernel.getSession().zoom).toBe(2);
    kernel.setRatio('16:9');
    expect(kernel.getSession().ratio).toBe('16:9');
    kernel.setActiveTab('caption');
    expect(kernel.getSession().activeTab).toBe('caption');

    expect(kernel.getHistoryDepth()).toEqual({ past: 0, future: 0 });
    expect(docNotifications).toBe(0); // 纯会话操作不通知文档订阅
    // null→C1 两次选中 + playhead/playing/zoom/ratio/tab 共 7 次变更通知。
    expect(sessionNotifications).toBeGreaterThanOrEqual(7);
  });

  it('setZoom 钳到 [0.5,4]；setPlayhead 钳到 [0,totalMs]；相同值不重复通知', () => {
    const kernel = createEditorKernel({ doc: doc() }); // total 4000
    kernel.setZoom(99);
    expect(kernel.getSession().zoom).toBe(4);
    kernel.setZoom(0.1);
    expect(kernel.getSession().zoom).toBe(0.5);
    kernel.setPlayhead(99_999);
    expect(kernel.getSession().playheadMs).toBe(4000);
    kernel.setPlayhead(-5);
    expect(kernel.getSession().playheadMs).toBe(0);

    let count = 0;
    kernel.subscribeSession(() => {
      count += 1;
    });
    kernel.setActiveTab('caption');
    kernel.setActiveTab('caption'); // 同值不通知
    expect(count).toBe(1);
  });
});

describe('EditorKernel WarningSink / 媒体描述符面', () => {
  it('emit 同步 fan-out 给 onWarning 订阅者；取消订阅后不再收到', () => {
    const kernel = createEditorKernel({ doc: doc() });
    const received: ContractWarning[] = [];
    const unsubscribe = kernel.onWarning((w) => received.push(w));
    const warning: ContractWarning = {
      type: 'unknown-enum-id',
      domain: 'music',
      badId: 'music-nope',
      fallbackId: 'music-upbeat-commerce',
    };
    kernel.emit(warning);
    expect(received).toEqual([warning]);
    unsubscribe();
    kernel.emit(warning);
    expect(received).toHaveLength(1);
  });

  it('descriptor-updated 更新媒体表并通知媒体订阅者（不通知文档订阅者）', () => {
    const kernel = createEditorKernel({ doc: doc() });
    let mediaPings = 0;
    let docPings = 0;
    kernel.subscribeMedia(() => {
      mediaPings += 1;
    });
    kernel.subscribeDocument(() => {
      docPings += 1;
    });
    kernel.dispatchTransient({
      type: 'descriptor-updated',
      media: {
        mediaId: M1,
        name: 'a.mp4',
        mime: 'video/mp4',
        size: 10,
        ext: 'mp4',
        probeState: 'ready',
        durationMs: 4000,
        width: null,
        height: null,
        createdAt: 1,
      },
    });
    expect(mediaPings).toBe(1);
    expect(docPings).toBe(0);
    expect(kernel.getMediaDescriptor(M1)?.durationMs).toBe(4000);
    expect(kernel.getMediaDescriptor('media_other')).toBeNull();
  });
});

describe('EditorKernel EditSession 句柄防御', () => {
  it('prev 不匹配的过期句柄 change/commit/cancel 均为 no-op，不产生历史', () => {
    const kernel = createEditorKernel({ doc: doc() });
    const session = kernel.beginEdit('setProjectName');
    // 伪造一个同 kind 但 prev 不一致的过期句柄。
    const stale: typeof session = {
      kind: 'setProjectName',
      prev: '一个已经不存在的旧名字',
      provisional: false,
    };
    const returned = kernel.changeEdit(stale, '被拒绝的写入');
    expect(returned).toBe(stale);
    expect(kernel.getDocument().name).toBe('K');
    kernel.commitEdit(stale);
    kernel.cancelEdit(stale);
    expect(kernel.getHistoryDepth()).toEqual({ past: 0, future: 0 });

    // 真实活动会话仍可正常 change→commit。
    const changed = kernel.changeEdit(session, '新名');
    kernel.commitEdit(changed);
    expect(kernel.getDocument().name).toBe('新名');
    expect(kernel.getHistoryDepth().past).toBe(1);

    // 提交后再 cancel 同句柄不抛错、不回滚。
    expect(() => {
      kernel.cancelEdit(changed);
    }).not.toThrow();
    expect(kernel.getDocument().name).toBe('新名');
  });

  it('cancel 后再用同句柄 commit 无效', () => {
    // M1.5-A1：字幕会话按 blockId 作用显式存在的占位块。
    const withBlock: Project = {
      ...doc(),
      captionBlocks: [
        {
          id: 'blk_aaaaaaaa-0001-4000-8000-000000000001',
          kind: 'caption',
          text: '',
          styleId: null,
          startMs: 0,
          durationMs: 3000,
          posX: 0.5,
          posY: 0.78,
        },
      ],
    };
    const kernel = createEditorKernel({ doc: withBlock });
    const blockId = withBlock.captionBlocks[0]?.id ?? '';
    const session = kernel.beginEdit('setCaptionBlockText', {
      blockId: blockId as Project['captionBlocks'][number]['id'],
    });
    const changed = kernel.changeEdit(session, '临时');
    kernel.cancelEdit(changed);
    expect(kernel.getDocument().captionBlocks[0]?.text).toBe('');
    kernel.commitEdit(changed); // 已取消
    expect(kernel.getHistoryDepth()).toEqual({ past: 0, future: 0 });
  });
});
