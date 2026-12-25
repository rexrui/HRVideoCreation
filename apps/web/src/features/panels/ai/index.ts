/**
 * features/panels/ai 公共出口（DEV3-04(2/2)）。
 * DEV5-04 组合根只从本 barrel 引入 AI 面板与占位片段工厂。
 *
 * 组合根接线提示（bootstrap 归 DEV5-04）：AiGenerationPort 的 P1 实现
 * LocalAiGeneration 已在 apps/web/src/bootstrap/localPorts.ts 落地并由
 * createDefaultServices().ai 提供，AiPanel 缺省经 ServicesContext 消费，
 * 一般无需额外装配；测试经 ai prop 注入 fake。
 */
export { AiPanel } from './AiPanel';
export type { AiPanelProps } from './AiPanel';
export {
  AI_DEFAULT_CLIP_NAME,
  AI_PLACEHOLDER_DURATION_MS,
  createAiPlaceholderClip,
  createBrowserClipId,
} from './createAiPlaceholderClip';
export type { CreateAiPlaceholderClipInput } from './createAiPlaceholderClip';
