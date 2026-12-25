import { describe, expect, it } from 'vitest';

import { formatClipDuration, formatRulerLabel } from './timeFormat';

describe('时间轴展示格式化（DEV2-01）', () => {
  it('刻度尺标签输出 MM:SS 短码（FR-08-2）', () => {
    expect(formatRulerLabel(0)).toBe('00:00');
    expect(formatRulerLabel(4000)).toBe('00:04');
    expect(formatRulerLabel(65_000)).toBe('01:05');
    expect(formatRulerLabel(3_599_000)).toBe('59:59');
  });

  it('片段时长为界面秒 1 位小数 x.xs（FR-08-4/TL-10）', () => {
    expect(formatClipDuration(4000)).toBe('4.0s');
    expect(formatClipDuration(4100)).toBe('4.1s');
    expect(formatClipDuration(12_000)).toBe('12.0s');
  });

  it('防御非有限/负值不产生 NaN 文案', () => {
    expect(formatRulerLabel(-100)).toBe('00:00');
    expect(formatClipDuration(-1)).toBe('0.0s');
  });
});
