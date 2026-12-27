/**
 * DEV4-02 三类拖放载荷互斥裁决单测（Q1-03 §2.4 TL-08；FR-04-4/FR-08-6；
 * ADR-0005 §2.3）。视频轨 DOM 在 features/timeline（写边界外），故互斥逻辑
 * 收口在本纯模块 + 路由工厂，DEV2-02/DEV5-04 直接接线。
 */
import { describe, expect, it, vi } from 'vitest';

import {
  FILES_TYPE,
  STUDIO_CLIP_MIME,
  STUDIO_MATERIAL_MIME,
  createStudioDropRouter,
  readStudioDropPayload,
  routeStudioDropPayload,
  writeMaterialDragPayload,
} from './dropPayload';
import type { DataTransferLike } from './dropPayload';

function fakeTransfer(init: {
  types?: string[];
  data?: Record<string, string>;
  files?: File[];
}): DataTransferLike {
  const store = new Map(Object.entries(init.data ?? {}));
  return {
    types: init.types ?? [],
    files: init.files ?? [],
    getData: (type: string) => store.get(type) ?? '',
    setData: (type: string, value: string) => {
      store.set(type, value);
    },
  };
}

describe('readStudioDropPayload 三类载荷互斥', () => {
  it('素材载荷：application/x-studio-material → material+mediaId', () => {
    const dt = fakeTransfer({
      types: [STUDIO_MATERIAL_MIME],
      data: { [STUDIO_MATERIAL_MIME]: 'media_abc' },
    });
    expect(readStudioDropPayload(dt)).toEqual({
      kind: 'material',
      mediaId: 'media_abc',
    });
  });

  it('片段载荷：application/x-studio-clip → clip+clipId', () => {
    const dt = fakeTransfer({
      types: [STUDIO_CLIP_MIME],
      data: { [STUDIO_CLIP_MIME]: 'clip_xyz' },
    });
    expect(readStudioDropPayload(dt)).toEqual({
      kind: 'clip',
      clipId: 'clip_xyz',
    });
  });

  it('系统文件：Files + files → os-files 数组', () => {
    const files = [new File(['a'], 'a.mp4', { type: 'video/mp4' })];
    const dt = fakeTransfer({ types: [FILES_TYPE], files });
    const payload = readStudioDropPayload(dt);
    expect(payload.kind).toBe('os-files');
    if (payload.kind === 'os-files') {
      expect(payload.files).toBe(files);
    }
  });

  it('互斥优先级：内部 MIME 与 Files 同时存在时内部胜出（ADR-0005）', () => {
    const files = [new File(['a'], 'a.mp4')];
    const dt = fakeTransfer({
      types: [FILES_TYPE, STUDIO_MATERIAL_MIME],
      data: { [STUDIO_MATERIAL_MIME]: 'media_1' },
      files,
    });
    expect(readStudioDropPayload(dt)).toEqual({
      kind: 'material',
      mediaId: 'media_1',
    });
  });

  it('只有 Files 类型但无文件（如拖入目录）→ empty；空输入 → empty', () => {
    expect(
      readStudioDropPayload(fakeTransfer({ types: [FILES_TYPE] })),
    ).toEqual({
      kind: 'empty',
    });
    expect(readStudioDropPayload(null)).toEqual({ kind: 'empty' });
    expect(readStudioDropPayload(undefined)).toEqual({ kind: 'empty' });
  });

  it('MIME 在 types 但 getData 为空（dragover 保护态）→ 继续回退到文件/empty', () => {
    const dt = fakeTransfer({ types: [STUDIO_MATERIAL_MIME, FILES_TYPE] });
    expect(readStudioDropPayload(dt).kind).toBe('empty');
  });
});

describe('writeMaterialDragPayload（FR-04-4 dragstart 契约）', () => {
  it('写入冻结 MIME 与 mediaId；无 setData 的对象不抛错', () => {
    const setData = vi.fn();
    writeMaterialDragPayload({ getData: () => '', setData }, 'media_42');
    expect(setData).toHaveBeenCalledWith(STUDIO_MATERIAL_MIME, 'media_42');
    expect(() =>
      writeMaterialDragPayload({ getData: () => '' }, 'media_42'),
    ).not.toThrow();
  });
});

describe('routeStudioDropPayload / createStudioDropRouter', () => {
  it('每个类别只路由到对应回调（互斥，不串扰）', () => {
    const onImportFiles = vi.fn();
    const onAddMaterial = vi.fn();
    const onReorderClip = vi.fn();
    const handlers = { onImportFiles, onAddMaterial, onReorderClip };

    routeStudioDropPayload(
      { kind: 'material', mediaId: 'media_1' as never },
      handlers,
    );
    routeStudioDropPayload(
      { kind: 'clip', clipId: 'clip_1' as never },
      handlers,
    );
    const files = [new File(['x'], 'x.mp4')];
    routeStudioDropPayload({ kind: 'os-files', files }, handlers);
    routeStudioDropPayload({ kind: 'empty' }, handlers);

    expect(onAddMaterial).toHaveBeenCalledOnce();
    expect(onAddMaterial).toHaveBeenCalledWith('media_1');
    expect(onReorderClip).toHaveBeenCalledOnce();
    expect(onReorderClip).toHaveBeenCalledWith('clip_1');
    expect(onImportFiles).toHaveBeenCalledOnce();
    expect(onImportFiles).toHaveBeenCalledWith(files);
  });

  it('createStudioDropRouter.handleDrop 裁决并路由，返回载荷供调用方断言', () => {
    const onAddMaterial = vi.fn();
    const router = createStudioDropRouter({ onAddMaterial });
    const payload = router.handleDrop(
      fakeTransfer({
        types: [STUDIO_MATERIAL_MIME],
        data: { [STUDIO_MATERIAL_MIME]: 'media_9' },
      }),
    );
    expect(payload.kind).toBe('material');
    expect(onAddMaterial).toHaveBeenCalledWith('media_9');
    expect(router.handleDrop(null).kind).toBe('empty');
  });
});
