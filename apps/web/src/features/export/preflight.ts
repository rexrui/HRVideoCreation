/**
 * 导出预检纯函数（PRD §B1.3 表 P1–P10；甲SA G1 B 类条件）。
 *
 * app 层可单测模块（甲SA G1 M4：单调用方，不进 core）。不触平台 API；
 * 资产状态由调用方（C3）经描述符查找 + 启动对账 missingMediaIds 喂入。
 *
 * 处置口径（PRD §B1.3）：
 * - block：留在设置态、禁止开始；warn：列出但允许开始；
 * - P5 pending 为**软拦截**（severity 'warn'，code 固定 media-pending，
 *   C3 据此把开始按钮置忙至 settle）；
 * - P6 unknown-duration 放行（不产 issue）、P7 无字幕无配乐放行。
 */
import type { Clip, MediaId, MediaRef, Project } from '@hrvs/core';

import type { ExportCapabilities } from './capabilities';

export type PreflightSeverity = 'block' | 'warn';

export type PreflightIssueCode =
  | 'empty-timeline' // P1
  | 'ai-placeholder' // P2
  | 'media-missing' // P3
  | 'media-failed' // P4
  | 'media-pending' // P5（软拦截）
  | 'audio-asset-missing' // P8（分离块缺失）
  | 'audio-asset-failed' // P8
  | 'audio-asset-pending' // P8（软拦截）
  | 'storage-degraded' // P9
  | 'capability-webm' // P10（仅 WebM）
  | 'capability-unsupported'; // P10（全不可用）

export interface PreflightIssue {
  readonly code: PreflightIssueCode;
  readonly severity: PreflightSeverity;
  /** 主轨片段序号（1 起；仅片段类问题存在）。 */
  readonly segmentIndex?: number;
  /** 分离音频块 id（定位音频轨道元素用；仅 P8）。 */
  readonly blockId?: string;
  /** 问题片段名（仅片段类问题）。 */
  readonly name?: string;
  /** 冻结文案（PRD §B1.3，中文）。 */
  readonly message: string;
  /** 定位动作描述（「去处理」点击行为；PRD §B1.2 S2）。 */
  readonly actionHint: string;
}

/** PRD §B1.3 冻结文案（C3 直接消费，禁止 UI 另写）。 */
export const PREFLIGHT_MESSAGES = {
  emptyTimeline: '时间轴为空：请先导入视频片段，再导出成片。',
  aiPlaceholder: (segmentIndex: number, name: string): string =>
    `第 ${segmentIndex} 段「${name}」是 AI 示例片段，没有实际画面；请替换为真实视频后再导出。`,
  mediaMissing: (segmentIndex: number, name: string): string =>
    `第 ${segmentIndex} 段「${name}」的本地素材缺失，请重新导入后再导出。`,
  mediaFailed: (segmentIndex: number, name: string): string =>
    `第 ${segmentIndex} 段「${name}」无法在当前浏览器解码，不能导出；请替换素材或转码为 H.264/mp4。`,
  mediaPending: '素材信息读取中，请稍候再试。',
  audioAssetMissing: '分离音频块的本地素材缺失，请重新导入后再导出。',
  audioAssetFailed:
    '分离音频块无法在当前浏览器解码，不能导出；请替换素材或转码为 H.264/mp4。',
  audioAssetPending: '分离音频块的素材信息读取中，请稍候再试。',
  storageDegraded:
    '当前作品尚未成功保存到本地，导出不受影响；建议先处理保存失败提示。',
  capabilityWebm:
    'WebM 格式、部分播放器可能不显示总时长/进度，建议使用 Chrome/Edge 导出 MP4。',
  capabilityUnsupported:
    '当前浏览器不支持视频合成导出，请使用最新版 Chrome/Edge。',
} as const;

/**
 * 描述符查找面：kernel.getMediaDescriptor（返回 MediaRef | null）直接满足；
 * 原生 `Map<MediaId, MediaRef>`（get 返回 MediaRef | undefined）结构兼容，
 * 可直接传入，无需包装。
 */
export interface PreflightMediaLookup {
  getDescriptor(mediaId: MediaId): MediaRef | null | undefined;
}

export interface PreflightOptions {
  /**
   * 启动双源对账判定缺失的 mediaId 集合（TL-11 黄标同源；AppBootRestoreSnapshot）。
   * 描述符不存在也按缺失处理；集合用于 Blob 缺失但描述符仍在的情形。
   */
  readonly missingMediaIds?: ReadonlySet<MediaId>;
  /** P9：IDB 持久化失败横幅展示中（InMemory 降级/存储不可用）。 */
  readonly storageDegraded?: boolean;
}

const SELECT_CLIP_ACTION = '选中对应片段';
const SELECT_AUDIO_BLOCK_ACTION = '定位到音频块';

interface ClipVerdict {
  readonly code?: PreflightIssueCode;
  readonly severity?: PreflightSeverity;
}

function verdictForClip(
  clip: Clip,
  lookup: PreflightMediaLookup,
  missingMediaIds: ReadonlySet<MediaId>,
): ClipVerdict {
  if (clip.kind === 'ai-placeholder') {
    return { code: 'ai-placeholder', severity: 'block' };
  }
  const mediaId = clip.mediaId;
  if (mediaId === null) {
    // 防御：video 片段不应无 mediaId；按缺失素材拦截（不静默黑帧，D-4）。
    return { code: 'media-missing', severity: 'block' };
  }
  if (missingMediaIds.has(mediaId)) {
    return { code: 'media-missing', severity: 'block' };
  }
  const descriptor = lookup.getDescriptor(mediaId);
  if (!descriptor) {
    return { code: 'media-missing', severity: 'block' };
  }
  if (descriptor.probeState === 'failed') {
    return { code: 'media-failed', severity: 'block' };
  }
  if (descriptor.probeState === 'pending') {
    return { code: 'media-pending', severity: 'warn' };
  }
  // ready / unknown-duration（P6 放行）均无 issue。
  return {};
}

function messageForClipIssue(
  code: PreflightIssueCode,
  segmentIndex: number,
  name: string,
): string {
  if (code === 'ai-placeholder') {
    return PREFLIGHT_MESSAGES.aiPlaceholder(segmentIndex, name);
  }
  if (code === 'media-missing') {
    return PREFLIGHT_MESSAGES.mediaMissing(segmentIndex, name);
  }
  if (code === 'media-failed') {
    return PREFLIGHT_MESSAGES.mediaFailed(segmentIndex, name);
  }
  return PREFLIGHT_MESSAGES.mediaPending;
}

function audioBlockIssueCodes(
  mediaId: MediaId,
  lookup: PreflightMediaLookup,
  missingMediaIds: ReadonlySet<MediaId>,
): PreflightIssueCode | null {
  if (missingMediaIds.has(mediaId)) return 'audio-asset-missing';
  const descriptor = lookup.getDescriptor(mediaId);
  if (!descriptor) return 'audio-asset-missing';
  if (descriptor.probeState === 'failed') return 'audio-asset-failed';
  if (descriptor.probeState === 'pending') return 'audio-asset-pending';
  return null;
}

function audioMessage(code: PreflightIssueCode): string {
  if (code === 'audio-asset-missing') {
    return PREFLIGHT_MESSAGES.audioAssetMissing;
  }
  if (code === 'audio-asset-failed') {
    return PREFLIGHT_MESSAGES.audioAssetFailed;
  }
  return PREFLIGHT_MESSAGES.audioAssetPending;
}

/**
 * 预检（PRD §B1.3 P1–P10）。返回问题列表（稳定顺序：
 * P1 → 片段 P2–P5（主轨顺序）→ P8 分离块（数组顺序）→ P9 → P10）。
 * P6（unknown-duration）/P7（无字幕无配乐）不产 issue（放行）。
 */
export function preflightExport(
  doc: Project,
  mediaLookup: PreflightMediaLookup,
  capabilities: ExportCapabilities,
  options: PreflightOptions = {},
): readonly PreflightIssue[] {
  const issues: PreflightIssue[] = [];
  const missingMediaIds = options.missingMediaIds ?? new Set<MediaId>();

  // P1 空工程（仍继续追加 P9/P10，让对话框一次列全）。
  if (doc.clips.length === 0) {
    issues.push({
      code: 'empty-timeline',
      severity: 'block',
      message: PREFLIGHT_MESSAGES.emptyTimeline,
      actionHint: SELECT_CLIP_ACTION,
    });
  } else {
    // P2–P5：逐片段（每片段至多一条，取最严重状态）。
    doc.clips.forEach((clip, index) => {
      const verdict = verdictForClip(clip, mediaLookup, missingMediaIds);
      if (!verdict.code || !verdict.severity) return;
      issues.push({
        code: verdict.code,
        severity: verdict.severity,
        segmentIndex: index + 1,
        name: clip.name,
        message: messageForClipIssue(verdict.code, index + 1, clip.name),
        actionHint: SELECT_CLIP_ACTION,
      });
    });

    // P8：分离音频块引用资产 missing/failed/pending（数组顺序）。
    for (const block of doc.audioBlocks) {
      const code = audioBlockIssueCodes(
        block.mediaId,
        mediaLookup,
        missingMediaIds,
      );
      if (!code) continue;
      issues.push({
        code,
        severity: code === 'audio-asset-pending' ? 'warn' : 'block',
        blockId: block.id,
        message: audioMessage(code),
        actionHint: SELECT_AUDIO_BLOCK_ACTION,
      });
    }
  }

  // P9：IDB 横幅（放行+警告）。
  if (options.storageDegraded) {
    issues.push({
      code: 'storage-degraded',
      severity: 'warn',
      message: PREFLIGHT_MESSAGES.storageDegraded,
      actionHint: '定位保存失败提示',
    });
  }

  // P10：能力门降级/全不可用（MediaRecorder video/mp4 不出 issue——可直接出 MP4）。
  if (
    capabilities.route === 'mediarecorder' &&
    capabilities.mime !== 'video/mp4'
  ) {
    issues.push({
      code: 'capability-webm',
      severity: 'warn',
      message: PREFLIGHT_MESSAGES.capabilityWebm,
      actionHint: '查看格式说明',
    });
  } else if (capabilities.route === 'unsupported') {
    issues.push({
      code: 'capability-unsupported',
      severity: 'block',
      message: PREFLIGHT_MESSAGES.capabilityUnsupported,
      actionHint: '查看浏览器要求',
    });
  }

  return issues;
}

export interface PreflightSummary {
  readonly issues: readonly PreflightIssue[];
  /** 存在 block 级问题（P5 pending 为软拦截不在此列）。 */
  readonly blocked: boolean;
  /** 存在 P5/P8 pending（开始按钮置忙至 settle）。 */
  readonly pending: boolean;
  /** 存在 warn 但可继续。 */
  readonly hasWarnings: boolean;
}

/** 派生汇总（C3 按钮态直接用）。 */
export function summarizePreflight(
  issues: readonly PreflightIssue[],
): PreflightSummary {
  const blocked = issues.some((issue) => issue.severity === 'block');
  const pending = issues.some(
    (issue) =>
      issue.code === 'media-pending' || issue.code === 'audio-asset-pending',
  );
  return {
    issues,
    blocked,
    pending,
    hasWarnings: issues.some((issue) => issue.severity === 'warn'),
  };
}
