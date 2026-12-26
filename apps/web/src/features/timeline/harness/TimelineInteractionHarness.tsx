/**
 * TimelineInteractionHarness —— DEV2-02 R-P1-008 真实浏览器交互验证宿（仅 E2E）。
 *
 * 边界说明：DEV2-02 只交付 features/timeline 组件，生产挂载归 DEV5-04 组合根。
 * 为让 R-P1-008（多片段/键盘/100 片段真实拖拽，ADR-0005/任务书）在本 PR 即有
 * 可复现的 Chromium 举证，本目录提供独立 harness 页（timeline-harness.html），
 * 由 e2e/timeline-dnd-interact.spec.ts 经 in-spec Vite dev server 打开；
 * 不经过 App.tsx/bootstrap，不改变生产入口（与 DEV5-01 dnd-probe 验证页同性质，
 * 区别仅在于本 harness 完全位于写边界内、不占生产路由）。
 *
 * 本文件是**测试夹具**：真实 EditorKernel + 真实 TimelineKernel 命令链；
 * 模拟播放 tick 只写 kernel 会话镜像（与 DEV3-01 kernelSink 同方向），
 * 不构造第二份 PlaybackState。
 */
import { useEffect, useMemo, useRef } from 'react';
import type { JSX } from 'react';

import { createEditorKernel } from '@hrvs/core';
import type { Clip, ClipId, Project } from '@hrvs/core';

import { TimelineKernel } from '../TimelineKernel';

const DEFAULT_CLIP_COUNT = 3;
const MAX_CLIP_COUNT = 100;
const CLIP_DURATION_MS = 4000;
const TICK_STEP_MS = 200;
const TICK_INTERVAL_MS = 120;

function parseClipCount(): number {
  const raw = new URLSearchParams(window.location.search).get('clips');
  const parsed = raw === null ? Number.NaN : Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed)) {
    return DEFAULT_CLIP_COUNT;
  }
  return Math.min(MAX_CLIP_COUNT, Math.max(1, parsed));
}

/** 定形合法 clip_<uuid>（测试夹具不用随机，E2E 断言可重复）。 */
function harnessClipId(index: number): ClipId {
  return `clip_00000000-0000-4000-8000-${String(index + 1).padStart(12, '0')}` as ClipId;
}

function buildProject(count: number): Project {
  const clips: Clip[] = Array.from({ length: count }, (_, index) => ({
    id: harnessClipId(index),
    kind: 'video' as const,
    name: `harness-${index + 1}.mp4`,
    trim: { sourceStartMs: 0, sourceEndMs: CLIP_DURATION_MS },
    mediaId: null,
    aiPrompt: null,
    trimState: 'confirmed' as const,
    trimAdjustedByProbe: false,
    clipVolume: 100,
    clipMuted: false,
  }));
  return {
    id: 'proj_00000000-0000-4000-8000-000000000001' as Project['id'],
    name: 'DEV2-02 拖拽验证工程',
    clips,
    musicBlocks: [],
    audioBlocks: [],
    captionBlocks: [],
  };
}

/** E2E 只读/驱动面（挂 window.__timelineHarness，禁止生产代码消费）。 */
export interface TimelineHarnessSurface {
  getClipIds(): string[];
  getClipCount(): number;
  getHistoryPastDepth(): number;
  getPlayheadMs(): number;
  getSelectedClipId(): string | null;
  /** 测试驱动：模拟播放 tick 经 kernel 会话镜像推进播放头。 */
  simulatePlayback(running: boolean): void;
  /** 测试驱动：直接写会话播放头（构造分割位置等前置态）。 */
  seekPlayhead(globalMs: number): void;
  /** 最近一次原生 drop 载荷（FR-08-6 互斥取证）。 */
  getLastDrop(): TimelineHarnessDropRecord | null;
}

export interface TimelineHarnessDropRecord {
  readonly kind: 'file' | 'material';
  readonly materialId?: string;
  readonly fileCount?: number;
  readonly firstName?: string;
}

declare global {
  interface Window {
    __timelineHarness?: TimelineHarnessSurface | undefined;
  }
}

export function TimelineInteractionHarness(): JSX.Element {
  const clipCount = useMemo(parseClipCount, []);
  const kernel = useMemo(
    () =>
      createEditorKernel({
        doc: buildProject(clipCount),
        session: { zoom: 1 },
      }),
    [clipCount],
  );
  const tickTimerRef = useRef<number | null>(null);
  const lastDropRef = useRef<TimelineHarnessDropRecord | null>(null);

  useEffect(() => {
    return () => {
      if (tickTimerRef.current !== null) {
        window.clearInterval(tickTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    const surface: TimelineHarnessSurface = {
      getClipIds: () => kernel.getDocument().clips.map((clip) => clip.id),
      getClipCount: () => kernel.getDocument().clips.length,
      getHistoryPastDepth: () => kernel.getHistoryDepth().past,
      getPlayheadMs: () => kernel.getSession().playheadMs,
      getSelectedClipId: () => kernel.getSession().selectedClipId,
      seekPlayhead: (globalMs: number) => kernel.setPlayhead(globalMs),
      getLastDrop: () => lastDropRef.current,
      simulatePlayback: (running: boolean) => {
        if (tickTimerRef.current !== null) {
          window.clearInterval(tickTimerRef.current);
          tickTimerRef.current = null;
        }
        kernel.setPlaying(running);
        if (!running) {
          return;
        }
        tickTimerRef.current = window.setInterval(() => {
          const total = kernel
            .getDocument()
            .clips.reduce(
              (sum, clip) =>
                sum + (clip.trim.sourceEndMs - clip.trim.sourceStartMs),
              0,
            );
          const next = kernel.getSession().playheadMs + TICK_STEP_MS;
          kernel.setPlayhead(total > 0 ? next % total : 0);
        }, TICK_INTERVAL_MS);
      },
    };
    window.__timelineHarness = surface;
    return () => {
      if (window.__timelineHarness === surface) {
        delete window.__timelineHarness;
      }
    };
  }, [kernel]);

  return (
    <div
      style={{
        width: 1280,
        minHeight: '100vh',
        margin: '0 auto',
        padding: '12px 0',
        background: '#14161a',
      }}
      data-testid="timeline-harness"
    >
      <TimelineKernel
        kernel={kernel}
        onDropMaterial={(materialId) => {
          lastDropRef.current = { kind: 'material', materialId };
        }}
        onDropFiles={(files) => {
          const first = files[0];
          lastDropRef.current = {
            kind: 'file',
            fileCount: files.length,
            ...(first !== undefined ? { firstName: first.name } : {}),
          };
        }}
      />
      <div style={{ padding: '8px 12px' }}>
        <button
          type="button"
          data-testid="studio-harness-play-toggle"
          onClick={() => {
            const currentlyPlaying = kernel.getSession().playing;
            window.__timelineHarness?.simulatePlayback(!currentlyPlaying);
          }}
        >
          模拟播放 tick（测试夹具）
        </button>
      </div>
    </div>
  );
}
