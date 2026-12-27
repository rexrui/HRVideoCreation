import { defineConfig } from 'vitest/config';

/**
 * 覆盖率门控开关（SA-03 评审 P1-3 / 契约 §14）。
 *
 * 阈值数值已写定（constants lines/statements/functions/branches ≥90），
 * M0 骨架期门控关闭，DEV1-02 PR 把本常量改为 true 即零改造启用硬阈值
 * （并完成「破阈红 run」举证）。
 */
const COVERAGE_GATE = false;

export default defineConfig({
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
    coverage: {
      provider: 'v8',
      reporter: ['text', 'text-summary', 'html', 'json-summary'],
      thresholds: COVERAGE_GATE
        ? { lines: 90, statements: 90, functions: 90, branches: 90 }
        : undefined,
    },
  },
});
