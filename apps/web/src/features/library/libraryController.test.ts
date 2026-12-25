/**
 * DEV4-02 导入控制器工厂测试（FR-03/FR-04；TC-IMP-001/003/005/006/007/012/014/016/017）。
 *
 * 全部走真实 createEditorKernel + core 命令工厂；探测/URL 用确定性 fake
 * （实现 @hrvs/core 冻结 seam，生产由 DEV5-04 注入 @hrvs/media 实现）。
 * 断言重点：多选一条 addClips 历史、顺序/选中、四态描述符、探测回写不入栈、
 * 同物理文件去重复用 mediaId、+ 追加共享 mediaId、ObjectURL 引用计数。
 */
import { describe, expect, it } from 'vitest';

import { createEditorKernel, createTrimClipCommand } from '@hrvs/core';
import type {
  ClipId,
  KernelInstance,
  MediaId,
  MediaProbeDriver,
  ProbeResult,
} from '@hrvs/core';

import { createLibraryImportController } from './libraryController';
import type {
  LibraryImportController,
  LibraryServices,
  LibraryUrlRegistry,
} from './libraryController';

const UUID_HEAD = '00000000-0000-4000-8000-';

function sequentialIds(start = 0): LibraryServices['ids'] {
  let n = start;
  return {
    next: () => `${UUID_HEAD}${String(++n).padStart(12, '0')}`,
  };
}

/** 内存版 ObjectUrlRegistry 结构 fake（引用计数语义对齐 @hrvs/media 注册表）。 */
class FakeUrlRegistry implements LibraryUrlRegistry {
  readonly active = new Map<MediaId, { url: string; count: number }>();
  readonly blobs = new Map<MediaId, Blob>();
  readonly retainCalls: Array<{ id: MediaId; withBlob: boolean }> = [];
  readonly releaseCalls: MediaId[] = [];
  private seq = 0;

  retain(mediaId: MediaId, blob?: Blob): string {
    this.retainCalls.push({ id: mediaId, withBlob: blob !== undefined });
    const existing = this.active.get(mediaId);
    if (existing) {
      existing.count += 1;
      if (blob) this.blobs.set(mediaId, blob);
      return existing.url;
    }
    const resolved = blob ?? this.blobs.get(mediaId);
    if (!resolved) throw new TypeError('首次 retain 必须提供 Blob');
    this.blobs.set(mediaId, resolved);
    const url = `blob:fake/${mediaId}/${++this.seq}`;
    this.active.set(mediaId, { url, count: 1 });
    return url;
  }

  release(mediaId: MediaId): void {
    this.releaseCalls.push(mediaId);
    const lease = this.active.get(mediaId);
    if (!lease) return;
    lease.count -= 1;
    if (lease.count <= 0) this.active.delete(mediaId);
  }

  getUrl(mediaId: MediaId): string | undefined {
    return this.active.get(mediaId)?.url;
  }

  refCount(mediaId: MediaId): number {
    return this.active.get(mediaId)?.count ?? 0;
  }
}

type ProbeDecider = (
  file: File,
  signal: AbortSignal,
) => ProbeResult | Promise<ProbeResult>;

class ScriptedProbeDriver implements MediaProbeDriver {
  readonly calls: File[] = [];
  constructor(private readonly decide: ProbeDecider) {}
  async probe(handle: unknown, signal: AbortSignal): Promise<ProbeResult> {
    const file = handle as File;
    this.calls.push(file);
    return this.decide(file, signal);
  }
}

function mp4(
  name: string,
  type = 'video/mp4',
  lastModified = 1700000000000,
): File {
  return new File([`bytes:${name}`], name, { type, lastModified });
}

const READY_8000: ProbeResult = {
  outcome: 'ready',
  durationMs: 8000,
  width: 1280,
  height: 720,
};

interface Harness {
  kernel: KernelInstance;
  urls: FakeUrlRegistry;
  probe: ScriptedProbeDriver;
  controller: LibraryImportController;
}

function setup(decide: ProbeDecider = () => READY_8000): Harness {
  const kernel = createEditorKernel();
  const urls = new FakeUrlRegistry();
  const probe = new ScriptedProbeDriver(decide);
  const services: LibraryServices = {
    probe,
    urls,
    ids: sequentialIds(),
    clock: { now: () => 1700000000000 },
  };
  const controller = createLibraryImportController({ kernel, services });
  return { kernel, urls, probe, controller };
}

describe('importFiles 多选导入（FR-03-2/3，TC-IMP-001）', () => {
  it('3 视频 + 1 非视频：顺序追加、跳过计数、一条 addClips 历史、末片段选中', async () => {
    const durations: Record<string, number> = {
      'f-a.mp4': 8000,
      'f-b.mov': 12000,
      'f-c.webm': 5000,
    };
    const h = setup((file) => ({
      outcome: 'ready',
      durationMs: durations[file.name] ?? 8000,
      width: null,
      height: null,
    }));

    const result = await h.controller.importFiles(
      [
        mp4('f-a.mp4'),
        new File(['x'], 'f-d.txt', { type: 'text/plain' }),
        mp4('f-b.mov', 'video/quicktime'),
        mp4('f-c.webm', 'video/webm'),
      ],
      'file-input',
    );

    expect(result.skippedCount).toBe(1);
    expect(result.importedCount).toBe(3);
    expect(result.dispatched).toBe(true);
    expect(result.source).toBe('file-input');
    expect(result.createdClipIds).toHaveLength(3);

    const clips = h.kernel.getDocument().clips;
    expect(clips.map((c) => c.name)).toEqual([
      'f-a.mp4',
      'f-b.mov',
      'f-c.webm',
    ]);
    // 三片段各持独立 id 与对应 mediaId
    expect(new Set(clips.map((c) => c.id)).size).toBe(3);
    expect(result.acceptedMediaIds).toHaveLength(3);

    // 多选一次 = 一条撤销历史（FR-03-2/TC-UND）
    expect(h.kernel.getHistoryDepth().past).toBe(1);
    // 最后导入片段选中（命令 selectionAfter）
    expect(h.kernel.getSession().selectedClipId).toBe(result.createdClipIds[2]);

    // 探测全部完成：描述符整数毫秒 + 未裁剪片段区间同步真实时长
    expect(h.probe.calls).toHaveLength(3);
    const expected = [8000, 12000, 5000];
    clips.forEach((clip, index) => {
      const mediaId = clip.mediaId as MediaId;
      const descriptor = h.kernel.getMediaDescriptor(mediaId);
      expect(descriptor?.probeState).toBe('ready');
      expect(descriptor?.durationMs).toBe(expected[index]);
      expect(clip.trim.sourceStartMs).toBe(0);
      expect(clip.trim.sourceEndMs).toBe(expected[index]);
      // 每个新资产一次 retain（带 Blob）
      expect(h.urls.refCount(mediaId)).toBe(1);
    });
  });

  it('全部被过滤：不派发命令、无历史、无探测', async () => {
    const h = setup();
    const result = await h.controller.importFiles([
      new File(['a'], 'a.txt', { type: 'text/plain' }),
      new File(['b'], 'b.exe'),
    ]);
    expect(result.dispatched).toBe(false);
    expect(result.importedCount).toBe(0);
    expect(result.skippedCount).toBe(2);
    expect(h.kernel.getDocument().clips).toHaveLength(0);
    expect(h.kernel.getHistoryDepth().past).toBe(0);
    expect(h.probe.calls).toHaveLength(0);
  });

  it('同步段即建 pending 描述符与 [0,5000] 占位片段，await 后才 ready（TC-IMP-004）', async () => {
    let resolveProbe: (r: ProbeResult) => void = () => undefined;
    const h = setup(
      () =>
        new Promise<ProbeResult>((resolve) => {
          resolveProbe = resolve;
        }),
    );

    const pending = h.controller.importFiles([mp4('f-g.mp4')]);
    // 不 await：导入同步段已提交
    const clip = h.kernel.getDocument().clips[0];
    expect(clip).toBeDefined();
    expect(clip?.trim).toEqual({ sourceStartMs: 0, sourceEndMs: 5000 });
    const mediaId = clip?.mediaId as MediaId;
    expect(h.kernel.getMediaDescriptor(mediaId)?.probeState).toBe('pending');

    resolveProbe(READY_8000);
    const result = await pending;
    expect(result.dispatched).toBe(true);
    expect(h.kernel.getMediaDescriptor(mediaId)?.probeState).toBe('ready');
    expect(h.kernel.getMediaDescriptor(mediaId)?.durationMs).toBe(8000);
    expect(h.kernel.getDocument().clips[0]?.trim.sourceEndMs).toBe(8000);
  });
});

describe('探测四态（FR-03-4，TC-IMP-005/006/016/017）', () => {
  it('infinity → unknown-duration：durationMs=null，片段保留 5000 占位且不触发再校验', async () => {
    const h = setup(() => ({
      outcome: 'unknown-duration',
      width: null,
      height: null,
    }));
    await h.controller.importFiles([mp4('f-e.webm')]);
    const clip = h.kernel.getDocument().clips[0];
    const mediaId = clip?.mediaId as MediaId;
    const descriptor = h.kernel.getMediaDescriptor(mediaId);
    expect(descriptor?.probeState).toBe('unknown-duration');
    expect(descriptor?.durationMs).toBeNull();
    expect(clip?.trim.sourceEndMs).toBe(5000);
    // 探测回写不产生历史
    expect(h.kernel.getHistoryDepth().past).toBe(1);
  });

  it('error → failed：标记 failed、durationMs=null、片段保留（不阻断同批）', async () => {
    const h = setup((file) =>
      file.name === 'f-f.avi'
        ? { outcome: 'failed', reason: 'decode-error' }
        : READY_8000,
    );
    await h.controller.importFiles([
      mp4('f-f.avi', 'video/x-msvideo'),
      mp4('f-a.mp4'),
    ]);
    const [failedClip, okClip] = h.kernel.getDocument().clips;
    const failedDescriptor = h.kernel.getMediaDescriptor(
      failedClip?.mediaId as MediaId,
    );
    expect(failedDescriptor?.probeState).toBe('failed');
    expect(failedDescriptor?.durationMs).toBeNull();
    expect(failedClip?.trim.sourceEndMs).toBe(5000);
    const okDescriptor = h.kernel.getMediaDescriptor(
      okClip?.mediaId as MediaId,
    );
    expect(okDescriptor?.probeState).toBe('ready');
  });

  it('7.9997 秒 ε 素材经驱动结果取整为 8000ms（唯一取整边界在 @hrvs/media）', async () => {
    // 控制器只消费 ProbeResult；这里喂入已归类结果验证内核回写链路对整数的依赖。
    const h = setup(() => ({
      outcome: 'ready',
      durationMs: Math.round(7.9997 * 1000),
      width: 1920,
      height: 1080,
    }));
    await h.controller.importFiles([mp4('epsilon.mp4')]);
    const descriptor = h.kernel.getMediaDescriptor(
      h.kernel.getDocument().clips[0]?.mediaId as MediaId,
    );
    expect(descriptor?.durationMs).toBe(8000);
  });
});

describe('探测 ready 裁剪再校验 Toast（FR-03-4 b，TC-IMP-014）', () => {
  it('pending 中用户把 end 改为 4000，ready=3000：钳制 + 冻结文案 + 不入栈', async () => {
    let resolveProbe: (r: ProbeResult) => void = () => undefined;
    const h = setup(
      () =>
        new Promise<ProbeResult>((resolve) => {
          resolveProbe = resolve;
        }),
    );

    const importPromise = h.controller.importFiles([mp4('f-m.mp4')]);
    const clip = h.kernel.getDocument().clips[0];
    expect(clip).toBeDefined();
    const clipId = clip?.id as ClipId;
    const mediaId = clip?.mediaId as MediaId;

    // pending 资产允许裁剪到占位上限内（4000）
    const trim = createTrimClipCommand(
      h.kernel.getDocument(),
      {
        clipId,
        prev: { sourceStartMs: 0, sourceEndMs: 5000 },
        next: { sourceStartMs: 0, sourceEndMs: 4000 },
      },
      h.kernel.getMediaDescriptor(mediaId),
    );
    expect(trim.ok).toBe(true);
    if (trim.ok) h.kernel.dispatch(trim.command);
    expect(h.kernel.getHistoryDepth().past).toBe(2);

    resolveProbe({
      outcome: 'ready',
      durationMs: 3000,
      width: null,
      height: null,
    });
    const result = await importPromise;

    expect(result.adjustedMessages).toEqual([
      '素材「f-m.mp4」实际时长 3.0 秒，裁剪终点已自动调整',
    ]);
    const updated = h.kernel.getDocument().clips[0];
    expect(updated?.trim.sourceEndMs).toBe(3000);
    expect(updated?.trimState).toBe('adjusted');
    expect(updated?.trimAdjustedByProbe).toBe(true);
    // 探测瞬态回写不增加历史条目（仍为 import + trim 两条）
    expect(h.kernel.getHistoryDepth().past).toBe(2);
  });
});

describe('addMediaToTimeline / selectMediaCard（FR-04-4，TC-IMP-003/010）', () => {
  it('连续 + 两次：三片段共享 mediaId、素材池派生仍 1 卡、末片段选中、引用计数 3', async () => {
    const h = setup();
    const first = await h.controller.importFiles([mp4('f-a.mp4')]);
    const mediaId = first.acceptedMediaIds[0] as MediaId;
    expect(h.urls.refCount(mediaId)).toBe(1);

    const id2 = h.controller.addMediaToTimeline(mediaId);
    const id3 = h.controller.addMediaToTimeline(mediaId);
    expect(id2).not.toBeNull();
    expect(id3).not.toBeNull();

    const clips = h.kernel.getDocument().clips;
    expect(clips).toHaveLength(3);
    expect(clips.every((c) => c.mediaId === mediaId)).toBe(true);
    // 各自独立裁剪对象（副本，非共享引用）
    expect(clips[1]?.trim).not.toBe(clips[0]?.trim);
    // ready 资产的新片段直接以真实时长建初始区间
    expect(clips[1]?.trim.sourceEndMs).toBe(8000);
    expect(h.kernel.getSession().selectedClipId).toBe(id3);
    // 每次 + 一条 addClips 历史：import + 2
    expect(h.kernel.getHistoryDepth().past).toBe(3);
    expect(h.urls.refCount(mediaId)).toBe(3);
  });

  it('selectMediaCard：已有同源片段时选中第一条；无片段但有描述符时等价 +', async () => {
    const h = setup();
    const imported = await h.controller.importFiles([
      mp4('a.mp4'),
      mp4('b.mp4'),
    ]);
    const mediaA = imported.acceptedMediaIds[0] as MediaId;
    // 导入后选中的是 B（末片段）
    expect(h.kernel.getSession().selectedClipId).toBe(
      imported.createdClipIds[1],
    );

    const selected = h.controller.selectMediaCard(mediaA);
    expect(selected).toBe(imported.createdClipIds[0]);
    expect(h.kernel.getSession().selectedClipId).toBe(
      imported.createdClipIds[0],
    );

    // 仅有描述符（素材池理论边界）：点击等价 + 追加
    const ghost = 'media_22222222-2222-4222-8222-222222222222' as MediaId;
    h.kernel.dispatchTransient({
      type: 'descriptor-updated',
      media: {
        mediaId: ghost,
        name: 'ghost.mp4',
        mime: 'video/mp4',
        size: 1,
        ext: 'mp4',
        probeState: 'ready',
        durationMs: 4000,
        width: null,
        height: null,
        createdAt: 1,
      },
    });
    const added = h.controller.selectMediaCard(ghost);
    expect(added).not.toBeNull();
    expect(h.kernel.getDocument().clips.at(-1)?.mediaId).toBe(ghost);
    expect(h.kernel.getSession().selectedClipId).toBe(added);

    // 完全未知 mediaId：null 且不写状态
    expect(h.controller.selectMediaCard('media_unknown' as MediaId)).toBeNull();
  });

  it('releaseMediaReference 透传注册表释放（删除片段接线用）', () => {
    const h = setup();
    const mediaId = 'media_x' as MediaId;
    h.controller.releaseMediaReference(mediaId);
    expect(h.urls.releaseCalls).toEqual([mediaId]);
  });
});

describe('同物理文件重复导入（FR-03-6，TC-IMP-012）', () => {
  it('同一 File 再次导入：复用 mediaId、只探测一次、新增片段且引用计数 +1', async () => {
    const h = setup();
    const file = mp4('f-a.mp4');
    const r1 = await h.controller.importFiles([file]);
    const r2 = await h.controller.importFiles([file]);

    const mediaId = r1.acceptedMediaIds[0] as MediaId;
    expect(r2.acceptedMediaIds[0]).toBe(mediaId);
    expect(r2.reusedMediaCount).toBe(1);
    expect(r2.createdClipIds).toHaveLength(1);
    expect(h.kernel.getDocument().clips).toHaveLength(2);
    expect(h.probe.calls).toHaveLength(1);
    expect(h.urls.refCount(mediaId)).toBe(2);
    // 两次导入各一条命令
    expect(h.kernel.getHistoryDepth().past).toBe(2);
  });

  it('不同 File 对象但 name/size/lastModified 相同（再次 setInputFiles）同样去重', async () => {
    const h = setup();
    await h.controller.importFiles([mp4('f-a.mp4')]);
    const again = new File(['bytes:f-a.mp4'], 'f-a.mp4', {
      type: 'video/mp4',
      lastModified: 1700000000000,
    });
    const r2 = await h.controller.importFiles([again]);
    expect(r2.reusedMediaCount).toBe(1);
    expect(h.kernel.getDocument().clips).toHaveLength(2);
    expect(h.probe.calls).toHaveLength(1);
  });
});

describe('LIB-16 reimportMedia：缺失资产同 mediaId 重导（TC-PER-017 延伸）', () => {
  it('同 id 替换 Blob/描述符并探测回写；不新增片段、不入 undo 栈', async () => {
    const h = setup(() => READY_8000);
    const imported = await h.controller.importFiles([mp4('original.mp4')]);
    const mediaId = imported.acceptedMediaIds[0] as MediaId;
    expect(h.kernel.getDocument().clips).toHaveLength(1);
    const historyAfterImport = h.kernel.getHistoryDepth().past;

    const result = await h.controller.reimportMedia(
      mediaId,
      mp4('replacement.mp4'),
    );

    expect(result.ok).toBe(true);
    expect(result.mediaId).toBe(mediaId);
    expect(result.probeState).toBe('ready');
    // 引用同一 mediaId 的片段原样保留（黄标恢复后指向新 Blob），无新增片段/历史。
    const clips = h.kernel.getDocument().clips;
    expect(clips).toHaveLength(1);
    expect(clips[0]?.mediaId).toBe(mediaId);
    expect(h.kernel.getHistoryDepth().past).toBe(historyAfterImport);
    // URL 注册表以同一 mediaId 持有可用 ObjectURL（播放器/卡片恢复源）。
    expect(h.urls.getUrl(mediaId)).toBe(`blob:fake/${mediaId}/1`);
    expect((h.urls.blobs.get(mediaId) as File | undefined)?.name).toBe(
      'replacement.mp4',
    );
    // 描述符按新文件刷新并完成探测回写。
    const descriptor = h.kernel.getMediaDescriptor(mediaId);
    expect(descriptor?.name).toBe('replacement.mp4');
    expect(descriptor?.probeState).toBe('ready');
    expect(descriptor?.durationMs).toBe(8000);
    // 初次导入 + 重导各探测一次。
    expect(h.probe.calls).toHaveLength(2);
  });

  it('启动缺失 mediaId（仅有信封描述符）可直接重导恢复；非视频文件拒绝且不写状态', async () => {
    const h = setup();
    const lostId = 'media_lost_1' as MediaId;
    // 模拟 bootDefaultServices：信封 MediaRef 已灌回内核媒体表，但无 Blob 租约。
    h.kernel.dispatchTransient({
      type: 'descriptor-updated',
      media: {
        mediaId: lostId,
        name: 'lost.mp4',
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
    expect(h.urls.getUrl(lostId)).toBeUndefined();

    const rejected = await h.controller.reimportMedia(
      lostId,
      new File(['x'], 'note.txt', { type: 'text/plain' }),
    );
    expect(rejected).toMatchObject({ ok: false, probeState: null });
    expect(h.urls.getUrl(lostId)).toBeUndefined();
    expect(h.probe.calls).toHaveLength(0);

    const recovered = await h.controller.reimportMedia(
      lostId,
      mp4('found.mp4'),
    );
    expect(recovered.ok).toBe(true);
    expect(h.urls.getUrl(lostId)).toBeDefined();
    expect(h.kernel.getMediaDescriptor(lostId)?.name).toBe('found.mp4');
    // 重导不产生片段（时间轴片段来自恢复文档，而非重导动作）。
    expect(h.kernel.getDocument().clips).toHaveLength(0);
  });
});

describe('dispose（工程关闭/卸载）', () => {
  it('abort 在途探测后 importFiles 仍 resolve，不产生 unhandled rejection', async () => {
    // 与真实 ProbeMediaDriver 一致：外部 abort 经信号让 probe reject AbortError。
    const h = setup(
      (_file, signal) =>
        new Promise<ProbeResult>((_resolve, reject) => {
          signal.addEventListener(
            'abort',
            () => reject(new DOMException('Aborted', 'AbortError')),
            { once: true },
          );
        }),
    );
    const pending = h.controller.importFiles([mp4('never.mp4')]);
    expect(h.kernel.getDocument().clips).toHaveLength(1);
    h.controller.dispose();
    await expect(pending).resolves.toMatchObject({ dispatched: true });
  });
});
