/**
 * 真实解码探针（浏览器内执行）——与 QA1-02 fixtures/tools/probe-decode.mjs 同语义：
 * 不信 canPlayType（红线 §3.2），以 loadedmetadata + seek 中段 + play 后 currentTime
 * 真前进（frame-advances）作为"可解码"判据；error 时回传 MediaError.code/name。
 * 供 TSR-9 矩阵与 QA2-02 真实播放断言（V 通道）复用。
 */
import type { Page } from '@playwright/test';

export interface DecodeProbeResult {
  metadata: boolean;
  seeked?: boolean;
  duration: number | null;
  width: number | null;
  height: number | null;
  paused?: boolean;
  currentTime?: number;
  decode?:
    'frame-advances' | 'no-frame' | 'seek-timeout' | `play-rejected:${string}`;
  errorCode?: number | null;
  errorName?: string | null;
  timeout?: boolean;
}

interface ProbeOptions {
  /** play 后观察时长，与 QA1-02 一致默认 500ms。 */
  playMs?: number;
  /** metadata/error 总等待上限。 */
  deadlineMs?: number;
}

export async function probeVideoDecode(
  page: Page,
  url: string,
  opts: ProbeOptions = {},
): Promise<DecodeProbeResult> {
  const playMs = opts.playMs ?? 500;
  const deadlineMs = opts.deadlineMs ?? 10_000;
  return page.evaluate(
    async ({ url, playMs, deadlineMs }) =>
      new Promise<DecodeProbeResult>((resolve) => {
        const v = document.createElement('video');
        v.preload = 'metadata';
        v.muted = true;
        let done = false;
        const finish = (o: DecodeProbeResult): void => {
          if (!done) {
            done = true;
            resolve(o);
          }
        };
        v.addEventListener('loadedmetadata', () => {
          try {
            v.currentTime =
              Number.isFinite(v.duration) && v.duration > 0.5
                ? v.duration / 2
                : 0.5;
          } catch {
            /* noop */
          }
          setTimeout(
            () =>
              finish({
                metadata: true,
                seeked: false,
                duration: v.duration,
                width: v.videoWidth,
                height: v.videoHeight,
                decode: 'seek-timeout',
              }),
            deadlineMs,
          );
        });
        v.addEventListener('seeked', async () => {
          const t0 = v.currentTime;
          try {
            await v.play();
            await new Promise((r) => setTimeout(r, playMs));
            finish({
              metadata: true,
              seeked: true,
              duration: v.duration,
              width: v.videoWidth,
              height: v.videoHeight,
              paused: v.paused,
              currentTime: v.currentTime,
              decode: v.currentTime > t0 + 0.05 ? 'frame-advances' : 'no-frame',
            });
            v.pause();
          } catch (e) {
            finish({
              metadata: true,
              seeked: true,
              duration: v.duration,
              width: v.videoWidth,
              height: v.videoHeight,
              decode: `play-rejected:${(e as Error).name}`,
            });
          }
        });
        v.addEventListener('error', () =>
          finish({
            metadata: false,
            duration: null,
            width: null,
            height: null,
            errorCode: v.error ? v.error.code : null,
            errorName: v.error ? v.error.message : 'event-only',
          }),
        );
        setTimeout(
          () =>
            finish({
              metadata: false,
              duration: null,
              width: null,
              height: null,
              timeout: true,
            }),
          deadlineMs,
        );
        v.src = url;
      }),
    { url, playMs, deadlineMs },
  );
}

/** 断言：真实出画（metadata + 尺寸 + 帧前进）。 */
export function expectDecodable(
  r: DecodeProbeResult,
  expected?: { duration?: number; width?: number; height?: number },
): void {
  if (!r.metadata || r.decode !== 'frame-advances') {
    throw new Error(`期望可解码，实际=${JSON.stringify(r)}`);
  }
  if (expected?.duration !== undefined && r.duration !== expected.duration) {
    throw new Error(`duration 期望 ${expected.duration}，实际 ${r.duration}`);
  }
  if (expected?.width !== undefined && r.width !== expected.width) {
    throw new Error(`width 期望 ${expected.width}，实际 ${r.width}`);
  }
  if (expected?.height !== undefined && r.height !== expected.height) {
    throw new Error(`height 期望 ${expected.height}，实际 ${r.height}`);
  }
}

/** 断言：媒体不可用（无 metadata + MediaError code 4 SRC_NOT_SUPPORTED 为常见值）。 */
export function expectUnsupported(r: DecodeProbeResult, code = 4): void {
  if (r.metadata || r.errorCode !== code) {
    throw new Error(`期望 errorCode=${code} 不可播，实际=${JSON.stringify(r)}`);
  }
}
