import { defineConfig, devices } from '@playwright/test';

/**
 * Playwright 三 project（SA-03 §2.9 / ADR-0006 §2.5）：
 * - chromium：ubuntu + Playwright 自带 chromium，**全量**，必过；
 * - chrome：ubuntu + 系统 stable channel，仅 @p0（CI matrix 传 --grep @p0）；
 * - msedge：windows-latest + 系统预装 Edge channel，仅 @p0。
 *
 * TSR-4 双 webServer（QA2-02 注入类用例前置）：
 * - 4173 生产 preview（apps/web/dist，CI 用 build job 的 web-dist artifact），
 *   默认 baseURL，既有全部用例跑它；
 * - 4174 测试构建 preview（apps/web/dist-test，`vite build --mode testhooks`
 *   嵌入 VITE_TEST_HOOKS=1，probeConfig 压缩超时 200ms / override / scenario）。
 *   测试构建在 webServer 命令内现场构建，**不作为 artifact 归档**（CI 只传 web-dist）。
 *   QA2-02 的 override/scenario/压缩超时用例以
 *   `test.use({ baseURL: PREVIEW_TEST_URL })`（e2e/qa2/constants.ts）或
 *   @testhooks project/grep 分流到 4174；非注入类用例仍走 4173。
 * e2e-large（大 fixture/性能）仅 schedule / workflow_dispatch，非门禁。
 */
export default defineConfig({
  testDir: './e2e',
  timeout: 30_000,
  expect: { timeout: 5_000 },
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI
    ? [['list'], ['html', { open: 'never', outputDir: 'playwright-report' }]]
    : [['list']],
  use: {
    baseURL: 'http://localhost:4173',
    trace: 'retain-on-failure',
    video: 'retain-on-failure',
  },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
    },
    {
      name: 'chrome',
      use: { ...devices['Desktop Chrome'], channel: 'chrome' },
    },
    {
      name: 'msedge',
      use: { ...devices['Desktop Edge'], channel: 'msedge' },
    },
  ],
  webServer: [
    {
      // 生产构建（无 VITE_TEST_HOOKS；测试钩子分支经 DCE 剔除，契约 §12.2）
      command: 'pnpm preview',
      cwd: 'apps/web',
      url: 'http://localhost:4173',
      reuseExistingServer: !process.env.CI,
      timeout: 60_000,
    },
    {
      // TSR-4：测试构建现场构建（--mode testhooks 读 .env.testhooks）后 preview；
      // dist-test 不归档、不进生产包。命令自带构建，CI 三个 e2e job 无需额外步骤。
      command: 'pnpm build:test && pnpm preview:test',
      cwd: 'apps/web',
      url: 'http://localhost:4174',
      reuseExistingServer: !process.env.CI,
      timeout: 180_000,
    },
  ],
});
