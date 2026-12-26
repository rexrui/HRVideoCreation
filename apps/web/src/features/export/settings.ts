/**
 * 导出设置类型与纯函数（PRD §B1.2/§B1.6/§B1.8；ADR-0012 §5.1；甲SA G1 B-3）。
 *
 * - 分辨率档 480/720/1080（默认 720）；30fps；视频码率 2.5/4/8 Mbps；
 *   AAC 128kbps（WebCodecs MP4），MediaRecorder WebM 兜底用 Opus 160kbps；
 * - RatioId → 画布尺寸固定映射（9:16 / 16:9 / 1:1；480 档短边 480 等比，
 *   宽高取偶数，H.264 要求）；'source' 按首个 ready 片段尺寸定向并给 notice；
 * - 文件名规则纯函数（PRD §B1.6 冻结）。
 * 本模块纯数据/纯函数，不触平台 API；格式可选性由能力门裁决。
 */
import type { RatioId } from '@hrvs/core';

import type { ExportCapabilities, ExportProbeLevel } from './capabilities';
import { EXPORT_FPS } from './capabilities';

export type ExportResolution = '480' | '720' | '1080';

export const DEFAULT_EXPORT_RESOLUTION: ExportResolution = '720';

export { EXPORT_FPS };

/** 视频码率（bps；PRD §B1.8：480≈2.5M / 720=4M / 1080=8M）。 */
export const VIDEO_BITRATE_BPS: Readonly<Record<ExportResolution, number>> = {
  '480': 2_500_000,
  '720': 4_000_000,
  '1080': 8_000_000,
};

/** WebCodecs MP4：AAC 音频码率（PRD §B1.8）。 */
export const AAC_BITRATE_BPS = 128_000;
/** MediaRecorder WebM 兜底：Opus 音频码率（PRD §B1.8）。 */
export const OPUS_BITRATE_BPS = 160_000;

export const AUDIO_SAMPLE_RATE = 48_000;
export const AUDIO_CHANNELS = 2;

export interface CanvasSize {
  readonly width: number;
  readonly height: number;
}

/** 各档短边像素（480 档按短边 480 等比）。 */
const SHORT_EDGE: Readonly<Record<ExportResolution, number>> = {
  '480': 480,
  '720': 720,
  '1080': 1080,
};

/** 量化到最近偶数（H.264 yuv420p 要求宽高为偶数；480×16/9=853.33 → 854）。 */
function nearestEven(value: number): number {
  return Math.round(value / 2) * 2;
}

/**
 * 固定比例 → 画布尺寸（宽高恒偶数）：
 * - 9:16 竖屏 480×854 / 720×1280 / 1080×1920；
 * - 16:9 横屏 854×480 / 1280×720 / 1920×1080；
 * - 1:1 方屏 480×480 / 720×720 / 1080×1080。
 */
export function canvasSizeFor(
  ratio: Exclude<RatioId, 'source'>,
  resolution: ExportResolution,
): CanvasSize {
  const short = SHORT_EDGE[resolution];
  if (ratio === '1:1') return { width: short, height: short };
  // 16:9 长边 = 短边 × 16/9 量化到最近偶数（480 → 854）。
  const long = nearestEven((short * 16) / 9);
  return ratio === '9:16'
    ? { width: short, height: long }
    : { width: long, height: short };
}

export interface SourceMediaSize {
  readonly width: number | null;
  readonly height: number | null;
}

export interface ResolvedCanvas extends CanvasSize {
  /** 'source' 定向后实际采用的固定比例。 */
  readonly resolvedRatio: Exclude<RatioId, 'source'>;
  /** 摘要行提示（PRD §B1.2：注明映射结果/回退）；无需提示时 null。 */
  readonly notice: string | null;
}

const SOURCE_FALLBACK: Exclude<RatioId, 'source'> = '9:16';

const ORIENTATION_NOTICE: Readonly<Record<Exclude<RatioId, 'source'>, string>> =
  {
    '9:16': '原画比例：已按首个片段尺寸映射为 9:16 竖屏画布。',
    '16:9': '原画比例：已按首个片段尺寸映射为 16:9 横屏画布。',
    '1:1': '原画比例：已按首个片段尺寸映射为 1:1 方形画布。',
  };

/**
 * 'source' 比例定向（PRD §B1.2）：按首个 ready 片段的像素宽高判向
 * （w>h 横屏 / h>w 竖屏 / 相等方屏），映射到当前分辨率档的标准画布；
 * 尺寸缺失/非正数时回退 9:16 并给回退提示。
 */
export function resolveSourceCanvasSize(
  firstReadyMedia: SourceMediaSize | null | undefined,
  resolution: ExportResolution,
): ResolvedCanvas {
  const { width, height } = firstReadyMedia ?? {
    width: null,
    height: null,
  };
  if (
    typeof width === 'number' &&
    typeof height === 'number' &&
    width > 0 &&
    height > 0
  ) {
    const resolvedRatio: Exclude<RatioId, 'source'> =
      width > height ? '16:9' : width < height ? '9:16' : '1:1';
    return {
      ...canvasSizeFor(resolvedRatio, resolution),
      resolvedRatio,
      notice: ORIENTATION_NOTICE[resolvedRatio],
    };
  }
  return {
    ...canvasSizeFor(SOURCE_FALLBACK, resolution),
    resolvedRatio: SOURCE_FALLBACK,
    notice: '原画比例：无法读取首个片段尺寸，已按 9:16 竖屏输出。',
  };
}

/** 统一入口：固定比例查表；'source' 走首个 ready 片段定向。 */
export function resolveCanvasSize(
  ratio: RatioId,
  resolution: ExportResolution,
  firstReadyMedia?: SourceMediaSize | null,
): ResolvedCanvas {
  if (ratio === 'source') {
    return resolveSourceCanvasSize(firstReadyMedia ?? null, resolution);
  }
  return {
    ...canvasSizeFor(ratio, resolution),
    resolvedRatio: ratio,
    notice: null,
  };
}

// ── 能力门 → 可选格式 ───────────────────────────────────────────────────────
export type ExportFormatKind = 'mp4' | 'webm';

export interface ExportFormat {
  readonly kind: ExportFormatKind;
  /** mp4 的合成路径：webcodecs 离线 / mediarecorder 实时兼容模式。 */
  readonly route: 'webcodecs' | 'mediarecorder';
}

/** 能力门 → 导出格式；unsupported 返回 null（预检 P10 拦截）。 */
export function resolveExportFormat(
  capabilities: ExportCapabilities,
): ExportFormat | null {
  if (capabilities.route === 'webcodecs-mp4') {
    return { kind: 'mp4', route: 'webcodecs' };
  }
  if (capabilities.route === 'mediarecorder') {
    return capabilities.mime === 'video/mp4'
      ? { kind: 'mp4', route: 'mediarecorder' }
      : { kind: 'webm', route: 'mediarecorder' };
  }
  return null;
}

export function exportFileExtension(
  capabilities: ExportCapabilities,
): ExportFormatKind | null {
  return resolveExportFormat(capabilities)?.kind ?? null;
}

/**
 * 分辨率档是否可在当前能力门下导出：
 * - webcodecs-mp4：480/720 随 720 档（参数轻于已探测档），1080 需逐档通过；
 * - mediarecorder：canvas captureStream 不按档探测，三档均可；
 * - unsupported：全否。
 */
export function isResolutionSupported(
  capabilities: ExportCapabilities,
  resolution: ExportResolution,
): boolean {
  if (capabilities.route === 'mediarecorder') return true;
  if (capabilities.route === 'webcodecs-mp4') {
    if (resolution === '1080') return capabilities.levels.includes('1080');
    return capabilities.levels.includes('720');
  }
  return false;
}

/** 能力门支持的最高逐档探测档（C3 1080p 单选置灰依据；无 WebCodecs 返回 null）。 */
export function maxProbedLevel(
  capabilities: ExportCapabilities,
): ExportProbeLevel | null {
  if (capabilities.route !== 'webcodecs-mp4') return null;
  return capabilities.levels.includes('1080') ? '1080' : '720';
}

// ── 文件名（PRD §B1.6 冻结规则）─────────────────────────────────────────────
/** 空名/全非法字符回退名。 */
export const FALLBACK_EXPORT_NAME = '我的视频';
/** 作品名清洗后最大字符数（PRD §B1.6）。 */
export const MAX_EXPORT_NAME_CHARS = 60;

const FORBIDDEN_FILENAME_CHARS = /[\\/:*?"<>|]/g;
const WHITESPACE_RUN = /\s+/g;

/**
 * 删除 C0 控制字符与 DEL（U+0000–U+001F、U+007F）。调用前空白已折叠为普通
 * 空格（U+0020），故此处保留 ≥U+0020 的全部码点；按码点遍历避免拆散代理对。
 * 不用控制字符正则（ESLint no-control-regex）。
 */
function stripControlCharacters(value: string): string {
  let out = '';
  for (const ch of value) {
    const code = ch.codePointAt(0) ?? 0;
    if (code >= 0x20 && code !== 0x7f) out += ch;
  }
  return out;
}

/**
 * 作品名清洗（PRD §B1.6）：trim → 去 `\\ / : * ? " < > |` → 空白（含制表/
 * 换行/全角空格）折叠为单空格 → 删剩余控制字符 → 再 trim → 截断 ≤60 字符
 * （截尾再 trim，避免留尾空格）→ 空名回退「我的视频」。
 */
export function sanitizeExportName(name: string): string {
  const cleaned = stripControlCharacters(
    String(name)
      .trim()
      .replace(FORBIDDEN_FILENAME_CHARS, '')
      .replace(WHITESPACE_RUN, ' '),
  ).trim();
  // 按码点截断（不用字符串 slice：第 60 字符为 emoji 代理对时会切出孤立高代理，G1 S2）。
  const truncated = Array.from(cleaned)
    .slice(0, MAX_EXPORT_NAME_CHARS)
    .join('')
    .trim();
  return truncated.length > 0 ? truncated : FALLBACK_EXPORT_NAME;
}

/**
 * 成片文件名：`{作品名清洗}_{分辨率}.{ext}`（如 `商品展示A_720p.mp4`）。
 * ext 去点并只保留 [a-z0-9]；resolution 后缀恒带 p（480p/720p/1080p）。
 * 重名由浏览器/文件系统处理，前端不查重（PRD §B1.6）。
 */
export function buildExportFileName(
  name: string,
  resolution: ExportResolution,
  ext: string,
): string {
  const cleanExt = String(ext)
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
  const suffix = cleanExt.length > 0 ? `.${cleanExt}` : '';
  return `${sanitizeExportName(name)}_${resolution}p${suffix}`;
}
