/**
 * PersistenceProvider —— persistence 特性的 React 组合面（DEV4-03 PR2）。
 *
 * 职责（最小 UI 接线，契约 §11.3/§11.7/§12）：
 * - 持有 AutosaveController（trailing 1000ms、单飞、pagehide/hidden flush）；
 * - 订阅存储健康态与自动保存失败 → 持久横幅模型（FB-05 四态）；
 * - 提供 save()/exportJson() 动作，按结果发冻结文案 Toast（D-4 失败显式）；
 * - 暴露 usePersistence() 供顶栏保存/导出按钮（DEV5-04 接线 SHELL-09/10）。
 *
 * 本 Provider 必须挂在 <ToastProvider> 内（App 已提供）；bootstrap 装配
 * IdbProjectStorage/ObjectUrlRegistry 后经 props 注入，本文件不直接 new IDB。
 */
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type { JSX, ReactNode } from 'react';

import { StorageError } from '@hrvs/core';
import type { PersistState, ProjectStoragePort } from '@hrvs/core';

import { useToast } from '../../components/ui/Toast';
import { AutosaveController } from './autosave';
import { attachAutosaveLifecycle } from './lifecycle';
import {
  EMPTY_PROJECT_TOAST,
  SAVE_SUCCESS_TOAST,
  saveCurrentProject,
} from './saveProject';
import {
  createRegistryJsonDownloader,
  exportProjectJson,
} from './exportProject';
import type {
  EnvelopeBuilder,
  ExportSourceProvider,
  JsonDownloader,
  StorageBannerModel,
  TempUrlOwner,
} from './types';

export interface PersistenceApi {
  readonly persistState: PersistState;
  readonly banner: StorageBannerModel | null;
  readonly autosave: AutosaveController;
  save(): Promise<
    | { readonly ok: true; readonly id: string }
    | {
        readonly ok: false;
        readonly reason: 'empty' | 'error';
        readonly message: string;
      }
  >;
  exportJson(): Promise<
    { readonly ok: true } | { readonly ok: false; readonly message: string }
  >;
  clearBanner(): void;
  /** FB-06：横幅重试（重新 flush 当前工程；成功后横幅经状态订阅自动移除）。 */
  retryBanner(): void;
  showBanner(model: StorageBannerModel): void;
}

const PersistenceContext = createContext<PersistenceApi | null>(null);

/** IDB 不可用 → InMemory 降级的冻结横幅模型（bootstrap 启动检测与运行时健康订阅共用）。 */
export const MEMORY_DEGRADED_BANNER: StorageBannerModel = {
  state: 'unavailable',
  message:
    '本地 IndexedDB 不可用，当前为内存模式：编辑与导出可用，但刷新后内容将丢失。',
};

/** __current__ 损坏被隔离的启动横幅（TC-PER-009 不白屏 + role=alert）。 */
export const CORRUPT_CURRENT_BANNER: StorageBannerModel = {
  state: 'corrupt',
  message:
    '上次编辑的工程数据已损坏，系统已隔离损坏记录；可重新导入素材开始新工程。',
};

export function usePersistence(): PersistenceApi {
  const ctx = useContext(PersistenceContext);
  if (ctx === null) {
    throw new Error(
      'usePersistence 必须在 <PersistenceProvider> 内使用（DEV4-03）',
    );
  }
  return ctx;
}

/**
 * 可选上下文：EditorShell 脱离 App/PersistenceProvider 单独挂载（组件测试/隔离
 * harness）时返回 null，壳回退到占位 Toast；真实 App 树内恒为非空。
 */
export function usePersistenceOptional(): PersistenceApi | null {
  return useContext(PersistenceContext);
}

/** 存储实现的健康态扩展（IdbProjectStorage 提供；端口最小面可缺省）。 */
type HealthStorage = ProjectStoragePort & {
  getAvailability?: () => 'unknown' | 'available' | 'unavailable';
  onAvailabilityChange?: (
    cb: (state: 'unknown' | 'available' | 'unavailable') => void,
  ) => () => void;
};

export interface PersistenceProviderProps {
  readonly storage: HealthStorage;
  readonly buildEnvelope: EnvelopeBuilder;
  readonly exportSource?: ExportSourceProvider;
  /** 直接注入下载器（测试/未来 @hrvs/io）；与 urlOwner 二选一。 */
  readonly downloader?: JsonDownloader;
  /** media ObjectUrlRegistry（结构化）；未传 downloader 时用 withTempUrl 构造。 */
  readonly urlOwner?: TempUrlOwner;
  readonly autosaveDebounceMs?: number;
  /** 是否挂载 pagehide/visibilitychange flush，默认 true（测试可关）。 */
  readonly lifecycle?: boolean;
  /** bootstrap 启动恢复得到的初始横幅（如 corrupt 隔离提示）。 */
  readonly initialBanner?: StorageBannerModel | null;
  readonly children: ReactNode;
}

function bannerFromError(error: unknown): StorageBannerModel {
  if (error instanceof StorageError && error.kind === 'quota') {
    return {
      state: 'quota',
      message: '浏览器本地存储空间不足，自动保存失败；请清理存储空间后点重试。',
    };
  }
  return {
    state: 'autosave-failed',
    message: '自动保存失败，编辑内容仍保留在当前页面；请检查浏览器存储后重试。',
  };
}

export function PersistenceProvider({
  storage,
  buildEnvelope,
  exportSource,
  downloader,
  urlOwner,
  autosaveDebounceMs,
  lifecycle = true,
  initialBanner = null,
  children,
}: PersistenceProviderProps): JSX.Element {
  const toast = useToast();
  const [persistState, setPersistState] = useState<PersistState>('idle');
  const [banner, setBanner] = useState<StorageBannerModel | null>(
    initialBanner,
  );

  // 始终用最新的 buildEnvelope，避免控制器闭包持有旧内核状态。
  const builderRef = useRef<EnvelopeBuilder>(buildEnvelope);
  builderRef.current = buildEnvelope;
  const exportSourceRef = useRef<ExportSourceProvider | undefined>(
    exportSource,
  );
  exportSourceRef.current = exportSource;

  const autosaveRef = useRef<AutosaveController | null>(null);
  if (autosaveRef.current === null) {
    autosaveRef.current = new AutosaveController({
      storage,
      buildEnvelope: (opts) => builderRef.current(opts),
      ...(autosaveDebounceMs === undefined
        ? {}
        : { debounceMs: autosaveDebounceMs }),
      onError: (error) => setBanner(bannerFromError(error)),
    });
  }
  const autosave = autosaveRef.current;

  // 持久化状态订阅。
  useEffect(() => {
    const unsubscribe = autosave.subscribe(setPersistState);
    return unsubscribe;
  }, [autosave]);

  // 页面生命周期 flush。
  useEffect(() => {
    if (!lifecycle) return undefined;
    return attachAutosaveLifecycle(autosave);
  }, [autosave, lifecycle]);

  // 卸载清理。
  useEffect(() => () => autosave.dispose(), [autosave]);

  // IDB 健康态：不可用 → 内存降级横幅（§11.7）。
  useEffect(() => {
    if (typeof storage.onAvailabilityChange !== 'function') return undefined;
    return storage.onAvailabilityChange((state) => {
      if (state === 'unavailable') {
        setBanner((prev) =>
          prev?.state === 'corrupt' ? prev : MEMORY_DEGRADED_BANNER,
        );
      }
    });
  }, [storage]);

  // 自动保存 failed→saved 恢复后移除对应错误横幅（仅在状态确实经历 failed 时；
  // 显式保存失败的横幅不受 autosave 的 saved 影响，由重试/下一次失败管理）。
  const prevPersistStateRef = useRef<PersistState>(persistState);
  useEffect(() => {
    const previous = prevPersistStateRef.current;
    prevPersistStateRef.current = persistState;
    if (previous === 'failed' && persistState === 'saved') {
      setBanner((prev) =>
        prev !== null &&
        (prev.state === 'autosave-failed' || prev.state === 'quota')
          ? null
          : prev,
      );
    }
  }, [persistState]);

  const clearBanner = useCallback(() => setBanner(null), []);
  const showBanner = useCallback(
    (model: StorageBannerModel) => setBanner(model),
    [],
  );

  const retryBanner = useCallback(() => {
    setBanner(null);
    void autosave.flush();
  }, [autosave]);

  const save = useCallback(async () => {
    const result = await saveCurrentProject({
      storage,
      autosave,
      buildEnvelope: (opts) => builderRef.current(opts),
    });
    if (result.ok) {
      toast.success(SAVE_SUCCESS_TOAST);
    } else if (result.reason === 'empty') {
      toast.warning(EMPTY_PROJECT_TOAST);
    } else {
      toast.error(result.message);
      setBanner(bannerFromError(result.error ?? new Error(result.message)));
    }
    return result;
  }, [storage, autosave, toast]);

  const exportJson = useCallback(async () => {
    const source = exportSourceRef.current;
    const resolvedDownloader: JsonDownloader | undefined =
      downloader ??
      (urlOwner ? createRegistryJsonDownloader(urlOwner) : undefined);
    if (!source || !resolvedDownloader) {
      const message = '导出尚未就绪，请稍后重试';
      toast.error(message);
      return { ok: false as const, message };
    }
    try {
      await exportProjectJson({ source, downloader: resolvedDownloader });
      return { ok: true as const };
    } catch (error) {
      const message =
        error instanceof Error ? error.message : '导出失败，请重试';
      toast.error(`导出失败：${message}`);
      return { ok: false as const, message };
    }
  }, [downloader, urlOwner, toast]);

  const api = useMemo<PersistenceApi>(
    () => ({
      persistState,
      banner,
      autosave,
      save,
      exportJson,
      clearBanner,
      retryBanner,
      showBanner,
    }),
    [
      persistState,
      banner,
      autosave,
      save,
      exportJson,
      clearBanner,
      retryBanner,
      showBanner,
    ],
  );

  return (
    <PersistenceContext.Provider value={api}>
      {children}
    </PersistenceContext.Provider>
  );
}
