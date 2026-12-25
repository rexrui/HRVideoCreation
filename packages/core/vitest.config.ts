import { defineConfig } from 'vitest/config';

/**
 * 覆盖率门控开关（SA-03 评审 P1-3 / 数据契约 §14）。
 *
 * 阈值数值按根 vitest.coverage-presets.ts 的 COVERAGE_THRESHOLDS_BY_PACKAGE['@hrvs/core']
 * 写定（lines/statements/functions ≥80、branches ≥75）。M0 骨架期门控关闭，
 * DEV1-02 PR 把本常量改为 true 即零改造启用硬阈值，并完成「破阈红 run」举证
 * （SA-03 §2.11 第 12 条）。
 */
const COVERAGE_GATE = false;

export default defineConfig({
  test: {
    environment: 'node', // 内核零 DOM（ADR-0006 §2 表）
    include: ['src/**/*.test.ts'],
    coverage: {
      provider: 'v8',
      reporter: ['text', 'text-summary', 'html', 'json-summary'],
      thresholds: COVERAGE_GATE
        ? { lines: 80, statements: 80, functions: 80, branches: 75 }
        : undefined,
    },
  },
});
