/**
 * 覆盖率硬阈值预设（SA-03 §2.7 / ADR-0006 §2.1）。
 *
 * 现状（DEV5-01 / M0）：阈值**数值已写定但不激活**——依据甲SA 对 SA-03 的
 * 裁决② 与 P1-3：阈值在 DEV1-02 内核测试 PR 的**同一个 PR** 激活并由甲SA
 * 核对，无阈值窗口不延伸；M0 只要求 unit 真实运行 + coverage 报告/artifact
 * 存在。禁止 --passWithNoTests（SA-03 评审 P1-1），M0 已有真实单测：
 *   - apps/web：EditorShell 渲染冒烟、dnd-kit 键盘排序（happy-dom）；
 *   - packages/constants：numeric 常量断言（node 零 DOM）。
 *
 * 激活机制以 SA-02 已落地的 packages/constants/vitest.config.ts 为准
 * （包内 COVERAGE_GATE 布尔，DEV1-02 PR 翻为 true 即启用 thresholds）；
 * packages/core 落地时复制同一模式，数值取下列预设：
 *
 *   COVERAGE_THRESHOLDS_BY_PACKAGE['@hrvs/core'] = {
 *     lines: 80, statements: 80, functions: 80, branches: 75,
 *   }
 *
 * DEV1-02 验收：
 *   1. constants/core 包配置 COVERAGE_GATE = true（thresholds 取本预设）；
 *   2. 本地 pnpm test:unit -- --coverage 自证达标；
 *   3. SA-03 §2.11 第 12 条：给 core 加无测试函数使行覆盖跌破 80%，贴红 run。
 *
 * media/storage/audio/io M0 不设阈值（media 70% 待 DEV4-01 QA 左移评审后固化）。
 */
export const COVERAGE_THRESHOLDS_BY_PACKAGE = {
  '@hrvs/core': {
    lines: 80,
    statements: 80,
    functions: 80,
    branches: 75,
  },
  '@hrvs/constants': {
    lines: 90,
    statements: 90,
    functions: 90,
    branches: 90,
  },
} as const;
