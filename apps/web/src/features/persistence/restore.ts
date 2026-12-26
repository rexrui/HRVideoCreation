/**
 * 启动恢复编排（契约 §11.4 末段/§11.6/§11.8；FR-13-8）。
 *
 * 组合根（DEV5-04 bootstrap）在创建内核前调用 {@link restoreOnBoot}：
 * 1. 先跑存储侧启动全量对账（orphanedAt + 0 引用物理删，上个会话 undo 窗口已关闭）；
 * 2. 读 __current__：损坏/高版本由存储实现隔离并返回类型化 failure（不抛到 UI）；
 * 3. 有 restoreCurrent（@hrvs/storage）时消费 §11.8 双源对账结果与 Blob Map；
 *    只有端口最小面时退化为信封 → Project 映射；
 * 4. 返回结构化 BootRestore，组合根据此建内核/注册表/缺失占位态与 corrupt 横幅。
 *
 * 本模块不创建 React、不直接开 IDB。
 */
import { reanchorBlocks, toProjectFromEnvelope } from '@hrvs/core';
import type {
  ContractWarning,
  LoadFailure,
  MediaId,
  Project,
  ProjectEnvelope,
  ProjectStoragePort,
  ReconcileMediaResult,
} from '@hrvs/core';

/** IdbProjectStorage.restoreCurrent 结果的结构化形状（特性不静态依赖 storage 包）。 */
export interface RestoreLike {
  readonly status: 'empty' | 'restored' | 'failure';
  readonly envelope: ProjectEnvelope | null;
  readonly failure: LoadFailure | null;
  readonly reconcile: ReconcileMediaResult | null;
  readonly blobs: ReadonlyMap<MediaId, Blob>;
  readonly quarantined?: unknown;
}

export interface BootRestore {
  readonly kind: 'empty' | 'restored' | 'failure';
  /** 可用于 createEditorKernel({doc}) 的运行时文档；empty/failure 为 null（组合根建空工程）。 */
  readonly project: Project | null;
  readonly envelope: ProjectEnvelope | null;
  readonly reconcile: ReconcileMediaResult | null;
  /** 仅 blobPresent=true 的资产 Blob（组合根经 ObjectUrlRegistry.retain 重建 URL）。 */
  readonly blobs: ReadonlyMap<MediaId, Blob>;
  readonly missingMediaIds: readonly MediaId[];
  readonly warnings: readonly ContractWarning[];
  readonly failure: LoadFailure | null;
}

/** 存储实现可能提供的扩展方法（IdbProjectStorage/InMemoryProjectStorage 均满足）。 */
export type RestorableStorage = ProjectStoragePort & {
  restoreCurrent?: () => Promise<RestoreLike>;
  startupReconcile?: () => Promise<unknown>;
};

const EMPTY_BOOT: BootRestore = {
  kind: 'empty',
  project: null,
  envelope: null,
  reconcile: null,
  blobs: new Map(),
  missingMediaIds: [],
  warnings: [],
  failure: null,
};

/**
 * 启动恢复；任何存储异常都收敛为 empty/failure 结果而不抛穿（TC-PER-009 不白屏）。
 */
export async function restoreOnBoot(
  storage: RestorableStorage,
): Promise<BootRestore> {
  // 1) 启动全量对账（失败不阻断恢复：可能只是该实现不支持/IDB 暂不可用）。
  try {
    await storage.startupReconcile?.();
  } catch {
    // 降级：继续尝试读当前槽。
  }

  try {
    // 2-3) 优先走带双源对账的恢复路径。
    if (typeof storage.restoreCurrent === 'function') {
      const result = await storage.restoreCurrent();
      if (result.status === 'empty') return EMPTY_BOOT;
      if (result.status === 'failure' || result.envelope === null) {
        return {
          ...EMPTY_BOOT,
          kind: 'failure',
          failure: result.failure,
        };
      }
      return {
        kind: 'restored',
        // G1 S4：加载期块重锚兜底（越界 startMs 钳回，不报错、不删块）。
        project: reanchorBlocks(toProjectFromEnvelope(result.envelope)),
        envelope: result.envelope,
        reconcile: result.reconcile,
        blobs: result.blobs,
        missingMediaIds: result.reconcile?.missingMediaIds ?? [],
        warnings: result.reconcile?.warnings ?? [],
        failure: null,
      };
    }

    // 退化路径：仅 core 端口（无 Blob/对账；正常生产装配不会走到）。
    const loaded = await storage.loadCurrent();
    if (loaded === null) return EMPTY_BOOT;
    if (!('schemaVersion' in loaded)) {
      return { ...EMPTY_BOOT, kind: 'failure', failure: loaded as LoadFailure };
    }
    return {
      kind: 'restored',
      // G1 S4：同口径重锚兜底。
      project: reanchorBlocks(toProjectFromEnvelope(loaded)),
      envelope: loaded,
      reconcile: null,
      blobs: new Map(),
      missingMediaIds: [],
      warnings: [],
      failure: null,
    };
  } catch (error) {
    return {
      ...EMPTY_BOOT,
      kind: 'failure',
      failure: {
        ok: false,
        reason: 'parse-error',
        detail: `启动恢复发生未预期异常：${error instanceof Error ? error.message : String(error)}`,
      },
    };
  }
}
