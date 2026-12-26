/**
 * 导出不可变快照与租约集合（M1.5-C3；PRD §B1.8；ADR-0012 §5.3）。
 *
 * - {@link createExportProjectSnapshot}：启动时对活动 doc 做深拷贝纯数据，
 *   渲染器/混音器只持有快照，后续编辑（本期模态锁定，M2 放开后同理）不污染
 *   作业输入；与 toExportProjectDTO 同为「纯数据拷贝」口径，但保留渲染所需
 *   全部 Project 字段（trim/volume/muted/块坐标等）。
 * - {@link collectExportMediaIds}：从调度结果收集本次作业需要 retain 的
 *   全部 mediaId（主轨片段 + 原音/分离音频段；配乐为合成器无 mediaId），
 *   去重；C3 作业编排对每个 id 做一次 registry.retain，finally 恰好 release。
 */
import type { MediaId, Project } from '@hrvs/core';

import type { ExportSchedule } from './schedule';

/**
 * 深拷贝工程纯数据。Project 全部字段为 JSON 可序列化的字面量/数组/对象
 * （无函数/Map/类实例），优先 structuredClone（浏览器与 Node 22 均可用），
 * 极端环境回退 JSON 往返（同时剥离任何意外的非数据字段，符合 DTO 同款口径）。
 */
export function createExportProjectSnapshot(doc: Project): Project {
  if (typeof structuredClone === 'function') {
    return structuredClone(doc);
  }
  return JSON.parse(JSON.stringify(doc)) as Project;
}

/**
 * 收集调度实际引用的 mediaId（稳定去重顺序：视频帧对应片段 → 音频段）。
 * 帧只携带 clipId，故经快照 clips 映射 mediaId；音频段自带 mediaId。
 */
export function collectExportMediaIds(
  snapshot: Project,
  schedule: ExportSchedule,
): MediaId[] {
  const ids: MediaId[] = [];
  const seen = new Set<MediaId>();
  const add = (id: MediaId | null | undefined): void => {
    if (id === null || id === undefined) return;
    if (seen.has(id)) return;
    seen.add(id);
    ids.push(id);
  };

  const clipMediaById = new Map(
    snapshot.clips.map((clip) => [clip.id, clip.mediaId] as const),
  );
  for (const frame of schedule.frames) {
    add(clipMediaById.get(frame.clipId));
  }
  for (const segment of schedule.audioSegments) {
    if (segment.kind === 'music') continue;
    add(segment.mediaId);
  }
  return ids;
}
