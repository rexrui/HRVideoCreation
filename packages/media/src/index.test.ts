import { describe, expect, it } from 'vitest';
import * as Media from './index';

/**
 * 公共 barrel 冒烟：确保所有导出在运行时可解析（无坏 re-export），
 * 并锁定 DEV4-01 对外 API 面（probe/seam + ObjectURL 注册表/组合工厂）。
 */
describe('@hrvs/media public barrel', () => {
  it('导出探测编排/真实驱动/归类/并发/白名单/钩子全部符号', () => {
    expect(typeof Media.classifyProbeMetadata).toBe('function');
    expect(typeof Media.normalizeDimension).toBe('function');

    expect(typeof Media.ProbeMediaDriver).toBe('function');
    expect(typeof Media.BrowserMediaProbeDriver).toBe('function');
    expect(typeof Media.DomVideoElementFactory).toBe('function');
    expect(typeof Media.ScriptedProbeDriver).toBe('function');
    expect(typeof Media.SlowProbeDriver).toBe('function');
    expect(typeof Media.Semaphore).toBe('function');
    expect(typeof Media.ProbeActivityCounter).toBe('function');

    expect(typeof Media.resolveProbeTimeoutMs).toBe('function');
    expect(typeof Media.resolveProbeRuntimeConfig).toBe('function');
    expect(typeof Media.isProbeDriverOverride).toBe('function');
    expect(typeof Media.readBootstrapProbeOverride).toBe('function');
    expect(typeof Media.createProbeDriverForOverride).toBe('function');
    expect(typeof Media.createProbeDebugBindings).toBe('function');

    // 拆分 2/2：ObjectURL 注册表 + 浏览器 URL 收口 + 默认组合工厂
    expect(typeof Media.ObjectUrlRegistry).toBe('function');
    expect(typeof Media.BrowserObjectUrlFactory).toBe('function');
    expect(typeof Media.createBrowserProbeMediaDriver).toBe('function');

    expect(Media.PROBE_DRIVER_OVERRIDES).toEqual([
      'normal',
      'infinity',
      'error',
      'slow',
      'never',
    ]);
    expect(Media.TEST_PROBE_TIMEOUT_MS).toBe(200);
    expect(Media.SLOW_PROBE_DELAY_MS).toBe(2200);
  });

  it('barrel 导出的工厂可端到端跑通 normal 探测（公共 API 集成冒烟）', async () => {
    const driver = new Media.ProbeMediaDriver({
      inner: new Media.ScriptedProbeDriver('normal', {
        durationSeconds: 7.9997,
      }),
    });
    const result = await driver.probe({}, new AbortController().signal);
    expect(result).toEqual({
      outcome: 'ready',
      durationMs: 8000,
      width: null,
      height: null,
    });
    expect(driver.probeActivity()).toEqual({ active: 0, peakActive: 1 });
  });

  it('组合工厂 + 注册表经 barrel 可用（override 组合与真实 URL 收口）', async () => {
    const driver = Media.createBrowserProbeMediaDriver({
      override: 'infinity',
      testHooks: true,
    });
    expect(driver.timeoutMs).toBe(200);
    await expect(
      driver.probe({}, new AbortController().signal),
    ).resolves.toMatchObject({ outcome: 'unknown-duration' });

    const registry = new Media.ObjectUrlRegistry({ unloadTarget: null });
    const url = registry.retain(
      'media_barrel00-1111-4111-8111-111111111111',
      new Blob(['barrel']),
    );
    expect(url.startsWith('blob:')).toBe(true);
    expect(registry.liveUrlCount()).toBe(1);
    registry.release('media_barrel00-1111-4111-8111-111111111111');
    expect(registry.liveUrlCount()).toBe(0);
  });
});
