/**
 * 媒体资产 → ProjectStoragePort.assets 同步（DEV5-04 最终装配；FR-13/NFR-PERSIST-2）。
 *
 * AutosaveController 只把信封（含 MediaRef 元数据）写入 projects.__current__，
 * **不触碰 Blob**（features/persistence/autosave.ts 边界）；导入的视频 Blob 运行时
 * 由 ObjectUrlRegistry 持有。本同步器是组合根补上的唯一 Blob 落盘路径：
 *
 * - 订阅内核文档与媒体描述符（探测 ready 回写会更新 duration/width/height）；
 * - 对当前文档引用的每个 mediaId，取 kernel 媒体表描述符 + 注册表保留的 Blob，
 *   经 storage.putAsset 写入 assets store（IDB 实现为同记录 Blob，内存实现同构）；
 * - 以描述符签名去重：未变化不重复写大 Blob；探测回写后签名变化才重写一次；
 * - 写失败清除签名，下一次文档/媒体变迁重试（不吞错误到 UI；自动保存横幅仍由
 *   信封写路径与 PersistenceProvider 承担）。
 *
 * 恢复方向（IDB Blob → 注册表 URL）见 bootstrap.ts bootDefaultServices。
 */
import type {
  KernelInstance,
  MediaAssetRecord,
  MediaId,
  MediaRef,
  ProjectStoragePort,
} from '@hrvs/core';
import type { ObjectUrlRegistry } from '@hrvs/media';

export interface MediaAssetSyncDeps {
  readonly kernel: KernelInstance;
  readonly registry: ObjectUrlRegistry;
  readonly storage: ProjectStoragePort;
}

export interface MediaAssetSync {
  /** 立即对账一次（创建时已自动执行）。 */
  sync(): void;
  /** 退订内核（运行时 dispose/测试卸载）。 */
  dispose(): void;
}

/** 描述符中影响落盘记录的字段签名（探测回写/改名后变化）。 */
function descriptorSignature(ref: MediaRef): string {
  return [
    ref.name,
    ref.mime,
    ref.size,
    ref.ext,
    ref.probeState,
    ref.durationMs ?? '',
    ref.width ?? '',
    ref.height ?? '',
  ].join('|');
}

export function createMediaAssetSync(deps: MediaAssetSyncDeps): MediaAssetSync {
  const { kernel, registry, storage } = deps;
  const syncedSignature = new Map<MediaId, string>();

  function sync(): void {
    const referenced = new Set<MediaId>();
    for (const clip of kernel.getDocument().clips) {
      if (clip.mediaId !== null) referenced.add(clip.mediaId);
    }
    // M1.5：分离音频块引用同一资产，恢复后必须落 assets store。
    for (const block of kernel.getDocument().audioBlocks) {
      referenced.add(block.mediaId);
    }

    for (const mediaId of referenced) {
      const ref = kernel.getMediaDescriptor(mediaId);
      const blob = registry.getBlob(mediaId);
      if (ref === null || blob === undefined) {
        // 描述符/Blob 尚未就绪（导入同步段后探测前 Blob 已在注册表，正常可见）；
        // 缺失资产（刷新恢复无 Blob）不从应用层伪造落盘。
        continue;
      }
      const signature = descriptorSignature(ref);
      if (syncedSignature.get(mediaId) === signature) continue;
      syncedSignature.set(mediaId, signature);
      // MediaRef → assets 记录：当前文档引用中的资产无 orphan 标记（恢复重写同时清陈旧标记）。
      const record: MediaAssetRecord = { ...ref, orphanedAt: null };
      void storage.putAsset(record, blob).catch(() => {
        // 配额/IO 失败：允许后续变迁重试；用户可见告警由自动保存失败横幅承担。
        syncedSignature.delete(mediaId);
      });
    }
  }

  const unsubscribeDocument = kernel.subscribeDocument(sync);
  const unsubscribeMedia = kernel.subscribeMedia(sync);
  sync();

  return {
    sync,
    dispose(): void {
      unsubscribeDocument();
      unsubscribeMedia();
    },
  };
}
