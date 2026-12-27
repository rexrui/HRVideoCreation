import { describe, expect, it } from 'vitest';
import { classifyProbeMetadata, normalizeDimension } from './classify';

/**
 * 探测边界取整/四态归类单测（契约 §5.4「QA-1 Q2」；TC-IMP-007 ε 素材；DEV4-01 必补）。
 * 唯一取整规则 Math.round(seconds*1000)，禁止写入浮点秒或截断值。
 */
describe('classifyProbeMetadata — §5.4 取整与四态', () => {
  it('ε 素材：Chrome 把 8000ms 报成 7.9997s → Math.round 为 8000（TC-IMP-007）', () => {
    const r = classifyProbeMetadata({ durationSeconds: 7.9997 });
    expect(r).toEqual({
      outcome: 'ready',
      durationMs: 8000,
      width: null,
      height: null,
    });
  });

  it('7.9994s → 7999ms（四舍五入，非截断 7999.x）', () => {
    expect(classifyProbeMetadata({ durationSeconds: 7.9994 })).toMatchObject({
      outcome: 'ready',
      durationMs: 7999,
    });
  });

  it('0.5ms 边界按 Math.round 正半轴规则：0.0005s → round(0.5)=1', () => {
    // Math.round(0.5) === 1（正半轴 +0.5 向上）；0.0004s → round(0.4)=0 → failed。
    expect(classifyProbeMetadata({ durationSeconds: 0.0005 })).toMatchObject({
      outcome: 'ready',
      durationMs: 1,
    });
    expect(classifyProbeMetadata({ durationSeconds: 0.0004 })).toEqual({
      outcome: 'failed',
      reason: 'invalid-duration',
    });
  });

  it('常规 12.3456s → 12346ms；12s → 12000ms（整数毫秒）', () => {
    expect(classifyProbeMetadata({ durationSeconds: 12.3456 })).toMatchObject({
      outcome: 'ready',
      durationMs: 12346,
    });
    expect(classifyProbeMetadata({ durationSeconds: 12 })).toMatchObject({
      outcome: 'ready',
      durationMs: 12000,
    });
  });

  it('+Infinity → unknown-duration（不是 failed，不写 Infinity），保留尺寸', () => {
    const r = classifyProbeMetadata({
      durationSeconds: Number.POSITIVE_INFINITY,
      width: 1920,
      height: 1080,
    });
    expect(r).toEqual({
      outcome: 'unknown-duration',
      width: 1920,
      height: 1080,
    });
    expect('durationMs' in r).toBe(false);
  });

  it.each([
    ['NaN', Number.NaN],
    ['-Infinity', Number.NEGATIVE_INFINITY],
    ['0', 0],
    ['负值', -3.2],
  ])('%s → failed(invalid-duration)，不写伪时长', (_label, seconds) => {
    expect(classifyProbeMetadata({ durationSeconds: seconds })).toEqual({
      outcome: 'failed',
      reason: 'invalid-duration',
    });
  });

  it('ready 结果 durationMs 恒为正整数', () => {
    for (const s of [0.001, 0.9999, 300.25, 7999.7 / 1000]) {
      const r = classifyProbeMetadata({ durationSeconds: s });
      if (r.outcome === 'ready') {
        expect(Number.isInteger(r.durationMs)).toBe(true);
        expect(r.durationMs).toBeGreaterThan(0);
      }
    }
  });
});

describe('normalizeDimension', () => {
  it('正整数/正浮点 → 四舍五入整数', () => {
    expect(normalizeDimension(1280)).toBe(1280);
    expect(normalizeDimension(1920.4)).toBe(1920);
    expect(normalizeDimension(1080.6)).toBe(1081);
  });
  it('0/负数/NaN/Infinity/null/undefined → null（不写 0 尺寸）', () => {
    for (const v of [
      0,
      -1,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      null,
      undefined,
    ]) {
      expect(normalizeDimension(v)).toBeNull();
    }
  });
});
