/**
 * AiGenerationPort（数据契约 §9.3；实现 apps/web：LocalAiGeneration）。
 * 确定性占位返回，不联网、不调模型；不做 generateAsset/重试/计费/流式/队列。
 */

export interface AiPlaceholderInput {
  readonly prompt: string;
}
export interface AiPlaceholderResult {
  readonly kind: 'ai-placeholder';
  readonly name: string;
  readonly prompt: string;
  readonly durationMs: 5000;
}

export interface AiGenerationPort {
  generatePlaceholder(input: AiPlaceholderInput): Promise<AiPlaceholderResult>;
}
