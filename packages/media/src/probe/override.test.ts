import {
  BOOTSTRAP_OVERRIDES_GLOBAL_KEY,
  type MediaProbeDriver,
  type ProbeResult,
} from '@hrvs/core';
import { describe, expect, it, vi } from 'vitest';
import { ScriptedProbeDriver } from './scriptedProbeDriver';
import { SlowProbeDriver } from './slowProbeDriver';
import {
  PROBE_DRIVER_OVERRIDES,
  createProbeDriverForOverride,
  isProbeDriverOverride,
  readBootstrapProbeOverride,
} from './override';

const READY_8000: ProbeResult = {
  outcome: 'ready',
  durationMs: 8000,
  width: null,
  height: null,
};

describe('§12.3 白名单（仅 5 字符串名，不接受载荷）', () => {
  it('白名单恰为 normal/infinity/error/slow/never', () => {
    expect([...PROBE_DRIVER_OVERRIDES]).toEqual([
      'normal',
      'infinity',
      'error',
      'slow',
      'never',
    ]);
  });

  it.each(PROBE_DRIVER_OVERRIDES)('isProbeDriverOverride(%s)=true', (name) => {
    expect(isProbeDriverOverride(name)).toBe(true);
  });

  it.each([
    undefined,
    null,
    '',
    'NORMAL',
    'Slow',
    'slow ',
    'fast',
    123,
    true,
    ['slow'],
    { mode: 'slow' },
    { probeDriver: 'slow' },
    () => 'slow',
  ])('拒绝非白名单载荷：%p', (value) => {
    expect(isProbeDriverOverride(value)).toBe(false);
  });

  it('readBootstrapProbeOverride 从类 global 对象只读消费一次白名单名', () => {
    const g = {
      [BOOTSTRAP_OVERRIDES_GLOBAL_KEY]: { probeDriver: 'slow' },
    };
    expect(readBootstrapProbeOverride(g)).toBe('slow');
  });

  it('缺键/非对象 bag/非法 probeDriver（载荷、函数、未知字符串）→ undefined 走真实路径', () => {
    expect(readBootstrapProbeOverride({})).toBeUndefined();
    expect(
      readBootstrapProbeOverride({
        [BOOTSTRAP_OVERRIDES_GLOBAL_KEY]: null,
      }),
    ).toBeUndefined();
    expect(
      readBootstrapProbeOverride({
        [BOOTSTRAP_OVERRIDES_GLOBAL_KEY]: 'slow',
      }),
    ).toBeUndefined();
    for (const bad of [
      { probeDriver: { name: 'slow', delay: 1 } },
      { probeDriver: () => 'slow' },
      { probeDriver: 'bogus' },
      { probeDriver: 42 },
      {},
    ]) {
      expect(
        readBootstrapProbeOverride({
          [BOOTSTRAP_OVERRIDES_GLOBAL_KEY]: bad,
        }),
      ).toBeUndefined();
    }
  });
});

describe('createProbeDriverForOverride 组合', () => {
  const real: MediaProbeDriver = {
    probe: vi.fn(async () => READY_8000),
  };

  it('normal 直接返回真实驱动（同一引用，无包装）', () => {
    expect(createProbeDriverForOverride('normal', { real })).toBe(real);
  });

  it('slow = SlowProbeDriver 包真实驱动：真实结果后固定延迟（TSR-1）', async () => {
    const wrapped = createProbeDriverForOverride('slow', {
      real,
      slowDelayMs: 15,
    });
    expect(wrapped).toBeInstanceOf(SlowProbeDriver);
    const t0 = Date.now();
    const result = await wrapped.probe(
      { name: 'F-L.mp4' },
      new AbortController().signal,
    );
    expect(Date.now() - t0).toBeGreaterThanOrEqual(10);
    expect(result).toBe(READY_8000); // 真实驱动结果原样返回（时长取自文件）
    expect(real.probe).toHaveBeenCalledTimes(1);
  });

  it('infinity/error/never 为替换式 ScriptedProbeDriver', async () => {
    const inf = createProbeDriverForOverride('infinity', { real });
    const err = createProbeDriverForOverride('error', { real });
    const nev = createProbeDriverForOverride('never', { real });
    expect(inf).toBeInstanceOf(ScriptedProbeDriver);
    expect(err).toBeInstanceOf(ScriptedProbeDriver);
    expect(nev).toBeInstanceOf(ScriptedProbeDriver);

    await expect(
      inf.probe({}, new AbortController().signal),
    ).resolves.toMatchObject({ outcome: 'unknown-duration' });
    await expect(err.probe({}, new AbortController().signal)).resolves.toEqual({
      outcome: 'failed',
      reason: 'decode-error',
    });
  });
});
