/**
 * ObjectURL 租约 ↔ 文档片段引用对账（DEV5-04 应用层接线；PR#24 集成清单）。
 *
 * core 不依赖 media 包，命令/undo/redo 只产生文档变迁；本对账器订阅内核文档，
 * 以「当前文档中引用同一 mediaId 的片段数」为期望引用数，与
 * ObjectUrlRegistry 手工引用计数做差额同步：
 *
 * - split：一个 mediaId 被两段共享，期望数 +1 → retain（复用同一 URL，不新建）；
 * - 删除最后一个引用片段：期望 0 → release 归零 revoke URL，但注册表保留 Blob
 *   （undo 窗口，契约 §11）；undo 删除 → 用保留的 Blob 重新 retain 出新 URL；
 * - undo/redo 分割/删除：文档引用数原样回退，对账幂等收敛；
 * - 探测瞬态回写（revalidate）只换 clip 字段、mediaId 引用数不变 → 无 retain/release。
 *
 * 导入路径在派发 addClips 前已先行 retain(mediaId, file)（首次必须提供 Blob），
 * 对账器对「有期望计数但无活跃租约且无保留 Blob」的 media 防御性跳过，
 * 避免无 Blob 建租约抛 TypeError。
 */
import type { KernelInstance, MediaId } from '@hrvs/core';
import type { ObjectUrlRegistry } from '@hrvs/media';

export interface MediaLeaseSync {
  /** 立即按当前文档对账一次（创建时已自动执行一次）。 */
  sync(): void;
  /** 取消内核文档订阅（运行时 dispose/测试卸载）。 */
  dispose(): void;
}

export interface MediaLeaseSyncDeps {
  readonly kernel: KernelInstance;
  readonly registry: ObjectUrlRegistry;
}

export function createMediaLeaseSync(deps: MediaLeaseSyncDeps): MediaLeaseSync {
  const { kernel, registry } = deps;

  function collectDesiredCounts(): Map<MediaId, number> {
    const desired = new Map<MediaId, number>();
    const count = (mediaId: MediaId | null): void => {
      if (mediaId === null) return;
      desired.set(mediaId, (desired.get(mediaId) ?? 0) + 1);
    };
    for (const clip of kernel.getDocument().clips) {
      count(clip.mediaId);
    }
    // M1.5：分离音频块持有同一 Blob 的运行时租约（删 linked 块后随引用计数释放）。
    for (const block of kernel.getDocument().audioBlocks) {
      count(block.mediaId);
    }
    return desired;
  }

  function sync(): void {
    const desired = collectDesiredCounts();

    // 增：split 共享 / undo 删除恢复 / redo 增加 → 按差额补租约。
    for (const [mediaId, wanted] of desired) {
      const current = registry.refCount(mediaId);
      if (current === 0 && !registry.hasBlob(mediaId)) {
        // 防御：未经导入 retain（无 Blob）的 mediaId 无法在应用层重建 URL。
        continue;
      }
      for (let count = current; count < wanted; count += 1) {
        registry.retain(mediaId);
      }
    }

    // 减：删除 / undo 分割 / redo 删除 → 按差额释放；未知/超额 release 幂等。
    for (const mediaId of registry.retainedMediaIds()) {
      const wanted = desired.get(mediaId) ?? 0;
      const current = registry.refCount(mediaId);
      for (let count = current; count > wanted; count -= 1) {
        registry.release(mediaId);
      }
    }
  }

  // 任一文档提交（dispatch/undo/redo/瞬态 replaceDocument）后对账。
  const unsubscribe = kernel.subscribeDocument(sync);
  sync();

  return { sync, dispose: unsubscribe };
}
