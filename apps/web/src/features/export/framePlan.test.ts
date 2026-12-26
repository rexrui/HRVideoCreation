import { describe, expect, it } from 'vitest';

import type { MediaId } from '@hrvs/core';

import type { ExportCapabilitiesWebCodecs } from './capabilities';
import {
  buildFrameEncodeCommands,
  DEFAULT_KEYFRAME_INTERVAL,
  frameSeekSeconds,
  isKeyFrame,
  planClipSwitches,
  probeLevelForResolution,
  resolveVideoEncoderConfig,
} from './framePlan';
import type { ExportFrame } from './schedule';

function webCodecsCaps(
  configs: Partial<
    Record<
      '720' | '1080',
      { codec: string; width: number; height: number } | null
    >
  > = {},
): ExportCapabilitiesWebCodecs {
  const base = {
    codec: 'avc1.640028',
    width: 720,
    height: 1280,
    bitrate: 4_000_000,
    framerate: 30,
    avcFormat: 'avc' as const,
  };
  return {
    route: 'webcodecs-mp4',
    levels: ['720', '1080'],
    configs: {
      '720': configs['720'] === undefined ? base : (configs['720'] as never),
      '1080':
        configs['1080'] === undefined
          ? { ...base, width: 1080, height: 1920, bitrate: 8_000_000 }
          : (configs['1080'] as never),
    },
    aac: {
      codec: 'mp4a.40.2',
      sampleRate: 48000,
      numberOfChannels: 2,
      bitrate: 128_000,
    },
  };
}

function frame(index: number, clipId = 'clip_1'): ExportFrame {
  return {
    index,
    globalMs: Math.round((index * 1000) / 30),
    clipId: clipId as ExportFrame['clipId'],
    sourceMs: index * 33,
    captions: [],
  };
}

describe('framePlan 关键帧/PTS 命令', () => {
  it('每 60 帧关键帧（0 起），默认间隔常量为 60', () => {
    expect(DEFAULT_KEYFRAME_INTERVAL).toBe(60);
    expect(isKeyFrame(0)).toBe(true);
    expect(isKeyFrame(59)).toBe(false);
    expect(isKeyFrame(60)).toBe(true);
    expect(isKeyFrame(120)).toBe(true);
  });

  it('PTS=round(i×1e6/30)、duration=33333，与 schedule 纯函数一致', () => {
    const commands = buildFrameEncodeCommands(
      [frame(0), frame(1), frame(30)],
      30,
    );
    expect(commands.map((c) => c.timestampUs)).toEqual([0, 33333, 1_000_000]);
    expect(commands.every((c) => c.durationUs === 33333)).toBe(true);
    expect(commands.map((c) => c.keyFrame)).toEqual([true, false, false]);
  });
});

describe('frameSeekSeconds 帧中点 seek 时间（R1）', () => {
  it('取每帧区间中点 (localFrame+0.5)/fps，避开左端点取整回退', () => {
    expect(
      frameSeekSeconds({
        frameIndex: 0,
        clipFirstFrameIndex: 0,
        sourceStartMs: 0,
        fps: 30,
      }),
    ).toBeCloseTo(0.5 / 30, 10);
    expect(
      frameSeekSeconds({
        frameIndex: 1,
        clipFirstFrameIndex: 0,
        sourceStartMs: 0,
        fps: 30,
      }),
    ).toBeCloseTo(1.5 / 30, 10);
    // 跨片段：全局第 30 帧是第二个 clip 首帧（runStart=30），源时间回到 sourceStart+半帧。
    expect(
      frameSeekSeconds({
        frameIndex: 30,
        clipFirstFrameIndex: 30,
        sourceStartMs: 2000,
        fps: 30,
      }),
    ).toBeCloseTo(2 + 0.5 / 30, 10);
    expect(
      frameSeekSeconds({
        frameIndex: 32,
        clipFirstFrameIndex: 30,
        sourceStartMs: 2000,
        fps: 30,
      }),
    ).toBeCloseTo(2 + 2.5 / 30, 10);
  });
});

describe('planClipSwitches 跨片段硬切序列', () => {
  it('相邻同 clip 去重，记录每个 clip 首帧下标与 mediaId', () => {
    const frames = [
      frame(0, 'a'),
      frame(1, 'a'),
      frame(2, 'b'),
      frame(3, 'b'),
      frame(4, 'a'),
    ];
    const mediaIds = new Map<ExportFrame['clipId'], MediaId | null>([
      ['a' as ExportFrame['clipId'], 'media_a' as MediaId],
      ['b' as ExportFrame['clipId'], 'media_b' as MediaId],
    ]);
    expect(planClipSwitches(frames, mediaIds)).toEqual([
      { firstFrameIndex: 0, clipId: 'a', mediaId: 'media_a' },
      { firstFrameIndex: 2, clipId: 'b', mediaId: 'media_b' },
      { firstFrameIndex: 4, clipId: 'a', mediaId: 'media_a' },
    ]);
  });
});

describe('resolveVideoEncoderConfig（R8/R9/码率表）', () => {
  it('9:16 720p：codec 取能力门归一化值，码率 4M，显式 limited BT.709 + avc', () => {
    const config = resolveVideoEncoderConfig(
      webCodecsCaps(),
      { width: 720, height: 1280 },
      '720',
    );
    expect(config).toMatchObject({
      codec: 'avc1.640028',
      width: 720,
      height: 1280,
      bitrate: 4_000_000,
      framerate: 30,
      avc: { format: 'avc' },
      colorSpace: {
        primaries: 'bt709',
        transfer: 'bt709',
        matrix: 'bt709',
        range: 'limited',
      },
    });
  });

  it('16:9 1080p 画布 1920×1080：用画布尺寸而非探测竖屏尺寸，码率 8M', () => {
    const config = resolveVideoEncoderConfig(
      webCodecsCaps(),
      { width: 1920, height: 1080 },
      '1080',
    );
    expect(config.width).toBe(1920);
    expect(config.height).toBe(1080);
    expect(config.bitrate).toBe(8_000_000);
  });

  it('1:1 1080p 1080×1080 与 480 档（随 720 探测、2.5M 码率、854×480 偶数）', () => {
    const square = resolveVideoEncoderConfig(
      webCodecsCaps(),
      { width: 1080, height: 1080 },
      '1080',
    );
    expect(square.width).toBe(1080);

    expect(probeLevelForResolution('480')).toBe('720');
    const sd = resolveVideoEncoderConfig(
      webCodecsCaps(),
      { width: 854, height: 480 },
      '480',
    );
    expect(sd.codec).toBe('avc1.640028');
    expect(sd.bitrate).toBe(2_500_000);
    expect(sd.width).toBe(854);
  });

  it('请求 1080 但能力门无 1080 配置时抛错（不静默降档）', () => {
    const caps = webCodecsCaps({ '1080': null });
    expect(() =>
      resolveVideoEncoderConfig(caps, { width: 1080, height: 1920 }, '1080'),
    ).toThrow(/1080/);
  });
});
