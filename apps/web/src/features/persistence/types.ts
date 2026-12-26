/**
 * features/persistence 共享类型（DEV4-03 PR2；数据契约 §9.1/§11/§12）。
 * 本特性只依赖 @hrvs/core 端口与纯函数；@hrvs/storage 的 IdbProjectStorage
 * 由 DEV5-04 组合根装配（bootstrap 主权），经结构化接口消费。
 */
import type {
  BlobStorageState,
  MediaId,
  MediaRef,
  PersistState,
  Project,
  ProjectEnvelope,
  ProjectStoragePort,
} from '@hrvs/core';

/**
 * 信封构造器：组合根用 core `toProjectEnvelope` + kernel 当前文档/媒体实现。
 * 返回 null 表示当前无可持久化文档（控制器跳过本次写）。
 */
export type EnvelopeBuilder = (options?: {
  readonly now?: number;
}) => ProjectEnvelope | null;

/** 导出数据源（FR-14）：当前运行时 Project + MediaRef 描述符 Map。 */
export interface ExportSource {
  readonly doc: Project;
  readonly media: ReadonlyMap<MediaId, MediaRef>;
}
export type ExportSourceProvider = () => ExportSource;

/** JSON 文件下载器（TC-PER-012/015；默认实现走 ObjectUrlRegistry.withTempUrl）。 */
export interface JsonDownloader {
  downloadJson(filename: string, jsonText: string): void | Promise<void>;
}

/**
 * @hrvs/media ObjectUrlRegistry 的结构化最小面（特性不静态依赖 media 包，
 * 组合根传入真实注册表；withTempUrl 的 finally 立即 revoke 满足 TC-PER-015）。
 */
export interface TempUrlOwner {
  withTempUrl<T>(blob: Blob, use: (url: string) => T | Promise<T>): Promise<T>;
}

/** FB-05 持久横幅四态（Q1-03 §2.2）。 */
export type StorageBannerState =
  'quota' | 'unavailable' | 'autosave-failed' | 'corrupt';

export interface StorageBannerModel {
  readonly state: StorageBannerState;
  readonly message: string;
}

export type { BlobStorageState, PersistState, ProjectStoragePort };
