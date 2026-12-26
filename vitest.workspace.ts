import { defineWorkspace } from 'vitest/config';

/**
 * Vitest workspace（SA-03 §2.7）：
 * - apps/web：happy-dom + Testing Library 组件测试（apps/web/vitest.config.ts）；
 * - packages/*：各包自带 vitest.config.ts，node 环境零 DOM；
 *   SA-02/DEV1-02 包落地时加配置即自动纳入，无需改本文件。
 *
 * 覆盖率硬阈值预设见 vitest.coverage-presets.ts，激活时点见该文件注释
 * （甲SA 裁决② / P1-3：DEV1-02 同一 PR 激活，M0 不启用数值门禁）。
 */
export default defineWorkspace([
  'apps/web/vitest.config.ts',
  'packages/*/vitest.config.ts',
]);
