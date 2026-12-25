import { describe, expect, it } from 'vitest';

import { createDefaultServices } from './bootstrap';

// ADR-0011 六端口 + NavigationPort 接缝的最小装配占位（DEV5-03）。
describe('createDefaultServices（ADR-0011 装配占位）', () => {
  const services = createDefaultServices();

  it('七个服务键齐备，基础设施三端口在本任务为 null 留位', () => {
    expect(Object.keys(services).sort()).toEqual(
      [
        'ai',
        'audio',
        'media',
        'merchant',
        'navigation',
        'render',
        'storage',
      ].sort(),
    );
    // 存储/媒体/音频实现归属 DEV4-03/DEV4-01/DEV3（基础设施包尚未创建）
    expect(services.storage).toBeNull();
    expect(services.media).toBeNull();
    expect(services.audio).toBeNull();
  });

  it('MerchantContext 默认返回演示商家（FR-01-4 / TC-SHL-003）', () => {
    expect(services.merchant.getMerchant()).toEqual({
      id: 'demo',
      name: '演示商家',
    });
  });

  it('NavigationPort.goWorkbench 为存在的 no-op 封装（OQ-1 / TC-SHL-004）', () => {
    expect(typeof services.navigation.goWorkbench).toBe('function');
    expect(() => services.navigation.goWorkbench()).not.toThrow();
  });

  it('AiGeneration 为确定性占位：固定 kind 与 5000ms', async () => {
    const result = await services.ai.generatePlaceholder({ prompt: '  示例 ' });
    expect(result).toEqual({
      kind: 'ai-placeholder',
      name: '示例',
      prompt: '  示例 ',
      durationMs: 5000,
    });
  });

  it('RenderPort 显式返回 unsupported', async () => {
    const result = await services.render.createRenderJob(
      {} as Parameters<typeof services.render.createRenderJob>[0],
    );
    expect(result).toEqual({ status: 'unsupported' });
  });
});
