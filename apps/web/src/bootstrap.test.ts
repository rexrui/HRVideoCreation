import { describe, expect, it } from 'vitest';

import { createDefaultServices } from './bootstrap';

// DEV5-04：组合根从 DEV5-03 七键占位演进为真实内核 + media/audio 运行时。
describe('createDefaultServices（DEV5-04 真实装配）', () => {
  const services = createDefaultServices({ attachDebugSurface: false });

  it('服务键齐备：内核/端口/媒体注册表/导入与片段命令面', () => {
    expect(Object.keys(services).sort()).toEqual(
      [
        'ai',
        'audio',
        'deleteSelected',
        'dispose',
        'importFiles',
        'kernel',
        'library',
        'media',
        'merchant',
        'moveSelected',
        'navigation',
        'render',
        'splitAtPlayhead',
        'storage',
        'urlRegistry',
      ].sort(),
    );
  });

  it('kernel 为真实编辑器内核：默认空工程、壳默认作品名、历史可用', () => {
    const doc = services.kernel.getDocument();
    expect(doc.clips).toEqual([]);
    expect(doc.name).toBe('新建视频');
    expect(services.kernel.canUndo()).toBe(false);
    expect(typeof services.kernel.dispatch).toBe('function');
    expect(typeof services.kernel.dispatchTransient).toBe('function');
  });

  it('audio 装配为 AudioPreviewPort 面（WebAudioPreview 懒创建 Context）', () => {
    expect(services.audio).not.toBeNull();
    for (const method of ['play', 'stop', 'setVolume', 'onState'] as const) {
      expect(typeof services.audio[method]).toBe('function');
    }
  });

  it('media 端口门面在 LocalFileMediaProvider 缺口期为 null，storage 待 DEV4-03', () => {
    // 驱动/注册表/DEV4-02 导入 facade 已在运行时装配，仅 MediaProvider
    // 门面类（ADR-0011 §3.2）待 @hrvs/media 补齐。
    expect(services.media).toBeNull();
    expect(services.storage).toBeNull();
    expect(typeof services.urlRegistry.retain).toBe('function');
    expect(typeof services.urlRegistry.release).toBe('function');
    expect(typeof services.importFiles).toBe('function');
    expect(typeof services.library.importFiles).toBe('function');
    expect(typeof services.library.addMediaToTimeline).toBe('function');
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

  it('无选中片段时删除/分割命令面返回 ok:false（不抛、不写栈）', () => {
    expect(services.kernel.getSession().selectedClipId).toBeNull();
    expect(services.deleteSelected().ok).toBe(false);
    expect(services.splitAtPlayhead().ok).toBe(false);
    expect(services.moveSelected(-1).ok).toBe(false);
  });
});
