# TSR-4 需求单：E2E 双 webServer（生产 preview + 测试构建 preview）

| 项 | 内容 |
| --- | --- |
| 提出 | QA-2（QA2-01），2026-12-25 |
| 接收 | DEV-5（脚手架/CI）；SA 会签 |
| 依据 | 数据契约 §12.1/12.2/12.3、TSR-4/TSR-12、ADR-0006 §2.3/§2.5、SA-03 §2.9 |
| 状态 | 开（M0 出口挂账，M1 提测前 DEV-5 落地） |

## 1. 需求

Playwright 本地与 CI 同时提供两套 preview：

| 通道 | 构建 | 端口 | 跑什么 |
| --- | --- | --- | --- |
| 生产 preview | `vite build`（无 flag，现有产物） | 4173 | 真实路径冒烟（无 override 真实驱动生效，ADR-0006 §2.3）+ 常规 E2E |
| 测试构建 preview | `VITE_TEST_HOOKS=1 vite build` | 4174 | override 白名单消费、`?scenario=timeline-100`/`loadScenario`、压缩后 PROBE_TIMEOUT_MS=200（TSR-12） |

- 两个构建产物目录分离（如 `dist/` 与 `dist-test/`）；**测试构建永不归档为 web-dist artifact**（TSR-4 红线）。
- 仅生产 preview 承担"生产构建无测试钩子"举证：测试构建工厂必须被 dead-code 剔除（契约 §12.2）。

## 2. 配置侧提案（DEV-5 落 playwright.config.ts，QA2 已按此口径写助手）

```ts
// playwright.config.ts webServer 段（提案，非 QA2 自行改动）
webServer: [
  {
    command: 'pnpm preview',                 // 4173 生产
    cwd: 'apps/web',
    url: 'http://localhost:4173',
    reuseExistingServer: !process.env.CI,
    timeout: 60_000,
  },
  {
    command: 'pnpm preview:test',           // apps/web package.json 增：
    cwd: 'apps/web',                        //   "preview:test": "vite preview --port 4174 --strictPort"
    url: 'http://localhost:4174',
    reuseExistingServer: !process.env.CI,
    timeout: 60_000,
  },
],
projects: [
  { name: 'chromium', use: { ...devices['Desktop Chrome'] } },
  { name: 'chrome',   use: { ...devices['Desktop Chrome'], channel: 'chrome' } },
  { name: 'msedge',   use: { ...devices['Desktop Edge'],   channel: 'msedge' } },
],
```

构建侧（apps/web，DEV-5）：

```jsonc
// apps/web/package.json scripts 增
"build:test": "VITE_TEST_HOOKS=1 vite build --outDir dist-test",
"preview:test": "vite preview --port 4174 --strictPort --outDir dist-test"
```

CI 侧（.github/workflows/ci.yml，DEV-5）：build job 增跑 `pnpm build:test`；e2e job 下载两份产物（web-dist→dist；另出 web-dist-test→dist-test，**artifact 名区分、required 归档只挂 web-dist**），Playwright webServer 数组同时拉起两端口。

## 3. QA2 用例选择方式（QA2 侧自理，无需 DEV-5 配合）

spec 按用例声明 baseURL：默认 4173；override/scenario/200ms 超时用例以 project use 级或 test 级 `baseURL: PREVIEW_TEST_URL`（常量已在 `e2e/qa2/constants.ts` 冻结：4173/4174）。建议用 project 后缀（`chromium-test`）或 grep tag `@testhooks` 分流，DEV-5 若有偏好请在本单回复。

## 4. TSR-12 可验证性（与本单同批实现）

测试构建暴露压缩后的超时常量（debug 只读返回或同文件配置常量），QA2-02 断言：

- 生产 preview：`PROBE_TIMEOUT_MS === 10000`，且 `window.__hrvsDebug.loadScenario` 不存在/工厂未打包；
- 测试构建 preview：`PROBE_TIMEOUT_MS === 200`。

防"两个构建都被压到 200"。断言脚本 QA2-02 落地，本单仅要求暴露点随 DEV4 测试钩子同批可用。

## 5. QA2-01 不落地范围声明

M0 应用尚无 bootstrap/debug 面（DEV4 未进场），本单只冻结约定与配置提案；QA2-01 的三条冒烟全部跑生产 preview 现状，不依赖测试构建。
