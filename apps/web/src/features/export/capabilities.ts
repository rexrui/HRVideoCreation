/**
 * 导出能力门（ADR-0012 §4；PRD §B1.8/§C.4；甲SA G1 B-4）。
 *
 * 四级分流：
 * 1. WebCodecs VideoEncoder(AVC) + AudioEncoder(AAC) **双过** → webcodecs-mp4
 *    （离线合成 MP4；720p/1080p 按**实际导出参数逐档**探测，AVC profile
 *    候选 High→Main→ConstrainedBaseline，以返回的归一化 support.config 为准）；
 * 2. 否则 MediaRecorder 支持 `video/mp4`（Chromium ~126+）→ mediarecorder mp4
 *    （实时兜底，UI 须显式「兼容模式重试」，不自动降级，ADR-0012 §3.1）；
 * 3. 否则 MediaRecorder WebM（VP9/VP8 + Opus）→ mediarecorder webm + 告知文案；
 * 4. 全不可用 → unsupported（显式失败，禁止静默下载坏文件）。
 *
 * 设计约束：
 * - 纯数据驱动 + 可注入 fake global（单测覆盖全部组合）；环境缺 API 不抛
 *   （SSR/测试安全），直接落到下一级；
 * - 会话级缓存（按 override 名键入）；C3 约定**每次打开导出对话框 fresh 复核**
 *   （detectExportCapabilities(signal, { fresh: true })）；
 * - 探测画幅取 9:16 竖屏（720×1280 / 1080×1920）为最坏代表：同档短边下
 *   16:9 横屏宏块数与竖屏相同（如 720×1280=1280×720），1:1 方屏更少，
 *   故**规格/宏块级**推断竖屏通过即覆盖三画幅（同短边宏块数相等、方屏更少）；
 *   但个别硬件编码器对最大宽/高可能有非对称实现限制，该推断**不替代**
 *   ADR-0012 R9 的 C1 DoD：1080p 与 16:9/1:1 必须逐组合真实编码 + ffprobe
 *   实证，真机/Windows msedge 矩阵归 C4/QA，不过则降发布档位或调 profile。
 */
import type { ExportCapabilitiesOverride } from './debugOverrides';

/** 逐档探测的分辨率档（480 档不单独探测：其参数轻于 720，随 720 裁决）。 */
export type ExportProbeLevel = '720' | '1080';

export type MediaRecorderMime =
  'video/mp4' | 'video/webm;codecs=vp9,opus' | 'video/webm;codecs=vp8,opus';

/** 被编码器接受的视频配置（codec 为首个 supported 的候选，config 经归一化合并）。 */
export interface AcceptedVideoConfig {
  readonly codec: string;
  readonly width: number;
  readonly height: number;
  readonly bitrate: number;
  readonly framerate: number;
  readonly avcFormat: 'avc';
}

export interface ExportCapabilitiesWebCodecs {
  readonly route: 'webcodecs-mp4';
  /** 可用分辨率档（恒含 720；1080 探测不过则仅 ['720']）。 */
  readonly levels: readonly ExportProbeLevel[];
  /** 逐档归一化后的受支持配置（1080 未过时 levels 不含它，configs[1080]=null）。 */
  readonly configs: Readonly<
    Record<ExportProbeLevel, AcceptedVideoConfig | null>
  >;
  /** AAC 探测配置（webcodecs-mp4 路由恒为非空，双过才到本路由）。 */
  readonly aac: AcceptedAudioConfig;
}

export interface AcceptedAudioConfig {
  readonly codec: 'mp4a.40.2';
  readonly sampleRate: 48000;
  readonly numberOfChannels: 2;
  readonly bitrate: number;
}

export interface ExportCapabilitiesMediaRecorder {
  readonly route: 'mediarecorder';
  readonly mime: MediaRecorderMime;
}

export interface ExportCapabilitiesUnsupported {
  readonly route: 'unsupported';
}

export type ExportCapabilities =
  | ExportCapabilitiesWebCodecs
  | ExportCapabilitiesMediaRecorder
  | ExportCapabilitiesUnsupported;

// ── 实际导出参数（与 settings.ts 的码率/帧率表同源，探测必须用生产实参）────────
export const EXPORT_FPS = 30;
export const AAC_BITRATE = 128_000;

/** AVC 候选 profile（High→Main→ConstrainedBaseline；AVCDecoderConfigurationRecord）。 */
type AvcCandidate = {
  readonly codec: string;
  /** 级档（仅诊断/单测断言用）。 */
  readonly profile: 'high' | 'main' | 'constrained-baseline';
};

interface LevelProbeParams {
  readonly level: ExportProbeLevel;
  readonly width: number;
  readonly height: number;
  readonly bitrate: number;
  readonly candidates: readonly AvcCandidate[];
}

const AVC_CANDIDATES_720: readonly AvcCandidate[] = [
  { codec: 'avc1.640028', profile: 'high' }, // High@4.0（Spike 720×1280 实测）
  { codec: 'avc1.64001f', profile: 'high' }, // High@3.1（720p 恰为 L3.1 上限）
  { codec: 'avc1.4d401f', profile: 'main' }, // Main@3.1
  { codec: 'avc1.42e01f', profile: 'constrained-baseline' }, // CB@3.1
];

const AVC_CANDIDATES_1080: readonly AvcCandidate[] = [
  { codec: 'avc1.640028', profile: 'high' }, // High@4.0（1080p30 在 L4.0 内）
  { codec: 'avc1.4d4028', profile: 'main' }, // Main@4.0
  { codec: 'avc1.42e028', profile: 'constrained-baseline' }, // CB@4.0
];

/** 逐档实际导出参数（PRD §B1.8：720p 4Mbps / 1080p 8Mbps，30fps）。 */
export const LEVEL_PROBE_PARAMS: Readonly<
  Record<ExportProbeLevel, LevelProbeParams>
> = {
  '720': {
    level: '720',
    width: 720,
    height: 1280,
    bitrate: 4_000_000,
    candidates: AVC_CANDIDATES_720,
  },
  '1080': {
    level: '1080',
    width: 1080,
    height: 1920,
    bitrate: 8_000_000,
    candidates: AVC_CANDIDATES_1080,
  },
};

export const AAC_PROBE_CONFIG = {
  codec: 'mp4a.40.2',
  sampleRate: 48000,
  numberOfChannels: 2,
  bitrate: AAC_BITRATE,
} as const satisfies AcceptedAudioConfig;

/** MediaRecorder 兜底优先级（ADR-0012 §4：MP4 ~Chromium126+ → VP9 → VP8）。 */
export const MEDIARECORDER_MIME_CANDIDATES: readonly MediaRecorderMime[] = [
  'video/mp4',
  'video/webm;codecs=vp9,opus',
  'video/webm;codecs=vp8,opus',
];

/** force-webm 时只允许在 WebM 两档间选择（MP4 候选被摘掉）。 */
const MEDIARECORDER_WEBM_CANDIDATES: readonly MediaRecorderMime[] = [
  'video/webm;codecs=vp9,opus',
  'video/webm;codecs=vp8,opus',
];

// ── 可注入驱动（单测传 fake；生产取 globalThis 构造器）────────────────────────
export interface VideoEncoderSupportResult {
  readonly supported: boolean;
  /** 浏览器归一化后的配置（可缺省；缺省用请求配置）。 */
  readonly config?: Record<string, unknown>;
}

export interface VideoEncoderCapabilityDriver {
  isConfigSupported(
    config: Record<string, unknown>,
  ): Promise<VideoEncoderSupportResult>;
}

export interface AudioEncoderCapabilityDriver {
  isConfigSupported(
    config: Record<string, unknown>,
  ): Promise<VideoEncoderSupportResult>;
}

export interface MediaRecorderCapabilityDriver {
  isTypeSupported(mime: string): boolean;
}

/**
 * 能力探测驱动集合；任一字段 null/undefined = 环境无该 API（SSR/测试安全）。
 * 结构最小化：fake 只需实现 isConfigSupported/isTypeSupported。
 */
export interface CapabilityDrivers {
  readonly videoEncoder?: VideoEncoderCapabilityDriver | null;
  readonly audioEncoder?: AudioEncoderCapabilityDriver | null;
  readonly mediaRecorder?: MediaRecorderCapabilityDriver | null;
}

export interface DetectExportCapabilitiesOptions {
  /** 注入 fake 驱动（测试/调试）；注入时**绕过会话缓存**。 */
  readonly drivers?: CapabilityDrivers;
  /** §12.3 bootstrap override（白名单值；缺省 'auto'）。 */
  readonly override?: ExportCapabilitiesOverride;
  /** true=丢弃会话缓存重新探测（C3：每次打开导出对话框 fresh 复核）。 */
  readonly fresh?: boolean;
}

interface CacheEntry {
  readonly promise: Promise<ExportCapabilities>;
}

/**
 * 会话级缓存（按 override 名键入）。模块单例；注入 fake drivers 的探测
 * 不进缓存（保证测试隔离）。fresh:true 重新探测并覆盖缓存。
 */
const sessionCache = new Map<ExportCapabilitiesOverride, CacheEntry>();

/** 读缓存（C3/调试用）；无缓存返回 undefined。 */
export function getCachedExportCapabilities(
  override: ExportCapabilitiesOverride = 'auto',
): Promise<ExportCapabilities> | undefined {
  return sessionCache.get(override)?.promise;
}

/** 清会话缓存（测试/C3 需要时）。 */
export function clearExportCapabilitiesCache(): void {
  sessionCache.clear();
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw new DOMException('Export capability probe aborted', 'AbortError');
  }
}

/** 生产驱动：从 globalThis 取构造器的静态探测面（缺失安全降级为 null）。 */
function defaultDrivers(): CapabilityDrivers {
  // lib.dom 的 VideoEncoder/MediaRecorder 是带 new 签名的完整构造器类型，
  // 这里只取其静态 isConfigSupported/isTypeSupported 结构面，故经 unknown 双转。
  const g = globalThis as unknown as {
    VideoEncoder?: VideoEncoderCapabilityDriver;
    AudioEncoder?: AudioEncoderCapabilityDriver;
    MediaRecorder?: MediaRecorderCapabilityDriver;
  };
  return {
    videoEncoder:
      g.VideoEncoder && typeof g.VideoEncoder.isConfigSupported === 'function'
        ? g.VideoEncoder
        : null,
    audioEncoder:
      g.AudioEncoder && typeof g.AudioEncoder.isConfigSupported === 'function'
        ? g.AudioEncoder
        : null,
    mediaRecorder:
      g.MediaRecorder && typeof g.MediaRecorder.isTypeSupported === 'function'
        ? g.MediaRecorder
        : null,
  };
}

function applyOverride(
  drivers: CapabilityDrivers,
  override: ExportCapabilitiesOverride,
): CapabilityDrivers {
  if (override === 'force-webm') {
    // 摘掉 WebCodecs 与 MP4 MIME：强制走 WebM 兜底（无 WebM 能力则 unsupported）。
    return {
      videoEncoder: null,
      audioEncoder: null,
      mediaRecorder: drivers.mediaRecorder ?? null,
    };
  }
  if (override === 'force-unsupported') {
    return { videoEncoder: null, audioEncoder: null, mediaRecorder: null };
  }
  return drivers;
}

async function probeLevel(
  driver: VideoEncoderCapabilityDriver,
  params: LevelProbeParams,
  signal?: AbortSignal,
): Promise<AcceptedVideoConfig | null> {
  for (const candidate of params.candidates) {
    throwIfAborted(signal);
    const requested: Record<string, unknown> = {
      codec: candidate.codec,
      width: params.width,
      height: params.height,
      bitrate: params.bitrate,
      framerate: EXPORT_FPS,
      avc: { format: 'avc' },
    };
    let support: VideoEncoderSupportResult;
    try {
      support = await driver.isConfigSupported(requested);
    } catch {
      // 某些环境对非法/不支持配置 reject：视为该候选不支持，继续下一候选。
      continue;
    }
    if (!support?.supported) continue;
    // 以返回的归一化 support.config 为准（ADR-0012 §4.4），但 codec 锁定本候选。
    const normalized = (support.config ?? {}) as Record<string, unknown>;
    return {
      codec: candidate.codec,
      width: numberProp(normalized.width, params.width),
      height: numberProp(normalized.height, params.height),
      bitrate: numberProp(normalized.bitrate, params.bitrate),
      framerate: numberProp(normalized.framerate, EXPORT_FPS),
      avcFormat: 'avc',
    };
  }
  return null;
}

function numberProp(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

async function probeAac(
  driver: AudioEncoderCapabilityDriver,
  signal?: AbortSignal,
): Promise<AcceptedAudioConfig | null> {
  throwIfAborted(signal);
  try {
    const support = await driver.isConfigSupported({ ...AAC_PROBE_CONFIG });
    if (!support?.supported) return null;
  } catch {
    return null;
  }
  return { ...AAC_PROBE_CONFIG };
}

function pickMediaRecorderMime(
  driver: MediaRecorderCapabilityDriver | null,
  candidates: readonly MediaRecorderMime[],
): MediaRecorderMime | null {
  if (!driver) return null;
  for (const mime of candidates) {
    try {
      if (driver.isTypeSupported(mime)) return mime;
    } catch {
      // isTypeSupported 对部分 MIME 串可能抛错（Spike 已见防御写法）。
    }
  }
  return null;
}

async function probeOnce(
  inputDrivers: CapabilityDrivers,
  webmOnly: boolean,
  signal?: AbortSignal,
): Promise<ExportCapabilities> {
  // 1) WebCodecs AVC（逐档）+ AAC 双过（force-webm 时编码器已被摘空，跳过）
  if (inputDrivers.videoEncoder && inputDrivers.audioEncoder) {
    throwIfAborted(signal);
    const [config720, config1080, aac] = await Promise.all([
      probeLevel(inputDrivers.videoEncoder, LEVEL_PROBE_PARAMS['720'], signal),
      probeLevel(inputDrivers.videoEncoder, LEVEL_PROBE_PARAMS['1080'], signal),
      probeAac(inputDrivers.audioEncoder, signal),
    ]);
    if (aac && (config720 || config1080)) {
      // 档位如实记录：仅 1080 探测通过（现实硬件极罕见）时只暴露 1080，
      // 不把 1080 配置塞进 configs['720'] 误导消费方（G1 S10）；
      // C1 按 levels 枚举取参，480 档随实际通过的最低档裁决。
      const levels: ExportProbeLevel[] = [];
      if (config720) levels.push('720');
      if (config1080) levels.push('1080');
      return {
        route: 'webcodecs-mp4',
        levels,
        configs: {
          '720': config720,
          '1080': config1080,
        },
        aac,
      };
    }
  }

  // 2)+3) MediaRecorder 兜底（候选顺序：mp4 → vp9/webm → vp8/webm；
  // force-webm 摘掉 mp4 候选，强制验证 WebM 告知路径）。
  const mime = pickMediaRecorderMime(
    inputDrivers.mediaRecorder ?? null,
    webmOnly ? MEDIARECORDER_WEBM_CANDIDATES : MEDIARECORDER_MIME_CANDIDATES,
  );
  if (mime) return { route: 'mediarecorder', mime };

  // 4) 全不可用
  return { route: 'unsupported' };
}

/**
 * 探测当前环境的导出能力（见模块头四级分流）。
 *
 * @param signal  AbortSignal（仅在逐档探测间隙检查；WebCodecs API 本身不接收 signal）
 * @param options 注入/override/fresh（见 {@link DetectExportCapabilitiesOptions}）
 */
export function detectExportCapabilities(
  signal?: AbortSignal,
  options?: DetectExportCapabilitiesOptions,
): Promise<ExportCapabilities> {
  const override = options?.override ?? 'auto';
  const drivers = applyOverride(options?.drivers ?? defaultDrivers(), override);

  const webmOnly = override === 'force-webm';
  // 注入 fake 驱动：直接探测、不读写会话缓存（测试隔离）。
  if (options?.drivers) {
    return probeOnce(drivers, webmOnly, signal);
  }
  // rejected/aborted 探测不入缓存（G1 S9）：失败后下一次调用重新探测，
  // 避免 AbortError 经 Promise 缓存长期返灰；成功结果才复用（同 override 连调一次探测）。
  const cached = options?.fresh ? undefined : sessionCache.get(override);
  if (cached) return cached.promise;
  const promise = probeOnce(drivers, webmOnly, signal).catch((error) => {
    sessionCache.delete(override);
    throw error;
  });
  sessionCache.set(override, { promise });
  return promise;
}
