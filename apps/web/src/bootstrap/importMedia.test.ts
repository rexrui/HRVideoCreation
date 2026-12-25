import { describe, expect, it, vi } from 'vitest';

import { createEditorKernel } from '@hrvs/core';
import type { MediaProbeDriver, ProbeResult } from '@hrvs/core';
import { ObjectUrlRegistry } from '@hrvs/media';

import { createMediaImporter, isVideoFile } from './importMedia';

function sequenceIds(): { next(): string } {
  let n = 0;
  return { next: () => `uuid-${++n}` };
}

function fakeRegistry(): ObjectUrlRegistry {
  return new ObjectUrlRegistry({
    urls: {
      create: () => `blob:mock-${Math.random()}`,
      revoke: vi.fn(),
    },
    unloadTarget: null,
  });
}

function driverReturning(result: ProbeResult): MediaProbeDriver & {
  probe: ReturnType<typeof vi.fn>;
} {
  return {
    probe: vi.fn(async () => result),
  };
}

function makeImporter(driver: MediaProbeDriver) {
  const kernel = createEditorKernel();
  const registry = fakeRegistry();
  const ids = sequenceIds();
  const importer = createMediaImporter({
    kernel,
    driver,
    registry,
    ids,
    clock: { now: () => 1_700_000_000_000 },
  });
  return { kernel, registry, importer };
}

describe('isVideoFile（导入类型收窄）', () => {
  it('video/* MIME 与白名单扩展名（含空 MIME 的 mkv）接受，txt 拒绝', () => {
    expect(isVideoFile(new File([], 'a.mp4', { type: 'video/mp4' }))).toBe(
      true,
    );
    expect(
      isVideoFile(new File([], 'a.mov', { type: 'video/quicktime' })),
    ).toBe(true);
    expect(isVideoFile(new File([], 'a.mkv', { type: '' }))).toBe(true);
    expect(isVideoFile(new File([], 'a.avi', { type: '' }))).toBe(true);
    expect(isVideoFile(new File([], 'notes.txt', { type: 'text/plain' }))).toBe(
      false,
    );
  });
});

describe('createMediaImporter（DEV5-04 导入→探测→内核回写）', () => {
  it('ready：片段立即上轨，探测后描述符 ready 且占位区间收敛为真实时长', async () => {
    const driver = driverReturning({
      outcome: 'ready',
      durationMs: 8000,
      width: 1280,
      height: 720,
    });
    const { kernel, registry, importer } = makeImporter(driver);
    const file = new File(['payload'], 'demo-a.mp4', { type: 'video/mp4' });

    const outcome = await importer.importFiles([file]);

    expect(outcome).toEqual({
      accepted: 1,
      skippedCount: 0,
      failedCount: 0,
      clipIds: ['clip_uuid-2'],
    });
    expect(driver.probe).toHaveBeenCalledTimes(1);
    expect(driver.probe.mock.calls[0]?.[0]).toBe(file);

    const doc = kernel.getDocument();
    expect(doc.clips).toHaveLength(1);
    const clip = doc.clips[0];
    expect(clip?.id).toBe('clip_uuid-2');
    expect(clip?.mediaId).toBe('media_uuid-1');
    expect(clip?.name).toBe('demo-a.mp4');
    // §5.3 分支 1：untrimmed 占位 [0,5000] → [0,8000]，转 confirmed。
    expect(clip?.trim).toEqual({ sourceStartMs: 0, sourceEndMs: 8000 });
    expect(clip?.trimState).toBe('confirmed');

    const descriptor = kernel.getMediaDescriptor('media_uuid-1');
    expect(descriptor).toMatchObject({
      mediaId: 'media_uuid-1',
      name: 'demo-a.mp4',
      mime: 'video/mp4',
      size: file.size,
      ext: 'mp4',
      probeState: 'ready',
      durationMs: 8000,
      width: 1280,
      height: 720,
      createdAt: 1_700_000_000_000,
    });

    // 导入即 retain：一个活跃 ObjectURL 租约，Blob 保留供播放器/IDB。
    expect(registry.liveUrlCount()).toBe(1);
    expect(registry.getBlob('media_uuid-1')).toBe(file);
  });

  it('混合 txt + mp4：txt 计入 skippedCount 且不探测', async () => {
    const driver = driverReturning({
      outcome: 'ready',
      durationMs: 5000,
      width: 640,
      height: 360,
    });
    const { kernel, importer } = makeImporter(driver);

    const outcome = await importer.importFiles([
      new File(['x'], 'notes.txt', { type: 'text/plain' }),
      new File(['y'], 'clip-b.webm', { type: 'video/webm' }),
    ]);

    expect(outcome.accepted).toBe(1);
    expect(outcome.skippedCount).toBe(1);
    expect(driver.probe).toHaveBeenCalledTimes(1);
    expect(kernel.getDocument().clips).toHaveLength(1);
  });

  it('failed：描述符落 failed，不触发裁剪再校验（片段保持占位区间）', async () => {
    const driver = driverReturning({
      outcome: 'failed',
      reason: 'timeout',
    });
    const { kernel, importer } = makeImporter(driver);

    const outcome = await importer.importFiles([
      new File(['x'], 'broken.mp4', { type: 'video/mp4' }),
    ]);

    expect(outcome.failedCount).toBe(1);
    const clip = kernel.getDocument().clips[0];
    expect(clip?.trim).toEqual({ sourceStartMs: 0, sourceEndMs: 5000 });
    expect(clip?.trimState).toBe('untrimmed');
    expect(kernel.getMediaDescriptor(clip?.mediaId ?? '')?.probeState).toBe(
      'failed',
    );
  });

  it('unknown-duration：描述符落 unknown-duration，同样不改占位区间', async () => {
    const driver = driverReturning({
      outcome: 'unknown-duration',
      width: null,
      height: null,
    });
    const { kernel, importer } = makeImporter(driver);

    await importer.importFiles([new File(['x'], 'mystery.mkv', { type: '' })]);

    const clip = kernel.getDocument().clips[0];
    expect(clip?.trim.sourceEndMs).toBe(5000);
    expect(kernel.getMediaDescriptor(clip?.mediaId ?? '')?.probeState).toBe(
      'unknown-duration',
    );
  });

  it('addClips 命令入历史：导入后可 undo 移除片段', async () => {
    const driver = driverReturning({
      outcome: 'ready',
      durationMs: 4000,
      width: null,
      height: null,
    });
    const { kernel, importer } = makeImporter(driver);

    await importer.importFiles([
      new File(['x'], 'c.mp4', { type: 'video/mp4' }),
    ]);
    expect(kernel.canUndo()).toBe(true);

    kernel.undo();
    expect(kernel.getDocument().clips).toHaveLength(0);
    kernel.redo();
    expect(kernel.getDocument().clips).toHaveLength(1);
  });
});
