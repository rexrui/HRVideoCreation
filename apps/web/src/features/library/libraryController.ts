/**
 * 素材库导入控制器工厂（DEV4-02；FR-03/FR-04；ADR-0005 §4「DEV-4 的导入 facade
 * 只暴露 importFiles(File[], source)，不感知 DnD」）。
 *
 * 唯一写路径纪律（与 ClipInspector 同构）：
 * - 片段追加只经 core `createAddClipsCommand` → `kernel.dispatch`：多选导入的
 *   N 个片段合并为**一条 addClips 命令**（FR-03-2/TC-IMP-001：一次多选 = 一条
 *   undo 历史，命令 selectionAfter=最后一个新片段）；
 * - 探测结果/裁剪再校验走 `kernel.dispatchTransient`（FR-03-4：不进 undo 栈）；
 * - 探测驱动与 ObjectURL 注册表以端口注入：生产由 DEV5-04 bootstrap 装配
 *   @hrvs/media 的 ProbeMediaDriver + ObjectUrlRegistry（红线 #5：本目录零
 *   URL.createObjectURL、零 new Image/视频探测细节）；组件测试注入确定性 fake；
 * - 本文件零 React、零 DOM 事件，可被组件、shell 隐藏 input 接线（DEV5-04）与
 *   视频轨 drop 路由（DEV2-02/DEV5-04）共用同一实例。
 */
import { createAddClipsCommand, revalidateClipAfterProbe } from '@hrvs/core';
import { DEFAULT_CLIP_VOLUME } from '@hrvs/constants';
import type {
  Clip,
  ClipId,
  Clock,
  IdGenerator,
  KernelInstance,
  MediaId,
  MediaProbeDriver,
  MediaRef,
  ProbeResult,
  ProbeState,
} from '@hrvs/core';

import {
  PLACEHOLDER_DURATION_MS,
  defaultClock,
  getFileExtension,
  mediaDedupeKey,
  partitionVideoFiles,
} from './libraryMedia';

/**
 * ObjectURL 注册表的最小结构面（@hrvs/media `ObjectUrlRegistry` 结构兼容；
 * 只声明素材库需要的引用计数/读取面，播放与删除释放由 DEV5-04/DEV2 接线）。
 */
export interface LibraryUrlRegistry {
  /** 首次建租约必须提供 Blob；已存在租约时 +1 并可刷新保留 Blob。 */
  retain(mediaId: MediaId, blob?: Blob): string;
  /** 片段删除时释放一次引用（归零 revoke，Blob 保留至 undo 窗口结束）。 */
  release(mediaId: MediaId): void;
  /** 当前活跃 ObjectURL（卡片缩略图 `<video src>`）；无活跃租约为 undefined。 */
  getUrl(mediaId: MediaId): string | undefined;
}

/** DEV5-04 组合根注入的媒体运行时端口（真实实现全部来自 @hrvs/media）。 */
export interface LibraryServices {
  /** ProbeMediaDriver（并发 4 + 超时 + 四态归类边界在 @hrvs/media/core）。 */
  readonly probe: MediaProbeDriver;
  /** ObjectUrlRegistry（引用计数 + 红线 #5 唯一 URL 收口）。 */
  readonly urls: LibraryUrlRegistry;
  /** 裸 uuid 生成器（前缀 media_/clip_ 在本控制器拼接）。 */
  readonly ids: IdGenerator;
  /** epoch ms 时钟；缺省 Date.now。 */
  readonly clock?: Clock | undefined;
}

/**
 * ADR-0005 导入来源（facade 第二参；不参与裁决，仅留痕/未来遥测）。
 * M1.5-A3：'join-tab' 随「视频拼接」Tab 一并退役（枚举值不重用）。
 */
export type LibraryImportSource =
  'file-input' | 'button' | 'import-zone' | 'video-track' | 'reimport';

/**
 * LIB-16 缺失资产重导结果（P1-missing/TC-PER-017 延伸）：
 * 与 {@link ImportFilesResult} 不同，重导**不新建片段/不入 undo 栈**，只把
 * Blob/描述符替换到**同一 mediaId**，引用它的既有片段与时间轴黄标据此恢复。
 */
export interface ReimportMediaResult {
  readonly mediaId: MediaId;
  /** 视频文件被接受且替换流程已启动（探测异步 settle，不影响同步建 URL 租约）。 */
  readonly ok: boolean;
  /** 替换后内核描述符探测态（ok=false 时为 null）。 */
  readonly probeState: ProbeState | null;
  /** ready 后对同源片段裁剪再校验产生的冻结 Toast 文案。 */
  readonly adjustedMessages: readonly string[];
}

export interface ImportFilesResult {
  readonly source: LibraryImportSource;
  /** 入参文件总数中被类型过滤跳过的数量。 */
  readonly skippedCount: number;
  /** 实际入工程的文件数（= 新建片段数；含同物理文件重复导入）。 */
  readonly importedCount: number;
  /** 按选择顺序的素材 id（重复物理文件复用既有 mediaId，TC-IMP-012）。 */
  readonly acceptedMediaIds: readonly MediaId[];
  /** 按选择顺序的新片段 id。 */
  readonly createdClipIds: readonly ClipId[];
  /** 命中会话物理去重索引而复用既有 mediaId 的文件数。 */
  readonly reusedMediaCount: number;
  /** 本次探测 ready 后发生裁剪钳制的冻结 Toast 文案（FR-03-4 b/TC-IMP-014）。 */
  readonly adjustedMessages: readonly string[];
  /** 是否真的派发了 addClips 命令（全部被过滤时为 false，不产生历史条目）。 */
  readonly dispatched: boolean;
}

export interface LibraryImportController {
  /** 控制器持有的 ObjectURL 注册表（卡片缩略图只读消费 getUrl）。 */
  readonly urls: LibraryUrlRegistry;
  /**
   * ADR-0005 统一导入 facade：过滤 → 去重/建描述符 → 一条 addClips →
   * 异步探测回写。Promise 在全部探测 settle（或控制器 dispose）后 resolve；
   * UI 事件处理器可以不 await（pending 卡片在首个 await 前已入内核）。
   */
  importFiles(
    files: readonly File[],
    source?: LibraryImportSource,
  ): Promise<ImportFilesResult>;
  /**
   * LIB-16/TC-PER-017：为启动恢复的缺失资产（missingMediaIds）重新选择文件。
   * 与 {@link importFiles} 的关键区别：**复用传入 mediaId**（不生成新 id、不
   * addClips、不入 undo 栈），在 URL 注册表以同 id 重建 Blob 租约并走同一探测/
   * 裁剪再校验通道；替换成功后调用方移除缺失标记，播放器经新 ObjectURL 恢复。
   * 非视频文件/控制器已 dispose → ok:false 且不写任何状态。
   */
  reimportMedia(mediaId: MediaId, file: File): Promise<ReimportMediaResult>;
  /**
   * LIB-12「+」/FR-04-4：为已有素材追加一个独立裁剪副本到时间轴末尾并选中
   * （addClips 单片段命令，selectionAfter=新片段）。素材未知（无描述符且
   * 无同源片段）时返回 null 且不写状态。
   */
  addMediaToTimeline(mediaId: MediaId): ClipId | null;
  /**
   * FR-04-4 卡片本体点击：已有同源片段 → 选中第一条（联动播放器由 DEV3 订阅
   * selectedClipId 完成）；无同源片段 → 等价「+」追加。返回选中/新建片段 id。
   */
  selectMediaCard(mediaId: MediaId): ClipId | null;
  /** 片段删除路径（DEV2-02/DEV5-04）调用：释放一次 ObjectURL 引用计数。 */
  releaseMediaReference(mediaId: MediaId): void;
  /** 工程关闭/组件卸载：abort 全部在途探测（不 revoke 注册表，注册表自管生命周期）。 */
  dispose(): void;
}

export interface CreateLibraryControllerOptions {
  readonly kernel: KernelInstance;
  readonly services: LibraryServices;
}

/** 内部可变结果（返回时结构化满足只读 ImportFilesResult）。 */
interface MutableImportResult {
  source: LibraryImportSource;
  skippedCount: number;
  importedCount: number;
  acceptedMediaIds: MediaId[];
  createdClipIds: ClipId[];
  reusedMediaCount: number;
  adjustedMessages: string[];
  dispatched: boolean;
}

interface PendingProbe {
  readonly file: File;
  readonly mediaId: MediaId;
  /** importFiles 路径携带；runProbe 只按 mediaId 回写，重导路径可省略。 */
  readonly clipId?: ClipId | undefined;
  /** 仅新物理资产需要探测；重复导入复用资产的在途结果与描述符。 */
  readonly isNewAsset: boolean;
}

function makeVideoClip(
  clipId: ClipId,
  mediaId: MediaId,
  name: string,
  initialEndMs: number,
): Clip {
  return {
    id: clipId,
    kind: 'video',
    name,
    trim: { sourceStartMs: 0, sourceEndMs: initialEndMs },
    mediaId,
    aiPrompt: null,
    trimState: 'untrimmed',
    trimAdjustedByProbe: false,
    clipVolume: DEFAULT_CLIP_VOLUME,
    clipMuted: false,
  };
}

function buildPendingDescriptor(
  file: File,
  mediaId: MediaId,
  nowMs: number,
): MediaRef {
  return {
    mediaId,
    name: file.name,
    mime: file.type,
    size: file.size,
    ext: getFileExtension(file.name),
    probeState: 'pending',
    durationMs: null,
    width: null,
    height: null,
    createdAt: nowMs,
  };
}

/** FR-03-4 b 冻结 Toast 文案（x.x 为界面秒值，由整数毫秒 /1000 toFixed(1)）。 */
export function buildProbeAdjustedMessage(
  name: string,
  realDurationMs: number,
): string {
  const seconds = (realDurationMs / 1000).toFixed(1);
  return `素材「${name}」实际时长 ${seconds} 秒，裁剪终点已自动调整`;
}

export function createLibraryImportController({
  kernel,
  services,
}: CreateLibraryControllerOptions): LibraryImportController {
  const clock = services.clock ?? defaultClock();
  /** 会话内物理文件 → mediaId 去重索引（FR-03-6/TC-IMP-012）。 */
  const fileKeyToMedia = new Map<string, MediaId>();
  /** 每个 mediaId 的探测代际令牌（迟到结果丢弃，ADR-0003 §2.7-5）。 */
  const generationByMedia = new Map<MediaId, number>();
  const inFlight = new Set<AbortController>();
  let disposed = false;

  function nextMediaId(): MediaId {
    return `media_${services.ids.next()}` as MediaId;
  }
  function nextClipId(): ClipId {
    return `clip_${services.ids.next()}` as ClipId;
  }

  /** 新片段加入时同步一次注册表引用；无托管 Blob（恢复态未预热）时不阻断交互。 */
  function retainForAdditionalClip(mediaId: MediaId, blob?: Blob): void {
    try {
      services.urls.retain(mediaId, blob);
    } catch {
      // ObjectUrlRegistry 首次租约缺 Blob 会抛 TypeError；DEV4-03 恢复路径由
      // DEV5-04 在渲染前 retain 重建 Blob URL，此处保持点击路径不抛。
    }
  }

  function descriptorForNewAsset(
    mediaId: MediaId,
    fallback: MediaRef,
  ): MediaRef {
    return kernel.getMediaDescriptor(mediaId) ?? fallback;
  }

  function settleDescriptor(base: MediaRef, result: ProbeResult): MediaRef {
    switch (result.outcome) {
      case 'ready':
        return {
          ...base,
          probeState: 'ready',
          durationMs: result.durationMs,
          width: result.width,
          height: result.height,
        };
      case 'unknown-duration':
        // Infinity 绝不写入：durationMs 保持 null（FR-03-4/契约 §5.1）。
        return {
          ...base,
          probeState: 'unknown-duration',
          durationMs: null,
          width: result.width,
          height: result.height,
        };
      case 'failed':
        return {
          ...base,
          probeState: 'failed',
          durationMs: null,
        };
    }
  }

  /**
   * ready 后对当前工程内所有同源片段做裁剪再校验（覆盖 pending 期间用户 +
   * 追加的副本）：先用 core 纯函数预演以收集钳制 Toast，再走内核瞬态通道
   * 由同一纯函数写回（不进 undo 栈）。unknown/failed 不触发（契约 c）。
   */
  function revalidateClipsAfterReady(
    mediaId: MediaId,
    mediaName: string,
    durationMs: number,
    generation: number,
    adjustedMessages: string[],
  ): void {
    const doc = kernel.getDocument();
    for (const clip of doc.clips) {
      if (clip.mediaId !== mediaId) {
        continue;
      }
      const verdict = revalidateClipAfterProbe(doc, clip.id, durationMs);
      if (verdict.clip === null) {
        continue;
      }
      if (verdict.adjusted) {
        adjustedMessages.push(buildProbeAdjustedMessage(mediaName, durationMs));
      }
      kernel.dispatchTransient({
        type: 'revalidate-clip',
        clipId: clip.id,
        realDurationMs: durationMs,
        generation,
      });
    }
  }

  async function runProbe(
    pending: PendingProbe,
    signal: AbortSignal,
    adjustedMessages: string[],
  ): Promise<void> {
    const { file, mediaId } = pending;
    const previousGeneration = generationByMedia.get(mediaId) ?? 0;
    const generation = previousGeneration + 1;
    generationByMedia.set(mediaId, generation);

    let result: ProbeResult;
    try {
      result = await services.probe.probe(file, signal);
    } catch {
      // 外部 abort（dispose）走控制流；其余驱动异常归一 failed，不拖垮同批文件。
      if (signal.aborted || disposed) {
        return;
      }
      result = { outcome: 'failed', reason: 'unknown' };
    }

    if (disposed || signal.aborted) {
      return;
    }

    const fallback = buildPendingDescriptor(file, mediaId, clock.now());
    const base = descriptorForNewAsset(mediaId, fallback);
    const descriptor = settleDescriptor(base, result);
    kernel.dispatchTransient({
      type: 'descriptor-updated',
      media: descriptor,
    });

    if (descriptor.probeState === 'ready' && descriptor.durationMs !== null) {
      revalidateClipsAfterReady(
        mediaId,
        descriptor.name,
        descriptor.durationMs,
        generation,
        adjustedMessages,
      );
    }
  }

  async function importFiles(
    files: readonly File[],
    source: LibraryImportSource = 'file-input',
  ): Promise<ImportFilesResult> {
    const { accepted, skippedCount } = partitionVideoFiles(files);
    const result: MutableImportResult = {
      source,
      skippedCount,
      importedCount: accepted.length,
      acceptedMediaIds: [],
      createdClipIds: [],
      reusedMediaCount: 0,
      adjustedMessages: [],
      dispatched: false,
    };
    if (accepted.length === 0 || disposed) {
      return result;
    }

    const clips: Clip[] = [];
    const pendingDescriptors: MediaRef[] = [];
    const probes: PendingProbe[] = [];

    // 同步段：身份/描述符/片段全部在首个 await 前确定，保证多选顺序与一条命令。
    for (const file of accepted) {
      const key = mediaDedupeKey(file);
      let mediaId = fileKeyToMedia.get(key);
      let isNewAsset = false;

      if (mediaId === undefined) {
        mediaId = nextMediaId();
        fileKeyToMedia.set(key, mediaId);
        isNewAsset = true;
        pendingDescriptors.push(
          buildPendingDescriptor(file, mediaId, clock.now()),
        );
        // 导入即建立托管 ObjectURL 租约（红线 #5：UI 不直接 createObjectURL）。
        retainForAdditionalClip(mediaId, file);
        generationByMedia.set(mediaId, 0);
      } else {
        // TC-IMP-012：同物理文件允许再次导入（新片段），但不产生第二份资产/Blob。
        result.reusedMediaCount += 1;
        retainForAdditionalClip(mediaId, file);
      }

      const clipId = nextClipId();
      const existingDescriptor = kernel.getMediaDescriptor(mediaId);
      const initialEndMs =
        existingDescriptor?.probeState === 'ready' &&
        existingDescriptor.durationMs !== null
          ? existingDescriptor.durationMs
          : PLACEHOLDER_DURATION_MS;

      clips.push(makeVideoClip(clipId, mediaId, file.name, initialEndMs));
      result.acceptedMediaIds.push(mediaId);
      result.createdClipIds.push(clipId);
      probes.push({ file, mediaId, clipId, isNewAsset });
    }

    // pending 描述符先入内核：卡片立即四态中的 pending（FR-03-4）。
    for (const media of pendingDescriptors) {
      kernel.dispatchTransient({ type: 'descriptor-updated', media });
    }

    const commandResult = createAddClipsCommand(clips);
    if (!commandResult.ok) {
      // id 由注入生成器保证唯一/非空；此分支为工厂合法性防御，不写历史。
      return result;
    }
    kernel.dispatch(commandResult.command);
    result.dispatched = true;

    const controller = new AbortController();
    inFlight.add(controller);
    try {
      await Promise.all(
        probes
          .filter((pending) => pending.isNewAsset)
          .map((pending) =>
            runProbe(pending, controller.signal, result.adjustedMessages),
          ),
      );
    } finally {
      inFlight.delete(controller);
    }

    return result;
  }

  /**
   * LIB-16 缺失资产重导（P1-missing/TC-PER-017 延伸）：同 mediaId 替换 Blob 与
   * 描述符。同步段即完成注册表租约重建 + pending 描述符入内核（调用方可立即
   * 清除缺失标记，卡片缩略图/播放器在同批次渲染取到新 ObjectURL）；探测异步
   * settle 后回写 ready/failed 并对全部同源片段做裁剪再校验。
   */
  async function reimportMedia(
    mediaId: MediaId,
    file: File,
  ): Promise<ReimportMediaResult> {
    const { accepted } = partitionVideoFiles([file]);
    const video = accepted[0];
    if (disposed || video === undefined) {
      return {
        mediaId,
        ok: false,
        probeState: null,
        adjustedMessages: [],
      };
    }

    // 缺失资产启动时无 Blob 租约；若租约仍在则刷新其 Blob（注册表同 URL 复用）。
    services.urls.retain(mediaId, video);
    generationByMedia.set(mediaId, 0);
    kernel.dispatchTransient({
      type: 'descriptor-updated',
      media: buildPendingDescriptor(video, mediaId, clock.now()),
    });

    const adjustedMessages: string[] = [];
    const probeController = new AbortController();
    inFlight.add(probeController);
    try {
      await runProbe(
        { file: video, mediaId, isNewAsset: true },
        probeController.signal,
        adjustedMessages,
      );
    } finally {
      inFlight.delete(probeController);
    }

    return {
      mediaId,
      ok: true,
      probeState: kernel.getMediaDescriptor(mediaId)?.probeState ?? null,
      adjustedMessages,
    };
  }

  function addMediaToTimeline(mediaId: MediaId): ClipId | null {
    if (disposed) {
      return null;
    }
    const descriptor = kernel.getMediaDescriptor(mediaId);
    const sameSourceClip = kernel
      .getDocument()
      .clips.find((clip) => clip.mediaId === mediaId);
    const name = descriptor?.name ?? sameSourceClip?.name ?? null;
    if (name === null) {
      // 卡片只可能由同源片段派生；此防御覆盖描述符/文档均缺失的异常注入。
      return null;
    }

    const clipId = nextClipId();
    const initialEndMs =
      descriptor?.probeState === 'ready' && descriptor.durationMs !== null
        ? descriptor.durationMs
        : PLACEHOLDER_DURATION_MS;
    const clip = makeVideoClip(clipId, mediaId, name, initialEndMs);

    const commandResult = createAddClipsCommand([clip]);
    if (!commandResult.ok) {
      return null;
    }
    retainForAdditionalClip(mediaId);
    kernel.dispatch(commandResult.command);
    return clipId;
  }

  function selectMediaCard(mediaId: MediaId): ClipId | null {
    const firstSameSource = kernel
      .getDocument()
      .clips.find((clip) => clip.mediaId === mediaId);
    if (firstSameSource) {
      kernel.setSelectedClip(firstSameSource.id);
      return firstSameSource.id;
    }
    // FR-04-4：无同源片段时点击卡片等价于「+」。
    return addMediaToTimeline(mediaId);
  }

  function releaseMediaReference(mediaId: MediaId): void {
    services.urls.release(mediaId);
  }

  function dispose(): void {
    disposed = true;
    for (const controller of inFlight) {
      controller.abort();
    }
    inFlight.clear();
  }

  return {
    urls: services.urls,
    importFiles,
    reimportMedia,
    addMediaToTimeline,
    selectMediaCard,
    releaseMediaReference,
    dispose,
  };
}
