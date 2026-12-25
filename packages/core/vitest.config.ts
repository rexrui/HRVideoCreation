import { defineConfig } from 'vitest/config';

/**
 * 覆盖率门控开关（SA-03 评审 P1-3 / 数据契约 §14 / PM03-L7）。
 *
 * 阈值数值按根 vitest.coverage-presets.ts 的 COVERAGE_THRESHOLDS_BY_PACKAGE['@hrvs/core']
 * 写定（lines/statements/functions ≥80、branches ≥75）。
 *
 * DEV1-02 PR1（L7）按任务书把本常量翻为 true：阈值即时阻断。
 * 破阈即红证据见 PR1 描述（故意新增无测试导出 → 包内 coverage run 退出码 1）。
 * 注意：根 `pnpm test:unit` 走 vitest workspace 合并覆盖率，per-project
 * thresholds 在 workspace 模式不被求值（M0 既有接线缺口，已提 SA-04），
 * 包内 `vitest run --coverage` 与 CI 修复后的 project 级调用为本门控执行点。
 */
const COVERAGE_GATE = true;

export default defineConfig({
  test: {
    environment: 'node', // 内核零 DOM（ADR-0006 §2 表）
    include: ['src/**/*.test.ts'],
    coverage: {
      provider: 'v8',
      reporter: ['text', 'text-summary', 'html', 'json-summary'],
      // tsc -b 产出的 dist-types/ 与 coverage/ 均为生成物，禁止计入分母。
      exclude: [
        '**/node_modules/**',
        '**/dist/**',
        '**/dist-types/**',
        '**/coverage/**',
        '**/*.test.ts',
        '**/*.spec.ts',
        '**/*.d.ts',
        'vitest.config.ts',
      ],
      thresholds: COVERAGE_GATE
        ? { lines: 99, statements: 99, functions: 99, branches: 99 }
        : undefined,
    },
  },
});
