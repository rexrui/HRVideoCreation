/**
 * features/library 纯函数层（DEV4-02；FR-03/FR-04；Q1-03 §2.3 LIB-01～16）。
 *
 * 本文件零 React、零 DOM 写操作：
 * - 视频文件双策略过滤（FR-03-3：MIME video/* 或六类扩展名兜底，大小写不敏感）；
 * - 素材物理去重键（FR-03-6/FR-04-3/TC-IMP-012：同物理文件会话内复用 mediaId）；
 * - 时长整数毫秒 → 卡片 MM:SS（LIB-10：8000→00:08、12300→00:12、5000→00:05）；
 * - 面板标题随 Tab 映射（FR-04-1/LIB-03，与 features/shell/shellTabs 逐字同源；
 *   写边界禁止跨改 shell，故在本目录内自持一份只读映射，DEV5-04 集成时单一来源）。
 */
import type { Clock, IdGenerator } from '@hrvs/core';

/** FR-03-3 扩展名兜底白名单（小写无点；大小写不敏感匹配）。 */
export const VIDEO_EXTENSIONS = [
  'mp4',
  'mov',
  'webm',
  'm4v',
  'avi',
  'mkv',
] as const;

/** pending / unknown-duration / failed 片段的统一占位时长（FR-03-4：[0,5000]ms）。 */
export const PLACEHOLDER_DURATION_MS = 5000;

/** FR-04-1 / LIB-03 标题映射（M1.5-A3 起仅素材 Tab 为网格）。 */
const LIBRARY_TITLES: Readonly<Record<string, string>> = {
  materials: '我的素材',
  cut: '视频剪辑',
  ai: 'AI视频素材生成',
  music: '音频',
  caption: '动态字幕',
};

/**
 * 素材网格型 Tab（其余 Tab 渲染功能面板挂载点 studio-panel-<id>）。
 * FR-M15-05：「视频拼接」Tab 退役后仅素材 Tab 为网格型。
 */
const MATERIAL_GRID_TABS: ReadonlySet<string> = new Set(['materials']);

export function isMaterialGridTab(tab: string | null | undefined): boolean {
  return tab !== null && tab !== undefined && MATERIAL_GRID_TABS.has(tab);
}

/** LIB-03：未知/空 Tab 回退素材标题，保证标题节点始终有冻结文案。 */
export function libraryTitleForTab(tab: string | null | undefined): string {
  if (tab === null || tab === undefined) {
    return LIBRARY_TITLES.materials as string;
  }
  return LIBRARY_TITLES[tab] ?? (LIBRARY_TITLES.materials as string);
}

/** 取小写无点扩展名；无扩展名返回 ''（与 core MediaRef.ext 口径一致）。 */
export function getFileExtension(name: string): string {
  const dot = name.lastIndexOf('.');
  if (dot < 0 || dot === name.length - 1) {
    return '';
  }
  return name.slice(dot + 1).toLowerCase();
}

interface FileLike {
  readonly type?: string | undefined;
  readonly name: string;
}

/**
 * FR-03-3 双策略：file.type 以 video/ 开头，或扩展名命中六类白名单。
 * 扩展名兜底仅代表选择器/导入校验放行，不代表可解码（.avi 仍可能探测 failed）。
 */
export function isVideoFile(file: FileLike): boolean {
  if (typeof file.type === 'string' && file.type.startsWith('video/')) {
    return true;
  }
  return (VIDEO_EXTENSIONS as readonly string[]).includes(
    getFileExtension(file.name),
  );
}

export interface PartitionedFiles {
  readonly accepted: File[];
  /** 被类型过滤跳过的文件数（Toast「已跳过 N 个非视频文件」）。 */
  readonly skippedCount: number;
}

/** 保持选择顺序（FR-03-2：多文件按选择顺序追加，最后片段选中）。 */
export function partitionVideoFiles(files: readonly File[]): PartitionedFiles {
  const accepted: File[] = [];
  let skippedCount = 0;
  for (const file of files) {
    if (isVideoFile(file)) {
      accepted.push(file);
    } else {
      skippedCount += 1;
    }
  }
  return { accepted, skippedCount };
}

/**
 * 物理文件会话去重键（FR-03-6/TC-IMP-012）。
 *
 * 浏览器在不读取内容（FR-03-7）的前提下没有稳定内容身份：同一磁盘文件经
 * 再次 setInputFiles/选择器进入时 name + size + lastModified 稳定一致；
 * 同一次拖放的同一 File 对象三者必然一致。键仅存于导入控制器会话内存，
 * 不进 DTO/持久化（刷新恢复的资产身份由 DEV4-03 IDB assets store 负责）。
 */
export function mediaDedupeKey(file: File): string {
  return `${file.name}|${file.size}|${file.lastModified}`;
}

/**
 * LIB-10 卡片时长 MM:SS（仅 ready 态调用；pending/unknown/failed 不显示伪造时长）。
 * 整数毫秒向下取整到秒：12300→00:12（非四舍五入），与验收单一致。
 */
export function formatMediaDuration(durationMs: number): string {
  const totalSeconds = Math.floor(Math.max(0, durationMs) / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

/**
 * 浏览器 IdGenerator 生产实现（裸 uuid，前缀由调用方按 core ids.ts 拼接）。
 * DEV5-04 组合根也可注入自有实现；组件/控制器不直接依赖本工厂。
 */
export function createBrowserIdGenerator(): IdGenerator {
  return {
    next(): string {
      return globalThis.crypto.randomUUID();
    },
  };
}

/** 测试/默认时钟兜底（生产由调用方注入 Clock；缺省 Date.now）。 */
export function defaultClock(): Clock {
  return { now: () => Date.now() };
}
