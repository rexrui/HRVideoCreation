import { describe, expect, it } from 'vitest';

import type { ExportCapabilities } from './capabilities';
import {
  PREFLIGHT_MESSAGES,
  preflightExport,
  summarizePreflight,
} from './preflight';
import {
  descriptorProbe,
  lookupFrom,
  makeAudioBlock,
  makeClip,
  makeDescriptor,
  makeProject,
  nextMediaId,
} from './testFixtures';
import type { MediaRef } from '@hrvs/core';

const WC: ExportCapabilities = {
  route: 'webcodecs-mp4',
  levels: ['720'],
  configs: { '720': null, '1080': null },
  aac: {
    codec: 'mp4a.40.2',
    sampleRate: 48000,
    numberOfChannels: 2,
    bitrate: 128_000,
  },
};
const MR_WEBM: ExportCapabilities = {
  route: 'mediarecorder',
  mime: 'video/webm;codecs=vp9,opus',
};
const UNSUPPORTED: ExportCapabilities = { route: 'unsupported' };
const MR_MP4: ExportCapabilities = {
  route: 'mediarecorder',
  mime: 'video/mp4',
};

function descriptorMap(
  ...descriptors: MediaRef[]
): Map<MediaRef['mediaId'], MediaRef> {
  return new Map(descriptors.map((d) => [d.mediaId, d]));
}

describe('preflightExport P1 空工程', () => {
  it('clips.length===0 → block empty-timeline + 冻结文案', () => {
    const doc = makeProject();
    const issues = preflightExport(doc, lookupFrom(new Map()), WC);
    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatchObject({
      code: 'empty-timeline',
      severity: 'block',
      message: PREFLIGHT_MESSAGES.emptyTimeline,
    });
    expect(summarizePreflight(issues).blocked).toBe(true);
  });

  it('空工程仍追加 P9/P10（一次列全）', () => {
    const issues = preflightExport(
      makeProject(),
      lookupFrom(new Map()),
      UNSUPPORTED,
      {
        storageDegraded: true,
      },
    );
    expect(issues.map((i) => i.code)).toEqual([
      'empty-timeline',
      'storage-degraded',
      'capability-unsupported',
    ]);
  });
});

describe('preflightExport P2 AI 占位', () => {
  it('ai-placeholder → block，序号/名称入文案与定位字段', () => {
    const clip = makeClip({ kind: 'ai-placeholder', name: 'AI示例' });
    const doc = makeProject({ clips: [clip] });
    const issues = preflightExport(doc, lookupFrom(new Map()), WC);
    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatchObject({
      code: 'ai-placeholder',
      severity: 'block',
      segmentIndex: 1,
      name: 'AI示例',
      message: PREFLIGHT_MESSAGES.aiPlaceholder(1, 'AI示例'),
    });
  });

  it('多片段中第 N 段占位 → segmentIndex=N', () => {
    const good = makeClip({ name: '真片' });
    const ai = makeClip({ kind: 'ai-placeholder', name: '占位' });
    const doc = makeProject({ clips: [good, ai] });
    const map = descriptorMap(
      makeDescriptor(good.mediaId!, { probeState: 'ready' }),
    );
    const issues = preflightExport(doc, lookupFrom(map), WC);
    expect(issues.map((i) => i.code)).toEqual(['ai-placeholder']);
    expect(issues[0]?.segmentIndex).toBe(2);
  });
});

describe('preflightExport P3/P4/P5 片段资产', () => {
  it('P3 描述符缺失 → media-missing block', () => {
    const clip = makeClip({ name: '丢失片' });
    const issues = preflightExport(
      makeProject({ clips: [clip] }),
      lookupFrom(new Map()),
      WC,
    );
    expect(issues[0]).toMatchObject({
      code: 'media-missing',
      severity: 'block',
      segmentIndex: 1,
      name: '丢失片',
    });
    expect(issues[0]?.message).toBe(
      PREFLIGHT_MESSAGES.mediaMissing(1, '丢失片'),
    );
  });

  it('P3 启动对账 missingMediaIds 命中（描述符仍在）→ media-missing', () => {
    const clip = makeClip();
    const map = descriptorMap(makeDescriptor(clip.mediaId!));
    const issues = preflightExport(
      makeProject({ clips: [clip] }),
      lookupFrom(map),
      WC,
      { missingMediaIds: new Set([clip.mediaId!]) },
    );
    expect(issues[0]?.code).toBe('media-missing');
  });

  it('P4 probeState=failed → media-failed block', () => {
    const clip = makeClip({ name: '坏片' });
    const map = descriptorMap(
      makeDescriptor(clip.mediaId!, descriptorProbe('failed')),
    );
    const issues = preflightExport(
      makeProject({ clips: [clip] }),
      lookupFrom(map),
      WC,
    );
    expect(issues[0]).toMatchObject({
      code: 'media-failed',
      severity: 'block',
    });
    expect(issues[0]?.message).toBe(PREFLIGHT_MESSAGES.mediaFailed(1, '坏片'));
  });

  it('P5 probeState=pending → media-pending warn（软拦截，summary.pending）', () => {
    const clip = makeClip();
    const map = descriptorMap(
      makeDescriptor(clip.mediaId!, descriptorProbe('pending')),
    );
    const issues = preflightExport(
      makeProject({ clips: [clip] }),
      lookupFrom(map),
      WC,
    );
    expect(issues[0]).toMatchObject({
      code: 'media-pending',
      severity: 'warn',
    });
    const summary = summarizePreflight(issues);
    expect(summary.blocked).toBe(false);
    expect(summary.pending).toBe(true);
    expect(summary.hasWarnings).toBe(true);
  });

  it('P6 unknown-duration 放行；ready 放行（无 issue）', () => {
    const unknown = makeClip();
    const ready = makeClip();
    const map = descriptorMap(
      makeDescriptor(unknown.mediaId!, descriptorProbe('unknown-duration')),
      makeDescriptor(ready.mediaId!, descriptorProbe('ready')),
    );
    const issues = preflightExport(
      makeProject({ clips: [unknown, ready] }),
      lookupFrom(map),
      WC,
    );
    expect(issues).toEqual([]);
  });
});

describe('preflightExport P7 无字幕/无配乐放行', () => {
  it('只有 ready 视频片段、无任何块 → 无 issue', () => {
    const clip = makeClip();
    const map = descriptorMap(makeDescriptor(clip.mediaId!));
    const issues = preflightExport(
      makeProject({ clips: [clip] }),
      lookupFrom(map),
      WC,
    );
    expect(issues).toEqual([]);
  });
});

describe('preflightExport P8 分离音频块', () => {
  it('音频块引用 missing → audio-asset-missing block + blockId 定位', () => {
    const video = makeClip();
    const audio = makeAudioBlock(nextMediaId(), 0, 3000);
    const map = descriptorMap(makeDescriptor(video.mediaId!));
    const issues = preflightExport(
      makeProject({ clips: [video], audioBlocks: [audio] }),
      lookupFrom(map),
      WC,
    );
    expect(issues[0]).toMatchObject({
      code: 'audio-asset-missing',
      severity: 'block',
      blockId: audio.id,
      actionHint: '定位到音频块',
    });
  });

  it('音频块 failed/pending 分级', () => {
    const failedId = nextMediaId();
    const pendingId = nextMediaId();
    const video = makeClip();
    const blocks = [
      makeAudioBlock(failedId, 0, 1000),
      makeAudioBlock(pendingId, 1000, 1000),
    ];
    const map = descriptorMap(
      makeDescriptor(video.mediaId!),
      makeDescriptor(failedId, descriptorProbe('failed')),
      makeDescriptor(pendingId, descriptorProbe('pending')),
    );
    const issues = preflightExport(
      makeProject({ clips: [video], audioBlocks: blocks }),
      lookupFrom(map),
      WC,
    );
    expect(issues.map((i) => i.code)).toEqual([
      'audio-asset-failed',
      'audio-asset-pending',
    ]);
    expect(issues[1]?.severity).toBe('warn');
    expect(summarizePreflight(issues).pending).toBe(true);
  });

  it('音频块资产 ready → 无 issue', () => {
    const video = makeClip();
    const audio = makeAudioBlock(video.mediaId!, 0, 3000);
    const map = descriptorMap(makeDescriptor(video.mediaId!));
    const issues = preflightExport(
      makeProject({ clips: [video], audioBlocks: [audio] }),
      lookupFrom(map),
      WC,
    );
    expect(issues).toEqual([]);
  });
});

describe('preflightExport P9 IDB 横幅警告', () => {
  it('storageDegraded=true → warn 但不 block', () => {
    const clip = makeClip();
    const map = descriptorMap(makeDescriptor(clip.mediaId!));
    const issues = preflightExport(
      makeProject({ clips: [clip] }),
      lookupFrom(map),
      WC,
      { storageDegraded: true },
    );
    expect(issues[0]).toMatchObject({
      code: 'storage-degraded',
      severity: 'warn',
      message: PREFLIGHT_MESSAGES.storageDegraded,
    });
    expect(summarizePreflight(issues).blocked).toBe(false);
  });
});

describe('preflightExport P10 能力门', () => {
  it('仅 WebM → capability-webm warn + 冻结告知文案', () => {
    const clip = makeClip();
    const map = descriptorMap(makeDescriptor(clip.mediaId!));
    const issues = preflightExport(
      makeProject({ clips: [clip] }),
      lookupFrom(map),
      MR_WEBM,
    );
    expect(issues[0]).toMatchObject({
      code: 'capability-webm',
      severity: 'warn',
      message: PREFLIGHT_MESSAGES.capabilityWebm,
    });
  });

  it('全不可用 → capability-unsupported block', () => {
    const clip = makeClip();
    const map = descriptorMap(makeDescriptor(clip.mediaId!));
    const issues = preflightExport(
      makeProject({ clips: [clip] }),
      lookupFrom(map),
      UNSUPPORTED,
    );
    expect(issues[0]).toMatchObject({
      code: 'capability-unsupported',
      severity: 'block',
      message: PREFLIGHT_MESSAGES.capabilityUnsupported,
    });
  });

  it('MediaRecorder video/mp4 兜底可直接出 MP4 → 无能力 issue', () => {
    const clip = makeClip();
    const map = descriptorMap(makeDescriptor(clip.mediaId!));
    const issues = preflightExport(
      makeProject({ clips: [clip] }),
      lookupFrom(map),
      MR_MP4,
    );
    expect(issues).toEqual([]);
  });
});

describe('preflightExport 顺序', () => {
  it('片段问题按主轨顺序，音频块在片段之后，P9/P10 收尾', () => {
    const ai = makeClip({ kind: 'ai-placeholder' });
    const missing = makeClip({ name: '丢' });
    const audio = makeAudioBlock(nextMediaId(), 0, 500);
    const doc = makeProject({ clips: [ai, missing], audioBlocks: [audio] });
    const issues = preflightExport(doc, lookupFrom(new Map()), UNSUPPORTED, {
      storageDegraded: true,
    });
    expect(issues.map((i) => i.code)).toEqual([
      'ai-placeholder',
      'media-missing',
      'audio-asset-missing',
      'storage-degraded',
      'capability-unsupported',
    ]);
  });
});
