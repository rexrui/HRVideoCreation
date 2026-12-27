/**
 * 导出编辑方案 JSON（FR-14；TC-PER-012/013/014/015）。
 *
 * - DTO 形状由 core `toExportProjectDTO` 唯一产出（无 id/merchant/时间戳/probeState）；
 * - `JSON.stringify(dto, null, 2)` 缩进形态（TC-PER-012）；
 * - 文件名冻结 `AI视频创作工具_编辑方案.json`；
 * - 下载 ObjectURL 经 media 注册表 `withTempUrl` 短租约，click 完成后 finally 立即
 *   revoke（TC-PER-015；全仓 URL.createObjectURL 仅注册表文件可调用，ESLint 收口）。
 */
import { toExportProjectDTO } from '@hrvs/core';

import type {
  ExportSource,
  ExportSourceProvider,
  JsonDownloader,
  TempUrlOwner,
} from './types';

/** TC-PER-012 冻结下载文件名（FR-14-1）。 */
export const EXPORT_JSON_FILENAME = 'AI视频创作工具_编辑方案.json';

/** 构造缩进 2 空格的导出 JSON 文本（空工程 clips=[] 合法，TC-PER-013）。 */
export function buildExportJson(source: ExportSource): string {
  const dto = toExportProjectDTO(source.doc, source.media);
  return JSON.stringify(dto, null, 2);
}

export interface ExportProjectDeps {
  readonly source: ExportSourceProvider;
  readonly downloader: JsonDownloader;
}

/** 导出：构造 DTO 文本 → 经下载器触发浏览器下载。返回产物供测试/日志断言。 */
export async function exportProjectJson(
  deps: ExportProjectDeps,
): Promise<{ readonly filename: string; readonly json: string }> {
  const json = buildExportJson(deps.source());
  await deps.downloader.downloadJson(EXPORT_JSON_FILENAME, json);
  return { filename: EXPORT_JSON_FILENAME, json };
}

/**
 * 默认浏览器 JSON 下载器：URL 经 {@link TempUrlOwner}（ObjectUrlRegistry）创建/释放，
 * 本文件不直接调用 URL.createObjectURL（红线 #5）。
 * 锚点 click 同步触发下载；withTempUrl 在 click 返回后立即 revoke（TC-PER-015）。
 */
export function createRegistryJsonDownloader(
  owner: TempUrlOwner,
): JsonDownloader {
  return {
    downloadJson(filename, jsonText) {
      const blob = new Blob([jsonText], {
        type: 'application/json;charset=utf-8',
      });
      return owner.withTempUrl(blob, (url) => {
        const anchor = document.createElement('a');
        anchor.href = url;
        anchor.download = filename;
        anchor.rel = 'noopener';
        anchor.style.display = 'none';
        document.body.appendChild(anchor);
        anchor.click();
        anchor.remove();
      });
    },
  };
}
