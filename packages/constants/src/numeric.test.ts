import { describe, expect, it } from 'vitest';

import {
  AUTOSAVE_DEBOUNCE_MS,
  BATCH_DURATION_MARGIN_MS,
  DEFAULT_AI_CLIP_NAME,
  DEFAULT_CAPTION_TEXT,
  DEFAULT_VOLUME,
  MAX_PROJECT_NAME_CHARS,
  PROBE_CONCURRENCY,
  PROBE_TIMEOUT_MS,
  PROVISIONAL_DURATION_MS,
  SAVED_PROJECT_LRU,
  TICK_HARD_LIMIT,
  TIME_TOLERANCE_MS,
} from './numeric';

// SA-03 评审 P1-1：M0 骨架必须有真实单测（非 --passWithNoTests 空转）。
// 本文件由 DEV5-01 为打通 CI 绿灯路径补入，断言归属与维护归 SA-02/契约侧。
describe('@hrvs/constants 数值常量冒烟', () => {
  it('探测并发上限为 4（ADR-0003 §2.7 / 会签 P1-2）', () => {
    expect(PROBE_CONCURRENCY).toBe(4);
  });

  it('关键时长/容差为正整数且满足既定收口值', () => {
    expect(PROBE_TIMEOUT_MS).toBe(10_000);
    expect(PROVISIONAL_DURATION_MS).toBe(5_000);
    expect(BATCH_DURATION_MARGIN_MS).toBe(10);
    expect(TIME_TOLERANCE_MS).toBe(1);
    expect(AUTOSAVE_DEBOUNCE_MS).toBe(1_000);
  });

  it('业务默认值与硬上限与契约定稿一致', () => {
    expect(DEFAULT_VOLUME).toBe(35);
    expect(SAVED_PROJECT_LRU).toBe(20);
    expect(MAX_PROJECT_NAME_CHARS).toBe(50);
    expect(TICK_HARD_LIMIT).toBe(3_000);
  });

  it('默认文案为非空字符串', () => {
    expect(DEFAULT_CAPTION_TEXT.length).toBeGreaterThan(0);
    expect(DEFAULT_AI_CLIP_NAME.length).toBeGreaterThan(0);
  });
});
