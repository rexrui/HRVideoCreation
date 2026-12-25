import { defineConfig, devices } from '@playwright/test';

/**
 * Playwright 三 project（SA-03 §2.9 / ADR-0006 §2.5）：
 * - chromium：ubuntu + Playwright 自带 chromium，**全量**，必过；
 * - chrome：ubuntu + 系统 stable channel，仅 @p0（CI matrix 传 --grep @p0）；
 * - msedge：windows-latest + 系统预装 Edge channel，仅 @p0。
 * 测生产构建（vite preview），不测 dev server；本地需先 pnpm build。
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
  webServer: {
    command: 'pnpm preview',
    cwd: 'apps/web',
    url: 'http://localhost:4173',
    reuseExistingServer: !process.env.CI,
    timeout: 60_000,
  },
});
