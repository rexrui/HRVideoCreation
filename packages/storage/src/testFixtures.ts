/**
 * storage 包单测共享构造器（仅测试引用；不进包公开出口）。
 * 固定合法 id/时间，保证 DTO 守卫通过与断言确定性。
 */
import type {
  ClipDTO,
  MediaAssetRecord,
  MediaRef,
  ProjectEnvelope,
} from '@hrvs/core';

export const T0 = Date.UTC(2026, 11, 25, 8, 0, 0);

export const MEDIA_1 = 'media_11111111-1111-4111-8111-111111111111' as const;
export const MEDIA_2 = 'media_22222222-2222-4222-8222-222222222222' as const;
export const MEDIA_3 = 'media_33333333-3333-4333-8333-333333333333' as const;
export const CLIP_1 = 'clip_11111111-1111-4111-8111-111111111111' as const;
export const PROJ_1 = 'proj_11111111-1111-4111-8111-111111111111' as const;

/** 顺序 uuid 生成器（合法 v4 形状；第 n 个尾段补零）。 */
export function sequentialIds(start = 0): { next(): string } {
  let n = start;
  return {
    next() {
      n += 1;
      return `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
    },
  };
}

export function makeMediaRef(
  mediaId: string = MEDIA_1,
  over: Partial<MediaRef> = {},
): MediaRef {
  return {
    mediaId: mediaId as MediaRef['mediaId'],
    name: 'opening.mp4',
    mime: 'video/mp4',
    size: 184320,
    ext: 'mp4',
    probeState: 'ready',
    durationMs: 12300,
    width: 1080,
    height: 1920,
    createdAt: T0,
    ...over,
  };
}

export function makeClip(
  mediaId: string | null = MEDIA_1,
  over: Partial<ClipDTO> = {},
): ClipDTO {
  return {
    id: CLIP_1 as ClipDTO['id'],
    kind: 'video',
    name: 'opening.mp4',
    startMs: 0,
    endMs: 8200,
    mediaId: mediaId as ClipDTO['mediaId'],
    aiPrompt: null,
    trimState: 'confirmed',
    trimAdjustedByProbe: false,
    ...over,
  };
}

export function makeEnvelope(
  over: Partial<ProjectEnvelope> = {},
  now: number = T0,
): ProjectEnvelope {
  const iso = new Date(now).toISOString();
  return {
    schemaVersion: 1,
    kind: 'editor',
    id: PROJ_1 as ProjectEnvelope['id'],
    name: '演示作品A',
    merchant: { id: 'demo', name: '演示商家' },
    clips: [],
    media: [],
    musicId: 'music-upbeat-commerce',
    volume: 40,
    caption: '夏季大促',
    styleId: 'fx-neon-outline',
    createdAt: iso,
    updatedAt: iso,
    ...over,
  };
}

export function makeAssetRecord(
  mediaId: string = MEDIA_1,
  over: Partial<MediaAssetRecord> = {},
): MediaAssetRecord {
  return {
    mediaId: mediaId as MediaAssetRecord['mediaId'],
    name: 'opening.mp4',
    mime: 'video/mp4',
    size: 184320,
    ext: 'mp4',
    durationMs: 12300,
    width: 1080,
    height: 1920,
    probeState: 'ready',
    createdAt: T0,
    orphanedAt: null,
    ...over,
  };
}

export function makeBlob(
  bytes: number[] = [1, 2, 3],
  type = 'video/mp4',
): Blob {
  return new Blob([new Uint8Array(bytes)], { type });
}
