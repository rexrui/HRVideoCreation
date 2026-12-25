/**
 * RenderPort（数据契约 §9.4；实现 UnsupportedRenderService）。
 * 仅锁定「渲染输入 = 纯参数 Project + 资产清单」方向；除一方法外不得加成员。
 */
import type { Project } from '../model/project';

export type RenderJobId = string;
export type RenderJobStatus = 'unsupported';

export interface AssetManifestEntry {
  readonly mediaId: string;
  readonly mime: string;
  readonly size: number;
}
export interface AssetManifest {
  readonly assets: readonly AssetManifestEntry[];
}

export interface RenderJobInput {
  readonly doc: Project;
  readonly assets: AssetManifest;
}
export interface RenderJobResult {
  readonly status: 'unsupported';
}

export interface RenderPort {
  createRenderJob(input: RenderJobInput): Promise<RenderJobResult>;
}
