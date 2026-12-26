/**
 * 兼容模式实时录制导出（M1.5-C3；ADR-0012 §3.1/§4 降级路线）。
 *
 * 仅在能力门落到 mediarecorder（或 S5 用户在 WebCodecs 中途失败后**显式**
 * 选择「使用兼容模式重试」，绝不自动降级）时使用：
 * - 画面：独立离屏 canvas 按主轨片段顺序实时播放 `<video>`（contain +
 *   复用 C1 paintExportFrame 绘制花字），canvas.captureStream(30) 取视频轨；
 * - 声音：**全形态**——复用 C2 renderAudioMix 离线渲出成片长立体声 buffer
 *   （片段原音/分离块/配乐循环/静音床，与 WebCodecs 路线同一混音口径），
 *   实时 AudioContext 经 BufferSource → MediaStreamAudioDestinationNode
 *   取音频轨；因此兼容模式音频范围=完整混音，不只是原音轨；
 * - 封装：MediaRecorder 按能力门 mime（video/mp4 或 VP9/VP8 WebM）实时产出；
 * - 取消：AbortSignal 停 rAF/视频/音源/录制器与全部轨道，关闭 AudioContext。
 *
 * 取舍：实时路线耗时约等于片长（UI 已诚实告知）；不做帧精确 seek（离线路线
 * 才是 DoD 主路径），本模块保证降级环境可产出音画完整、可播放的文件。
 */
import type { Project } from '@hrvs/core';
import type { ObjectUrlRegistry } from '@hrvs/media';

import { renderAudioMix } from './audioMixer';
import { ExportError } from './exportError';
import { createResilientExportAudioContext } from './exportAudioContext';
import { paintExportFrame } from './framePainter';
import type { ExportSchedule } from './schedule';
import type { CanvasSize } from './settings';
import { EXPORT_FPS } from './settings';

export type CompatRecorderMime =
  'video/mp4' | 'video/webm;codecs=vp9,opus' | 'video/webm;codecs=vp8,opus';

export interface CompatExportOptions {
  readonly snapshot: Project;
  readonly schedule: ExportSchedule;
  readonly canvas: CanvasSize;
  readonly mime: CompatRecorderMime;
  readonly registry: ObjectUrlRegistry;
  readonly signal: AbortSignal;
  readonly onPhase?: (phase: 'rendering-video' | 'muxing') => void;
  readonly onProgress?: (renderedMs: number, totalMs: number) => void;
}

export interface CompatExportResult {
  readonly blob: Blob;
  readonly mimeType: string;
  readonly bytes: number;
}

function waitForVideoEvent(
  video: HTMLVideoElement,
  event: 'loadedmetadata' | 'seeked',
  signal: AbortSignal,
): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(new ExportError('cancelled', '导出已取消。'));
      return;
    }
    const cleanup = (): void => {
      video.removeEventListener(event, onEvent);
      signal.removeEventListener('abort', onAbort);
    };
    const onEvent = (): void => {
      cleanup();
      resolve();
    };
    const onAbort = (): void => {
      cleanup();
      reject(new ExportError('cancelled', '导出已取消。'));
    };
    video.addEventListener(event, onEvent, { once: true });
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

/**
 * 实时录制主流程。任何失败都收敛为 ExportError；取消抛 kind='cancelled'。
 */
export async function runMediaRecorderExport(
  options: CompatExportOptions,
): Promise<CompatExportResult> {
  const { snapshot, schedule, canvas, mime, registry, signal } = options;
  if (typeof MediaRecorder === 'undefined') {
    throw new ExportError(
      'unsupported-codec',
      '当前浏览器不支持 MediaRecorder 兼容录制。',
    );
  }

  // ── 音频：C2 离线混音（串行 decode + 压缩器；含静音 AAC/Opus 床的同源 PCM）──
  const mix = await renderAudioMix({
    segments: schedule.audioSegments,
    totalSeconds: schedule.totalMs / 1000,
    resolveMediaUrl: (mediaId) => {
      const url = registry.getUrl(mediaId);
      if (!url) {
        throw new ExportError(
          'decode',
          `兼容模式素材 URL 未就绪（mediaId=${mediaId}）。`,
        );
      }
      return url;
    },
    signal,
    createContext: createResilientExportAudioContext,
  });

  const audioContext = new AudioContext();
  const audioDestination = audioContext.createMediaStreamDestination();
  const audioSource = audioContext.createBufferSource();
  audioSource.buffer = mix.buffer as AudioBuffer;
  audioSource.connect(audioDestination);

  // ── 画面：离屏 canvas + 单 video 顺序播放 ─────────────────────────────────
  const canvasElement = document.createElement('canvas');
  canvasElement.width = canvas.width;
  canvasElement.height = canvas.height;
  const ctx = canvasElement.getContext('2d', { alpha: false });
  if (!ctx) {
    mix.dispose();
    void audioContext.close();
    throw new ExportError('unknown', '无法获取兼容录制 Canvas 2D 上下文。');
  }
  const video = document.createElement('video');
  video.muted = true; // 声音统一走 C2 混音轨，避免双路
  video.playsInline = true;
  video.preload = 'auto';

  const canvasStream = canvasElement.captureStream(EXPORT_FPS);
  const combinedStream = new MediaStream([
    ...canvasStream.getVideoTracks(),
    ...audioDestination.stream.getAudioTracks(),
  ]);

  const chunks: BlobPart[] = [];
  let recorder: MediaRecorder | null = null;
  try {
    recorder = new MediaRecorder(combinedStream, {
      mimeType: mime,
      videoBitsPerSecond: 4_000_000,
      audioBitsPerSecond: 128_000,
    });
  } catch (error) {
    mix.dispose();
    void audioContext.close();
    throw new ExportError(
      'unsupported-codec',
      `MediaRecorder 不接受 ${mime}：${error instanceof Error ? error.message : String(error)}`,
      { cause: error },
    );
  }

  const stopped = new Promise<void>((resolve, reject) => {
    if (!recorder) {
      reject(new ExportError('unknown', 'MediaRecorder 未初始化。'));
      return;
    }
    recorder.ondataavailable = (event: BlobEvent) => {
      if (event.data && event.data.size > 0) chunks.push(event.data);
    };
    recorder.onstop = () => resolve();
    recorder.onerror = (event: Event) => {
      const detail = (event as ErrorEvent).error ?? event;
      reject(
        new ExportError(
          'encoder',
          `兼容录制失败：${detail instanceof Error ? detail.message : String(detail)}`,
          { cause: detail },
        ),
      );
    };
  });

  let rafId = 0;
  let aborted = false;
  // 当前片段 rAF 循环 Promise 的 resolve：abort 取消 rAF 后必须由这里兜底
  // resolve，否则 await 永不返回（rAF 是该 Promise 的唯一正常 resolver）。
  let resolveCurrentSegment: (() => void) | null = null;
  const onAbort = (): void => {
    aborted = true;
    if (rafId) cancelAnimationFrame(rafId);
    resolveCurrentSegment?.();
    resolveCurrentSegment = null;
    try {
      audioSource.stop();
    } catch {
      // 未 start/已 stop：幂等
    }
    for (const track of combinedStream.getTracks()) track.stop();
    if (recorder && recorder.state !== 'inactive') {
      try {
        recorder.stop();
      } catch {
        // stop 竞态：忽略
      }
    }
    video.pause();
    video.removeAttribute('src');
    try {
      video.load();
    } catch {
      // 释放路径忽略
    }
  };
  signal.addEventListener('abort', onAbort, { once: true });

  try {
    if (signal.aborted) throw new ExportError('cancelled', '导出已取消。');
    await audioContext.resume();
    recorder.start(250);
    audioSource.start();
    options.onPhase?.('rendering-video');

    // 主轨片段顺序（schedule 零空隙口径与 buildSpans 同源：Σ 裁剪时长）。
    let offsetMs = 0;
    for (const clip of snapshot.clips) {
      if (aborted || signal.aborted) {
        throw new ExportError('cancelled', '导出已取消。');
      }
      const durationMs = Math.max(
        0,
        clip.trim.sourceEndMs - clip.trim.sourceStartMs,
      );
      const url = clip.mediaId ? registry.getUrl(clip.mediaId) : undefined;
      if (!url) {
        throw new ExportError(
          'decode',
          `片段「${clip.name}」的素材 URL 未就绪。`,
          {
            clipId: clip.id,
            clipName: clip.name,
            ...(clip.mediaId ? { mediaId: clip.mediaId } : {}),
          },
        );
      }
      video.src = url;
      await waitForVideoEvent(video, 'loadedmetadata', signal);
      video.currentTime = clip.trim.sourceStartMs / 1000;
      await waitForVideoEvent(video, 'seeked', signal);
      if (signal.aborted) throw new ExportError('cancelled', '导出已取消。');
      await video.play();

      const segmentStart = performance.now();
      await new Promise<void>((resolveSegment) => {
        resolveCurrentSegment = resolveSegment;
        const tick = (): void => {
          if (aborted || signal.aborted) {
            resolveSegment();
            return;
          }
          const localMs = performance.now() - segmentStart;
          const globalMs = Math.min(
            schedule.totalMs,
            Math.round(offsetMs + localMs),
          );
          const frameIndex = Math.min(
            schedule.frames.length - 1,
            Math.max(0, Math.floor((globalMs * EXPORT_FPS) / 1000)),
          );
          const frame = schedule.frames[frameIndex];
          if (frame) {
            paintExportFrame({
              ctx,
              width: canvas.width,
              height: canvas.height,
              video: video as unknown as Parameters<
                typeof paintExportFrame
              >[0]['video'],
              frame,
            });
          }
          options.onProgress?.(globalMs, schedule.totalMs);
          if (localMs >= durationMs) {
            resolveSegment();
            return;
          }
          rafId = requestAnimationFrame(tick);
        };
        rafId = requestAnimationFrame(tick);
      });
      resolveCurrentSegment = null;
      video.pause();
      offsetMs += durationMs;
    }

    options.onPhase?.('muxing');
    if (signal.aborted) throw new ExportError('cancelled', '导出已取消。');
    if (recorder.state !== 'inactive') recorder.stop();
    await stopped;
  } catch (error) {
    if (
      signal.aborted ||
      (error instanceof ExportError && error.kind === 'cancelled')
    ) {
      throw error instanceof ExportError
        ? error
        : new ExportError('cancelled', '导出已取消。', { cause: error });
    }
    throw error instanceof ExportError
      ? error
      : new ExportError('unknown', String(error), { cause: error });
  } finally {
    signal.removeEventListener('abort', onAbort);
    if (rafId) cancelAnimationFrame(rafId);
    for (const track of combinedStream.getTracks()) track.stop();
    try {
      audioSource.disconnect();
    } catch {
      // 已断开：忽略
    }
    mix.dispose();
    void audioContext.close().catch(() => undefined);
  }

  if (signal.aborted) throw new ExportError('cancelled', '导出已取消。');
  const blob = new Blob(chunks, { type: mime.split(';')[0] ?? mime });
  return { blob, mimeType: blob.type || mime, bytes: blob.size };
}
