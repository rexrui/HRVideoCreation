/**
 * AI 占位片段工厂（FR-12-2；Q1-03 AI-03；数据契约 §1.2 Clip 模型）。
 *
 * 面板不直接 new 内核模型以外的基础设施；Clip 是 @hrvs/core 导出的纯类型，
 * 本工厂产出可直接喂 createAddClipsCommand 的合法 ai-placeholder Clip：
 * - kind='ai-placeholder'、mediaId=null、无 Blob/src；
 * - 固定 5000ms（AiGenerationPort 结果 durationMs 同值，二者一致）；
 * - 名称：trim 后描述非空→该文本；空→冻结默认名「AI生成示例」（无空格，
 *   Q1 AI-03/FR-12-2 逐字；注意 bootstrap LocalAiGeneration 的 'AI 示例片段'
 *   是端口占位返回值，片段名以面板契约为准）；
 * - id 由注入的 IdGenerator 或浏览器 crypto.randomUUID 生成（前缀 clip_）。
 */
import { DEFAULT_CLIP_VOLUME } from '@hrvs/constants';
import { ID_PREFIXES } from '@hrvs/core';
import type { Clip, ClipId } from '@hrvs/core';

/** Q1-03 AI-03 / FR-12-2 冻结默认片段名（trim 后为空时使用）。 */
export const AI_DEFAULT_CLIP_NAME = 'AI生成示例';

/** FR-12-2：AI 占位片段固定时长 5000ms。 */
export const AI_PLACEHOLDER_DURATION_MS = 5000;

/** 浏览器侧 clip id 生成（IdGenerator seam 的应用层默认实现；测试注入确定性 id）。 */
export function createBrowserClipId(): ClipId {
  return `${ID_PREFIXES.clip}${crypto.randomUUID()}` as ClipId;
}

export interface CreateAiPlaceholderClipInput {
  readonly id: ClipId;
  /** 描述原文；工厂内部再 trim 一次（调用方传 trim 后值亦可）。 */
  readonly prompt: string;
  /** 显式名称覆盖；缺省按 FR-12-2 规则由 prompt 派生。 */
  readonly name?: string | undefined;
  readonly durationMs?: number | undefined;
}

/** 构造一条合法 AI 占位 Clip（纯函数；不调端口、不产生历史，历史由命令负责）。 */
export function createAiPlaceholderClip(
  input: CreateAiPlaceholderClipInput,
): Clip {
  const prompt = input.prompt.trim();
  const name =
    input.name ?? (prompt.length > 0 ? prompt : AI_DEFAULT_CLIP_NAME);
  const durationMs = input.durationMs ?? AI_PLACEHOLDER_DURATION_MS;

  return {
    id: input.id,
    kind: 'ai-placeholder',
    name,
    trim: { sourceStartMs: 0, sourceEndMs: durationMs },
    mediaId: null,
    aiPrompt: prompt,
    trimState: 'untrimmed',
    trimAdjustedByProbe: false,
    clipVolume: DEFAULT_CLIP_VOLUME,
    clipMuted: false,
  };
}
