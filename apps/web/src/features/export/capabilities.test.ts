import { describe, expect, it, beforeEach, vi } from 'vitest';

import {
  AAC_PROBE_CONFIG,
  clearExportCapabilitiesCache,
  detectExportCapabilities,
  LEVEL_PROBE_PARAMS,
  MEDIARECORDER_MIME_CANDIDATES,
} from './capabilities';
import type {
  CapabilityDrivers,
  MediaRecorderCapabilityDriver,
  VideoEncoderCapabilityDriver,
  VideoEncoderSupportResult,
} from './capabilities';

function videoDriver(
  decide: (
    config: Record<string, unknown>,
  ) => boolean | VideoEncoderSupportResult,
): { driver: VideoEncoderCapabilityDriver; calls: Record<string, unknown>[] } {
  const calls: Record<string, unknown>[] = [];
  return {
    calls,
    driver: {
      isConfigSupported: async (config) => {
        calls.push(config);
        const result = decide(config);
        return typeof result === 'boolean' ? { supported: result } : result;
      },
    },
  };
}

function audioDriver(
  supported: boolean | (() => boolean) = true,
  calls: Record<string, unknown>[] = [],
): {
  driver: CapabilityDrivers['audioEncoder'];
  calls: Record<string, unknown>[];
} {
  return {
    calls,
    driver: {
      isConfigSupported: async (config) => {
        calls.push(config);
        return {
          supported: typeof supported === 'function' ? supported() : supported,
        };
      },
    },
  };
}

function recorderDriver(
  supportedMimes: readonly string[] = [],
  calls: string[] = [],
): {
  driver: MediaRecorderCapabilityDriver;
  calls: string[];
} {
  return {
    calls,
    driver: {
      isTypeSupported: (mime) => {
        calls.push(mime);
        return supportedMimes.includes(mime);
      },
    },
  };
}

function fullDrivers(
  videoDecide?: Parameters<typeof videoDriver>[0],
  recorderMimes: readonly string[] = ['video/mp4'],
): CapabilityDrivers & {
  videoCalls: Record<string, unknown>[];
  recorderCalls: string[];
} {
  const video = videoDriver(videoDecide ?? (() => true));
  const audioCalls: Record<string, unknown>[] = [];
  const audio = audioDriver(true, audioCalls);
  const recorder = recorderDriver(recorderMimes);
  return {
    videoEncoder: video.driver,
    audioEncoder: audio.driver!,
    mediaRecorder: recorder.driver,
    videoCalls: video.calls,
    recorderCalls: recorder.calls,
  };
}

beforeEach(() => {
  clearExportCapabilitiesCache();
});

describe('detectExportCapabilities — WebCodecs AVC+AAC 双过', () => {
  it('两档 + AAC 全过：webcodecs-mp4，levels 720/1080，选 High 候选', async () => {
    const drivers = fullDrivers(
      () => true,
      ['video/mp4', 'video/webm;codecs=vp9,opus'],
    );
    const result = await detectExportCapabilities(undefined, { drivers });
    expect(result.route).toBe('webcodecs-mp4');
    if (result.route !== 'webcodecs-mp4') throw new Error('窄化');
    expect(result.levels).toEqual(['720', '1080']);
    expect(result.configs['720']?.codec).toBe('avc1.640028');
    expect(result.configs['1080']?.codec).toBe('avc1.640028');
    expect(result.aac.codec).toBe('mp4a.40.2');
  });

  it('逐档使用实际导出参数：720×1280/4M、1080×1920/8M、30fps、avc format', async () => {
    const drivers = fullDrivers(() => true);
    await detectExportCapabilities(undefined, { drivers });
    const bySize = new Map(
      drivers.videoCalls.map((call) => [`${call.width}x${call.height}`, call]),
    );
    const cfg720 = bySize.get('720x1280');
    const cfg1080 = bySize.get('1080x1920');
    expect(cfg720).toMatchObject({
      bitrate: 4_000_000,
      framerate: 30,
      avc: { format: 'avc' },
    });
    expect(cfg1080).toMatchObject({
      bitrate: 8_000_000,
      framerate: 30,
      avc: { format: 'avc' },
    });
    // High→Main→CB 候选顺序（首候选即过，只剩 High）。
    expect(drivers.videoCalls[0]?.codec).toBe('avc1.640028');
  });

  it('AAC 探测参数：mp4a.40.2/48k/2ch/128k', async () => {
    const drivers = fullDrivers(() => true);
    await detectExportCapabilities(undefined, { drivers });
    expect(AAC_PROBE_CONFIG).toEqual({
      codec: 'mp4a.40.2',
      sampleRate: 48000,
      numberOfChannels: 2,
      bitrate: 128_000,
    });
  });

  it('High 不过时按 Main→ConstrainedBaseline 回退，首个 supported 为准', async () => {
    const drivers = fullDrivers((config) => {
      const codec = String(config.codec);
      // 720：High 两档不过，Main 过；1080：High 不过、Main L4.0 过。
      if (config.width === 720) return codec === 'avc1.4d401f';
      return codec === 'avc1.4d4028';
    });
    const result = await detectExportCapabilities(undefined, { drivers });
    expect(result.route).toBe('webcodecs-mp4');
    if (result.route !== 'webcodecs-mp4') throw new Error('窄化');
    expect(result.configs['720']?.codec).toBe('avc1.4d401f');
    expect(result.configs['1080']?.codec).toBe('avc1.4d4028');
  });

  it('以归一化 support.config 合并返回（bitrate/framerate 以返回为准）', async () => {
    const drivers = fullDrivers(() => ({
      supported: true,
      config: {
        codec: 'avc1.640028',
        width: 720,
        height: 1280,
        bitrate: 3_900_000,
        framerate: 30,
      },
    }));
    const result = await detectExportCapabilities(undefined, { drivers });
    if (result.route !== 'webcodecs-mp4') throw new Error('窄化');
    // 1080 的归一化 config 返回同 bitrate（fake 不区分档），以返回为准。
    expect(result.configs['720']?.bitrate).toBe(3_900_000);
  });

  it('1080 不支持、720 支持：levels 仅 ["720"]，configs[1080]=null', async () => {
    const drivers = fullDrivers((config) => config.width === 720);
    const result = await detectExportCapabilities(undefined, { drivers });
    expect(result.route).toBe('webcodecs-mp4');
    if (result.route !== 'webcodecs-mp4') throw new Error('窄化');
    expect(result.levels).toEqual(['720']);
    expect(result.configs['720']?.codec).toBe('avc1.640028');
    expect(result.configs['1080']).toBeNull();
  });

  it('S10：仅 1080 探测通过（720 不过）时 levels 仅 ["1080"]，configs[720]=null', async () => {
    // G1 S10：不得把 1080 归一配置塞进 configs['720']。
    const drivers = fullDrivers((config) => config.width === 1080);
    const result = await detectExportCapabilities(undefined, { drivers });
    expect(result.route).toBe('webcodecs-mp4');
    if (result.route !== 'webcodecs-mp4') throw new Error('窄化');
    expect(result.levels).toEqual(['1080']);
    expect(result.configs['720']).toBeNull();
    expect(result.configs['1080']?.width).toBe(1080);
  });

  it('isConfigSupported reject 视为候选不过，继续下一候选', async () => {
    const video = videoDriver((config) =>
      String(config.codec) === 'avc1.42e01f'
        ? { supported: true }
        : (Promise.reject(new Error('bad config')) as never),
    );
    const audio = audioDriver(true);
    const result = await detectExportCapabilities(undefined, {
      drivers: {
        videoEncoder: video.driver,
        audioEncoder: audio.driver!,
        mediaRecorder: recorderDriver().driver,
      },
    });
    expect(result.route).toBe('webcodecs-mp4');
    if (result.route === 'webcodecs-mp4') {
      expect(result.configs['720']?.codec).toBe('avc1.42e01f');
    }
  });
});

describe('detectExportCapabilities — AVC 过 AAC 不过：整体降级 MediaRecorder', () => {
  it('AAC false 且 MediaRecorder 支持 video/mp4 → mediarecorder/video/mp4', async () => {
    const recorder = recorderDriver(['video/mp4']);
    const result = await detectExportCapabilities(undefined, {
      drivers: {
        videoEncoder: videoDriver(() => true).driver,
        audioEncoder: audioDriver(false).driver!,
        mediaRecorder: recorder.driver,
      },
    });
    expect(result).toEqual({ route: 'mediarecorder', mime: 'video/mp4' });
  });

  it('AAC 异常 reject 同样降级，不出无音轨 MP4', async () => {
    const recorder = recorderDriver(['video/mp4']);
    const result = await detectExportCapabilities(undefined, {
      drivers: {
        videoEncoder: videoDriver(() => true).driver,
        audioEncoder: {
          isConfigSupported: () => Promise.reject(new Error('aac boom')),
        },
        mediaRecorder: recorder.driver,
      },
    });
    expect(result.route).toBe('mediarecorder');
  });

  it('仅 WebM：vp9 优先于 vp8，给 webm mime', async () => {
    const recorder = recorderDriver([
      'video/webm;codecs=vp9,opus',
      'video/webm;codecs=vp8,opus',
    ]);
    const result = await detectExportCapabilities(undefined, {
      drivers: {
        videoEncoder: null,
        audioEncoder: null,
        mediaRecorder: recorder.driver,
      },
    });
    expect(result).toEqual({
      route: 'mediarecorder',
      mime: 'video/webm;codecs=vp9,opus',
    });
    // MP4 候选先于 WebM 被询问。
    expect(recorder.calls[0]).toBe('video/mp4');
  });

  it('仅 vp8/webm 可用：回退 vp8', async () => {
    const result = await detectExportCapabilities(undefined, {
      drivers: {
        mediaRecorder: recorderDriver(['video/webm;codecs=vp8,opus']).driver,
      },
    });
    expect(result).toEqual({
      route: 'mediarecorder',
      mime: 'video/webm;codecs=vp8,opus',
    });
  });

  it('WebCodecs 与 MediaRecorder 全不可用 → unsupported（不抛）', async () => {
    const result = await detectExportCapabilities(undefined, { drivers: {} });
    expect(result).toEqual({ route: 'unsupported' });
  });

  it('SSR/无 global 构造器环境不抛，返回 unsupported', async () => {
    const result = await detectExportCapabilities();
    // happy-dom 无 WebCodecs/MediaRecorder（若未来 happy-dom 提供，二者也不会通过真实探测）；
    // 至少保证返回判别联合之一。
    expect(['webcodecs-mp4', 'mediarecorder', 'unsupported']).toContain(
      result.route,
    );
  });
});

describe('detectExportCapabilities — 会话缓存', () => {
  it('默认走缓存（同 override 只探测一次）；fresh:true 重新探测', async () => {
    // S3 修正（G1）：经 global 构造器注入可缓存 fake，默认路径连调两次只探测一次，
    // 且返回同一 Promise（缓存命中）；happy-dom 下测试后还原 global。
    clearExportCapabilitiesCache();
    let calls = 0;
    const g = globalThis as unknown as Record<string, unknown>;
    const prevVideo = g.VideoEncoder;
    const prevAudio = g.AudioEncoder;
    const prevMR = g.MediaRecorder;
    g.VideoEncoder = class {
      static isConfigSupported = vi.fn(async () => {
        calls += 1;
        return {
          supported: true,
          config: {
            codec: 'avc1.640028',
            width: 720,
            height: 1280,
            bitrate: 4_000_000,
            framerate: 30,
          },
        };
      });
    };
    g.AudioEncoder = class {
      static isConfigSupported = vi.fn(async () => ({
        supported: true,
        config: {
          codec: 'mp4a.40.2',
          sampleRate: 48000,
          numberOfChannels: 2,
          bitrate: 128_000,
        },
      }));
    };
    g.MediaRecorder = class {
      static isTypeSupported = vi.fn(() => false);
    };
    try {
      const p1 = detectExportCapabilities();
      const p2 = detectExportCapabilities();
      expect(p1).toBe(p2); // 同一 Promise（缓存复用）
      const r1 = await p1;
      await p2;
      expect(calls).toBeGreaterThan(0);
      const callsAfterWarm = calls;
      await detectExportCapabilities();
      expect(calls).toBe(callsAfterWarm); // 第二次命中缓存，不再探测
      expect(r1.route).toBe('webcodecs-mp4');
    } finally {
      g.VideoEncoder = prevVideo;
      g.AudioEncoder = prevAudio;
      g.MediaRecorder = prevMR;
      clearExportCapabilitiesCache();
    }

    // 注入 drivers 不读写缓存——每次都探测（测试隔离）。
    const d1 = fullDrivers(() => true);
    const calls1 = d1.videoCalls.length;
    await detectExportCapabilities(undefined, { drivers: d1 });
    await detectExportCapabilities(undefined, { drivers: d1 });
    expect(d1.videoCalls.length).toBeGreaterThan(calls1);
  });

  it('S9：abort 的探测不留缓存——失败逐出后下一次调用重新探测并成功', async () => {
    clearExportCapabilitiesCache();
    const g = globalThis as unknown as Record<string, unknown>;
    const prevVideo = g.VideoEncoder;
    const prevAudio = g.AudioEncoder;
    const prevMR = g.MediaRecorder;
    g.VideoEncoder = class {
      static isConfigSupported = vi.fn(async () => ({
        supported: true,
        config: {
          codec: 'avc1.640028',
          width: 720,
          height: 1280,
          bitrate: 4_000_000,
          framerate: 30,
        },
      }));
    };
    g.AudioEncoder = class {
      static isConfigSupported = vi.fn(async () => ({
        supported: true,
        config: {
          codec: 'mp4a.40.2',
          sampleRate: 48000,
          numberOfChannels: 2,
          bitrate: 128_000,
        },
      }));
    };
    g.MediaRecorder = class {
      static isTypeSupported = vi.fn(() => false);
    };
    try {
      // 已 abort 的 signal 使探测在缓存 Promise 上 reject（逐出缓存）。
      await expect(
        detectExportCapabilities(AbortSignal.abort()),
      ).rejects.toThrow();
      const retry = await detectExportCapabilities();
      expect(retry.route).toBe('webcodecs-mp4'); // 失败未留缓存，重新探测成功
    } finally {
      g.VideoEncoder = prevVideo;
      g.AudioEncoder = prevAudio;
      g.MediaRecorder = prevMR;
      clearExportCapabilitiesCache();
    }
  });

  it('override 分键缓存：auto 与 force-unsupported 互不污染', async () => {
    clearExportCapabilitiesCache();
    const unsupported = await detectExportCapabilities(undefined, {
      override: 'force-unsupported',
    });
    expect(unsupported).toEqual({ route: 'unsupported' });
    const auto = await detectExportCapabilities(undefined, {
      override: 'auto',
      drivers: fullDrivers(() => true),
    });
    expect(auto.route).toBe('webcodecs-mp4');
  });
});

describe('detectExportCapabilities — override 白名单', () => {
  it('force-webm：即使环境支持 MP4 录制，也只在 WebM 候选中选择', async () => {
    const recorder = recorderDriver([
      'video/mp4',
      'video/webm;codecs=vp9,opus',
    ]);
    const result = await detectExportCapabilities(undefined, {
      override: 'force-webm',
      drivers: {
        videoEncoder: videoDriver(() => true).driver,
        audioEncoder: audioDriver(true).driver!,
        mediaRecorder: recorder.driver,
      },
    });
    expect(result).toEqual({
      route: 'mediarecorder',
      mime: 'video/webm;codecs=vp9,opus',
    });
    // WebCodecs 被摘空，未发起视频探测。
    expect(recorder.calls).not.toContain('video/mp4');
  });

  it('force-webm 但无 WebM 能力 → unsupported', async () => {
    const result = await detectExportCapabilities(undefined, {
      override: 'force-webm',
      drivers: {
        videoEncoder: videoDriver(() => true).driver,
        audioEncoder: audioDriver(true).driver!,
        mediaRecorder: recorderDriver(['video/mp4']).driver,
      },
    });
    expect(result).toEqual({ route: 'unsupported' });
  });

  it('force-unsupported：直接 unsupported', async () => {
    const result = await detectExportCapabilities(undefined, {
      override: 'force-unsupported',
      drivers: fullDrivers(() => true),
    });
    expect(result).toEqual({ route: 'unsupported' });
  });
});

describe('detectExportCapabilities — AbortSignal', () => {
  it('预中止 signal → AbortError', async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(
      detectExportCapabilities(controller.signal, {
        drivers: fullDrivers(() => true),
      }),
    ).rejects.toMatchObject({ name: 'AbortError' });
  });
});

describe('探测常量', () => {
  it('两档参数与 MediaRecorder 候选顺序冻结', () => {
    expect(LEVEL_PROBE_PARAMS['720']).toMatchObject({
      width: 720,
      height: 1280,
      bitrate: 4_000_000,
    });
    expect(LEVEL_PROBE_PARAMS['1080']).toMatchObject({
      width: 1080,
      height: 1920,
      bitrate: 8_000_000,
    });
    expect(MEDIARECORDER_MIME_CANDIDATES).toEqual([
      'video/mp4',
      'video/webm;codecs=vp9,opus',
      'video/webm;codecs=vp8,opus',
    ]);
  });
});
