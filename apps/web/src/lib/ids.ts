/**
 * app 层块 id 生成兜底（M1.5-A2）：Inspector 等不经 services.ids 的隔离组件
 * 使用与 timelineCommands.defaultCreateTimelineClipId 同口径的 crypto.randomUUID，
 * 调用方按需加 `blk_` 前缀并断言为 core 的 BlockId 品牌类型。
 *
 * 组合根内的正式路径仍优先使用 AppServices.ids（可注入/可测）；本助手只用于
 * 组件自托管（ClipInspector 单测仅注入 kernel 的场景）。
 */
let fallbackSequence = 0;

export function createAppUuid(): string {
  fallbackSequence += 1;
  const randomUuid = globalThis.crypto?.randomUUID?.();
  return (
    randomUuid ??
    `00000000-0000-4000-8000-${String(fallbackSequence).padStart(12, '0')}`
  );
}
