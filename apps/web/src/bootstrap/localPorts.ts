/**
 * ADR-0011 中归属 apps/web 的端口最小实现（DEV5-03 装配占位层）。
 *
 * - ConstantMerchantContext / DisabledWorkbenchNavigation：TC-SHL-003/004
 *   在本任务即需要的真实最小实现；
 * - LocalAiGeneration / UnsupportedRenderService：ADR-0011 §3.3/3.4 指定
 *   落在 apps/web 的确定性占位服务，无 UI 调用方（面板在 DEV3-04）；
 * - storage/media/audio 三端口实现归属基础设施包（DEV4-03/DEV4-01/DEV3），
 *   包尚未创建，在 ./bootstrap.ts 的 AppServices 中以 null 显式留位。
 */
import { DEMO_MERCHANT } from '@hrvs/core';
import type {
  AiGenerationPort,
  AiPlaceholderInput,
  AiPlaceholderResult,
  MerchantInfo,
  MerchantContextPort,
  NavigationPort,
  RenderJobResult,
  RenderPort,
} from '@hrvs/core';

/** FR-01-4：P1 固定演示商家，只读、无切换 UI（ADR-0011 §3.5）。 */
export class ConstantMerchantContext implements MerchantContextPort {
  getMerchant(): MerchantInfo {
    return DEMO_MERCHANT;
  }
}

/** FR-01-2/OQ-1=A：P1 无 #home；goWorkbench 是未来接工作台的唯一封装。 */
export class DisabledWorkbenchNavigation implements NavigationPort {
  goWorkbench(): void {
    // 禁用按钮不产生点击；保留端口方法作为唯一路由契约点（ADR-0011 §3.7）。
  }
}

/** FR-12：确定性本地占位片段（prompt + 固定 5000ms），不联网、不调模型。 */
export class LocalAiGeneration implements AiGenerationPort {
  async generatePlaceholder(
    input: AiPlaceholderInput,
  ): Promise<AiPlaceholderResult> {
    const prompt = input.prompt.trim();
    return {
      kind: 'ai-placeholder',
      name: prompt.length > 0 ? prompt : 'AI 示例片段',
      prompt: input.prompt,
      durationMs: 5000,
    };
  }
}

/** 渲染在 P1 显式 unsupported；导出编辑方案 JSON 走 @hrvs/io（DEV4-03）。 */
export class UnsupportedRenderService implements RenderPort {
  // 实现面比端口少一个形参是合法可赋值；P1 不读取渲染输入（ADR-0011 §3.4）。
  async createRenderJob(): Promise<RenderJobResult> {
    return { status: 'unsupported' };
  }
}
