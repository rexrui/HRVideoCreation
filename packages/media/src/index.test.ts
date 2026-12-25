import { describe, expect, it } from 'vitest';
import * as Media from './index';

/**
 * 公共 barrel 冒烟：确保所有导出在运行时可解析（无坏 re-export），
 * 并锁定 DEV4-01(1/2) probe/seam 对外 API 面（ObjectURL 注册表在 2/2 追加）。
 */
describe('@hrvs/media public barrel（probe 部分）', () => {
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
});
