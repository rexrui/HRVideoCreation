import { describe, expect, it } from 'vitest';

import {
  buildExportSchedule,
  frameDurationUs,
  frameTimestampUs,
} from './schedule';
import {
  makeAudioBlock,
  makeCaptionBlock,
  makeClip,
  makeMusicBlock,
  makeProject,
  nextMediaId,
} from './testFixtures';

describe('buildExportSchedule — 空工程', () => {
  it('frameCount=0、frames=[]、audioSegments=[]', () => {
    const schedule = buildExportSchedule(makeProject(), '9:16');
    expect(schedule).toMatchObject({
      ratio: '9:16',
      fps: 30,
      totalMs: 0,
      frameCount: 0,
      frames: [],
      audioSegments: [],
    });
  });

  it('非法 fps 抛错', () => {
    expect(() => buildExportSchedule(makeProject(), '9:16', 0)).toThrow();
    expect(() => buildExportSchedule(makeProject(), '9:16', -3)).toThrow();
  });
});

describe('buildExportSchedule — 多片段连续时间轴与帧边界', () => {
  it('两片段 3000+2000：totalMs=5000、150 帧；边界帧归右片段且 sourceMs 连续换算', () => {
    const clip1 = makeClip({
      name: '第一段',
      sourceStartMs: 0,
      sourceEndMs: 3000,
    });
    const clip2 = makeClip({
      name: '第二段',
      sourceStartMs: 1000,
      sourceEndMs: 3000, // 裁剪时长 2000
    });
    const doc = makeProject({ clips: [clip1, clip2] });
    const schedule = buildExportSchedule(doc, '9:16');

    expect(schedule.totalMs).toBe(5000);
    expect(schedule.frameCount).toBe(150);
    expect(schedule.frames).toHaveLength(150);

    // 首帧
    expect(schedule.frames[0]).toMatchObject({
      index: 0,
      globalMs: 0,
      clipId: clip1.id,
      sourceMs: 0,
    });

    // i=89 → round(2966.667)=2967，仍在片段1，sourceMs=2967
    const f89 = schedule.frames[89]!;
    expect(f89.globalMs).toBe(2967);
    expect(f89.clipId).toBe(clip1.id);
    expect(f89.sourceMs).toBe(2967);

    // i=90 → globalMs=3000，左闭右开边界归片段2；sourceMs=sourceStart(1000)+0
    const f90 = schedule.frames[90]!;
    expect(f90.globalMs).toBe(3000);
    expect(f90.clipId).toBe(clip2.id);
    expect(f90.sourceMs).toBe(1000);

    // i=100 → globalMs=3333，片段2 内 333ms
    const f100 = schedule.frames[100]!;
    expect(f100.clipId).toBe(clip2.id);
    expect(f100.sourceMs).toBe(1333);

    // 末帧 i=149 → round(4966.667)=4967 < totalMs
    const last = schedule.frames[149]!;
    expect(last.globalMs).toBe(4967);
    expect(last.clipId).toBe(clip2.id);
    expect(last.sourceMs).toBe(2967);
  });

  it('帧 globalMs 单调递增且步长为 33/34ms（round(i*1000/30)）', () => {
    const doc = makeProject({ clips: [makeClip({ sourceEndMs: 1000 })] });
    const schedule = buildExportSchedule(doc, '16:9');
    const globals = schedule.frames.map((f) => f.globalMs);
    for (let i = 1; i < globals.length; i += 1) {
      expect(globals[i]! - globals[i - 1]!).toBeGreaterThanOrEqual(33);
      expect(globals[i]! - globals[i - 1]!).toBeLessThanOrEqual(34);
    }
  });
});

describe('buildExportSchedule — captionBlocks 命中（含 start 不含 end、数组序 z、空文本排除）', () => {
  it('跨段字幕 [2500,3500)：2500 命中、3500 不命中；字段与 z 序正确', () => {
    const clip1 = makeClip({ sourceStartMs: 0, sourceEndMs: 3000 });
    const clip2 = makeClip({ sourceStartMs: 0, sourceEndMs: 3000 });
    const cap = makeCaptionBlock('跨段花字', 2500, 1000, {
      styleId: 'fx-explosive-pop',
      posX: 0.3,
      posY: 0.6,
    });
    const doc = makeProject({ clips: [clip1, clip2], captionBlocks: [cap] });
    const schedule = buildExportSchedule(doc, '9:16');

    const at2500 = schedule.frames.find((f) => f.globalMs === 2500);
    expect(at2500?.captions).toHaveLength(1);
    expect(at2500?.captions[0]).toMatchObject({
      text: '跨段花字',
      styleId: 'fx-explosive-pop',
      posX: 0.3,
      posY: 0.6,
      z: 0,
    });

    // 帧 globalMs=3500（i=105）在区间右端，左闭右开不命中。
    const at3500 = schedule.frames.find((f) => f.globalMs === 3500);
    expect(at3500?.captions ?? []).toHaveLength(0);

    // 区间内其他帧都命中。
    const inside = schedule.frames.filter(
      (f) => f.globalMs >= 2500 && f.globalMs < 3500,
    );
    expect(inside.length).toBeGreaterThan(0);
    expect(inside.every((f) => f.captions.length === 1)).toBe(true);
  });

  it('重叠多块按数组序给 z；空/空白文本块排除', () => {
    const clip = makeClip({ sourceEndMs: 2000 });
    const empty = makeCaptionBlock('   ', 0, 2000);
    const c0 = makeCaptionBlock('底层', 0, 2000);
    const c1 = makeCaptionBlock('上层', 0, 2000);
    const doc = makeProject({
      clips: [clip],
      captionBlocks: [empty, c0, c1],
    });
    const schedule = buildExportSchedule(doc, '1:1');
    const first = schedule.frames[0]!;
    expect(first.captions.map((c) => c.text)).toEqual(['底层', '上层']);
    expect(first.captions.map((c) => c.z)).toEqual([1, 2]);
  });
});

describe('buildExportSchedule — audioSegments', () => {
  it('片段原音段：全局起点/源区间/音量/静音', () => {
    const clip = makeClip({
      sourceStartMs: 500,
      sourceEndMs: 3500,
      clipVolume: 40,
      clipMuted: true,
    });
    const schedule = buildExportSchedule(
      makeProject({ clips: [clip] }),
      '9:16',
    );
    const original = schedule.audioSegments.find(
      (s) => s.kind === 'clip-original',
    );
    expect(original).toMatchObject({
      kind: 'clip-original',
      clipId: clip.id,
      mediaId: clip.mediaId,
      startMs: 0,
      durationMs: 3000,
      sourceStartMs: 500,
      sourceEndMs: 3500,
      volume: 40,
      muted: true,
    });
  });

  it('ai-placeholder 不出原音段', () => {
    const ai = makeClip({ kind: 'ai-placeholder' });
    const schedule = buildExportSchedule(makeProject({ clips: [ai] }), '9:16');
    expect(schedule.audioSegments).toEqual([]);
  });

  it('分离音频块段：时间轴偏移与源区间独立', () => {
    const mediaId = nextMediaId();
    const block = makeAudioBlock(mediaId, 1200, 800, {
      sourceStartMs: 2000,
      sourceEndMs: 2800,
      volume: 60,
    });
    const schedule = buildExportSchedule(
      makeProject({ audioBlocks: [block] }),
      '9:16',
    );
    expect(schedule.audioSegments[0]).toMatchObject({
      kind: 'detached-audio',
      blockId: block.id,
      mediaId,
      startMs: 1200,
      durationMs: 800,
      sourceStartMs: 2000,
      sourceEndMs: 2800,
      volume: 60,
      muted: false,
    });
  });

  it('music 段：bpm96 单曲周期 10s；25s 块 → 2 整周期 + 5s 余数、需铺 3 遍', () => {
    // music-brand-prelude bpm=96 → beat=0.625s，cycle=16 拍=10s。
    const block = makeMusicBlock('music-brand-prelude', 0, 25_000, 35);
    const schedule = buildExportSchedule(
      makeProject({ musicBlocks: [block] }),
      '9:16',
    );
    const music = schedule.audioSegments.find((s) => s.kind === 'music');
    expect(music).toMatchObject({
      kind: 'music',
      blockId: block.id,
      musicId: 'music-brand-prelude',
      startMs: 0,
      durationMs: 25_000,
      volume: 35,
      bpm: 96,
      cycleSeconds: 10,
      cycleMs: 10_000,
      fullCycles: 2,
      remainderMs: 5000,
      cycleCount: 3,
    });
  });

  it('music 短于一周期：fullCycles=0、cycleCount=1、余数=块时长', () => {
    const block = makeMusicBlock('music-brand-prelude', 2000, 4000);
    const schedule = buildExportSchedule(
      makeProject({ musicBlocks: [block] }),
      '9:16',
    );
    const music = schedule.audioSegments.find((s) => s.kind === 'music');
    expect(music).toMatchObject({
      startMs: 2000,
      fullCycles: 0,
      remainderMs: 4000,
      cycleCount: 1,
    });
  });

  it('music 恰为整数周期：余数 0', () => {
    const block = makeMusicBlock('music-brand-prelude', 0, 20_000);
    const schedule = buildExportSchedule(
      makeProject({ musicBlocks: [block] }),
      '9:16',
    );
    const music = schedule.audioSegments.find((s) => s.kind === 'music');
    expect(music).toMatchObject({
      fullCycles: 2,
      remainderMs: 0,
      cycleCount: 2,
    });
  });

  it('三类音频段按 原音→分离→配乐 顺序汇总', () => {
    const video = makeClip();
    const detached = makeAudioBlock(nextMediaId(), 0, 500);
    const music = makeMusicBlock('music-soft-ambient', 0, 500);
    const schedule = buildExportSchedule(
      makeProject({
        clips: [video],
        audioBlocks: [detached],
        musicBlocks: [music],
      }),
      '9:16',
    );
    expect(schedule.audioSegments.map((s) => s.kind)).toEqual([
      'clip-original',
      'detached-audio',
      'music',
    ]);
  });
});

describe('帧时间戳规则（ADR-0012 §3.3：i/fps 微秒）', () => {
  it('frameTimestampUs / frameDurationUs 30fps', () => {
    expect(frameTimestampUs(0)).toBe(0);
    expect(frameTimestampUs(1)).toBe(33_333);
    expect(frameTimestampUs(30)).toBe(1_000_000);
    expect(frameDurationUs(30)).toBe(33_333);
  });
});
