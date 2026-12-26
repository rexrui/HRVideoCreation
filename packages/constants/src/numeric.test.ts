import { describe, expect, it } from 'vitest';

import {
  AUTOSAVE_DEBOUNCE_MS,
  BATCH_DURATION_MARGIN_MS,
  CAPTION_DEFAULT_POS_X,
  CAPTION_DEFAULT_POS_Y,
  CAPTION_EDGE_MARGIN,
  DEFAULT_AI_CLIP_NAME,
  DEFAULT_CAPTION_DURATION_MS,
  DEFAULT_CAPTION_TEXT,
  DEFAULT_CLIP_VOLUME,
  DEFAULT_VOLUME,
  MAX_PROJECT_NAME_CHARS,
  MIN_BLOCK_DURATION_MS,
  PROBE_CONCURRENCY,
  PROBE_TIMEOUT_MS,
  PROVISIONAL_DURATION_MS,
  SAVED_PROJECT_LRU,
  SNAP_DISTANCE_PX,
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

  it('M1.5 多轨块常量冻结（PRD §B2.2）', () => {
    expect(MIN_BLOCK_DURATION_MS).toBe(200);
    expect(SNAP_DISTANCE_PX).toBe(8);
    expect(DEFAULT_CAPTION_DURATION_MS).toBe(3_000);
    expect(CAPTION_DEFAULT_POS_X).toBe(0.5);
    expect(CAPTION_DEFAULT_POS_Y).toBe(0.78);
    expect(CAPTION_EDGE_MARGIN).toBe(0.04);
    // 片段原音/分离块默认 100，与配乐背景配比默认 35 语义不同（PRD §B4）。
    expect(DEFAULT_CLIP_VOLUME).toBe(100);
    expect(DEFAULT_VOLUME).toBe(35);
  });
});
