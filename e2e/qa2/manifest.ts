/**
 * inrepo-manifest 加载助手（QA2-01）：
 * E2E 一律按 dataId（F-A/F-M/MX-WEBM-VP9…）取 fixture，禁止在 spec 里硬编码文件名
 * （P1-测试计划 §6：选择器/数据走冻结清单）。manifest 由 QA1-02 造数时生成，
 * fixtures/tools/verify-manifest.mjs 对账。
 */
import { readFileSync } from 'node:fs';
import { extname, resolve } from 'node:path';

import { FIXTURE_ROUTE_PREFIX, FIXTURES_ROOT } from './constants';

export interface FfprobeInfo {
  ok: boolean;
  duration_s?: number;
  video?: { codec: string; width: number; height: number };
  audio?: unknown;
}

export interface InrepoFileEntry {
  file: string;
  dataId: string;
  bytes: number;
  sha256: string;
  purpose: string;
  tcs: string[];
  ffprobe: FfprobeInfo;
}

interface InrepoManifest {
  files: InrepoFileEntry[];
}

const MIME_BY_EXT: Readonly<Record<string, string>> = {
  '.mp4': 'video/mp4',
  '.mov': 'video/quicktime',
  '.m4v': 'video/x-m4v',
  '.webm': 'video/webm',
  '.mkv': 'video/x-matroska',
  '.avi': 'video/x-msvideo',
  '.txt': 'text/plain',
};

let cache: InrepoManifest | null = null;

export function loadManifest(): InrepoManifest {
  if (cache) return cache;
  const raw = readFileSync(
    resolve(FIXTURES_ROOT, 'inrepo-manifest.json'),
    'utf8',
  );
  cache = JSON.parse(raw) as InrepoManifest;
  return cache;
}

export function fixtureByDataId(dataId: string): InrepoFileEntry {
  const hit = loadManifest().files.find((f) => f.dataId === dataId);
  if (!hit) {
    throw new Error(
      `fixture dataId 不存在：${dataId}（核对 fixtures/inrepo-manifest.json）`,
    );
  }
  return hit;
}

export function fixtureAbsPath(entry: Pick<InrepoFileEntry, 'file'>): string {
  return resolve(FIXTURES_ROOT, entry.file);
}

export function fixtureMime(entry: Pick<InrepoFileEntry, 'file'>): string {
  return (
    MIME_BY_EXT[extname(entry.file).toLowerCase()] ?? 'application/octet-stream'
  );
}

/** 桩路由下的 URL（需先 installFixtureRoutes）。 */
export function fixtureRouteUrl(entry: Pick<InrepoFileEntry, 'file'>): string {
  return (
    FIXTURE_ROUTE_PREFIX +
    entry.file.split('/').map(encodeURIComponent).join('/')
  );
}

/** 媒体分类（按 ffprobe video.codec），供解码断言/分流使用。 */
export function codecFamily(
  entry: InrepoFileEntry,
): 'h264' | 'h265' | 'vp8' | 'vp9' | 'av1' | 'mpeg4' | 'none' {
  const codec = entry.ffprobe.ok ? entry.ffprobe.video?.codec : undefined;
  if (codec === 'h264') return 'h264';
  if (codec === 'hevc') return 'h265';
  if (codec === 'vp8') return 'vp8';
  if (codec === 'vp9') return 'vp9';
  if (codec === 'av1') return 'av1';
  if (codec === 'mpeg4') return 'mpeg4';
  return 'none';
}
