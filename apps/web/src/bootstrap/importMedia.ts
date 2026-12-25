/**
 * 导入编排（DEV5-04 组合根应用层；PR#24 红线：命令与 media 的接线在应用层）。
 *
 * 数据流（契约 §5 / §9.2；ADR-0003 §2.7 探测回写）：
 * 1. File 收窄：MIME `video/*` 或白名单扩展名（部分系统 .mkv/.avi MIME 为空），
 *    其余计入 skippedCount（Toast「已跳过 N 个非视频文件」）；
 * 2. 同步预分配 media_/clip_ id（IdGenerator seam，前缀在本层拼），构造
 *    pending MediaRef 与 untrimmed 占位片段（[0,5000]，契约 §5.2 占位口径），
 *    立即 `addClips` 入历史——片段先上轨、探测异步回写；
 * 3. `ObjectUrlRegistry.retain(mediaId, file)` 导入即 +1 租约（红线 #5：
 *    全仓 ObjectURL 只经注册表），供后续播放器/素材卡片取用；
 * 4. `MediaProbeDriver.probe(file)` 出四态结果后：先 `descriptor-updated`
 *    写内核媒体描述符 Map（独立 media 订阅通道），ready 再发
 *    `revalidate-clip` 瞬态动作，由内核纯函数把占位区间收敛为 [0,real]
 *    （§5.3 分支 1，不入 undo 栈）。
 *
 * 本模块是 DEV4-02/03 的 `@hrvs/media` LocalFileMediaProvider 落地前的
 * 应用层编排（ADR-0011 §3.2 / 契约 §9.2 的 provider 类在当前基线尚缺，
 * 已作为集成缺口登记）；provider 就绪后导入/恢复门面可整体替换，
 * kernel 命令与瞬态回写顺序保持不变。
 */
import { createAddClipsCommand } from '@hrvs/core';
import type {
  Clip,
  ClipId,
  Clock,
  IdGenerator,
  KernelInstance,
  MediaId,
  MediaRef,
  MediaProbeDriver,
  ProbeResult,
} from '@hrvs/core';
import { ObjectUrlRegistry } from '@hrvs/media';

/** untrimmed 片段探测前占位终点（ms；契约 §5.2：占位 [0,5000]）。 */
export const UNTRIMMED_PLACEHOLDER_END_MS = 5000;

/**
 * MIME 缺失时的视频扩展名兜底（与 e2e 文件选择器 accept 口径一致：
 * video/*,.mkv,.avi,.mov,.m4v；小写无点）。
 */
const VIDEO_EXTENSIONS = new Set(['mp4', 'mov', 'm4v', 'webm', 'mkv', 'avi']);

export interface ImportFilesOutcome {
  /** 实际接受并已上轨的文件数。 */
  readonly accepted: number;
  /** 被类型过滤跳过的文件数。 */
  readonly skippedCount: number;
  /** 探测终态为 failed 的文件数（unknown-duration 不计失败）。 */
  readonly failedCount: number;
  /** 本次导入新建的片段 id（顺序与接受文件一致）。 */
  readonly clipIds: readonly ClipId[];
}

export interface MediaImporterDeps {
  readonly kernel: KernelInstance;
  readonly driver: MediaProbeDriver;
  readonly registry: ObjectUrlRegistry;
  readonly ids: IdGenerator;
  readonly clock: Clock;
  /** 整批取消信号（页面卸载/运行时 dispose）；abort 后不写瞬态结果。 */
  readonly signal?: AbortSignal | undefined;
}

/** 取小写无点扩展名；无扩展名返回 ''。 */
export function fileExtension(name: string): string {
  const dot = name.lastIndexOf('.');
  if (dot < 0 || dot === name.length - 1) {
    return '';
  }
  return name.slice(dot + 1).toLowerCase();
}

/** 导入类型收窄：video/* MIME 或白名单扩展名命中即视为视频。 */
export function isVideoFile(file: File): boolean {
  if (file.type.startsWith('video/')) {
    return true;
  }
  return VIDEO_EXTENSIONS.has(fileExtension(file.name));
}

function toPendingMedia(file: File, mediaId: MediaId, nowMs: number): MediaRef {
  return {
    mediaId,
    name: file.name,
    mime: file.type,
    size: file.size,
    ext: fileExtension(file.name),
    probeState: 'pending',
    durationMs: null,
    width: null,
    height: null,
    createdAt: nowMs,
  };
}

function toUntrimmedClip(file: File, clipId: ClipId, mediaId: MediaId): Clip {
  return {
    id: clipId,
    kind: 'video',
    name: file.name,
    trim: { sourceStartMs: 0, sourceEndMs: UNTRIMMED_PLACEHOLDER_END_MS },
    mediaId,
    aiPrompt: null,
    trimState: 'untrimmed',
    trimAdjustedByProbe: false,
  };
}

function settleMedia(media: MediaRef, result: ProbeResult): MediaRef {
  if (result.outcome === 'ready') {
    return {
      ...media,
      probeState: 'ready',
      durationMs: result.durationMs,
      width: result.width,
      height: result.height,
    };
  }
  if (result.outcome === 'unknown-duration') {
    return { ...media, probeState: 'unknown-duration' };
  }
  return { ...media, probeState: 'failed' };
}

export interface MediaImporter {
  /**
   * 导入一批文件：同步 addClips + retain（调用栈内完成上轨），
   * 随后并发探测（driver 内部信号量限流）并回写描述符/裁剪再校验。
   * 返回值在全部探测 settle 后兑现，供 Toast 汇总。
   */
  importFiles(files: readonly File[]): Promise<ImportFilesOutcome>;
}

/** 应用层导入编排工厂；无 React、无 window 访问（DOM File 仅作数据载荷）。 */
export function createMediaImporter(deps: MediaImporterDeps): MediaImporter {
  const { kernel, driver, registry, ids, clock } = deps;
  // 同一 mediaId 的探测代际令牌；过期结果由内核 generation 检查丢弃。
  const generationByMedia = new Map<MediaId, number>();

  async function probeOne(
    file: File,
    media: MediaRef,
    clipId: ClipId,
    generation: number,
  ): Promise<ProbeResult['outcome']> {
    let result: ProbeResult;
    try {
      result = await driver.probe(
        file,
        deps.signal ?? new AbortController().signal,
      );
    } catch {
      // 整批 abort（页面卸载）：不写内核；其余探测异常按解码失败落态。
      if (deps.signal?.aborted === true) {
        return 'failed';
      }
      result = { outcome: 'failed', reason: 'unknown' };
    }
    if (deps.signal?.aborted === true) {
      return 'failed';
    }

    const settled = settleMedia(media, result);
    kernel.dispatchTransient({
      type: 'descriptor-updated',
      media: settled,
    });
    if (result.outcome === 'ready') {
      kernel.dispatchTransient({
        type: 'revalidate-clip',
        clipId,
        realDurationMs: result.durationMs,
        generation,
      });
    }
    return result.outcome;
  }

  async function importFiles(
    files: readonly File[],
  ): Promise<ImportFilesOutcome> {
    const accepted = files.filter(isVideoFile);
    const skippedCount = files.length - accepted.length;
    const clipIds: ClipId[] = [];
    const outcomes: Array<Promise<ProbeResult['outcome']>> = [];

    for (const file of accepted) {
      const mediaId = `media_${ids.next()}` as MediaId;
      const clipId = `clip_${ids.next()}` as ClipId;

      const media = toPendingMedia(file, mediaId, clock.now());
      const clip = toUntrimmedClip(file, clipId, mediaId);

      const commandResult = createAddClipsCommand([clip]);
      if (!commandResult.ok) {
        // 预分配 id 冲突/空批次属于编程错误：不继续探测该文件。
        throw new Error(`addClips 构造失败：${commandResult.reason}`);
      }
      // 导入即持有首个播放租约（必须在 addClips 通知前：租约对账器会在
      // dispatch 订阅回调中按片段引用数差额同步 retain/release）。
      registry.retain(mediaId, file);
      kernel.dispatch(commandResult.command);
      clipIds.push(clipId);

      const generation = (generationByMedia.get(mediaId) ?? 0) + 1;
      generationByMedia.set(mediaId, generation);
      outcomes.push(probeOne(file, media, clipId, generation));
    }

    const settledOutcomes = await Promise.all(outcomes);
    const failedCount = settledOutcomes.filter(
      (state) => state === 'failed',
    ).length;
    return {
      accepted: accepted.length,
      skippedCount,
      failedCount,
      clipIds,
    };
  }

  return { importFiles };
}
