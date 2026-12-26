import type { ProbeResult } from '@hrvs/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ScriptedProbeDriver } from './scriptedProbeDriver';
import { SLOW_PROBE_DELAY_MS } from './probeConfig';

afterEach(() => {
  vi.useRealTimers();
});

describe('ScriptedProbeDriver 五档（契约 §12.3 白名单名）', () => {
  it('normal：默认脚本 8s → ready 8000ms', async () => {
    const d = new ScriptedProbeDriver('normal');
    await expect(
      d.probe({}, new AbortController().signal),
    ).resolves.toMatchObject({ outcome: 'ready', durationMs: 8000 });
  });

  it('normal 可脚本化 ε 秒数 7.9997 → 边界取整 8000（§5.4-4）', async () => {
    const d = new ScriptedProbeDriver('normal', {
      durationSeconds: 7.9997,
      width: 1920,
      height: 1080,
    });
    const r = await d.probe({}, new AbortController().signal);
    expect(r).toEqual({
      outcome: 'ready',
      durationMs: 8000,
      width: 1920,
      height: 1080,
    });
  });

  it('infinity：+Infinity → unknown-duration（替换式 fake）', async () => {
    const d = new ScriptedProbeDriver('infinity');
    const r = await d.probe({}, new AbortController().signal);
    expect(r).toMatchObject({ outcome: 'unknown-duration' });
    expect((r as Extract<ProbeResult, { outcome: 'ready' }>).outcome).not.toBe(
      'ready',
    );
  });

  it('error：替换式返回 failed(decode-error)', async () => {
    const d = new ScriptedProbeDriver('error');
    await expect(d.probe({}, new AbortController().signal)).resolves.toEqual({
      outcome: 'failed',
      reason: 'decode-error',
    });
  });

  it('never：不 settle；abort 后以 AbortError 结束', async () => {
    const d = new ScriptedProbeDriver('never');
    const ac = new AbortController();
    const p = d.probe({}, ac.signal);
    const settled = await Promise.race([
      p.then(() => 'settled'),
      new Promise((r) => setTimeout(() => r('pending'), 20)),
    ]);
    expect(settled).toBe('pending');
    ac.abort();
    await expect(p).rejects.toMatchObject({ name: 'AbortError' });
  });

  it('never 遇到预先 abort 的 signal → AbortError', async () => {
    const d = new ScriptedProbeDriver('never');
    await expect(d.probe({}, AbortSignal.abort())).rejects.toMatchObject({
      name: 'AbortError',
    });
  });

  it('slow：常量固化 2200ms，先出结果后延迟返回（fake timers）', async () => {
    expect(SLOW_PROBE_DELAY_MS).toBe(2200);
    vi.useFakeTimers();
    const d = new ScriptedProbeDriver('slow', { durationSeconds: 12 });
    const p = d.probe({}, new AbortController().signal);
    await vi.advanceTimersByTimeAsync(2199);
    // 2199ms 时仍未返回（固定延迟 2200）。
    const stillPending = await Promise.race([
      p.then(() => 'done'),
      Promise.resolve('waiting'),
    ]);
    expect(stillPending).toBe('waiting');
    await vi.advanceTimersByTimeAsync(1);
    await expect(p).resolves.toMatchObject({
      outcome: 'ready',
      durationMs: 12000,
    });
  });

  it('slow 可用小延迟（真实时钟）保持「结果 + 延迟」顺序', async () => {
    const d = new ScriptedProbeDriver('slow', {
      durationSeconds: 3,
      slowDelayMs: 20,
    });
    const t0 = Date.now();
    const r = await d.probe({}, new AbortController().signal);
    expect(Date.now() - t0).toBeGreaterThanOrEqual(15);
    expect(r).toMatchObject({ outcome: 'ready', durationMs: 3000 });
  });
});
