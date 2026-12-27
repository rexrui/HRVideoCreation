/**
 * 导出帧调度纯函数（PRD §B1.8/§C.4；ADR-0012 §5.1；甲SA G1 C0）。
 *
 * 纯几何时间映射，不依赖播放器/时钟/DOM——导出器**不复用 PlaybackController**
 * （实时单 video 生命周期与离线确定性调度是两条生命周期）：
 * - 视频主轨零空隙连播：全局时间 = 前序片段裁剪时长之和（与 clipAtTime/
 *   clipGlobalRange 同口径，左闭右开 [start,end)，边界归右侧片段）；
 * - 帧时间戳规则（30fps）：第 i 帧 globalMs = round(i×1000/fps)，
 *   对应 VideoFrame timestampUs = round(i×1e6/fps)（30fps 恰为 33333µs）、
 *   durationUs = round(1e6/fps)；总帧数 = round(totalMs×fps/1000)，
 *   末帧 globalMs < totalMs，产物时长以帧数为准（ADR-0012 §8.1 口径 a）；
 * - 花字：命中 captionBlocks 区间 [start,end)（含 start 不含 end），
 *   数组序即 z 序，空/空白文本块不产 overlay；
 * - 音频区间描述供 C2 OfflineAudioContext 使用：片段原音、分离音频块、
 *   配乐块（含 buildPlaybackPlan 单曲周期与循环次数/余数）。
 */
import { buildPlaybackPlan, PREVIEW_BEATS } from '@hrvs/audio';
import type { FxId, MusicId } from '@hrvs/constants';
import type { Clip, MediaId, Project, RatioId } from '@hrvs/core';
import { clipDurationMs } from '@hrvs/core';

import { EXPORT_FPS } from './settings';

export interface ScheduledCaption {
  readonly text: string;
  readonly styleId: FxId | null;
  /** 块中心归一化坐标 0..1（与预览共用，PRD §B3.2）。 */
  readonly posX: number;
  readonly posY: number;
  /** z 序 = captionBlocks 数组下标（PRD §B3.1：数组序为 z 序）。 */
  readonly z: number;
}

export interface ExportFrame {
  /** 0 起帧序。 */
  readonly index: number;
  /** 全局时间轴毫秒（整数；round(i×1000/fps)）。 */
  readonly globalMs: number;
  readonly clipId: Clip['id'];
  /** 源素材毫秒 = clip.trim.sourceStartMs + (globalMs − 片段偏移)。 */
  readonly sourceMs: number;
  /** 命中的非空字幕块（数组序=z 序）。 */
  readonly captions: readonly ScheduledCaption[];
}

interface AudioSegmentBase {
  /** 时间轴起点/时长（整数毫秒）。 */
  readonly startMs: number;
  readonly durationMs: number;
}

/** 片段原音区间（ai-placeholder 无 mediaId，不出段）。 */
export interface ClipOriginalAudioSegment extends AudioSegmentBase {
  readonly kind: 'clip-original';
  readonly clipId: Clip['id'];
  readonly mediaId: MediaId;
  readonly sourceStartMs: number;
  readonly sourceEndMs: number;
  /** 0..100；C2 增益 = clipMuted ? 0 : volume/100。 */
  readonly volume: number;
  readonly muted: boolean;
}

/** 分离音频块区间（linked/unlinked 同构；B6）。 */
export interface DetachedAudioSegment extends AudioSegmentBase {
  readonly kind: 'detached-audio';
  readonly blockId: string;
  readonly mediaId: MediaId;
  readonly sourceStartMs: number;
  readonly sourceEndMs: number;
  readonly volume: number;
  readonly muted: boolean;
}

/**
 * 配乐块区间（C2 把 buildPlaybackPlan(musicId) 的 16 拍计划按周期循环铺开）。
 * 单曲周期 = PREVIEW_BEATS(16) × beatSeconds（浮点秒，OfflineAudioContext 原生口径）。
 */
export interface MusicAudioSegment extends AudioSegmentBase {
  readonly kind: 'music';
  readonly blockId: string;
  readonly musicId: MusicId;
  readonly volume: number;
  readonly waveform: 'sine' | 'triangle';
  readonly bpm: number;
  /** 单曲周期秒（浮点精确值，16 拍；C2 调度用）。 */
  readonly cycleSeconds: number;
  /** 周期毫秒取整（展示/断言用）。 */
  readonly cycleMs: number;
  /** 需要铺的计划遍数 = max(1, ceil(duration/cycle))（末遍余数截断）。 */
  readonly cycleCount: number;
  /** 完整周期数（floor(duration/cycle)）。 */
  readonly fullCycles: number;
  /** 除去完整周期后的余数毫秒（取整）。 */
  readonly remainderMs: number;
}

export type ExportAudioSegment =
  ClipOriginalAudioSegment | DetachedAudioSegment | MusicAudioSegment;

export interface ExportSchedule {
  readonly ratio: RatioId;
  readonly fps: number;
  /** = Σ 片段裁剪时长（整数毫秒）。 */
  readonly totalMs: number;
  readonly frameCount: number;
  readonly frames: readonly ExportFrame[];
  readonly audioSegments: readonly ExportAudioSegment[];
}

/**
 * 帧时间戳（微秒）：`timestampUs = round(index × 1e6 / fps)`，
 * 帧时长 `durationUs = round(1e6 / fps)`（30fps 为 33333µs；
 * ADR-0012 §3.3/§8.1：视频流帧数=目标秒×fps±1，PTS 以此确定，不用音频时长）。
 */
export function frameTimestampUs(
  index: number,
  fps: number = EXPORT_FPS,
): number {
  return Math.round((index * 1_000_000) / fps);
}

export function frameDurationUs(fps: number = EXPORT_FPS): number {
  return Math.round(1_000_000 / fps);
}

interface ClipSpan {
  readonly clip: Clip;
  readonly offsetMs: number;
  readonly durationMs: number;
}

function buildSpans(doc: Project): {
  readonly spans: readonly ClipSpan[];
  readonly totalMs: number;
} {
  const spans: ClipSpan[] = [];
  let offset = 0;
  for (const clip of doc.clips) {
    const duration = clipDurationMs(clip);
    spans.push({ clip, offsetMs: offset, durationMs: duration });
    offset += duration;
  }
  return { spans, totalMs: offset };
}

/** 左闭右开归属：边界相等归右侧片段（与 core clipAtTime 同口径）。 */
function findSpan(
  spans: readonly ClipSpan[],
  globalMs: number,
): ClipSpan | null {
  for (const span of spans) {
    if (
      globalMs >= span.offsetMs &&
      globalMs < span.offsetMs + span.durationMs
    ) {
      return span;
    }
  }
  return null;
}

function captionsAt(
  doc: Project,
  globalMs: number,
): readonly ScheduledCaption[] {
  const active: ScheduledCaption[] = [];
  doc.captionBlocks.forEach((block, z) => {
    if (
      globalMs >= block.startMs &&
      globalMs < block.startMs + block.durationMs &&
      block.text.trim() !== ''
    ) {
      active.push({
        text: block.text,
        styleId: block.styleId,
        posX: block.posX,
        posY: block.posY,
        z,
      });
    }
  });
  return active;
}

function musicSegment(
  block: Project['musicBlocks'][number],
): MusicAudioSegment {
  const plan = buildPlaybackPlan(block.musicId);
  const cycleSeconds = PREVIEW_BEATS * plan.beatSeconds;
  const durationSeconds = block.durationMs / 1000;
  const fullCycles = Math.floor(durationSeconds / cycleSeconds);
  const cycleCount = Math.max(1, Math.ceil(durationSeconds / cycleSeconds));
  const remainderMs = Math.round(
    (durationSeconds - fullCycles * cycleSeconds) * 1000,
  );
  return {
    kind: 'music',
    blockId: block.id,
    musicId: block.musicId,
    startMs: block.startMs,
    durationMs: block.durationMs,
    volume: block.volume,
    waveform: plan.waveform,
    bpm: plan.bpm,
    cycleSeconds,
    cycleMs: Math.round(cycleSeconds * 1000),
    cycleCount,
    fullCycles,
    remainderMs,
  };
}

function buildAudioSegments(
  doc: Project,
  spans: readonly ClipSpan[],
): readonly ExportAudioSegment[] {
  const segments: ExportAudioSegment[] = [];

  // 片段原音（主轨顺序；ai-placeholder 无 mediaId 跳过）。
  for (const span of spans) {
    const { clip } = span;
    if (clip.mediaId === null) continue;
    segments.push({
      kind: 'clip-original',
      clipId: clip.id,
      mediaId: clip.mediaId,
      startMs: span.offsetMs,
      durationMs: span.durationMs,
      sourceStartMs: clip.trim.sourceStartMs,
      sourceEndMs: clip.trim.sourceEndMs,
      volume: clip.clipVolume,
      muted: clip.clipMuted,
    });
  }

  // 分离音频块（数组顺序）。
  for (const block of doc.audioBlocks) {
    segments.push({
      kind: 'detached-audio',
      blockId: block.id,
      mediaId: block.mediaId,
      startMs: block.startMs,
      durationMs: block.durationMs,
      sourceStartMs: block.sourceStartMs,
      sourceEndMs: block.sourceEndMs,
      volume: block.volume,
      muted: block.muted,
    });
  }

  // 配乐块（数组顺序，可重叠混音）。
  for (const block of doc.musicBlocks) {
    segments.push(musicSegment(block));
  }

  return segments;
}

/**
 * 构造全片帧调度（见模块头）。空工程 → frameCount 0、frames []；
 * audioSegments 仍按块轨描述（正常空工程无块；预检 P1 负责拦截导出）。
 *
 * @param ratio 输出比例（仅随结果回传供 C1 取画布；帧时间几何与画幅无关）。
 * @param fps   帧率，默认 30（ADR-0012/PRD 冻结；C0 不做其他帧率）。
 */
export function buildExportSchedule(
  doc: Project,
  ratio: RatioId,
  fps: number = EXPORT_FPS,
): ExportSchedule {
  if (!(Number.isFinite(fps) && fps > 0)) {
    throw new Error(`buildExportSchedule: fps 必须为正数（收到 ${fps}）`);
  }
  const { spans, totalMs } = buildSpans(doc);
  const frameCount =
    totalMs === 0 ? 0 : Math.max(0, Math.round((totalMs * fps) / 1000));

  const frames: ExportFrame[] = [];
  for (let index = 0; index < frameCount; index += 1) {
    const globalMs = Math.round((index * 1000) / fps);
    const span = findSpan(spans, globalMs);
    if (!span) {
      // 取整边界防御（不应发生：frameCount 由 totalMs 推出）：映射末片段末点。
      const last = spans[spans.length - 1];
      if (!last) break;
      frames.push({
        index,
        globalMs,
        clipId: last.clip.id,
        sourceMs: last.clip.trim.sourceEndMs,
        captions: captionsAt(doc, globalMs),
      });
      continue;
    }
    frames.push({
      index,
      globalMs,
      clipId: span.clip.id,
      sourceMs: span.clip.trim.sourceStartMs + (globalMs - span.offsetMs),
      captions: captionsAt(doc, globalMs),
    });
  }

  return {
    ratio,
    fps,
    totalMs,
    frameCount,
    frames,
    audioSegments: buildAudioSegments(doc, spans),
  };
}
