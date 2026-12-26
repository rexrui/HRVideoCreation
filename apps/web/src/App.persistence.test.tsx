/**
 * App 持久化装配测试（DEV5-04 最终装配；G1 合流检查项②）：
 * 真实 <App> 树内仅一个 PersistenceProvider/AutosaveController——内核文档变迁经
 * 唯一 KernelAutosaveBridge 触发 trailing 自动保存并把 SaveStatusPill 推到 saved；
 * 顶栏保存按钮接真实 saveSnapshot 命令。
 */
import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import {
  createAddCaptionBlockCommand,
  createAddClipsCommand,
} from '@hrvs/core';
import type {
  BlockId,
  Clip,
  MediaId,
  ProjectStoragePort,
  SavedProjectMeta,
} from '@hrvs/core';
import { ObjectUrlRegistry } from '@hrvs/media';

import { App } from './App';
import { createDefaultServices } from './bootstrap';

function fakeStorage(): ProjectStoragePort & {
  saveCurrent: ReturnType<typeof vi.fn>;
  saveSnapshot: ReturnType<typeof vi.fn>;
} {
  return {
    loadCurrent: vi.fn(async () => null),
    saveCurrent: vi.fn(async () => undefined),
    saveSnapshot: vi.fn(async (): Promise<SavedProjectMeta> => ({
      id: 'proj_snapshot' as SavedProjectMeta['id'],
      updatedAt: new Date().toISOString(),
      evictedSnapshotIds: [],
    })),
    deleteProject: vi.fn(async () => undefined),
    getAsset: vi.fn(async () => null),
    putAsset: vi.fn(async () => undefined),
    releaseAssets: vi.fn(async () => undefined),
    onPersistState: vi.fn(() => () => undefined),
  };
}

function fakeRegistry(): ObjectUrlRegistry {
  return new ObjectUrlRegistry({
    urls: { create: () => 'blob:app-persist', revoke: vi.fn() },
    unloadTarget: null,
  });
}

describe('App 持久化总开关（唯一 Provider/Autosave + 顶栏命令）', () => {
  it('文档变迁经唯一桥自动保存 __current__，Pill idle→saved；保存按钮触发快照', async () => {
    const user = userEvent.setup();
    const storage = fakeStorage();
    const services = createDefaultServices({
      storage,
      registry: fakeRegistry(),
      attachDebugSurface: false,
    });

    render(<App services={services} />);

    // 四态 Pill 已挂载且全树唯一（role=status）。
    const pill = screen.getByTestId('studio-storage-save-state');
    expect(pill).toHaveAttribute('data-state', 'idle');
    expect(screen.getAllByTestId('studio-storage-save-state')).toHaveLength(1);

    // 一次字幕块文本提交 = 一次文档变迁 → 桥 schedule → 1000ms trailing 后 saveCurrent 一次。
    act(() => {
      const clipId = `clip_${globalThis.crypto.randomUUID()}` as Clip['id'];
      const blockId = `blk_${globalThis.crypto.randomUUID()}` as BlockId;
      const addClip = createAddClipsCommand([
        {
          id: clipId,
          kind: 'video',
          name: 'a.mp4',
          trim: { sourceStartMs: 0, sourceEndMs: 5000 },
          mediaId: null,
          aiPrompt: null,
          trimState: 'confirmed',
          trimAdjustedByProbe: false,
          clipVolume: 100,
          clipMuted: false,
        },
      ]);
      if (addClip.ok) services.kernel.dispatch(addClip.command);
      const addBlock = createAddCaptionBlockCommand(
        services.kernel.getDocument(),
        {
          id: blockId,
          kind: 'caption',
          text: '',
          styleId: null,
          startMs: 0,
          durationMs: 3000,
          posX: 0.5,
          posY: 0.78,
        },
      );
      if (addBlock.ok) services.kernel.dispatch(addBlock.command);
      const session = services.kernel.beginEdit('setCaptionBlockText', {
        blockId,
      });
      services.kernel.changeEdit(session, '自动保存字幕');
      services.kernel.commitEdit(session);
    });

    await vi.waitFor(
      () => expect(storage.saveCurrent).toHaveBeenCalledTimes(1),
      { timeout: 3000 },
    );
    await vi.waitFor(() => expect(pill).toHaveAttribute('data-state', 'saved'));
    // M1.5：字幕落在 captionBlocks 首块（兼容命令经内核 EditSession 建块）。
    const firstCall = storage.saveCurrent.mock.calls[0]?.[0] as {
      captionBlocks?: ReadonlyArray<{ text?: string }>;
    };
    expect(firstCall.captionBlocks?.[0]?.text).toBe('自动保存字幕');

    // 顶栏「保存作品」：空 clips 时 saveCurrentProject 拦截为空（不调 saveSnapshot）；
    // 先造一个片段再点，验证真实快照命令接线。
    act(() => {
      const clip: Clip = {
        id: `clip_${globalThis.crypto.randomUUID()}` as Clip['id'],
        kind: 'video',
        name: 'demo-a.mp4',
        trim: { sourceStartMs: 0, sourceEndMs: 5000 },
        mediaId: `media_${globalThis.crypto.randomUUID()}` as MediaId,
        aiPrompt: null,
        trimState: 'confirmed',
        trimAdjustedByProbe: false,
        clipVolume: 100,
        clipMuted: false,
      };
      const result = createAddClipsCommand([clip]);
      if (!result.ok) throw new Error(result.reason);
      services.kernel.dispatch(result.command);
    });
    await user.click(screen.getByTestId('studio-save-button'));
    await vi.waitFor(() =>
      expect(storage.saveSnapshot).toHaveBeenCalledTimes(1),
    );

    // 落定保存链路尾部的 Pill/Toast 状态更新，避免用例结束后的 act 告警。
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  });
});
