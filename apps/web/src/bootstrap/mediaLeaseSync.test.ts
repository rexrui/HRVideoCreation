import { describe, expect, it, vi } from 'vitest';

import {
  createAddClipsCommand,
  createDeleteClipsCommand,
  createEditorKernel,
  createSplitClipCommand,
} from '@hrvs/core';
import type { Clip, ClipId, MediaId } from '@hrvs/core';
import { ObjectUrlRegistry } from '@hrvs/media';

import { createMediaLeaseSync } from './mediaLeaseSync';

const M1 = 'media_11111111-1111-4111-8111-111111111111' as MediaId;
const C1 = 'clip_aaaaaaaa-0001-4000-8000-000000000001' as ClipId;
const L1 = 'clip_aaaaaaaa-0002-4000-8000-000000000002' as ClipId;
const R1 = 'clip_aaaaaaaa-0003-4000-8000-000000000003' as ClipId;

function videoClip(id: ClipId, mediaId: MediaId, endMs = 8000): Clip {
  return {
    id,
    kind: 'video',
    name: 'a.webm',
    trim: { sourceStartMs: 0, sourceEndMs: endMs },
    mediaId,
    aiPrompt: null,
    trimState: 'confirmed',
    trimAdjustedByProbe: false,
    clipVolume: 100,
    clipMuted: false,
  };
}

function fakeRegistry(): {
  registry: ObjectUrlRegistry;
  create: ReturnType<typeof vi.fn>;
  revoke: ReturnType<typeof vi.fn>;
} {
  const create = vi.fn(() => `blob:mock-${create.mock.calls.length}`);
  const revoke = vi.fn();
  const registry = new ObjectUrlRegistry({
    urls: { create, revoke },
    unloadTarget: null,
  });
  return { registry, create, revoke };
}

describe('createMediaLeaseSync（片段引用数 ↔ ObjectURL 租约对账）', () => {
  it('split 共享 media 时租约 +1 但复用同一 URL；undo 回退', () => {
    const kernel = createEditorKernel();
    const { registry, create } = fakeRegistry();
    createMediaLeaseSync({ kernel, registry });

    // 导入路径：先 retain(blob) 再 addClips。
    registry.retain(M1, new File(['x'], 'a.webm'));
    const add = createAddClipsCommand([videoClip(C1, M1)]);
    if (!add.ok) throw new Error(add.reason);
    kernel.dispatch(add.command);
    expect(registry.refCount(M1)).toBe(1);
    expect(registry.liveUrlCount()).toBe(1);
    expect(create).toHaveBeenCalledTimes(1);

    const split = createSplitClipCommand(
      kernel.getDocument(),
      C1,
      4000,
      L1,
      R1,
    );
    if (!split.ok) throw new Error(split.reason);
    kernel.dispatch(split.command);

    // 两段共享同一 media：引用数 2，活跃 URL 仍只有一个（不重复 create）。
    expect(kernel.getDocument().clips).toHaveLength(2);
    expect(registry.refCount(M1)).toBe(2);
    expect(registry.liveUrlCount()).toBe(1);
    expect(create).toHaveBeenCalledTimes(1);

    kernel.undo();
    expect(kernel.getDocument().clips).toHaveLength(1);
    expect(registry.refCount(M1)).toBe(1);
    expect(registry.liveUrlCount()).toBe(1);
  });

  it('删除最后引用 → release 归零 revoke URL 但保留 Blob；undo 删除用保留 Blob 重建租约', () => {
    const kernel = createEditorKernel();
    const { registry, create, revoke } = fakeRegistry();
    createMediaLeaseSync({ kernel, registry });
    const blob = new File(['payload'], 'a.webm');

    registry.retain(M1, blob);
    const add = createAddClipsCommand([videoClip(C1, M1)]);
    if (!add.ok) throw new Error(add.reason);
    kernel.dispatch(add.command);

    const del = createDeleteClipsCommand(kernel.getDocument(), [C1]);
    if (!del.ok) throw new Error(del.reason);
    kernel.dispatch(del.command);

    expect(kernel.getDocument().clips).toHaveLength(0);
    expect(registry.refCount(M1)).toBe(0);
    expect(registry.liveUrlCount()).toBe(0);
    expect(revoke).toHaveBeenCalledTimes(1);
    // undo 窗口：Blob 仍保留在注册表（契约 §11）。
    expect(registry.getBlob(M1)).toBe(blob);

    kernel.undo();
    expect(kernel.getDocument().clips).toHaveLength(1);
    expect(registry.refCount(M1)).toBe(1);
    expect(registry.liveUrlCount()).toBe(1);
    // 释放后重建：用保留的 Blob 生成新 URL。
    expect(create).toHaveBeenCalledTimes(2);
  });

  it('dispose 后不再随文档变迁对账', () => {
    const kernel = createEditorKernel();
    const { registry } = fakeRegistry();
    const sync = createMediaLeaseSync({ kernel, registry });

    registry.retain(M1, new File(['x'], 'a.webm'));
    const add = createAddClipsCommand([videoClip(C1, M1)]);
    if (!add.ok) throw new Error(add.reason);
    kernel.dispatch(add.command);
    expect(registry.refCount(M1)).toBe(1);

    sync.dispose();
    const del = createDeleteClipsCommand(kernel.getDocument(), [C1]);
    if (!del.ok) throw new Error(del.reason);
    kernel.dispatch(del.command);

    // 订阅已取消：租约不被自动释放。
    expect(registry.refCount(M1)).toBe(1);
  });

  it('无 Blob 的未知 mediaId 被防御性跳过，不抛 TypeError', () => {
    const kernel = createEditorKernel();
    const { registry } = fakeRegistry();
    createMediaLeaseSync({ kernel, registry });

    // 直接派发引用未导入 media 的片段（异常/恢复缺口场景）。
    const add = createAddClipsCommand([videoClip(C1, M1)]);
    if (!add.ok) throw new Error(add.reason);
    expect(() => kernel.dispatch(add.command)).not.toThrow();
    expect(registry.refCount(M1)).toBe(0);
    expect(registry.liveUrlCount()).toBe(0);
  });
});
