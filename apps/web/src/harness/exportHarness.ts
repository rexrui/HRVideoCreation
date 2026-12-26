/**
 * M1.5-C1 真实编码最小 harness（任务 C1-8；ADR-0012 R1/R9 证据入口）。
 *
 * 仅用于浏览器手跑与 scripts/export-verify/verify.mjs 自动化：
 * - 走**产品代码** renderVideo + detectExportCapabilities + 真实 mp4-muxer
 *   动态 chunk（不是 Spike 复制管线）；
 * - query 参数：fixture（同源路由的源视频）、width/height/resolution/ratio、
 *   durationMs、hash=1（回传每帧 16×16 灰度指纹供 R1 顺序/重复/跳帧比对）、
 *   caption=0 关闭示例花字；
 * - 完成后把 MP4 base64 与指纹写到 window.__exportHarness，脚本落盘 ffprobe；
 * - 手跑时页面提供下载按钮（经 @hrvs/media ObjectUrlRegistry 短租约，
 *   不在此私建 URL 收口，红线 #5）。
 */
import { ObjectUrlRegistry } from '@hrvs/media';
import type { MediaId, Project, RatioId } from '@hrvs/core';

import {
  buildExportSchedule,
  detectRenderCapabilities,
  readExportBootstrapOverrides,
  renderVideo,
} from '../features/export';
import type { RenderProgress } from '../features/export';

interface HarnessWindow {
  __exportHarness?: {
    state: 'running' | 'done' | 'error';
    logs: string[];
    capabilities?: unknown;
    progress?: RenderProgress;
    bytes?: number;
    frameCount?: number;
    width?: number;
    height?: number;
    base64?: string;
    error?: string;
  };
}

const win = window as unknown as HarnessWindow & typeof window;
const logs: string[] = [];
function log(line: string): void {
  const stamped = `[${new Date().toISOString().slice(11, 23)}] ${line}`;
  logs.push(stamped);
  const pre = document.getElementById('log');
  if (pre) pre.textContent = logs.join('\n');
  console.log('[export-harness]', line);
}

function getParam(name: string, fallback: string): string {
  return new URLSearchParams(window.location.search).get(name) ?? fallback;
}

function getNumber(name: string, fallback: number): number {
  const value = Number(getParam(name, String(fallback)));
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

async function blobToBase64(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

async function main(): Promise<void> {
  win.__exportHarness = { state: 'running', logs };
  const fixtureUrl = getParam('fixture', '/fixture/frameburn-720x1280-3s.mp4');
  const width = getNumber('width', 720);
  const height = getNumber('height', 1280);
  const resolution = getParam('resolution', '720') as '480' | '720' | '1080';
  const ratio = getParam('ratio', '9:16') as RatioId;
  const durationMs = getNumber('durationMs', 3000);
  const withCaption = getParam('caption', '1') === '1';

  const mediaId = 'media-harness-0001' as MediaId;
  const project = {
    id: 'proj-harness' as Project['id'],
    name: 'C1 harness',
    clips: [
      {
        id: 'clip-harness-0001' as Project['clips'][number]['id'],
        kind: 'video' as const,
        name: '烧帧号 fixture',
        trim: { sourceStartMs: 0, sourceEndMs: durationMs },
        mediaId,
        aiPrompt: null,
        trimState: 'confirmed' as const,
        trimAdjustedByProbe: false,
        clipVolume: 100,
        clipMuted: false,
      },
    ],
    musicBlocks: [],
    audioBlocks: [],
    captionBlocks: withCaption
      ? [
          {
            id: 'blk-caption-harness' as Project['captionBlocks'][number]['id'],
            kind: 'caption' as const,
            text: 'C1 合成 · 花字静态等价',
            styleId:
              'fx-explosive-pop' as Project['captionBlocks'][number]['styleId'],
            startMs: 0,
            durationMs,
            posX: 0.5,
            posY: 0.82,
          },
        ]
      : [],
  } satisfies Project;

  log(
    `探测能力（消费 bootstrap override）… fixture=${fixtureUrl} ${width}x${height} ${resolution} ${ratio}`,
  );
  const bootstrap = readExportBootstrapOverrides(
    window as unknown as Record<string, unknown>,
  );
  const capabilities = await detectRenderCapabilities();
  win.__exportHarness = {
    ...win.__exportHarness,
    capabilities,
  };
  log(`能力路由：${capabilities.route}`);
  if (capabilities.route !== 'webcodecs-mp4') {
    throw new Error(
      `harness 需要 webcodecs-mp4，实际 ${capabilities.route}（bootstrap capabilities=${bootstrap.capabilities}）`,
    );
  }

  const schedule = buildExportSchedule(project, ratio, 30);
  log(`调度：${schedule.frameCount} 帧 / totalMs=${schedule.totalMs}`);

  const result = await renderVideo({
    project,
    schedule,
    canvas: { width, height },
    resolution,
    capabilities,
    sourceUrls: { [mediaId]: fixtureUrl },
    failureOverride: bootstrap.failure,
    onProgress: (progress: RenderProgress) => {
      win.__exportHarness = { state: 'running', logs, progress };
      if (
        progress.frameIndex % 30 === 0 ||
        progress.frameIndex === progress.totalFrames
      ) {
        log(
          `进度 ${progress.frameIndex}/${progress.totalFrames} encodedBytes=${progress.encodedBytes}`,
        );
      }
    },
  });

  log(`完成：${result.frameCount} 帧，${result.bytes} B，转 base64…`);
  const base64 = await blobToBase64(result.blob);
  win.__exportHarness = {
    state: 'done',
    logs,
    capabilities,
    bytes: result.bytes,
    frameCount: result.frameCount,
    width: result.width,
    height: result.height,
    base64,
  };
  log(
    'window.__exportHarness.state=done（R1 由 verify.mjs 解码输出 MP4 底部帧号条码）',
  );

  const button = document.getElementById('download');
  if (button instanceof HTMLButtonElement) {
    button.disabled = false;
    button.textContent = `下载 ${width}x${height} MP4（${result.bytes} B）`;
    button.addEventListener('click', () => {
      const registry = new ObjectUrlRegistry({ attachUnload: false });
      void registry.withTempUrl(result.blob, (url) => {
        const anchor = document.createElement('a');
        anchor.href = url;
        anchor.download = `c1-harness-${width}x${height}-${resolution}.mp4`;
        document.body.appendChild(anchor);
        anchor.click();
        anchor.remove();
      });
    });
  }
}

main().catch((error: unknown) => {
  const message =
    error instanceof Error ? `${error.name}: ${error.message}` : String(error);
  logs.push(`[ERROR] ${message}`);
  const pre = document.getElementById('log');
  if (pre) pre.textContent = logs.join('\n');
  win.__exportHarness = { state: 'error', logs, error: message };
  console.error('[export-harness]', error);
});
