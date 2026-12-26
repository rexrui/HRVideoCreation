/**
 * 导出 JSON 单测（TC-PER-012/013/014/015；FR-14-2 逐字字段集 + 缩进 +
 * 下载 URL 短租约立即释放）。
 */
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { MediaId, MediaRef, Project } from '@hrvs/core';

import {
  EXPORT_JSON_FILENAME,
  buildExportJson,
  createRegistryJsonDownloader,
  exportProjectJson,
} from './exportProject';
import { MEDIA_1 } from './testHelpers';
import type { TempUrlOwner } from './types';

const M1 = MEDIA_1 as MediaId;

function mediaRef(over: Partial<MediaRef> = {}): MediaRef {
  return {
    mediaId: M1,
    name: 'opening.mp4',
    mime: 'video/mp4',
    size: 100,
    ext: 'mp4',
    probeState: 'ready',
    durationMs: 12300,
    width: 1080,
    height: 1920,
    createdAt: 1766649600000,
    ...over,
  };
}

function docWithClip(): Project {
  return {
    id: 'proj_11111111-1111-4111-8111-111111111111' as Project['id'],
    name: '演示作品A',
    clips: [
      {
        id: 'clip_11111111-1111-4111-8111-111111111111' as Project['clips'][number]['id'],
        kind: 'video',
        name: 'opening.mp4',
        trim: { sourceStartMs: 0, sourceEndMs: 8200 },
        mediaId: M1,
        aiPrompt: null,
        trimState: 'confirmed',
        trimAdjustedByProbe: false,
        clipVolume: 100,
        clipMuted: false,
      },
    ],
    musicBlocks: [
      {
        id: 'blk_11111111-1111-4111-8111-111111111111',
        kind: 'music' as const,
        musicId: 'music-brand-prelude' as never,
        startMs: 0,
        durationMs: 8200,
        volume: 40,
      },
    ],
    audioBlocks: [],
    captionBlocks: [
      {
        id: 'blk_22222222-2222-4222-8222-222222222222',
        kind: 'caption' as const,
        text: '夏季大促',
        styleId: 'fx-neon-outline' as never,
        startMs: 0,
        durationMs: 8200,
        posX: 0.5,
        posY: 0.78,
      },
    ],
  };
}

describe('buildExportJson（FR-14-2 字段集/缩进/时长口径，M1.5 v2）', () => {
  it('非空工程：6 个顶层字段，块数组剥除 id/linkedClipId，2 空格缩进', () => {
    const json = buildExportJson({
      doc: docWithClip(),
      media: new Map([[M1, mediaRef()]]),
    });
    expect(json.startsWith('{\n  "schemaVersion": 2,\n  "name"')).toBe(true);
    const parsed = JSON.parse(json) as Record<string, unknown>;
    expect(Object.keys(parsed).sort()).toEqual(
      [
        'audioBlocks',
        'captionBlocks',
        'clips',
        'musicBlocks',
        'name',
        'schemaVersion',
      ].sort(),
    );
    expect(parsed).not.toHaveProperty('id');
    expect(parsed).not.toHaveProperty('merchant');
    expect(parsed).not.toHaveProperty('createdAt');
    expect(parsed).not.toHaveProperty('updatedAt');
    expect(parsed).not.toHaveProperty('media');
    expect(parsed).not.toHaveProperty('probeState');

    const musicBlock = (
      parsed.musicBlocks as Array<Record<string, unknown>>
    )[0]!;
    expect(Object.keys(musicBlock).sort()).toEqual(
      ['durationMs', 'musicId', 'startMs', 'volume'].sort(),
    );
    expect(musicBlock).not.toHaveProperty('id');
    const captionBlock = (
      parsed.captionBlocks as Array<Record<string, unknown>>
    )[0]!;
    expect(captionBlock).toEqual({
      text: '夏季大促',
      styleId: 'fx-neon-outline',
      startMs: 0,
      durationMs: 8200,
      posX: 0.5,
      posY: 0.78,
    });

    const clip = (parsed.clips as Array<Record<string, unknown>>)[0]!;
    expect(Object.keys(clip).sort()).toEqual(
      ['durationMs', 'endMs', 'name', 'startMs'].sort(),
    );
    expect(clip).toEqual({
      name: 'opening.mp4',
      durationMs: 12300,
      startMs: 0,
      endMs: 8200,
    });
    expect(json).toContain('\n  "clips": [\n    {\n      "name"');
  });

  it('pending/unknown/failed 素材时长取占位 5000（不伪造真实时长）', () => {
    for (const state of ['pending', 'unknown-duration', 'failed'] as const) {
      const json = buildExportJson({
        doc: docWithClip(),
        media: new Map([
          [M1, mediaRef({ probeState: state, durationMs: null })],
        ]),
      });
      const clip = JSON.parse(json).clips[0] as { durationMs: number };
      expect(clip.durationMs).toBe(5000);
    }
  });

  it('空工程允许导出 clips=[]（TC-PER-013）', () => {
    const doc: Project = {
      ...docWithClip(),
      clips: [],
    };
    const json = buildExportJson({ doc, media: new Map() });
    const parsed = JSON.parse(json) as { clips: unknown[] };
    expect(parsed.clips).toEqual([]);
  });
});

describe('exportProjectJson + 注册表下载器（TC-PER-012/015）', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('调用下载器时文件名逐字冻结、内容为缩进 JSON', async () => {
    const downloadJson = vi.fn<
      (filename: string, text: string) => Promise<void>
    >(async () => undefined);
    const result = await exportProjectJson({
      source: () => ({
        doc: docWithClip(),
        media: new Map([[M1, mediaRef()]]),
      }),
      downloader: { downloadJson },
    });
    expect(result.filename).toBe(EXPORT_JSON_FILENAME);
    expect(EXPORT_JSON_FILENAME).toBe('AI视频创作工具_编辑方案.json');
    expect(downloadJson).toHaveBeenCalledTimes(1);
    const [filename, text] = downloadJson.mock.calls[0]!;
    expect(filename).toBe('AI视频创作工具_编辑方案.json');
    expect(typeof text).toBe('string');
    expect(() => JSON.parse(text as string)).not.toThrow();
  });

  it('createRegistryJsonDownloader：经 withTempUrl 点击后立即释放 URL（TC-PER-015）', async () => {
    const used: string[] = [];
    const revoked: string[] = [];
    const owner: TempUrlOwner = {
      withTempUrl: async <T>(
        blob: Blob,
        consume: (url: string) => T | Promise<T>,
      ): Promise<T> => {
        expect(blob).toBeInstanceOf(Blob);
        const url = 'blob:fake-export-url';
        used.push(url);
        try {
          return await consume(url);
        } finally {
          revoked.push(url);
        }
      },
    };
    const withTempUrlSpy = vi.spyOn(owner, 'withTempUrl');
    const clickSpy = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(() => undefined);

    const downloader = createRegistryJsonDownloader(owner);
    await downloader.downloadJson(EXPORT_JSON_FILENAME, '{"schemaVersion":1}');

    expect(withTempUrlSpy).toHaveBeenCalledTimes(1);
    expect(clickSpy).toHaveBeenCalledTimes(1);
    const anchor = clickSpy.mock.instances[0] as unknown as HTMLAnchorElement;
    expect(anchor.download).toBe(EXPORT_JSON_FILENAME);
    expect(anchor.href).toContain('blob:fake-export-url');
    // await 返回时临时 URL 已立即 revoke（不等 1s 悬挂）。
    expect(used).toEqual(['blob:fake-export-url']);
    expect(revoked).toEqual(['blob:fake-export-url']);
  });
});
