# HR Video Studio（HRVS）

P1 本地优先视频编辑 SPA 的 pnpm monorepo。纯前端、零后端、零运行时联网（OQ-5=A，P1 不搭任何在线托管）。

- 应用：Vite 7 + React 19 + TypeScript 5.9 strict（ADR-0002）
- 包边界：`apps/web → media/storage/audio/io → core → constants`（ADR-0001）
- 质量门禁：typecheck / lint / circular / deps-guard / unit(+coverage) / build(+bundle) / E2E 三 channel（ADR-0009、SA-03《工程环境与CI方案》）

## 环境要求

| 项       | 版本                                                                          |
| -------- | ----------------------------------------------------------------------------- |
| Node.js  | ≥22.11.0（`.nvmrc`=22；CI 用 22.x）                                           |
| pnpm     | 9.x（根 `package.json` 已钉 `packageManager: pnpm@9.15.9+sha512…`，禁止范围） |
| 操作系统 | 本地 macOS；CI ubuntu-latest（windows-latest 仅 msedge project）              |

新机器唯一推荐启用方式（Node 22 自带 corepack）：

```sh
node -v        # v22.11.0 或更高
corepack enable
pnpm -v        # 9.15.9（自动读取 packageManager 字段）
```

`.npmrc` 已设 `engine-strict=true`：Node/pnpm 不满足 engines 时安装直接失败。
统一 `pnpm install --frozen-lockfile`；禁止 npm/yarn（并行 lockfile 已入 `.gitignore`）。

## 确切命令序列（SA-03 §8.3，CI 同源）

```sh
corepack enable
pnpm install --frozen-lockfile

pnpm typecheck                 # tsc -b --force（strict + 5 严格开关）
pnpm lint                      # eslint . --report-unused-disable-directives && prettier --check .
pnpm madge                     # 循环依赖检查（零环）
pnpm check:deps                # 运行时依赖白名单 + 包间边（ADR-0010 §2）
pnpm check:large-files         # tracked 文件零 ≥50MB
pnpm test:unit -- --coverage   # vitest run --coverage（node + happy-dom workspace）
pnpm build                     # vite build（apps/web 生产产物）
pnpm check:bundle              # gzip 求和门禁 310/640/800KB + 分 chunk 上限
pnpm exec playwright install chromium   # macOS 无 --with-deps（仅 Linux apt）
pnpm build && pnpm e2e         # Playwright chromium project（测 vite preview 生产产物）
pnpm ci:check                  # 串行执行除 E2E 外全部检查
pnpm dev                       # 本地开发（vite dev）
pnpm preview                   # 本地演示生产产物（http://localhost:4173）
pnpm fetch-fixtures            # 大 fixture 外置下载；占位条目应 skip 退出 0
```

`pnpm test` 为 Vitest watch（本地用）；CI unit job 用 `test:unit -- --coverage`。
chrome / msedge project 本地不跑（CI matrix：chrome/msedge 仅 `--grep @p0`，msedge 在 windows-latest）。

## 目录结构

```
apps/web/        唯一可运行应用（Studio SPA）；#editor 空外壳 + #dnd-probe 兼容性验证页
packages/
  constants/     @hrvs/constants 枚举/常量单一事实源（SA-02 所有，零运行时依赖）
  core/          @hrvs/core 纯 TS 内核（SA-02 所有，零 DOM/零框架）
  media/  storage/  audio/  io/   基础设施包（后续任务创建，workspace 已预留）
e2e/             Playwright 测试（三 project 配置在根 playwright.config.ts）
fixtures/        小体积功能 fixture（≤10MB）+ manifest 占位
scripts/         check-deps / check-bundle / check-large-files / check-licenses / fetch-fixtures（均零依赖）
.github/         ci.yml（10 项 required checks）、PR 模板、分支保护清单
```

包间只允许包名导入（`import { ... } from '@hrvs/core'`），禁止 `@hrvs/*/src/**` 深路径；
每个包仅通过 `src/index.ts` 公开 API。规则由 ESLint `import-x/no-restricted-paths`
与 `no-internal-modules` 强制，madge 兜底循环依赖。

## M0 脚手架状态说明

- 覆盖率硬阈值（core 80/75、constants 90）数值已写定但**随 DEV1-02 PR 激活**
  （甲SA 裁决② / P1-3），机制见 `vitest.coverage-presets.ts` 与各包 `vitest.config.ts`；
  禁止 `--passWithNoTests`，M0 已有真实单测。
- `#dnd-probe` 为 dnd-kit v6 × React 19 兼容性验证页（ADR-0005 G0 待复核项），
  DEV2-02 真实时间轴拖拽落地后移除。
- 无 secret、无外网构建依赖、无部署 job；评审/演示用 CI artifact 或本地 `pnpm build && pnpm preview`。
- 大文件红线 50MB；大 fixture 经 `pnpm fetch-fixtures` 下载到 `.fixtures-cache/`（SHA-256 + 字节数双校验）。

## 文档

- ADR：`docs/adr/`（0001 包边界 / 0002 选型 / 0005 DnD / 0009 CI / 0010 体积预算 …）
- DEV5 照做规格：`docs/adr/工程环境与CI方案.md`
- DEV5-01 落地证据：`docs/qa/dev5-01/`
