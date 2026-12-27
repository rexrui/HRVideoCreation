/**
 * features/export 单测夹具工厂（非产品代码；仅 *.test.ts 引用）。
 * 手写最小 v2 Project/Clip/Block/MediaRef，字段口径对齐 schema v2。
 */
import type {
  AudioBlock,
  CaptionBlock,
  Clip,
  MediaId,
  MediaRef,
  MusicBlock,
  Project,
} from '@hrvs/core';
import type { ProbeState } from '@hrvs/core';

let clipSeq = 0;
let mediaSeq = 0;
let blockSeq = 0;

export function nextMediaId(): MediaId {
  mediaSeq += 1;
  return `media_${mediaSeq.toString().padStart(4, '0')}` as MediaId;
}

export interface MakeClipOptions {
  readonly name?: string;
  readonly mediaId?: MediaId | null;
  readonly sourceStartMs?: number;
  readonly sourceEndMs?: number;
  readonly kind?: Clip['kind'];
  readonly aiPrompt?: string | null;
  readonly clipVolume?: number;
  readonly clipMuted?: boolean;
}

export function makeClip(options: MakeClipOptions = {}): Clip {
  clipSeq += 1;
  const kind = options.kind ?? 'video';
  const start = options.sourceStartMs ?? 0;
  const end = options.sourceEndMs ?? 3000;
  return {
    id: `clip_${clipSeq.toString().padStart(4, '0')}` as Clip['id'],
    kind,
    name: options.name ?? `片段${clipSeq}`,
    trim: { sourceStartMs: start, sourceEndMs: end },
    mediaId:
      options.mediaId === undefined
        ? kind === 'ai-placeholder'
          ? null
          : nextMediaId()
        : options.mediaId,
    aiPrompt:
      options.aiPrompt === undefined
        ? kind === 'ai-placeholder'
          ? '示例 prompt'
          : null
        : options.aiPrompt,
    trimState: 'confirmed',
    trimAdjustedByProbe: false,
    clipVolume: options.clipVolume ?? 100,
    clipMuted: options.clipMuted ?? false,
  };
}

export function makeDescriptor(
  mediaId: MediaId,
  overrides: Partial<
    Pick<MediaRef, 'probeState' | 'durationMs' | 'width' | 'height' | 'name'>
  > = {},
): MediaRef {
  return {
    mediaId,
    name: overrides.name ?? `${mediaId}.mp4`,
    mime: 'video/mp4',
    size: 1000,
    ext: 'mp4',
    probeState: overrides.probeState ?? 'ready',
    durationMs: overrides.durationMs ?? null,
    width: overrides.width ?? null,
    height: overrides.height ?? null,
    createdAt: 1_700_000_000_000,
  };
}

export function descriptorProbe(
  state: ProbeState,
  dims?: { readonly width: number; readonly height: number },
): Partial<MediaRef> {
  return {
    probeState: state,
    durationMs: state === 'ready' ? 5000 : null,
    width: dims?.width ?? null,
    height: dims?.height ?? null,
  };
}

export function makeMusicBlock(
  musicId: string,
  startMs: number,
  durationMs: number,
  volume = 35,
): MusicBlock {
  blockSeq += 1;
  return {
    id: `blk_${blockSeq.toString().padStart(4, '0')}` as MusicBlock['id'],
    kind: 'music',
    musicId: musicId as MusicBlock['musicId'],
    startMs,
    durationMs,
    volume,
  };
}

export function makeAudioBlock(
  mediaId: MediaId,
  startMs: number,
  durationMs: number,
  extra: Partial<AudioBlock> = {},
): AudioBlock {
  blockSeq += 1;
  return {
    id: `blk_${blockSeq.toString().padStart(4, '0')}` as AudioBlock['id'],
    kind: 'audio',
    mediaId,
    linkedClipId: extra.linkedClipId ?? null,
    sourceStartMs: extra.sourceStartMs ?? 0,
    sourceEndMs: extra.sourceEndMs ?? durationMs,
    startMs,
    durationMs,
    volume: extra.volume ?? 100,
    muted: extra.muted ?? false,
  };
}

export function makeCaptionBlock(
  text: string,
  startMs: number,
  durationMs: number,
  extra: Partial<CaptionBlock> = {},
): CaptionBlock {
  blockSeq += 1;
  return {
    id: `blk_${blockSeq.toString().padStart(4, '0')}` as CaptionBlock['id'],
    kind: 'caption',
    text,
    styleId: extra.styleId ?? null,
    startMs,
    durationMs,
    posX: extra.posX ?? 0.5,
    posY: extra.posY ?? 0.78,
  };
}

export interface MakeProjectOptions {
  readonly name?: string;
  readonly clips?: readonly Clip[];
  readonly musicBlocks?: readonly MusicBlock[];
  readonly audioBlocks?: readonly AudioBlock[];
  readonly captionBlocks?: readonly CaptionBlock[];
}

export function makeProject(options: MakeProjectOptions = {}): Project {
  return {
    id: 'proj_test-0000-0000-0000-000000000001' as Project['id'],
    name: options.name ?? '测试作品',
    clips: options.clips ?? [],
    musicBlocks: options.musicBlocks ?? [],
    audioBlocks: options.audioBlocks ?? [],
    captionBlocks: options.captionBlocks ?? [],
  };
}

/** Map 包装成 preflight 的描述符查找面。 */
export function lookupFrom(descriptors: ReadonlyMap<MediaId, MediaRef>): {
  getDescriptor(mediaId: MediaId): MediaRef | null;
} {
  return {
    getDescriptor: (mediaId) => descriptors.get(mediaId) ?? null,
  };
}
