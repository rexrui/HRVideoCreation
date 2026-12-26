import { describe, expect, it } from 'vitest';

import type { ExportCapabilities } from './capabilities';
import {
  AAC_BITRATE_BPS,
  buildExportFileName,
  canvasSizeFor,
  DEFAULT_EXPORT_RESOLUTION,
  exportFileExtension,
  EXPORT_FPS,
  FALLBACK_EXPORT_NAME,
  isResolutionSupported,
  MAX_EXPORT_NAME_CHARS,
  OPUS_BITRATE_BPS,
  resolveCanvasSize,
  resolveExportFormat,
  resolveSourceCanvasSize,
  sanitizeExportName,
  VIDEO_BITRATE_BPS,
} from './settings';

const WC_BOTH: ExportCapabilities = {
  route: 'webcodecs-mp4',
  levels: ['720', '1080'],
  configs: { '720': null, '1080': null },
  aac: {
    codec: 'mp4a.40.2',
    sampleRate: 48000,
    numberOfChannels: 2,
    bitrate: 128_000,
  },
};
const WC_720: ExportCapabilities = { ...WC_BOTH, levels: ['720'] };
const MR_MP4: ExportCapabilities = {
  route: 'mediarecorder',
  mime: 'video/mp4',
};
const MR_WEBM: ExportCapabilities = {
  route: 'mediarecorder',
  mime: 'video/webm;codecs=vp9,opus',
};
const UNSUPPORTED: ExportCapabilities = { route: 'unsupported' };

describe('导出常量', () => {
  it('默认 720p、30fps、码率 2.5/4/8M、AAC128k/Opus160k', () => {
    expect(DEFAULT_EXPORT_RESOLUTION).toBe('720');
    expect(EXPORT_FPS).toBe(30);
    expect(VIDEO_BITRATE_BPS).toEqual({
      '480': 2_500_000,
      '720': 4_000_000,
      '1080': 8_000_000,
    });
    expect(AAC_BITRATE_BPS).toBe(128_000);
    expect(OPUS_BITRATE_BPS).toBe(160_000);
  });
});

describe('canvasSizeFor 比例→尺寸表', () => {
  it('9:16 竖屏', () => {
    expect(canvasSizeFor('9:16', '480')).toEqual({ width: 480, height: 854 });
    expect(canvasSizeFor('9:16', '720')).toEqual({ width: 720, height: 1280 });
    expect(canvasSizeFor('9:16', '1080')).toEqual({
      width: 1080,
      height: 1920,
    });
  });

  it('16:9 横屏', () => {
    expect(canvasSizeFor('16:9', '480')).toEqual({ width: 854, height: 480 });
    expect(canvasSizeFor('16:9', '720')).toEqual({ width: 1280, height: 720 });
    expect(canvasSizeFor('16:9', '1080')).toEqual({
      width: 1920,
      height: 1080,
    });
  });

  it('1:1 方屏', () => {
    expect(canvasSizeFor('1:1', '480')).toEqual({ width: 480, height: 480 });
    expect(canvasSizeFor('1:1', '720')).toEqual({ width: 720, height: 720 });
    expect(canvasSizeFor('1:1', '1080')).toEqual({
      width: 1080,
      height: 1080,
    });
  });

  it('全部宽高为偶数（H.264 要求）', () => {
    for (const ratio of ['9:16', '16:9', '1:1'] as const) {
      for (const resolution of ['480', '720', '1080'] as const) {
        const size = canvasSizeFor(ratio, resolution);
        expect(size.width % 2).toBe(0);
        expect(size.height % 2).toBe(0);
      }
    }
  });
});

describe('source 比例映射（首个 ready 片段尺寸定向）', () => {
  it('横屏素材 → 16:9 画布 + 提示', () => {
    const result = resolveSourceCanvasSize(
      { width: 1920, height: 1080 },
      '720',
    );
    expect(result).toMatchObject({
      width: 1280,
      height: 720,
      resolvedRatio: '16:9',
    });
    expect(result.notice).toContain('16:9');
  });

  it('竖屏素材 → 9:16', () => {
    const result = resolveSourceCanvasSize(
      { width: 720, height: 1280 },
      '1080',
    );
    expect(result).toMatchObject({
      width: 1080,
      height: 1920,
      resolvedRatio: '9:16',
    });
  });

  it('方形素材 → 1:1', () => {
    const result = resolveSourceCanvasSize({ width: 500, height: 500 }, '720');
    expect(result.resolvedRatio).toBe('1:1');
    expect(result).toMatchObject({ width: 720, height: 720 });
  });

  it('尺寸缺失/非正 → 回退 9:16 + 回退提示', () => {
    expect(resolveSourceCanvasSize(null, '720')).toMatchObject({
      width: 720,
      height: 1280,
      resolvedRatio: '9:16',
    });
    expect(
      resolveSourceCanvasSize({ width: 0, height: 0 }, '720').resolvedRatio,
    ).toBe('9:16');
    expect(
      resolveSourceCanvasSize({ width: null, height: 1280 }, '720').notice,
    ).toContain('无法读取');
  });

  it('resolveCanvasSize：固定比例无提示，source 走定向', () => {
    expect(resolveCanvasSize('1:1', '720')).toMatchObject({
      width: 720,
      height: 720,
      resolvedRatio: '1:1',
      notice: null,
    });
    expect(
      resolveCanvasSize('source', '720', { width: 1280, height: 720 }),
    ).toMatchObject({ resolvedRatio: '16:9', width: 1280, height: 720 });
  });
});

describe('能力门 → 格式/分辨率', () => {
  it('webcodecs → mp4/webcodecs；MediaRecorder mp4/webm；unsupported → null', () => {
    expect(resolveExportFormat(WC_BOTH)).toEqual({
      kind: 'mp4',
      route: 'webcodecs',
    });
    expect(resolveExportFormat(MR_MP4)).toEqual({
      kind: 'mp4',
      route: 'mediarecorder',
    });
    expect(resolveExportFormat(MR_WEBM)?.kind).toBe('webm');
    expect(resolveExportFormat(UNSUPPORTED)).toBeNull();
    expect(exportFileExtension(MR_WEBM)).toBe('webm');
    expect(exportFileExtension(UNSUPPORTED)).toBeNull();
  });

  it('分辨率可选性：1080 仅逐档通过时可用；480/720 随 720 档', () => {
    expect(isResolutionSupported(WC_BOTH, '1080')).toBe(true);
    expect(isResolutionSupported(WC_720, '1080')).toBe(false);
    expect(isResolutionSupported(WC_720, '720')).toBe(true);
    expect(isResolutionSupported(WC_720, '480')).toBe(true);
    // MediaRecorder 三档均可（canvas 采集不按档探测）。
    expect(isResolutionSupported(MR_WEBM, '1080')).toBe(true);
    expect(isResolutionSupported(UNSUPPORTED, '720')).toBe(false);
  });
});

describe('buildExportFileName / sanitizeExportName（PRD §B1.6）', () => {
  it('标准形态 {名}_{分辨率}p.{ext}', () => {
    expect(buildExportFileName('商品展示A', '720', 'mp4')).toBe(
      '商品展示A_720p.mp4',
    );
    expect(buildExportFileName('商品展示A', '1080', 'webm')).toBe(
      '商品展示A_1080p.webm',
    );
  });

  it('trim、去 \\ / : * ? " < > |、空白折叠', () => {
    expect(sanitizeExportName('  a/b\\c:d*e?f"g<h>i|j  ')).toBe('abcdefghij');
    expect(sanitizeExportName('a   b\nc\td')).toBe('a b c d');
  });

  it('删非空白控制字符（NUL/BEL/ESC/DEL），保留中文与 emoji 代理对', () => {
    expect(sanitizeExportName('a\x00b\x07c\x1bd\x7f')).toBe('abcd');
    expect(sanitizeExportName('商品🎉A')).toBe('商品🎉A');
  });

  it('空名/纯非法字符回退「我的视频」', () => {
    expect(sanitizeExportName('')).toBe(FALLBACK_EXPORT_NAME);
    expect(sanitizeExportName('   ')).toBe(FALLBACK_EXPORT_NAME);
    expect(sanitizeExportName('///')).toBe(FALLBACK_EXPORT_NAME);
    expect(buildExportFileName('', '480', 'mp4')).toBe('我的视频_480p.mp4');
  });

  it('S2：第 60 个码点为 emoji 时按码点截断，不产生孤立代理项', () => {
    const name = `${'字'.repeat(59)}🎉${'尾'.repeat(10)}`;
    const cleaned = sanitizeExportName(name);
    expect(Array.from(cleaned)).toHaveLength(60);
    expect(cleaned).toBe(`${'字'.repeat(59)}🎉`);
    // 无孤立高/低代理项
    expect(cleaned).toBe(cleaned.normalize('NFC'));
  });

  it('作品名清洗后 ≤60 字符（后缀不计入）', () => {
    const long = '字'.repeat(80);
    const cleaned = sanitizeExportName(long);
    expect(cleaned.length).toBe(MAX_EXPORT_NAME_CHARS);
    const filename = buildExportFileName(long, '720', 'mp4');
    expect(filename).toBe(`${'字'.repeat(60)}_720p.mp4`);
  });

  it('ext 去点并只保留字母数字（防御）', () => {
    expect(buildExportFileName('片', '720', '.mp4')).toBe('片_720p.mp4');
    expect(buildExportFileName('片', '720', 'MP4')).toBe('片_720p.mp4');
  });
});
