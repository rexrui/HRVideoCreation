/**
 * 离线混音 + AAC 编码（M1.5-C2；ADR-0012 §5.2/§8.1；甲SA G1 ⑨/M3）。
 *
 * 本模块是**纯 app 层导出管线**（不新增包，ADR-0012 G1 M4），分两层：
 *
 * 1. 纯计划层 {@link buildAudioMixPlan}：把 `schedule.audioSegments` 投影成
 *    可在无 WebAudio 环境断言的节点描述（source 类型/起点/源偏移/增益/循环展开
 *    的音符时刻/压缩器接线），不触任何平台 API；
 * 2. 渲染/编码层：{@link renderAudioMix} 经注入的 OfflineAudioContext seam
 *    串行 decode 素材并渲染成片长 AudioBuffer；{@link encodeAudioToAac} 经注入的
 *    AudioEncoder seam 产出 mp4a.40.2 块（C3 直接喂 mp4-muxer）。
 *
 * 关键契约（ADR-0012 §5.2 + G1 ⑨-3）：
 * - 四种声音形态：原音+配乐 / 分离音频块 / 静音片段（不建 source、不 decode）/
 *   全程无声（仍渲染成片长静音 buffer，{@link AudioMixPlan.needsSilenceBed}=true，
 *   由 C3 编码成立体声 AAC 静音床）；
 * - 配乐按 `segment.cycleCount` 把 16 拍计划整数循环铺开到块尾，末遍余数截断；
 * - 总线：各路 Gain → 唯一 DynamicsCompressorNode（规格与 M1.5-A2
 *   `@hrvs/audio` masterBusSpec 同源，见 {@link MASTER_BUS_SPEC} 汇合点 TODO）；
 * - AAC priming（默认 2112 帧 ≈44ms，G1 实测口径）经首块
 *   `addAudioChunk(chunk, meta, muxTimestampUs)` 第三参补偿；尾部 AAC 量化
 *   padding（≤1024 帧 ≈21.3ms）按裁决**不裁齐**，仅记录；
 * - OfflineAudioContext **不可中止**：signal 只在渲染前校验 + decode/fetch
 *   串行点响应；`startRendering()` 一旦发出则等待结束后丢弃结果（取舍见
 *   {@link renderAudioMix} 内注释），不伪造中途取消。
 *
 * 纪律：本模块**不 import mp4-muxer**（C3 统一封装）；不创建 ObjectURL
 * （URL 由 C3 租约层经 {@link AudioMediaUrlResolver} 注入）；不碰 UI/core/视频渲染。
 */
import {
  buildPlaybackPlan,
  clampVolume,
  NOTE_ATTACK_PEAK,
  NOTE_ATTACK_SECONDS,
  NOTE_RELEASE_LEVEL,
  toMasterGain,
} from '@hrvs/audio';
import type { MusicId } from '@hrvs/constants';
import type { MediaId } from '@hrvs/core';

import { AAC_PROBE_CONFIG } from './capabilities';
import type { AcceptedAudioConfig } from './capabilities';
import type { ExportAudioSegment, MusicAudioSegment } from './schedule';
import { AUDIO_CHANNELS, AUDIO_SAMPLE_RATE } from './settings';

// ── 总线规格（与 M1.5-A2 同源；A2 合入汇合点）────────────────────────────────

/**
 * 主总线规格（预览/导出共用，PRD §B4.5）。
 *
 * TODO(M1.5-A2 汇合)：A2 PR（分支 rexrui/m15-a2-audio-volume，新增
 * `packages/audio/src/masterBusSpec.ts` 导出 `MASTER_BUS_SPEC`/
 * `MASTER_COMPRESSOR_SPEC`）合入 m0-baseline 后，删除本本地副本，改为
 * `import { MASTER_BUS_SPEC } from '@hrvs/audio'`；两侧参数必须逐字一致
 * （threshold -14dB / knee 20dB / ratio 8 / attack 3ms / release 250ms）。
 * 在 A2 合入前，本常量是 C2 离线图的唯一总线规格出处。
 */
export const MASTER_BUS_SPEC = {
  /** 配乐增益因子（= synthesis.MASTER_GAIN_FACTOR，volume/100×0.12）。 */
  musicGainFactor: 0.12,
  /** 原音/分离音频线性增益因子（volume/100×1）。 */
  audioGainFactor: 1,
  compressor: {
    threshold: -14,
    knee: 20,
    ratio: 8,
    attack: 0.003,
    release: 0.25,
  },
} as const;

// ── AAC 编码常量（ADR-0012 §3.3 / G1 ⑨-3）──────────────────────────────────

/** AAC-LC 每包固定 1024 帧。 */
export const AAC_FRAME_SAMPLES = 1024;

/**
 * AAC encoder priming 帧数（G1 ⑨-3 实测口径：约 44ms；2112/48000 = 44.0ms）。
 *
 * WebCodecs 不直接回报 encoder delay；该值为 Chromium AAC-LC 编码器的经验值，
 * 可经 {@link EncodeAacOptions.primingFrames} 按真浏览器 ffprobe/元数据覆盖。
 * mp4-muxer 5.2.2 无 edit list，priming 只能经首块第三参时间戳补偿（且该库
 * 硬校验第三参非负，见 {@link resolveAudioChunkMuxTimestamp}）。
 */
export const AAC_PRIMING_FRAMES = 2112;

// ── 错误分类（ADR-0012 §5.3 失败矩阵的 C2 音频子集）────────────────────────

export type AudioMixerErrorCode =
  | 'unsupported-codec'
  | 'decode'
  | 'memory'
  | 'cancelled'
  | 'encoder'
  | 'unknown';

/** 音频混音/编码阶段的带分类错误；C3 据此映射导出失败态与「兼容模式重试」。 */
export class AudioMixerError extends Error {
  readonly code: AudioMixerErrorCode;
  override readonly cause: unknown;

  constructor(code: AudioMixerErrorCode, message: string, cause?: unknown) {
    super(message);
    this.name = 'AudioMixerError';
    this.code = code;
    if (cause !== undefined) {
      this.cause = cause;
    }
  }
}

/**
 * 把任意抛出值归类（不抛异常）：
 * - AbortError / signal 中止 → cancelled；
 * - NotSupportedError / codec 不支持文案 → unsupported-codec；
 * - RangeError / QuotaExceededError / memory/allocation 文案 → memory；
 * - 已是 {@link AudioMixerError} 原样返回其 code；其余 unknown。
 * decode 类错误在 decode 调用点已显式包装为 code='decode'。
 */
export function classifyAudioError(error: unknown): AudioMixerErrorCode {
  if (error instanceof AudioMixerError) return error.code;
  const name =
    typeof error === 'object' && error !== null && 'name' in error
      ? String((error as { name: unknown }).name)
      : '';
  const message =
    error instanceof Error
      ? error.message
      : typeof error === 'string'
        ? error
        : '';
  const haystack = `${name} ${message}`.toLowerCase();
  if (name === 'AbortError' || haystack.includes('aborted')) return 'cancelled';
  if (
    name === 'NotSupportedError' ||
    name === 'NotSupportedError'.toLowerCase() ||
    haystack.includes('notsupported') ||
    haystack.includes('unsupported') ||
    haystack.includes('codec')
  ) {
    return 'unsupported-codec';
  }
  if (
    error instanceof RangeError ||
    name === 'QuotaExceededError' ||
    haystack.includes('memory') ||
    haystack.includes('allocation') ||
    haystack.includes('out of heap') ||
    haystack.includes('array buffer allocation failed')
  ) {
    return 'memory';
  }
  return 'unknown';
}

/** 把 unknown 收敛为 {@link AudioMixerError}（已是则原样返回）。 */
export function toAudioMixerError(
  error: unknown,
  fallbackCode: AudioMixerErrorCode = 'unknown',
  messagePrefix = '音频导出失败',
): AudioMixerError {
  if (error instanceof AudioMixerError) return error;
  const code = classifyAudioError(error);
  const resolvedCode = code === 'unknown' ? fallbackCode : code;
  const detail = error instanceof Error ? error.message : String(error);
  return new AudioMixerError(
    resolvedCode,
    `${messagePrefix}（${resolvedCode}）：${detail}`,
    error,
  );
}

function throwIfAborted(signal: AbortSignal | undefined): void {
  if (signal?.aborted) {
    throw new AudioMixerError(
      'cancelled',
      '音频导出已取消（AbortSignal aborted）',
    );
  }
}

// ── 纯计划层：segment → 离线图节点描述 ──────────────────────────────────────

/** 缓冲源声部（片段原音 / 分离音频块）的节点描述。 */
export interface BufferVoicePlan {
  readonly voiceId: string;
  readonly kind: 'clip-original' | 'detached-audio';
  readonly mediaId: MediaId;
  /** 摆放在全局时间轴的起点（秒；= segment.startMs/1000）。 */
  readonly startSeconds: number;
  /** 源 AudioBuffer 内取段偏移（秒；= sourceStartMs/1000）。 */
  readonly sourceOffsetSeconds: number;
  /** 取段时长（秒；= sourceEndMs−sourceStartMs）。 */
  readonly durationSeconds: number;
  /** 线性增益：muted→0；否则 volume/100（音频因子=1）。 */
  readonly gain: number;
  /**
   * 是否实际建 BufferSource/decode。false = 静音或增益 0：
   * 按任务书「静音片段不建 source」，渲染层跳过 decode 与节点。
   */
  readonly audible: boolean;
  readonly muted: boolean;
  readonly volume: number;
}

/** 配乐单个音符（已随循环展开并对块尾截断）的全局调度描述。 */
export interface MusicNotePlan {
  readonly freq: number;
  readonly waveform: MusicAudioSegment['waveform'];
  /** Oscillator start（全局秒）。 */
  readonly startSeconds: number;
  /** 起音峰值时刻（全局秒；start + 25ms，截断到 stop 内）。 */
  readonly attackSeconds: number;
  /** 包络峰值（NOTE_ATTACK_PEAK=0.7）。 */
  readonly peak: number;
  /** 指数收束时刻（全局秒；拍尾−10ms，截断到 stop 内）。 */
  readonly releaseSeconds: number;
  /** 收束电平（NOTE_RELEASE_LEVEL=0.001）。 */
  readonly releaseLevel: number;
  /** Oscillator stop（全局秒；已截断到块尾）。 */
  readonly stopSeconds: number;
}

/** 配乐块声部：一个块一个块增益，下挂循环展开的音符。 */
export interface MusicVoicePlan {
  readonly voiceId: string;
  readonly kind: 'music';
  readonly blockId: string;
  readonly musicId: MusicId;
  readonly startSeconds: number;
  readonly durationSeconds: number;
  /** 块增益 = toMasterGain(volume) = volume/100×0.12。 */
  readonly gain: number;
  readonly volume: number;
  /** schedule 给出的循环遍数 = max(1, ceil(duration/cycle))。 */
  readonly cycleCount: number;
  readonly cycleSeconds: number;
  /** 展开并截断后的全部音符（逐 cycle 偏移）。 */
  readonly notes: readonly MusicNotePlan[];
  /** gain>0 且至少一个音符才建 Oscillator。 */
  readonly audible: boolean;
}

export type AudioVoicePlan = BufferVoicePlan | MusicVoicePlan;

/** 离线混音图的完整纯描述（无 WebAudio 也可逐字段断言）。 */
export interface AudioMixPlan {
  readonly totalSeconds: number;
  readonly sampleRate: number;
  readonly channels: 2;
  readonly voices: readonly AudioVoicePlan[];
  /** 存在至少一个可发声声部（非静音/非零增益且有音符/取段）。 */
  readonly hasAudibleVoice: boolean;
  /**
   * 全程无任何声音（空段 / 全静音 / 全零增益）：渲染层仍产出等于成片时长的
   * 静音 buffer，本标志=true，C3 据此明确编码 AAC 立体声静音床（ADR §5.2-1）。
   */
  readonly needsSilenceBed: boolean;
  readonly compressor: (typeof MASTER_BUS_SPEC)['compressor'];
}

export interface BuildAudioMixPlanOptions {
  /** 输出采样率，固定 48000（AAC 契约；默认取 settings.AUDIO_SAMPLE_RATE）。 */
  readonly sampleRate?: number;
}

function bufferVoice(
  segment: ExportAudioSegment,
  index: number,
): BufferVoicePlan {
  // 仅两类缓冲段进入本函数（调用方按 kind 分派）；收窄字段。
  const s = segment as Extract<
    ExportAudioSegment,
    { kind: 'clip-original' | 'detached-audio' }
  >;
  const volume = clampVolume(s.volume);
  const gain = s.muted ? 0 : (volume / 100) * MASTER_BUS_SPEC.audioGainFactor;
  const sourceOffsetSeconds = s.sourceStartMs / 1000;
  const durationSeconds = Math.max(0, (s.sourceEndMs - s.sourceStartMs) / 1000);
  return {
    voiceId: `voice-${index}-${s.kind}`,
    kind: s.kind,
    mediaId: s.mediaId,
    startSeconds: s.startMs / 1000,
    sourceOffsetSeconds,
    durationSeconds,
    gain,
    audible: !s.muted && gain > 0 && durationSeconds > 0,
    muted: s.muted,
    volume,
  };
}

/**
 * 把一个配乐块的 16 拍计划按 `cycleSeconds` 整数循环展开到块尾：
 * 第 k 遍的第 j 拍全局起点 = blockStart + k×cycle + note.startSeconds；
 * 全局起点 ≥ 块尾的音符丢弃，末个越界音符的 stop/包络截断到块尾（余数截断）。
 */
export function expandMusicNotes(
  segment: MusicAudioSegment,
): readonly MusicNotePlan[] {
  const plan = buildPlaybackPlan(segment.musicId);
  const blockStart = segment.startMs / 1000;
  const blockEnd = blockStart + segment.durationMs / 1000;
  const notes: MusicNotePlan[] = [];

  for (let cycle = 0; cycle < segment.cycleCount; cycle += 1) {
    const cycleOffset = cycle * segment.cycleSeconds;
    for (const note of plan.notes) {
      const start = blockStart + cycleOffset + note.startSeconds;
      if (start >= blockEnd) continue; // 余数之外：整音丢弃（左闭）。
      const naturalStop = blockStart + cycleOffset + note.stopSeconds;
      const stop = Math.min(naturalStop, blockEnd);
      const attack = Math.min(
        start + NOTE_ATTACK_SECONDS,
        Math.max(start, stop),
      );
      const release = Math.min(
        blockStart + cycleOffset + note.releaseSeconds,
        stop,
      );
      notes.push({
        freq: note.freq,
        waveform: segment.waveform,
        startSeconds: start,
        attackSeconds: attack,
        peak: NOTE_ATTACK_PEAK,
        releaseSeconds: release,
        releaseLevel: NOTE_RELEASE_LEVEL,
        stopSeconds: stop,
      });
    }
  }
  return notes;
}

function musicVoice(segment: MusicAudioSegment, index: number): MusicVoicePlan {
  const notes = expandMusicNotes(segment);
  const gain = toMasterGain(segment.volume);
  return {
    voiceId: `voice-${index}-music-${segment.blockId}`,
    kind: 'music',
    blockId: segment.blockId,
    musicId: segment.musicId,
    startSeconds: segment.startMs / 1000,
    durationSeconds: segment.durationMs / 1000,
    gain,
    volume: clampVolume(segment.volume),
    cycleCount: segment.cycleCount,
    cycleSeconds: segment.cycleSeconds,
    notes,
    audible: gain > 0 && notes.length > 0,
  };
}

/**
 * 纯函数：schedule.audioSegments + 成片总时长（秒）→ 节点描述计划。
 *
 * @param totalSeconds 成片总时长秒（= schedule.totalMs/1000；渲染 buffer 长度
 *   按它取整，30fps 工程下与视频帧同总长；末帧口径以视频流为准，ADR §8.1-a）。
 */
export function buildAudioMixPlan(
  segments: readonly ExportAudioSegment[],
  totalSeconds: number,
  options: BuildAudioMixPlanOptions = {},
): AudioMixPlan {
  if (!Number.isFinite(totalSeconds) || totalSeconds <= 0) {
    throw new AudioMixerError(
      'unknown',
      `buildAudioMixPlan: totalSeconds 必须为正数（收到 ${String(totalSeconds)}）`,
    );
  }
  const sampleRate = options.sampleRate ?? AUDIO_SAMPLE_RATE;
  if (!Number.isInteger(sampleRate) || sampleRate <= 0) {
    throw new AudioMixerError(
      'unsupported-codec',
      `buildAudioMixPlan: sampleRate 必须为正整数（收到 ${String(sampleRate)}）`,
    );
  }

  const voices: AudioVoicePlan[] = segments.map((segment, index) => {
    if (segment.kind === 'music') return musicVoice(segment, index);
    return bufferVoice(segment, index);
  });

  const hasAudibleVoice = voices.some((voice) => voice.audible);
  return {
    totalSeconds,
    sampleRate,
    channels: AUDIO_CHANNELS,
    voices,
    hasAudibleVoice,
    needsSilenceBed: !hasAudibleVoice,
    compressor: MASTER_BUS_SPEC.compressor,
  };
}

// ── WebAudio 最小结构 seam（生产适配全局 OfflineAudioContext；单测注入 fake）──

export interface MixerAudioParam {
  value: number;
  setValueAtTime(value: number, startTime: number): MixerAudioParam;
  linearRampToValueAtTime(value: number, endTime: number): MixerAudioParam;
  exponentialRampToValueAtTime(value: number, endTime: number): MixerAudioParam;
}

export interface MixerNode {
  connect(destination: MixerNode): MixerNode;
  disconnect?(): void;
}

export interface MixerGainNode extends MixerNode {
  readonly gain: MixerAudioParam;
}

export interface MixerBufferSourceNode extends MixerNode {
  buffer: MixerAudioBuffer | null;
  start(when?: number, offset?: number, duration?: number): void;
}

export interface MixerOscillatorNode extends MixerNode {
  type: string;
  readonly frequency: MixerAudioParam;
  start(when?: number): void;
  stop(when?: number): void;
}

export interface MixerCompressorNode extends MixerNode {
  readonly threshold: MixerAudioParam;
  readonly knee: MixerAudioParam;
  readonly ratio: MixerAudioParam;
  readonly attack: MixerAudioParam;
  readonly release: MixerAudioParam;
}

export interface MixerAudioBuffer {
  readonly length: number;
  readonly duration: number;
  readonly sampleRate: number;
  readonly numberOfChannels: number;
  getChannelData(channel: number): Float32Array;
}

/** OfflineAudioContext 的最小结构化面（真实 OfflineAudioContext 结构满足）。 */
export interface MixerOfflineContext {
  readonly sampleRate: number;
  readonly length: number;
  readonly numberOfChannels: number;
  readonly destination: MixerNode;
  createGain(): MixerGainNode;
  createBufferSource(): MixerBufferSourceNode;
  createOscillator(): MixerOscillatorNode;
  createDynamicsCompressor(): MixerCompressorNode;
  decodeAudioData(buffer: ArrayBuffer): Promise<MixerAudioBuffer>;
  startRendering(): Promise<MixerAudioBuffer>;
}

export type OfflineContextFactory = (
  channels: number,
  length: number,
  sampleRate: number,
) => MixerOfflineContext;

/**
 * mediaId → 可 decode 的 URL（C3 租约层注入：URL 来自 ObjectURL 注册表的
 * retain 租约，渲染结束由 C3 release；C2 自己绝不创建/回收 ObjectURL）。
 */
export type AudioMediaUrlResolver = (
  mediaId: MediaId,
) => string | Promise<string>;

export type AudioArrayBufferFetcher = (
  url: string,
  signal?: AbortSignal,
) => Promise<ArrayBuffer>;

/** 生产 fetch：ObjectURL/同源静态资源 → ArrayBuffer（不整体长期持有，decode 后即可释放）。 */
const defaultFetchArrayBuffer: AudioArrayBufferFetcher = async (
  url,
  signal,
) => {
  let response: Response;
  try {
    response = await fetch(url, signal ? { signal } : undefined);
  } catch (error) {
    throw toAudioMixerError(error, 'decode', '音频素材加载失败');
  }
  if (!response.ok) {
    throw new AudioMixerError(
      'decode',
      `音频素材加载失败：HTTP ${response.status} ${response.statusText}（${url}）`,
    );
  }
  return response.arrayBuffer();
};

/** 生产 OfflineAudioContext 工厂（延迟引用全局，模块加载期不触 DOM）。 */
const defaultContextFactory: OfflineContextFactory = (
  channels,
  length,
  sampleRate,
) => {
  if (typeof OfflineAudioContext === 'undefined') {
    throw new AudioMixerError(
      'unsupported-codec',
      '当前浏览器不支持 OfflineAudioContext，无法离线混音',
    );
  }
  return new OfflineAudioContext(
    channels,
    length,
    sampleRate,
  ) as unknown as MixerOfflineContext;
};

export interface RenderAudioMixOptions {
  readonly segments: readonly ExportAudioSegment[];
  /** 成片总时长秒（= schedule.totalMs/1000）。 */
  readonly totalSeconds: number;
  readonly sampleRate?: number;
  readonly resolveMediaUrl: AudioMediaUrlResolver;
  /** 测试/特殊环境注入；缺省全局 fetch。 */
  readonly fetchArrayBuffer?: AudioArrayBufferFetcher;
  /** fake OfflineAudioContext 注入（参照 C0 capabilities fake 手法）。 */
  readonly createContext?: OfflineContextFactory;
  readonly signal?: AbortSignal;
}

export interface RenderedAudioMix {
  /** startRendering 产出的成片长立体声 buffer（生产为真实 AudioBuffer）。 */
  readonly buffer: MixerAudioBuffer;
  readonly plan: AudioMixPlan;
  /** 实际调用 decodeAudioData 的次数（同 mediaId 去重，缓存命中不计）。 */
  readonly decodeCount: number;
  /** 实际 decode 的 mediaId（按串行首次 decode 顺序）。 */
  readonly decodedMediaIds: readonly MediaId[];
  /** = plan.needsSilenceBed：true 表示本产物是静音 AAC 床。 */
  readonly needsSilenceBed: boolean;
  /** 显式释放 decoded PCM 引用/断开节点（C3 在 finally 调用；渲染后也可调用）。 */
  dispose(): void;
}

/**
 * 离线渲染混音。
 *
 * 取消取舍：OfflineAudioContext 没有 abort API（规范如此），故采用
 * 「渲染前校验 + 串行 decode/fetch 点响应 signal + startRendering 后丢弃」：
 * - 进入时、每次取 URL/fetch/decode/建图前检查 signal，已取消则不启动渲染；
 * - `startRendering()` 发出后不可中断，await 结束（离线渲染通常远快于实时），
 *   若期间 signal abort，渲染结果被丢弃并抛 cancelled——不把废弃 buffer 交下游；
 * - 不伪造「1s 内中止音频渲染」：C3 的 1s 取消口径主要由视频 seek/编码循环承担。
 */
export async function renderAudioMix(
  options: RenderAudioMixOptions,
): Promise<RenderedAudioMix> {
  const {
    segments,
    totalSeconds,
    resolveMediaUrl,
    signal,
    sampleRate = AUDIO_SAMPLE_RATE,
  } = options;
  const fetchArrayBuffer = options.fetchArrayBuffer ?? defaultFetchArrayBuffer;
  const createContext = options.createContext ?? defaultContextFactory;

  throwIfAborted(signal);
  const plan = buildAudioMixPlan(segments, totalSeconds, { sampleRate });
  const totalSamples = Math.max(
    1,
    Math.round(plan.totalSeconds * plan.sampleRate),
  );

  const context = createContext(plan.channels, totalSamples, plan.sampleRate);

  // 唯一主总线：所有声部 Gain → compressor → destination。
  const compressor = context.createDynamicsCompressor();
  compressor.threshold.value = plan.compressor.threshold;
  compressor.knee.value = plan.compressor.knee;
  compressor.ratio.value = plan.compressor.ratio;
  compressor.attack.value = plan.compressor.attack;
  compressor.release.value = plan.compressor.release;
  compressor.connect(context.destination);

  const decoded = new Map<MediaId, MixerAudioBuffer>();
  const decodedMediaIds: MediaId[] = [];
  const managedNodes: MixerNode[] = [compressor];
  let decodeCount = 0;

  const decodeMedia = async (mediaId: MediaId): Promise<MixerAudioBuffer> => {
    const cached = decoded.get(mediaId);
    if (cached) return cached;

    throwIfAborted(signal);
    const url = await resolveMediaUrl(mediaId);
    throwIfAborted(signal);
    let arrayBuffer: ArrayBuffer;
    try {
      arrayBuffer = await fetchArrayBuffer(url, signal);
    } catch (error) {
      if (signal?.aborted) {
        throw new AudioMixerError('cancelled', '音频素材加载已取消');
      }
      // 注入 fetcher 与默认 fetch 走同一分类（网络/HTTP/读盘统一 decode 类）。
      throw toAudioMixerError(error, 'decode', '音频素材加载失败');
    }
    throwIfAborted(signal);

    let audioBuffer: MixerAudioBuffer;
    try {
      // 多音轨**串行** decode：调用方在 for 循环里 await 本函数，绝不 Promise.all；
      // 长音轨 PCM 驻留内存（10min≈230MB，ADR §5.2-内存），串行压低峰值。
      audioBuffer = await context.decodeAudioData(arrayBuffer);
    } catch (error) {
      if (signal?.aborted)
        throw new AudioMixerError('cancelled', '音频解码已取消');
      throw new AudioMixerError(
        'decode',
        `decodeAudioData 失败（mediaId=${mediaId}）：${
          error instanceof Error ? error.message : String(error)
        }`,
        error,
      );
    }
    decodeCount += 1;
    decodedMediaIds.push(mediaId);
    decoded.set(mediaId, audioBuffer);
    return audioBuffer;
  };

  // 第一遍：串行 decode 所有可发声缓冲声部所需素材（静音/零增益不 decode）。
  for (const voice of plan.voices) {
    if (voice.kind !== 'music' && voice.audible) {
      // ADR-0012：for 循环内逐个 await —— 多音轨强制串行 decode，禁止 Promise.all。
      await decodeMedia(voice.mediaId);
    }
  }

  throwIfAborted(signal);

  // 第二遍：同步建图（decode 已全部就绪）。
  for (const voice of plan.voices) {
    if (voice.kind === 'music') {
      if (!voice.audible) continue;
      const blockGain = context.createGain();
      blockGain.gain.value = voice.gain;
      blockGain.connect(compressor);
      managedNodes.push(blockGain);

      for (const note of voice.notes) {
        const noteGain = context.createGain();
        noteGain.gain.setValueAtTime(0, note.startSeconds);
        if (note.attackSeconds > note.startSeconds) {
          noteGain.gain.linearRampToValueAtTime(note.peak, note.attackSeconds);
        } else {
          noteGain.gain.value = note.peak;
        }
        if (note.releaseSeconds > note.attackSeconds) {
          noteGain.gain.exponentialRampToValueAtTime(
            note.releaseLevel,
            note.releaseSeconds,
          );
        }
        const oscillator = context.createOscillator();
        oscillator.type = note.waveform;
        oscillator.frequency.setValueAtTime(note.freq, note.startSeconds);
        oscillator.connect(noteGain);
        noteGain.connect(blockGain);
        oscillator.start(note.startSeconds);
        oscillator.stop(note.stopSeconds);
        managedNodes.push(noteGain, oscillator);
      }
      continue;
    }

    if (!voice.audible) continue; // 静音/零增益/空区间：不建 source（任务书形态③）。
    const audioBuffer = decoded.get(voice.mediaId);
    if (!audioBuffer) {
      // 防御：第一遍已 decode；缓存丢失属编程错误。
      throw new AudioMixerError(
        'decode',
        `内部错误：mediaId=${voice.mediaId} 的解码缓冲缺失`,
      );
    }

    const source = context.createBufferSource();
    source.buffer = audioBuffer;
    const voiceGain = context.createGain();
    voiceGain.gain.value = voice.gain;
    source.connect(voiceGain);
    voiceGain.connect(compressor);

    // 防御性夹取：trim 区间不得越出解码缓冲（preflight 已拦缺失/未探测素材）。
    const offset = Math.min(
      voice.sourceOffsetSeconds,
      Math.max(0, audioBuffer.duration - 0.001),
    );
    const duration = Math.min(
      voice.durationSeconds,
      Math.max(0, audioBuffer.duration - offset),
    );
    if (duration <= 0) continue;
    source.start(voice.startSeconds, offset, duration);
    managedNodes.push(voiceGain, source);
  }

  throwIfAborted(signal);

  // OfflineAudioContext 不可中止（见函数头取舍注释）：渲染后若已取消则丢弃。
  const rendered = await context.startRendering();
  if (signal?.aborted) {
    throw new AudioMixerError(
      'cancelled',
      '音频离线渲染期间收到取消：渲染结果已丢弃（OfflineAudioContext 不可中止）',
    );
  }

  let disposed = false;
  const dispose = (): void => {
    if (disposed) return;
    disposed = true;
    decoded.clear(); // 释放本层对解码 PCM 的引用（source.buffer 随 context GC 回收）。
    for (const node of managedNodes) {
      try {
        node.disconnect?.();
      } catch {
        // 节点已断开/context 已结束：释放路径静默。
      }
    }
  };

  return {
    buffer: rendered,
    plan,
    decodeCount,
    decodedMediaIds: [...decodedMediaIds],
    needsSilenceBed: plan.needsSilenceBed,
    dispose,
  };
}

// ── AAC 编码层：AudioBuffer → EncodedAudioChunk 流（C3 接 mp4-muxer）────────

export interface AudioDataInitLike {
  readonly format: 'f32-planar';
  readonly sampleRate: number;
  readonly numberOfFrames: number;
  readonly numberOfChannels: number;
  readonly timestamp: number;
  // 显式 ArrayBuffer 泛型：DOM AudioData 要求非 Shared 的 BufferSource。
  readonly data: Float32Array<ArrayBuffer>;
}

export interface MixerAudioData {
  close?(): void;
}

export interface EncodedAudioChunkLike {
  readonly byteLength: number;
  readonly timestamp: number;
  readonly duration: number | null;
  readonly type: 'key' | 'delta';
  copyTo(destination: ArrayBuffer | Uint8Array): void;
}

export interface AudioEncoderMetadataLike {
  readonly decoderConfig?: {
    readonly description?: BufferSource | null;
    readonly codec?: string;
    readonly sampleRate?: number;
    readonly numberOfChannels?: number;
  };
}

export interface AudioEncoderLike {
  readonly encodeQueueSize: number;
  ondequeue: (() => void) | null;
  configure(config: AcceptedAudioConfig): void;
  encode(data: MixerAudioData): void;
  flush(): Promise<void>;
  reset?(): void;
  close(): void;
}

/** AudioEncoder 构造回调面（output/error 两个出口）。 */
export interface AudioEncoderHandlers {
  readonly output: (
    chunk: EncodedAudioChunkLike,
    meta: AudioEncoderMetadataLike,
  ) => void;
  readonly error: (error: Error) => void;
}

export interface AacEncoderDrivers {
  /** fake AudioEncoder 注入；缺省用全局 AudioEncoder 构造。 */
  readonly createEncoder?: (handlers: AudioEncoderHandlers) => AudioEncoderLike;
  /** fake AudioData 注入；缺省用全局 AudioData 构造。 */
  readonly createAudioData?: (init: AudioDataInitLike) => MixerAudioData;
  /** 能力探测注入（缺省直接 configure；C0 已做过 isConfigSupported 双过）。 */
  readonly isConfigSupported?: (
    config: AcceptedAudioConfig,
  ) => Promise<{ readonly supported: boolean }>;
}

/** 编码输出块记录：chunk/meta 原样保留供 C3 喂 mp4-muxer，附第三参时间戳。 */
export interface EncodedAacChunk {
  readonly index: number;
  /** 真实 EncodedAudioChunk（fake 环境为测试对象）；C3 直接传入 addAudioChunk。 */
  readonly chunk: EncodedAudioChunkLike;
  /** 编码器元数据（首块含 decoderConfig.description）；C3 原样传第二参。 */
  readonly meta: AudioEncoderMetadataLike;
  /** 输入时间戳（µs，= chunk.timestamp）。 */
  readonly inputTimestampUs: number;
  readonly durationUs: number | null;
  /**
   * 建议的 `addAudioChunk(chunk, meta, muxTimestampUs)` 第三参：
   * 仅首块为非负补偿值（可能为 0），其余为 undefined（沿用 chunk 自带时间戳）。
   */
  readonly muxTimestampUs: number | undefined;
}

export interface AacDecoderConfig {
  readonly codec: 'mp4a.40.2';
  readonly sampleRate: 48000;
  readonly numberOfChannels: 2;
  /** AudioSpecificConfig（首块 meta.decoderConfig.description 拷贝；无则 null）。 */
  readonly description: Uint8Array | null;
}

export interface AacEncodeResult {
  readonly codec: 'mp4a.40.2';
  readonly sampleRate: 48000;
  readonly numberOfChannels: 2;
  readonly bitrate: number;
  /** 按输出顺序收集的块（同时经 onChunk 流式回调）。 */
  readonly chunks: readonly EncodedAacChunk[];
  readonly decoderConfig: AacDecoderConfig;
  /** 使用的 priming 帧数（默认 {@link AAC_PRIMING_FRAMES}，可覆盖）。 */
  readonly primingFrames: number;
  readonly primingUs: number;
  /** 末包输入侧填充帧估算（0..1023；尾部 padding 不裁齐，ADR G1 M3）。 */
  readonly estimatedTailPaddingFrames: number;
  readonly estimatedTailPaddingMs: number;
  readonly totalInputFrames: number;
  readonly totalInputDurationUs: number;
}

export interface EncodeAacOptions {
  readonly buffer: MixerAudioBuffer;
  /** 默认 AAC_BITRATE_BPS=128000（settings 与 C0 探测同源）。 */
  readonly bitrate?: number;
  /** 覆盖 priming 帧数（真浏览器实测后可校准；默认 2112≈44ms）。 */
  readonly primingFrames?: number;
  readonly signal?: AbortSignal;
  /** 每块输出回调（C3 流式 mux：内部即 addAudioChunk）。 */
  readonly onChunk?: (item: EncodedAacChunk) => void;
  readonly drivers?: AacEncoderDrivers;
  /** 背压高水位（encodeQueueSize 超过则等 ondequeue；默认 8，同 Spike）。 */
  readonly queueHighWaterMark?: number;
}

/**
 * 首块 mux 时间戳的纯补偿规则（ADR-0012 G1 ⑨-3 / M3）。
 *
 * mp4-muxer 5.2.2 的 `addAudioChunk` 第三参仅接受**非负有限数**（源码硬校验
 * `timestamp < 0` 抛 TypeError），而理论 priming 平移是 −primingUs；故在锁定
 * 封装库上可执行的补偿为：
 * - 仅首块（chunkIndex===0）产出第三参，值 = `max(0, chunkTimestampUs − primingUs)`：
 *   离线混音的 AudioData 恒从 0 起，真实 Chromium 首块 timestamp=0，补偿后显式
 *   传 **0**——锁定首块 PTS=0、防止个别编码器/注入源首包携带延迟偏移；
 *   若未来编码器回报带正偏移的首包时间戳，则减去 priming 对齐到 0 下界；
 * - 其余块返回 undefined，沿用 chunk 自身时间戳（相邻差即 AAC 帧时长）。
 *
 * 无法经负时间戳/elst 消除的 priming（≈44ms）与尾部 padding（≤21.3ms）落在
 * G1 接受的 ±80ms 三口径内，尾部按裁决不裁齐（见模块头）。
 */
export function resolveAudioChunkMuxTimestamp(
  chunkIndex: number,
  chunkTimestampUs: number,
  primingUs: number,
): number | undefined {
  if (chunkIndex !== 0) return undefined;
  if (!Number.isFinite(chunkTimestampUs) || chunkTimestampUs < 0) return 0;
  return Math.max(0, chunkTimestampUs - Math.max(0, primingUs));
}

function normalizeDescription(
  description: BufferSource | null | undefined,
): Uint8Array | null {
  if (!description) return null;
  if (description instanceof ArrayBuffer) {
    return new Uint8Array(description.slice(0));
  }
  if (ArrayBuffer.isView(description)) {
    return new Uint8Array(
      description.buffer.slice(
        description.byteOffset,
        description.byteOffset + description.byteLength,
      ),
    );
  }
  return null;
}

function waitForEncoderDrain(
  encoder: AudioEncoderLike,
  threshold: number,
  signal: AbortSignal | undefined,
): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new AudioMixerError('cancelled', 'AAC 编码已取消（等待排空时）'));
      return;
    }
    if (encoder.encodeQueueSize <= threshold) {
      resolve();
      return;
    }
    const onAbort = (): void => {
      encoder.ondequeue = null;
      reject(new AudioMixerError('cancelled', 'AAC 编码已取消（等待排空时）'));
    };
    if (signal) signal.addEventListener('abort', onAbort, { once: true });
    encoder.ondequeue = () => {
      if (encoder.encodeQueueSize <= threshold) {
        encoder.ondequeue = null;
        signal?.removeEventListener('abort', onAbort);
        resolve();
      }
    };
  });
}

/**
 * 把离线混音 buffer 编码为 AAC-LC（mp4a.40.2，48kHz/立体声/128kbps）。
 *
 * 输出双通路：返回完整 {@link AacEncodeResult.chunks}（单测断言序列）+
 * 可选 `onChunk` 流式回调（C3 在回调里 `muxer.addAudioChunk(chunk, meta,
 * item.muxTimestampUs)`）。不 import/调用 mp4-muxer。
 */
export async function encodeAudioToAac(
  options: EncodeAacOptions,
): Promise<AacEncodeResult> {
  const { buffer, signal, onChunk, drivers } = options;
  const bitrate = options.bitrate ?? AAC_PROBE_CONFIG.bitrate;
  const primingFrames = options.primingFrames ?? AAC_PRIMING_FRAMES;
  const highWaterMark = options.queueHighWaterMark ?? 8;

  if (buffer.sampleRate !== AUDIO_SAMPLE_RATE) {
    throw new AudioMixerError(
      'unsupported-codec',
      `AAC 编码要求 ${AUDIO_SAMPLE_RATE}Hz 混音 buffer，收到 ${buffer.sampleRate}Hz`,
    );
  }
  if (buffer.numberOfChannels !== AUDIO_CHANNELS) {
    throw new AudioMixerError(
      'unsupported-codec',
      `AAC 编码要求 ${AUDIO_CHANNELS} 声道，收到 ${buffer.numberOfChannels}`,
    );
  }
  if (!Number.isInteger(buffer.length) || buffer.length <= 0) {
    throw new AudioMixerError(
      'unknown',
      `AAC 编码输入帧数必须为正整数（收到 ${String(buffer.length)}）`,
    );
  }
  throwIfAborted(signal);

  const config: AcceptedAudioConfig = {
    codec: AAC_PROBE_CONFIG.codec,
    sampleRate: AUDIO_SAMPLE_RATE,
    numberOfChannels: AUDIO_CHANNELS,
    bitrate,
  };

  if (drivers?.isConfigSupported) {
    const support = await drivers.isConfigSupported(config);
    if (!support.supported) {
      throw new AudioMixerError(
        'unsupported-codec',
        `AAC 配置未被编码器支持：${config.codec} ${config.sampleRate}Hz ${config.numberOfChannels}ch ${config.bitrate}bps`,
      );
    }
  } else if (typeof AudioEncoder === 'undefined' && !drivers?.createEncoder) {
    throw new AudioMixerError(
      'unsupported-codec',
      '当前浏览器不支持 WebCodecs AudioEncoder（mp4a.40.2）',
    );
  }

  const chunks: EncodedAacChunk[] = [];
  let decoderDescription: Uint8Array | null = null;
  let encoderFailure: Error | null = null;

  const createEncoder =
    drivers?.createEncoder ??
    ((handlers) =>
      new AudioEncoder({
        output: (chunk, meta) =>
          handlers.output(
            chunk as unknown as EncodedAudioChunkLike,
            meta as unknown as AudioEncoderMetadataLike,
          ),
        error: (error) => handlers.error(error as Error),
      }) as unknown as AudioEncoderLike);

  const createAudioData =
    drivers?.createAudioData ??
    ((init) =>
      new AudioData({
        format: init.format,
        sampleRate: init.sampleRate,
        numberOfFrames: init.numberOfFrames,
        numberOfChannels: init.numberOfChannels,
        timestamp: init.timestamp,
        data: init.data,
      }) as unknown as MixerAudioData);

  const encoder = createEncoder({
    output: (chunk, meta) => {
      if (!decoderDescription) {
        decoderDescription = normalizeDescription(
          meta.decoderConfig?.description ?? null,
        );
      }
      const item: EncodedAacChunk = {
        index: chunks.length,
        chunk,
        meta,
        inputTimestampUs: chunk.timestamp,
        durationUs: chunk.duration,
        muxTimestampUs: resolveAudioChunkMuxTimestamp(
          chunks.length,
          chunk.timestamp,
          Math.round((primingFrames * 1_000_000) / AUDIO_SAMPLE_RATE),
        ),
      };
      chunks.push(item);
      onChunk?.(item);
    },
    error: (error) => {
      encoderFailure = error;
    },
  });

  try {
    encoder.configure(config);

    const totalFrames = buffer.length;
    for (let offset = 0; offset < totalFrames; offset += AAC_FRAME_SAMPLES) {
      throwIfAborted(signal);
      if (encoderFailure) throw encoderFailure;

      const frameCount = Math.min(AAC_FRAME_SAMPLES, totalFrames - offset);
      // f32-planar：每声道连续一段（与 Spike lab.mjs 逐字同构）。
      const planar = new Float32Array(frameCount * AUDIO_CHANNELS);
      for (let channel = 0; channel < AUDIO_CHANNELS; channel += 1) {
        const channelData = buffer.getChannelData(channel);
        planar.set(
          channelData.subarray(offset, offset + frameCount),
          channel * frameCount,
        );
      }
      const timestampUs = Math.round((offset * 1_000_000) / buffer.sampleRate);
      const audioData = createAudioData({
        format: 'f32-planar',
        sampleRate: buffer.sampleRate,
        numberOfFrames: frameCount,
        numberOfChannels: AUDIO_CHANNELS,
        timestamp: timestampUs,
        data: planar,
      });
      encoder.encode(audioData);
      audioData.close?.();

      if (encoder.encodeQueueSize > highWaterMark) {
        // 编码背压：逐块等待排空后再喂下一帧（循环内 await 为刻意串行）。
        await waitForEncoderDrain(encoder, highWaterMark, signal);
      }
    }

    throwIfAborted(signal);
    await encoder.flush();
    if (encoderFailure) throw encoderFailure;
  } catch (error) {
    if (signal?.aborted) {
      try {
        encoder.reset?.();
      } catch {
        // 取消路径 reset 失败忽略，close 兜底。
      }
    }
    throw toAudioMixerError(error, 'encoder', 'AAC 编码失败');
  } finally {
    try {
      encoder.close();
    } catch {
      // flush 后 close 重复调用/状态异常：忽略。
    }
  }

  const primingUs = Math.round((primingFrames * 1_000_000) / AUDIO_SAMPLE_RATE);
  const tailRemainder = buffer.length % AAC_FRAME_SAMPLES;
  const estimatedTailPaddingFrames =
    tailRemainder === 0 ? 0 : AAC_FRAME_SAMPLES - tailRemainder;

  return {
    codec: AAC_PROBE_CONFIG.codec,
    sampleRate: AUDIO_SAMPLE_RATE,
    numberOfChannels: AUDIO_CHANNELS,
    bitrate,
    chunks,
    decoderConfig: {
      codec: AAC_PROBE_CONFIG.codec,
      sampleRate: AUDIO_SAMPLE_RATE,
      numberOfChannels: AUDIO_CHANNELS,
      description: decoderDescription,
    },
    primingFrames,
    primingUs,
    estimatedTailPaddingFrames,
    estimatedTailPaddingMs:
      (estimatedTailPaddingFrames * 1000) / AUDIO_SAMPLE_RATE,
    totalInputFrames: buffer.length,
    totalInputDurationUs: Math.round(
      (buffer.length * 1_000_000) / AUDIO_SAMPLE_RATE,
    ),
  };
}
