/**
 * 渲染帧命令与编码器配置纯函数（ADR-0012 §3.3/§5.1；任务 C1-3）。
 *
 * 调度本体（globalMs/sourceMs/命中花字/音频段）在 {@link buildExportSchedule}；
 * 本模块只补渲染器需要的派生决策：关键帧节奏、clip 切换点（乒乓预绑）、
 * 实际 VideoEncoderConfig（能力门归一化 codec + settings 码率/画布 +
 * 显式 limited BT.709 colorSpace，R8）。
 */
import type { MediaId } from '@hrvs/core';

import type { ExportCapabilitiesWebCodecs } from './capabilities';
import { EXPORT_FPS } from './capabilities';
import type { ExportFrame } from './schedule';
import { frameDurationUs, frameTimestampUs } from './schedule';
import type { CanvasSize, ExportResolution } from './settings';
import { VIDEO_BITRATE_BPS } from './settings';

/** 每 60 帧一个关键帧（30fps 下 2s GOP；与 Spike 一致，任务 C1-3）。 */
export const DEFAULT_KEYFRAME_INTERVAL = 60;

export function isKeyFrame(
  frameIndex: number,
  interval: number = DEFAULT_KEYFRAME_INTERVAL,
): boolean {
  return frameIndex % interval === 0;
}

export interface FrameEncodeCommand {
  readonly frame: ExportFrame;
  readonly timestampUs: number;
  readonly durationUs: number;
  readonly keyFrame: boolean;
}

/** 调度帧 → 编码命令（PTS 由帧序号确定，ADR-0012 §5.2 音画共用口径）。 */
export function buildFrameEncodeCommands(
  frames: readonly ExportFrame[],
  fps: number = EXPORT_FPS,
  keyframeInterval: number = DEFAULT_KEYFRAME_INTERVAL,
): readonly FrameEncodeCommand[] {
  return frames.map((frame) => ({
    frame,
    timestampUs: frameTimestampUs(frame.index, fps),
    durationUs: frameDurationUs(fps),
    keyFrame: isKeyFrame(frame.index, keyframeInterval),
  }));
}

export interface ClipSwitch {
  /** 该 clip 首个帧在 frames 中的下标。 */
  readonly firstFrameIndex: number;
  readonly clipId: ExportFrame['clipId'];
  readonly mediaId: MediaId | null;
}

/**
 * 主轨 clip 切换序列（按帧序去重相邻 clipId；跨片段硬切、无转场）。
 * 渲染器据此在切换前把下一素材预绑到乒乓的另一 <video>。
 */
export function planClipSwitches(
  frames: readonly ExportFrame[],
  mediaIdByClip: ReadonlyMap<ExportFrame['clipId'], MediaId | null>,
): readonly ClipSwitch[] {
  const switches: ClipSwitch[] = [];
  let previous: ExportFrame['clipId'] | null = null;
  frames.forEach((frame, index) => {
    if (frame.clipId === previous) return;
    previous = frame.clipId;
    switches.push({
      firstFrameIndex: index,
      clipId: frame.clipId,
      mediaId: mediaIdByClip.get(frame.clipId) ?? null,
    });
  });
  return switches;
}

/**
 * 逐帧 seek 的**帧中点源时间（秒）**（R1 帧精确，实测 90/90 的关键）：
 * `sourceStartMs/1000 + (localFrame + 0.5)/fps`。
 *
 * 两个坑（烧帧号+条码 fixture 自动化实测）：
 * 1. 不直接用 `frame.sourceMs/1000`：sourceMs 由整数毫秒 globalMs 推出
 *    （round(i×1000/fps)），30fps 下 i=1 得 33ms，比帧 PTS 33.333ms 早
 *    0.33ms，边界 seek 可能落回前一帧；
 * 2. 即使按精确帧起点 `localFrame/fps` seek，在 Chromium + 长 GOP/MP4
 *    时间基取整下，恰好落在帧区间左端点会周期性选到前一帧（实测每 3 帧
 *    重复 1 帧、跳过 1 帧，90 帧仅 59/90）。取**帧区间中点**
 *    `(localFrame+0.5)/fps` 后目标唯一落在第 localFrame 帧区间内部，
 *    同 fixture 顺序 seek 90/90、无重复/跳帧（见 scripts/export-verify）。
 */
export function frameSeekSeconds(input: {
  readonly frameIndex: number;
  readonly clipFirstFrameIndex: number;
  readonly sourceStartMs: number;
  readonly fps: number;
}): number {
  const localFrame = Math.max(0, input.frameIndex - input.clipFirstFrameIndex);
  return input.sourceStartMs / 1000 + (localFrame + 0.5) / input.fps;
}

/** 480 档随 720 探测结论（参数轻于已探测档，C0 settings 同口径）。 */
export function probeLevelForResolution(
  resolution: ExportResolution,
): '720' | '1080' {
  return resolution === '1080' ? '1080' : '720';
}

export interface ResolvedVideoEncoderConfig {
  readonly codec: string;
  readonly width: number;
  readonly height: number;
  readonly bitrate: number;
  readonly framerate: number;
  readonly avc: { readonly format: 'avc' };
  /**
   * R8：显式 limited range BT.709，ffprobe 必须 pix_fmt=yuv420p（非 yuvj420p）。
   * `range:'limited'` 为 C1 评审锁定的语义化字段（单测断言）；同时给 WebCodecs
   * 真实 IDL 键 `fullRange:false`（VideoColorSpaceInit 只认 boolean fullRange，
   * 不认 range 字符串——缺省会按 canvas 全范围输入产出 yuvj420p/full-range）。
   */
  readonly colorSpace: {
    readonly primaries: 'bt709';
    readonly transfer: 'bt709';
    readonly matrix: 'bt709';
    readonly range: 'limited';
    readonly fullRange: false;
  };
}

/**
 * 构造实际导出的 VideoEncoderConfig：
 * - codec 取能力门**逐档归一化通过**的候选（1080 档未过而请求 1080 → 抛错，
 *   调用方/C3 应先用 isResolutionSupported 置灰，不静默降档）；
 * - width/height 用本次画幅画布（16:9/1:1 与探测用的 9:16 不同，但同短边
 *   宏块规格；R9 真机实测关闭）；
 * - bitrate 取 settings 档位表（480 2.5M/720 4M/1080 8M），不用探测回传值；
 * - 显式 colorSpace limited BT.709（R8/G1 M2）。
 */
export function resolveVideoEncoderConfig(
  capabilities: ExportCapabilitiesWebCodecs,
  canvas: CanvasSize,
  resolution: ExportResolution,
  fps: number = EXPORT_FPS,
): ResolvedVideoEncoderConfig {
  const probeLevel = probeLevelForResolution(resolution);
  const accepted = capabilities.configs[probeLevel];
  if (!accepted) {
    throw new Error(
      `当前环境未通过 ${probeLevel}p WebCodecs AVC 探测，无法编码 ${resolution} 档；请降档或走兼容模式。`,
    );
  }
  return {
    codec: accepted.codec,
    width: canvas.width,
    height: canvas.height,
    bitrate: VIDEO_BITRATE_BPS[resolution],
    framerate: fps,
    avc: { format: 'avc' },
    colorSpace: {
      primaries: 'bt709',
      transfer: 'bt709',
      matrix: 'bt709',
      range: 'limited',
      fullRange: false,
    },
  };
}
