# SA-03　工程环境与 CI/质量门禁落地方案（DEV-5 照做）

| 项 | 内容 |
| --- | --- |
| 状态 | 待甲方 SA 评审（OQ-9=A 直送，PM 登记）；2026-12-25 提交 |
| 作者 | 乙方 SA（任务 SA-03，WBS 估 4h，薄文档） |
| 依据 | ADR-0009（工程化与 CI，G0 已放行）、ADR-0001 §2.4/2.5/2.6、ADR-0002 §2.2、ADR-0006 §2.1/2.5/2.6、ADR-0010 §2/§3、PRD v1.3、甲SA 基线 §8/§9；G0 报告 P2（Edge runner 耗时、陈旧版本引用） |
| 下游 | DEV5-01（脚手架）/DEV5-02（CI）；本文不重新决策，只把已过审 ADR 细化为"照做"规格。**所有未在 ADR 批准的工具/服务一律不引入**，需要时见 §10 待增补清单 |
| 纪律 | 本轮只写本文档；不建 `.github/`、不写 `package.json`、不搭脚手架（DEV5-01/02 职责）；不 commit |

---

## 1. 版本基线（钉法唯一，CI 与本地同源）

### 1.1 版本钉法

| 项 | 钉法 |
| --- | --- |
| Node.js | **≥22.11.0（Node 22 LTS）**。①根 `package.json`：`"engines": { "node": ">=22.11.0" }`；②仓库根 `.nvmrc` 内容 `22`（另可加 `.node-version` 内容 `22.11.0`，供 nvm/fnm/mise 切换）；③CI 用 `actions/setup-node` 的 `node-version: 22.x`（最新 22 LTS 补丁，不低于 engines 下限） |
| pnpm | **9.x，钉完整 x.y.z**。根 `package.json`：`"packageManager": "pnpm@9.<最新patch>.0+sha512.<hash>"`（DEV5-01 落地时取 9.x 最新稳定版，用 `corepack use pnpm@9` 生成完整字段，**禁止写范围**）；`engines.pnpm: ">=9 <10"` |
| engines 强制 | 根 `.npmrc` 写 `engine-strict=true`：Node/pnpm 不满足 engines 时 `pnpm install` 直接失败，不靠自觉 |
| 启用方式 | **corepack 为唯一推荐路径**（Node 22 自带）：新机器 `corepack enable` 后 pnpm 即按 `packageManager` 字段自动取版本；CI 同样走 corepack（见 §2）。**Volta 仅开发者个人可选**，仓库 `package.json` 不写 `volta` 字段（避免与 packageManager 两个真相源） |
| lockfile | `pnpm-lock.yaml` **必须提交**；CI 与本地一律 `pnpm install --frozen-lockfile`，lock 与清单不一致即失败。`package-lock.json`、`yarn.lock` 入 `.gitignore`，禁止用 npm/yarn 生成并行 lock |
| TypeScript | 5.9.x；`tsconfig.base.json` 开 `strict: true` 及全部额外严格开关（§3.2 typecheck），任何 PR 不得放宽（红线 §8.1） |
| 其余工具线 | Vite 7.x、Vitest 3.x + @vitest/coverage-v8、Playwright ≥1.49 稳定线、ESLint 9 flat config + typescript-eslint 8.x、Prettier 3.x、madge——版本以 ADR-0009 §2 为准，devDependencies 落地 |
| 操作系统 | 本地 macOS 开发；CI ubuntu-latest 为主，windows-latest 仅跑 Edge project |
| 网络 | 构建/测试只允许访问 npm registry 与 Playwright CDN；运行时零联网（红线 §9.2）；CI 无任何 secret，`GITHUB_TOKEN` 权限只读 |

### 1.2 一致性保证

- 本地与 CI 使用同一安装命令、同一 lockfile、同一 Node 大版本；不允许 CI 用 `pnpm install`（非 frozen）或本地用 npm。
- 禁止在 CI 追加私有 registry、私有源或外网服务；除 npm/Playwright CDN 外的外网依赖视为构建失败。

---

## 2. GitHub Actions 流水线完整设计

文件：`.github/workflows/ci.yml`（由 DEV5-02 创建，本节规格可直接照抄微调）。

### 2.1 触发、权限与并发

```yaml
name: ci
on:
  pull_request:
    branches: [main]
  push:
    branches: [main]
  schedule:
    - cron: "0 18 * * *"          # 仅大 fixture/性能 job 用（UTC，北京时间次日 02:00）
  workflow_dispatch:               # 手工触发大 fixture job
permissions:
  contents: read                   # P1 无密钥、无写操作
concurrency:
  group: ci-${{ github.ref }}
  cancel-in-progress: ${{ github.event_name == 'pull_request' }}  # PR 新推送取消旧跑；main 不取消
```

### 2.2 Job 拓扑与划分

```
install（lockfile 闸门 + 缓存预热，ubuntu）
   ├─ typecheck    ├─ lint   ├─ circular   ├─ deps-guard   ├─ unit   ├─ build
                                                                       │ 上传 dist artifact
                                                                       ▼
                                                    e2e matrix（needs: build）
                                                         ├─ e2e-chromium（ubuntu，全量）
                                                         ├─ e2e-chrome  （ubuntu，P0）
                                                         └─ e2e-msedge  （windows，P0）
e2e-large（仅 schedule / workflow_dispatch，非门禁）
```

**跨 job 不共享文件系统**：install 之后各 job 仍各自执行 `pnpm install --frozen-lockfile`，但共享同一 pnpm store 缓存（按 lockfile hash，命中后数秒）。install job 的价值是：①最早验证 lockfile 一致性，不一致立即红；②预热 store 缓存供下游命中。

### 2.3 `install` job 与缓存策略

```yaml
jobs:
  install:
    name: install
    runs-on: ubuntu-latest
    timeout-minutes: 10
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with: { node-version: 22.x }
      - run: corepack enable                 # 读 packageManager 字段，零额外 action
      - uses: actions/setup-node@v4          # 第二次调用仅为接入 pnpm store 缓存
        with: { node-version: 22.x, cache: pnpm }
      - run: pnpm install --frozen-lockfile
      - run: node scripts/check-large-files.mjs   # 大文件检查无需依赖，最早执行（§5.3）
```

- pnpm store：`setup-node` 的 `cache: pnpm` 自动按 `pnpm-lock.yaml` hash 缓存/恢复，无需手写路径。
- Vitest/Vite cache 不缓存（ADR-0009 §3.7）。
- Playwright 浏览器缓存只在 e2e job 配置（§2.8），install job 不装浏览器。
- 不使用 pnpm/action-setup 等第三方 action：corepack 是 ADR-0009 已批准路径，setup-node/checkout/cache/upload-artifact 均为 GitHub 平台原语。

### 2.4 并行检查 job（ubuntu-latest，均 `needs: install`）

每个 job 的前四步固定：checkout → setup-node 22.x → corepack enable → setup-node(cache: pnpm) → `pnpm install --frozen-lockfile`（下文称"标准 setup"），随后执行各自命令。

| job 名（= 分支保护检查名） | 命令 | 失败即阻断 |
| --- | --- | --- |
| `typecheck` | `pnpm exec tsc -b --force` | 是 |
| `lint` | `pnpm exec eslint . && pnpm exec prettier --check .` | 是 |
| `circular` | `pnpm madge`（命令全文见 §8.3） | 是 |
| `deps-guard` | `node scripts/check-deps.mjs` | 是 |
| `unit` | `pnpm test:unit -- --coverage`（§3.4） | 是 |
| `build` | `pnpm build && node scripts/check-bundle.mjs`（§3.5） | 是 |

任一 job 红 = 必过检查缺失 = 不能合并（§4）。

### 2.5 typecheck：TS strict 全部开关

`tsconfig.base.json`（ADR-0002 §2.2/ADR-0001 §2.5）必须包含：

```jsonc
{
  "compilerOptions": {
    "strict": true,                       // 含 noImplicitAny/strictNullChecks 等全家桶
    "noUncheckedIndexedAccess": true,     // 下标取值必须处理 undefined（红线 §2.3）
    "exactOptionalPropertyTypes": true,
    "noImplicitOverride": true,
    "noFallthroughCasesInSwitch": true,
    "useUnknownInCatchVariables": true,
    "target": "ES2022", "module": "ESNext",
    "moduleResolution": "bundler", "isolatedModules": true
  }
}
```

即 `strict` 外加 **5 个严格开关**（ADR-0002 自述"额外四个"是把 noUncheckedIndexedAccess 单列，落地时五个全部必开）。各包/app `composite: true` 走 project references；CI 与本地同一命令 `tsc -b --force`。

### 2.6 lint：规则落点（ESLint 9 flat config `eslint.config.js`）

**全仓库（error/warn 与 ADR-0009 §4 一致）：**

- `@typescript-eslint/no-explicit-any: warn`——允许存在但必须**同行尾注释**理由，PR 评审逐个过；CI 不加 `--max-warnings 0`（warn 不阻断，靠评审），但禁无注释 any。
- `@typescript-eslint/ban-ts-comment: error`——禁 `@ts-ignore`；`@ts-expect-error` 必须带 description。
- `react/no-danger: error`；`react-hooks/rules-of-hooks: error`、`react-hooks/exhaustive-deps: warn`；`react/jsx-key: error`。
- `@typescript-eslint/no-restricted-syntax` 静态扫描危险 HTML API（ADR-0004）：
  - 赋值 `*.innerHTML =`（selector：`AssignmentExpression[left.property.name="innerHTML"]`）；
  - `document.write(...)`、`*.insertAdjacentHTML(...)` 调用；
  命中即 error。
- ObjectURL 收口（ADR-0008 §6.1）：`URL.createObjectURL` / `URL.revokeObjectURL` 仅允许 `packages/media` 内的注册表模块（DEV5-01 命名为 `object-url-registry.ts`，白名单精确到该文件）；其余位置 selector 命中即 error。
- `eslint-plugin-import-x`：`no-restricted-paths` 按 ADR-0001 §2.4 唯一依赖边表（apps/web → media/storage/audio/io → core → constants；四个基础设施包之间互引禁止；core/constants 反向依赖禁止）；`no-internal-modules` 禁 `@hrvs/*/src/**` 深路径，本包 `*.test.ts`/测试夹具例外（ADR-0001 §2.4-5）。
- 禁无理由 `eslint-disable*`：`--report-unused-disable-directives` 入 CI 命令；disable 必须带描述。
- Prettier 3 只管格式；CI `prettier --check .`，不通过即红（`.prettierignore`：`pnpm-lock.yaml`、`dist/`、`coverage/`、`fixtures/**/*.mp4` 等二进制、`playwright-report/`、`test-results/`）。

**仅 `packages/core/**` 与 `packages/constants/**` 叠加（files glob 覆盖）：**

- `@typescript-eslint/no-explicit-any: error`（红线 §8.2，核心模型零 any，阻断级）；
- 启用 typescript-eslint `strict-type-checked` 类型化规则子集；
- core 纯净性扫描：禁 `window/document/localStorage/indexedDB/HTMLVideoElement/File/Blob` 等浏览器全局与类型（`no-restricted-globals` + MemberExpression selector，ADR-0001 §2.6）；
- `no-restricted-imports` 禁 `react`、`react-dom`、`react-*` 及任何基础设施包。

规则集 M0 随骨架一次提交；任何规则放宽/关闭走 ADR 变更，不接受 PR 内临时绕过（ADR-0009 §4 末）。

### 2.7 unit：Vitest 与覆盖率门禁

- 命令：根脚本 `test:unit` = `vitest run --coverage`（watch 模式 `pnpm test` 仅供本地）；provider `@vitest/coverage-v8`，reporter 至少 `['text', 'text-summary', 'html', 'json-summary']`。
- Vitest workspace 两环境：core 测试 **node 环境零 DOM**；组件测试 happy-dom + Testing Library（组件层不卡覆盖率数字）。
- **硬门禁阈值**（ADR-0006 §2.1，配置在各包自己的 vitest 配置内，per-project 生效）：
  - `@hrvs/core`：lines/statements/functions **≥80%**、branches **≥75%**；
  - `@hrvs/constants`：lines **≥90%**；
  - media/storage/audio/io：M0 不设阈值（media 70% 待 DEV4-01 落地时由 QA 左移评审后固化）。
  阈值不达标 v8 provider 即非 0 退出，unit job 红。
- **M0 过渡（ADR-0009 §9 已授权）**：骨架期 core/constants 无业务代码，DEV5-01/02 的 unit job 与 coverage 报告必须存在并产出 artifact，但**阈值随 DEV1-02 内核测试 PR 一并启用**（在该 PR 中写入数值，甲SA 评审核对；无阈值的窗口只到 DEV1-02，不留永久豁免）。
- **覆盖率"上报"方式**：不接入 Codecov/Coveralls 等任何第三方上报（外网服务+账号，与无 SRE/无 secret/无外网原则冲突，ADR 未批准）。CI 仅把 `coverage/`（html + json-summary）作为 artifact 留存 14 天（§6）；趋势数据在 PR 自测证据中贴 `text-summary` 行。接外部看板列入 §10 待 ADR 增补。

### 2.8 build：生产构建 + 包体积门禁

- `pnpm build` = `vite build`（cwd `apps/web`，根脚本 `pnpm --filter ./apps/web build`）；browserslist `Chrome >= 120, Edge >= 120`；开启 `build.manifest: true`；`manualChunks` 固定 vendor 分组（vendor-react/vendor-dnd/vendor-misc/app，ADR-0010 §3）。
- `node scripts/check-bundle.mjs`（零依赖）：解析 `dist/.vite/manifest.json`，用 Node `zlib` 对入口引用 chunk 实际 gzip 求和；阈值与处置见 §7；产物 `dist/bundle-stats.json`（随 dist artifact 归档）；brotli 只报告不门禁。
- build job 成功后 `actions/upload-artifact@v4`：name `web-dist`，path `apps/web/dist`，retention 7 天。

### 2.9 e2e：Playwright 三 project 分流

`e2e` 为一个 matrix job，`needs: build`，`fail-fast: false`（一个 project 红不取消另两个，一次拿全证据）：

```yaml
  e2e:
    needs: build
    name: e2e-${{ matrix.name }}
    runs-on: ${{ matrix.os }}
    timeout-minutes: 15
    strategy:
      fail-fast: false
      matrix:
        include:
          - { name: chromium, os: ubuntu-latest,  project: chromium, grepArgs: '' }
          - { name: chrome,   os: ubuntu-latest,  project: chrome,   grepArgs: '--grep @p0' }
          - { name: msedge,   os: windows-latest, project: msedge,   grepArgs: '--grep @p0' }
    steps:
      - 标准 setup
      - uses: actions/cache@v4                      # Playwright 浏览器缓存（按 runner.os 分路径）
        with:
          path: ${{ runner.os == 'Windows' && '~/AppData/Local/ms-playwright' || '~/.cache/ms-playwright' }}
          key: playwright-${{ runner.os }}-${{ hashFiles('pnpm-lock.yaml') }}
      - if: runner.os == 'Linux'
        run: pnpm exec playwright install --with-deps chromium
      - if: runner.os == 'Linux' && matrix.name == 'chrome'
        run: pnpm exec playwright install chrome    # 版本缺失时补装；ubuntu runner 一般已预装 stable
      # msedge 使用 windows runner 预装稳定版，不执行 install
      - uses: actions/download-artifact@v4
        with: { name: web-dist, path: apps/web/dist }   # 测的就是 build job 归档的同一份产物
      - run: pnpm exec playwright test --project=${{ matrix.project }} ${{ matrix.grepArgs }}
      - if: failure()
        uses: actions/upload-artifact@v4
        with: { name: e2e-trace-${{ matrix.name }}-${{ github.run_id }}, path: |
          playwright-report/
          test-results/
          retention-days: 7
```

分流与重试（ADR-0006 §2.5）：

| project | runner | 浏览器来源 | 用例集 | 必过 |
| --- | --- | --- | --- | --- |
| `chromium` | ubuntu-latest | Playwright 自带 chromium | **全量** | 是 |
| `chrome` | ubuntu-latest | `channel: chrome`（runner 预装稳定版，缺失才 install） | **P0 集**（`@p0` tag，即 ADR-0006 §2.5 列的 11 条路径，由 QA2-02 标注） | 是 |
| `msedge` | windows-latest | `channel: msedge`（系统预装） | **P0 集** | 是 |
| e2e-large | ubuntu-latest | chromium + `.fixtures-cache` 大文件 | 性能/长时（ADR-0010 §4） | **否**（不进 required checks） |

- `playwright.config.ts`：`retries: process.env.CI ? 1 : 0`（仅 CI 重试 1 次，本地 0；单挂红必须修，不靠重试保绿）；`trace: 'retain-on-failure'`、`video: 'retain-on-failure'`；workers 用默认。
- `webServer`：在 `apps/web` 目录执行 `vite preview --port 4173 --strictPort`（服务下载到 `apps/web/dist` 的产物；Playwright webServer 配 `cwd: 'apps/web'`），**测生产构建不测 dev server**；`reuseExistingServer: !process.env.CI`。CI 的 dist 来自 artifact 下载；本地跑 `pnpm e2e` 前需先 `pnpm build`。
- **headed 条件：CI 全部 headless**，runner 无显示环境；headed 仅本地调试 `pnpm exec playwright test --headed`（或 `--ui`），不设任何 headed CI job。
- P1 不测 Safari/Firefox/移动端。
- **G0 P2 闭环（Edge 耗时）**：DEV5-02 验收时必须把 e2e-chromium/chrome/msedge 三 job 实际耗时贴在验收 PR；msedge job `timeout-minutes: 15`，若实测 >15min，由乙方 SA 提 ADR-0009 微调（**不允许砍 Edge 通道**）。
- 大 fixture job（`e2e-large`）：`if: github.event_name == 'schedule' || github.event_name == 'workflow_dispatch'`，先 `pnpm fetch-fixtures` 再跑性能场景；manifest 全为占位时脚本以 skip 退出（§5.2），job 绿但标明 skipped；QA1-02 填真实来源后自动生效。该 job **永不进分支保护必需检查**，避免 1GB/30 分钟拖慢或 flake 普通 PR（ADR-0009 §9）。

### 2.10 必需检查清单与阻断规则

分支保护 required status checks（精确名字，共 10 项，§4 配置）：

`install`、`typecheck`、`lint`、`circular`、`deps-guard`、`unit`、`build`、`e2e-chromium`、`e2e-chrome`、`e2e-msedge`。

- PR 触发：上述全部必过；任一红/缺失，合并按钮禁用。
- push main 触发：同样全跑，作为主干巡检（直推已被分支保护禁止，正常只可能来自 PR 合并）。
- 失败即阻断，无人工豁免入口；豁免仅来自甲方书面（红线 §9.5）。禁止重跑改结果、禁止演示代替证据（基线 §9.5）。

### 2.11 DEV5-02 验收：故意失败用例（门禁有效性举证）

DEV5-02 在一个**不合入、用后即弃**的验证分支 `chore/ci-gate-proof` 上逐条注入故障，每条单独 push 一次以获得独立红 run；全部跑完后关闭分支、不合并。验收证据（各红 run 链接 + 最终"红检查致 merge 按钮禁用"截图）贴在 DEV5-02 验收 PR 描述：

| # | 注入方式（最小改动） | 预期红灯 |
| --- | --- | --- |
| 1 | `packages/core/src/` 新建一行 `export const x: any = 1` | lint（core no-explicit-any: error） |
| 2 | `packages/constants/src/index.ts` 反向 import `@hrvs/core` | circular（madge 报环） |
| 3 | 新增单测 `expect(1).toBe(2)` | unit |
| 4 | 在 `packages/core/src/` 写 `document.title` | lint（core 浏览器全局扫描） |
| 5 | 任意 tsx 写 `<div dangerouslySetInnerHTML={{__html:'x'}}/>` | lint（react/no-danger） |
| 6 | 给某 workspace 包 `dependencies` 加 `"axios": "^1"`（用后撤回） | deps-guard |
| 7 | 造一个 51MB 随机文件放入仓库 tracked 路径 | install（check-large-files） |
| 8 | `packages/core/src/index.ts` 加 `const n: number = 'x'` | typecheck |
| 9 | `BUDGET_FAIL_KB=1 node scripts/check-bundle.mjs`（脚本支持 env 临时覆盖阈值，仅测试用） | build（check-bundle 非 0） |
| 10 | 把冒烟断言反转为失败 | 对应 e2e project 红，失败 trace/video 归档 |
| 11 | 无注入，保持全绿 | 10 项检查全绿后 merge 按钮可用（对照） |

覆盖率硬阈值在 DEV1-02 启用后，追加第 12 条：给 core 加无测试导出函数使行覆盖跌破 80% → unit 红。

---

## 3. 分支保护设置清单（GitHub repo Settings）

由**仓库管理员（甲方 SA/Owner）按本清单点击设置**；DEV-5 若无 admin 权限，职责是提供本清单并在设置完成后用 §2.11 验证 PR 复核生效。

Settings → Branches → Add branch ruleset / rule，分支 `main`：

1. **Require a pull request before merging**：勾（禁止直推）；Required approvals = **1**（M0 阶段乙方 SA 自审 + 评审记录留痕；代码任务按 OQ-9=A：乙SA 预审后送甲SA 评审）。
2. **Require status checks to pass before merging**：勾；
   - 勾选 **Require branches to be up to date before merging**（合并前必须与 main 同步）；
   - 按 §2.10 清单添加 10 个 required checks（名字须与 workflow job name 逐字一致；matrix job 首次跑过后在列表中选择）。
3. **Require conversation resolution before merging**：勾。
4. **Restrict force pushes**：允许 force push = 关（禁 force push）。
5. **Restrict deletions**：允许删除分支 = 关。
6. **Do not allow bypassing the above settings**：勾（管理员同样受约束，杜绝"管理员直推"后门；紧急破窗须甲方书面并事后留痕）。
7. 不勾 Require linear history / merge queue（P1 小团队，ADR-0009 §5）；不勾 Require signed commits（无此决策）。
8. Settings → General → Pull Requests：**只保留 Allow squash merging**（PR 标题即变更摘要，Conventional Commits），关掉 merge commit / rebase merge。
9. 分支命名约定（评审纪律，非 GitHub 设置）：`feat/<任务ID>-<短描述>`、`fix/<任务ID>-...`、`chore/...`、`docs/...`。
10. 提交信息：Conventional Commits `feat/fix/test/refactor/docs/chore(scope): ...`。P1 期间文档/代码是否 commit 听 PM 统一指令。

---

## 4. PR 模板（`.github/pull_request_template.md`，DEV5-02 创建）

模板正文如下（红线 §8.3 四要素 + ADR-0009 §6 清单核对；契约项必须显式回答 schemaVersion）：

```markdown
## 变更说明（做了什么、为什么）
<一句话摘要 + 必要背景>

## 关联任务 / ADR / 契约
- 任务：<如 DEV2-02；无则写无>
- ADR：<如 ADR-0005；无则写无>
- **schemaVersion 是否变更：否 / 是（文档 DTO schemaVersion：__；IDB 物理版本：__；迁移注册表与 round-trip 测试是否同步：是/否）**

## 自测证据（粘贴命令实际输出，不接受"本地跑过"一句话）
- [ ] `pnpm typecheck`：<结果>
- [ ] `pnpm lint`（含 prettier --check）：<结果>
- [ ] `pnpm madge`：<结果>
- [ ] `node scripts/check-deps.mjs` / `check-large-files.mjs`：<结果>
- [ ] `pnpm test:unit -- --coverage`：<贴 core/constants 覆盖率摘要行>
- [ ] `pnpm build` + `check-bundle.mjs`：<贴初包 gzip 实际值与阈值结论>
- [ ] `pnpm e2e`（本地 chromium；CI 三 project 链接）：<结果/run 链接>

## 契约 / ADR 影响
<有无改 DTO/枚举/端口/包边界/阈值；有则列出同步修改的 ADR、JSON Schema、mapper/校验器；无则写"无">

## 风险自评
<媒体生命周期（ObjectURL 释放）/ 探测竞态 / 性能 / a11y / Chrome-Edge 兼容；无则写"无">

## 清单核对
- [ ] 无未注释 any（core/constants 无 any）
- [ ] 无 innerHTML / insertAdjacentHTML / document.write / dangerouslySetInnerHTML
- [ ] 无未释放 ObjectURL（createObjectURL 仅经注册表）
- [ ] 未引入白名单外运行时依赖（ADR-0010 §2）
- [ ] 大文件/外置 fixture 未入库
- [ ] 新增命令/分支已补单测；导出/持久化 DTO 不含 File/Blob/URL/dataURL
```

契约（DTO/枚举/IDB schema）变更还必须同时满足：改 SA-02 契约文档与 schemaVersion、改 mapper/手写类型守卫、有 round-trip 测试——CI 与评审双查（ADR-0009 §6）。

---

## 5. 大 fixture 治理（红线 §9.1，QA1-02 造数、DEV5-01 提供脚本骨架）

### 5.1 入仓小 fixture 的体积上限（建议值）

- **硬线：仓库任何 tracked 文件 ≥50MB（50×1024×1024 字节）即 CI 红**（ADR-0009 §7 / QA1-02 验收线）。
- 造数目标：H.264(AAC) mp4 功能集**单文件 <2MB**（1–3s、黑屏、有音轨/无音轨各一），另含损坏 mp4、非视频 txt、（如可行）Infinity 时长 webm（ADR-0006 §2.6）。
- **建议 `fixtures/` 入仓总量 ≤10MB**（乙方 SA 建议，甲SA 可在评审中调整）：功能 E2E 必须 clone 后零下载全绿。
- 412MB 原始原型与任何 base64 大媒体严禁进库（红线 §9.1）；安全版原型只在仓库外查阅，不复制进库。

### 5.2 `scripts/fetch-fixtures.mjs` 契约（零依赖 Node 脚本）

- **manifest**：`fixtures/manifest.json` 入仓（仅元数据，不含媒体），每条：
  ```json
  {
    "id": "long-h264-1080p-30min",
    "url": "https://fixtures.placeholder.invalid/long-h264-1080p-30min.mp4",
    "placeholder": true,
    "sha256": "<64 位 hex，造数后填，占位条目中可空>",
    "bytes": 1073741824,
    "source": "<获取途径与负责人，QA1-02 填>",
    "license": "<来源与许可登记，必填，Owner 确认后才可分发>",
    "use": "性能/内存场景（ADR-0010 §4）"
  }
  ```
- **下载**：仅 https；下载至 `.fixtures-cache/<id>.tmp`，完成后原子 rename 为 `.fixtures-cache/<id>`；幂等（已存在且校验通过则跳过）。
- **校验**：流式 SHA-256（node:crypto）+ 字节数双校验；不符即删除半成品、stderr 打印「期望 sha256 / 实际 sha256 / 字节数」、**非 0 退出**。
- **占位条目行为**：`placeholder: true` 或主机为 `*.placeholder.invalid` 时默认 **skip**（打印"来源待 QA1-02 登记、许可经 Owner/甲SA 确认后填入，禁止私自上传分发"，退出码 0）；传 `--require-all` 时视为缺失退出非 0（nightly job 用）。
- 参数：`--manifest <path>`（默认 `fixtures/manifest.json`）、`--only <id,...>`、`--verify`（只校验已下载文件）、`--force`（重下）。
- 失败提示必须含：条目 id、失败原因（网络/哈希/字节数/占位）、可直接复制的重跑命令（`pnpm fetch-fixtures -- --only <id>`）。
- 不接受证书错误、不读任何环境密钥（P1 无密钥）、不静默吞错；未来来源若需鉴权 → §10 待 ADR 增补。
- 根脚本：`"fetch-fixtures": "node scripts/fetch-fixtures.mjs"`。

### 5.3 `scripts/check-large-files.mjs` 契约与 .gitignore

- 零依赖：`git ls-files -z` 列出 tracked 文件逐个 `fs.stat`，≥50MB 即打印文件与大小并 exit 1；在 install job 最早执行（§2.3）。
- `.gitignore` 必含：
  ```
  node_modules/
  dist/
  coverage/
  .vite/
  playwright-report/
  test-results/
  .fixtures-cache/
  *.local
  package-lock.json
  yarn.lock
  .DS_Store
  ```

---

## 6. 预览 / 演示形态（OQ-5=A）

- **P1 不设计、不搭建任何在线托管/部署**：无 GitHub Pages、Netlify、Vercel、预览 URL、deploy job，不注册任何账号（ADR-0009 §9）。
- 评审/演示两种形态：
  1. **CI 构建产物**：build job 的 `web-dist` artifact（含 `bundle-stats.json`），保留 7 天，任何人从 Actions run 下载解压后用 `pnpm preview`（静态服务器）查看；main 最新一次 run 的 artifact 即演示基线。
  2. **本地演示**：`pnpm build && pnpm preview`（http://localhost:4173，vite preview 生产产物，与 E2E 同一口径）。
- artifact 清单与留存：`web-dist` 7 天（build job）、`coverage/` 14 天（unit job，html+json-summary）、`e2e-trace-*` 7 天（仅失败）。全部 actions/upload-artifact@v4，无外部服务。

---

## 7. 质量门禁阈值汇总表

| 门禁 | 阈值/规则 | 检查位置 | 失败处置 |
| --- | --- | --- | --- |
| 版本/lockfile | Node ≥22.11.0、pnpm 9.x、frozen-lockfile、engine-strict | 本地安装 + install job | 安装即失败 |
| 类型 | strict + 5 严格开关全仓；`tsc -b --force` 零错 | typecheck job | 阻断 |
| Lint（全仓） | no-danger/ban-ts-comment/innerHTML 扫描/createObjectURL 收口/import 边表 为 error；any 为 warn 须注释 | lint job（eslint + prettier --check） | error 阻断；warn 留评审 |
| Lint（core/constants） | **no-explicit-any: error** + strict-type-checked + 禁 DOM/React | lint job glob 覆盖 | 阻断 |
| 循环依赖 | madge 零环（命令 §8.3/ADR-0001 §2.6） | circular job | 阻断 |
| 依赖白名单 | 运行时 dependencies 必须恰为 ADR-0010 §2 七包（react/react-dom/dnd-kit 三包/idb/clsx），多一少一、版本低于下限均失败；禁运行时联网/后端/云 SDK/真实 AI/渲染合成/HTTP 客户端/CDN 依赖 | deps-guard job，`check-deps.mjs` 读各包 package.json | 阻断；新增依赖只能先改 ADR-0010 过审 |
| 覆盖率 | core 行/语句/函数 ≥80%、分支 ≥75%；constants 行 ≥90%（DEV1-02 启用）；其余包 M0 不卡 | unit job（v8 thresholds） | 阻断（阈值启用后） |
| 包体积·总量 | JS 初包 gzip：**≤310KB 工程目标**；**>640KB 预警**（job 过 + `::warning::` annotation + PR 必须书面说明）；**≥800KB 硬失败** | build job，check-bundle.mjs 解析 manifest 实 gzip | 800 阻断；640–800 预警留痕 |
| 包体积·分 chunk | vendor-react 70 / vendor-dnd 50 / vendor-misc 10 / app 380 / CSS 60 KB（gzip 硬上限，ADR-0010 §3） | 同上 | 任一超上限阻断 |
| 包体积·静态资产 | `public/` 总计 <100KB；系统字体栈、内联 SVG | check-bundle.mjs 附带扫描 | 阻断 |
| 大文件 | tracked 文件零 ≥50MB；大 fixture 仅外置 | install job，check-large-files.mjs | 阻断 |
| E2E | chromium 全量 + chrome/msedge P0 三 project 必过；retries=1；失败留 trace | e2e matrix 三 job | 阻断 |
| 大 fixture/性能 | ≥1GB/30 分钟场景；nightly/手工 | e2e-large（非 required） | 不阻断 PR；QA2-03 缺里程碑报告不得过里程碑（ADR-0010 §4） |
| 密钥/网络 | 无 secret、GITHUB_TOKEN 只读、无外网构建依赖 | workflow permissions + deps 白名单 | 违规即 P0 |

---

## 8. 与 DEV5-01 / DEV5-02 的任务分界

### 8.1 DEV5-01（脚手架，8h，ADR-0001/0002/0009 + 本文 §1/§3/§5）

落地内容：pnpm workspace（`apps/web` + constants/core/media/storage/audio/io 六包占位与 `src/index.ts`）；根 `package.json`（packageManager/engines/scripts）、`.npmrc`、`.nvmrc`、`pnpm-lock.yaml`；`tsconfig.base.json` + project references；Vite 7 + React 19 + CSS Modules + hello-world 路由；ESLint 9 flat config（§2.6 全部分化规则）、Prettier；Vitest workspace（node/happy-dom）与 coverage 配置（阈值 DEV1-02 启用）；Playwright 三 project 骨架与 `playwright.config.ts`（webServer、retries、trace、@p0 tag 空位，用例由 QA2-01 填三条冒烟）；madge 接线；零依赖脚本 `check-deps.mjs`/`check-bundle.mjs`/`check-large-files.mjs`；`fetch-fixtures.mjs` + manifest 占位；`.gitignore`；README 本地命令；**首日实装实测 React 19 + dnd-kit 三包兼容**（WBS G0 待复核项：证据=lockfile + 安装日志 + 最小拖拽 demo；不兼容立即回报走 ADR-0005 变更，不得静默绕过 peer 警告）。

### 8.2 DEV5-02（CI，6h，本文 §2/§4/§6）

落地内容：`.github/workflows/ci.yml`（§2 全量）、`.github/pull_request_template.md`（§4）、artifact 归档；向管理员提供 §3 分支保护清单并复核生效；为 QA2-01 预留 e2e 接入点（project/tag/webServer）；执行 §2.11 故意失败验证并留证；记录三 e2e job 实际耗时（G0 P2）。

### 8.3 DEV-5 必须跑通的确切命令序列（本地 macOS，M0 出口验收）

```sh
node -v                                   # 期望 v22.11.0 或更高
corepack enable
pnpm -v                                   # 期望 9.x（与 packageManager 一致）
pnpm install --frozen-lockfile
pnpm typecheck                            # tsc -b --force
pnpm lint                                 # eslint . && prettier --check .
pnpm madge                                # madge --circular --extensions ts,tsx packages apps/web/src --ts-config tsconfig.base.json
node scripts/check-deps.mjs
node scripts/check-large-files.mjs
pnpm test:unit -- --coverage              # vitest run --coverage
pnpm build                                # vite build（apps/web）
node scripts/check-bundle.mjs
pnpm exec playwright install chromium     # macOS 无 --with-deps（该参数仅 Linux apt）
pnpm build && pnpm e2e                    # playwright test，本地 chromium 全量 headed 调试加 --headed
pnpm ci:check                             # 串行执行除 e2e 外上述全部检查，与 CI 同源
pnpm dev                                  # 本地开发（vite dev）
pnpm preview                              # 本地演示生产产物
pnpm fetch-fixtures                       # 占位条目应 skip 退出 0
```

根 package.json scripts 至少提供：`dev/build/preview/typecheck/lint/madge/test/test:unit/e2e/ci:check/fetch-fixtures/check:deps/check:large-files/check:bundle`。`ci:check` = typecheck && lint && madge && check:deps && check:large-files && test:unit -- --coverage && build && check:bundle。

WBS 对 DEV5-01 的总验收口径不变：`pnpm i && pnpm dev && pnpm build && pnpm test` 全绿 + dnd-kit 首日结论 + CI 主干跑通；DEV5-02：示例 PR 显示全部检查、故意失败用例能阻断合入。

---

## 9. 与 ADR-0009 的差异 / 澄清点（请甲SA 重点审）

1. **chrome channel 用例集按 P0 落（措辞澄清）**：ADR-0009 §3.5 写"chromium/chrome（ubuntu）跑全量"，ADR-0006 §2.5 明确 chromium 全量、chrome 仅 P0。本文按更具体的 ADR-0006 落（chrome/msedge 同为 P0，chromium 承担全量；同核双跑全量无增量）。若甲SA 要求 chrome 也全量，只需把 matrix 中 chrome 行的 `grepArgs: '--grep @p0'` 改为空串一处。
2. **覆盖率不接第三方上报**：ADR-0009 只定了 artifact 留痕、未定"上报"。本文明确不接 Codecov 类服务，仅 artifact（html/json-summary，14 天）+ PR 贴摘要行——由"无外网/无 secret/无 SRE"原则推出的具体化，非新工具决策。
3. **install job 的 GHA 语义细化**：跨 job 不共享文件系统，install 落为"lockfile 闸门 + store 缓存预热"，下游各 job 仍跑 frozen-lockfile（缓存命中），与 ADR 拓扑一致。
4. **e2e 复用 build artifact**：e2e job 下载 `web-dist` 跑 vite preview（而非自行重新 build），保证所测即归档产物；windows runner 同样下载。
5. **覆盖率阈值 DEV1-02 才硬卡**：ADR-0009 §9 已授权"阈值随 DEV1-02 启用，CI job 与报告 M0 上线"；本文把切换动作钉死在 DEV1-02 PR、由甲SA 在该 PR 核对，无阈值窗口不延伸到其他任务。

## 10. 待 ADR 增补（本文不擅自决定）

- 任何外部覆盖率/包体积趋势看板（Codecov/bundlewatch 在线服务等）：需外网与账号，P1 不做，需要时提 ADR 变更。
- 在线托管/预览部署（Pages/Netlify/Vercel）：OQ-5=A 排除；后续阶段需要时另开 ADR。
- CODEOWNERS 自动分派、husky 强钩子作为**唯一**门禁：P1 不采用（钩子可绕过，门禁以 CI 为准；husky 可装但不依赖——ADR-0009 被否决方案 3）。
- 大 fixture 来源若需鉴权下载：待来源与许可方案明确后增补 fetch-fixtures 的鉴权设计，当前无密钥。
