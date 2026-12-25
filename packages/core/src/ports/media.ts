/**
 * MediaProvider（数据契约 §9.2；实现 @hrvs/media：LocalFileMediaProvider）。
 * P1 不做远程 URL/上传/图库/分页。探测是包内驱动 seam，不是独立 Provider。
 */
import type { Clip } from '../model/project';
import type { MediaRef } from '../model/media';
import type { MediaId } from '../model/ids';

export interface ImportedClip {
  readonly clip: Clip;
  readonly media: MediaRef;
}
export interface ImportResult {
  readonly accepted: readonly ImportedClip[];
  /** 被类型过滤跳过的文件数（txt 等，Toast「已跳过 N 个非视频文件」）。 */
  readonly skippedCount: number;
}

export interface AbortLike {
  readonly aborted: boolean;
}

export interface RestoredMedia {
  readonly media: MediaRef;
  /** false=Blob 缺失（落盘中途刷新，契约 §11.6）→ 缺失占位态。 */
  readonly playable: boolean;
}

export interface MediaProvider {
  /** 四类导入入口与 drop 的统一 facade；files 元素在 media 包收窄为 File。 */
  importFromFiles(
    files: readonly unknown[],
    signal?: AbortLike,
  ): Promise<ImportResult>;
  restoreAsset(mediaId: MediaId): Promise<RestoredMedia>;
  /** 引用计数释放（ADR-0008 §6）。 */
  release(mediaId: MediaId): void;
}
