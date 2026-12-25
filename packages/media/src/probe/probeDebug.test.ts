import { describe, expect, it } from 'vitest';
import { ProbeMediaDriver } from './ProbeMediaDriver';
import { ScriptedProbeDriver } from './scriptedProbeDriver';
import { createProbeDebugBindings } from './probeDebug';

describe('createProbeDebugBindings（TSR-2/TSR-12 debug 只读面）', () => {
  it('probeActivity 透传驱动计数；probeTimeoutMs 只读暴露生效超时', async () => {
    const driver = new ProbeMediaDriver({
      inner: new ScriptedProbeDriver('normal'),
    });
    const debug = createProbeDebugBindings(driver);

    expect(debug.probeActivity()).toEqual({ active: 0, peakActive: 0 });
    expect(debug.probeTimeoutMs()).toBe(10_000);

    await driver.probe({}, new AbortController().signal);
    expect(debug.probeActivity()).toEqual({ active: 0, peakActive: 1 });
  });

  it('测试构建驱动的绑定暴露压缩超时 200（两构建值可区分，TSR-12）', () => {
    const testDriver = new ProbeMediaDriver({
      inner: new ScriptedProbeDriver('never'),
      testHooks: true,
    });
    const debug = createProbeDebugBindings(testDriver);
    expect(debug.probeTimeoutMs()).toBe(200);
  });
});
