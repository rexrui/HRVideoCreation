# QA2-01 交付报告：E2E 框架搭建与冒烟、TSR-9 编解码首验

| 项 | 内容 |
| --- | --- |
| 任务 | QA2-01（乙方 QA-2 自动化/性能，M0） |
| 日期 | 2026-12-25 |
| 分支 | m0-baseline（未 commit；按纪律交 DEV5-02 统一补提交） |
| 评审 | Owner（测试侧）+ 甲SA（TSR-9 配置建议技术复核） |
| 关联 | TSR-3②/4/6/9/10/12；ADR-0006 §2.3/2.5；SA-03 §9.1；QA1-01/02 产出 |

## 1. TSR-9 结论（最高优先）

**结论 ①（正式，已由真实 Actions 三通道签收）：现状三 project 对 H.264 无需配置变更即可全绿，ci.yml 不变、chrome 不升全量。** 完整矩阵与证据见 **[tsr9-codec-matrix.md](./tsr9-codec-matrix.md)**。要点：

- **CI 实证 run [51728996911](https://github.com/rexrui/HRVideoCreation/actions/runs/51728996911)**（head `dd88fad`，`qa2-tsr9-codec-verify`）：tsr9-chromium 49s / tsr9-chrome 74s / tsr9-msedge 61s 三 job success；真实 runner 上 ubuntu chromium（内置 CFT 161）、ubuntu chrome（stable 159）、windows msedge 对 F-A(demo-a.mp4 h264) 与 MX-MP4-H264 均 `frame-advances`；VP9/AV1 可播、H.265/broken err4。结果归档 `logs/ci-tsr9-run-51728996911.log`、`evidence/ci-tsr9-run-51728996911-matrix.json`。
- QA-1 凌晨 err4 根因：探针解析到 `$HOME/node_modules` 的全局 playwright **1.51.0（Chromium 134）**；仓库锁定 1.66.1 的内置 **CFT 161** 在 macOS、Ubuntu noble 容器（arm64 与 amd64 QEMU）及 CI 上 H.264 全部真实出画（已用 1.51 精确复现 err4 留证）。
- Ubuntu noble 容器内置 CFT 161 与 google-chrome-stable 159：26 个视频样片两通道结果逐项一致（19 ✅ / 7 ❌，失败仅 broken/AVI/H.265），H.264 主集全 ✅。
- 受影响用例：116 条中严格播放断言（V 通道）12 条；宽口径 H.264 媒体路径 23 条；结论 ① 下均可按原计划在 chromium 全量通道落地。
- 结论 ② 预案（chrome grepArgs 清空一行 diff）保留在矩阵报告 §6，未启用；H.264 覆盖不砍。
- H.265 登记：CI 三通道（Linux CFT/chrome、Windows msedge）均 err4，仅 macOS 系统 Chrome 159 硬件可播——TC-NFR-009 期望按 OS/通道写。

## 2. 框架文件清单（新增，全部在写入边界内）

| 文件 | 用途 | 关联 TSR/契约 |
| --- | --- | --- |
| `e2e/qa2/constants.ts` | 冻结常量：IDB 库名/双 store/键、debug/override window 键、PROBE_TIMEOUT 10000/200、双 preview 端口 4173/4174、桩路由前缀 | 契约 §11/§12、TSR-12 |
| `e2e/qa2/manifest.ts` | 按 dataId 取 fixture（禁硬编码文件名）、MIME、绝对路径、桩路由 URL、codec 分类 | QA1-02 inrepo-manifest |
| `e2e/qa2/routes.ts` | page.route 同源挂 fixtures + 最小桩页（input/放置区，回传 File name/size/type） | 框架自检（M0 产品导入 UI 未落地） |
| `e2e/qa2/media-probe.ts` | 浏览器内真实解码探针（metadata/seek/帧前进/error.code）+ 可播/不可播断言 | TSR-9、V 通道 |
| `e2e/qa2/idb.ts` | IDB 种子（projects 信封/assets+Blob）、直读、计数、清空、删库；自建 v1 结构，库表名冻结 | TSR-10、TC-PER-009、用例隔离 |
| `e2e/qa2/idb-faults.ts` | addInitScript 包装 IDBObjectStore.put：QuotaExceededError 合成 reject / 永不 settle+释放；可按 store/次数限定 | TSR-3②（TC-PER-007/008/017、TC-IMP-017） |
| `e2e/qa2/storage.ts` | localStorage 枚举/种子/清空 + TC-PER-003「无工程/媒体键」断言 | TC-PER-003 |
| `e2e/qa2/audio-spy.ts` | AudioContext/webkit 包装记录：osc create/type/start/stop、gain create/value、connect、resume/suspend/close（含调用栈与时间戳）；triangle[1,11,13] 断言助手 | TSR-6（TC-AUD-002~007） |
| `e2e/qa2/upload.ts` | setInputFiles 按 dataId 上传；CDP `Input.dispatchDragEvent` OS 级真实文件拖放（DEV2-02 直接用） | ADR-0006 P0 路径 1/2 |
| `e2e/qa2/bootstrap.ts` | addInitScript 预注册 probeDriver 白名单 5 名（normal/infinity/error/slow/never） | 契约 §12.3、TSR-1 |
| `e2e/qa2/qa-test.ts` | 增强 test 基座：`qa` fixture（路由/桩页/IDB/LS 助手、console error/pageerror 收集与白名单断言） | NFR console 红线 |
| `e2e/qa2/global.d.ts` | 测试侧 window `__qa*` 字段统一声明 | — |
| `e2e/smoke-import-fixture.spec.ts` | 冒烟 2：setInputFiles+OS 拖拽+VP9 三通道硬断言+H.264 仅 chrome/msedge 硬断言（chromium 附件留痕） | TSR-9 纪律 |
| `e2e/smoke-idb-seed.spec.ts` | 冒烟 3：7001ms 裁剪文档种子/直读/reload 存活/localStorage 红线 | TSR-10 |
| `e2e/tsr9-codec-verify.spec.ts` | TSR-9 临时验证用例（`TSR9_VERIFY=1` 才执行），矩阵 JSON 附件+日志 | TSR-9 |
| `e2e/qa2-selftest.spec.ts` | 基建自检（非 @p0，不拍产品）：AudioContext spy 序列/调用栈、IDB put reject(QuotaExceededError)/hang+释放、bootstrap override 预注册；chromium 与 chrome 各 4/4 通过 | TSR-3②/6、契约 §12.3 |
| `docs/qa/qa2-01/tsr9/qa2-tsr9-codec-verify.yml` | 交 DEV-5 落位的临时 workflow（三通道矩阵），验证后撤除 | TSR-9 |
| `TSR4-双webServer需求单-DEV5.md` | 双 preview（4173 生产/4174 VITE_TEST_HOOKS=1）配置提案 + TSR-12 暴露点要求 | TSR-4/12 |
| `evidence/probe-*.json`（4 份） | macOS(1.51/134 复现、1.66.1/161)、Ubuntu noble arm64(chromium/chrome) 全样片原始结果 | TSR-9 |
| `logs/*.log` | 三连跑日志、本地 TSR9 预飞日志 | — |

未改动：apps/、packages/、.github/、docs/owner-review、fixtures/（仅读取其文件做探测）、playwright.config.ts（DEV5-01 配置对齐复用；双 webServer 以需求单交 DEV-5）。未 git commit。

## 3. 三连跑结果（0 flake）

`npx playwright test --grep=@p0`（3 条：外壳空态/导入链路/IDB 种子），本机 macOS arm64：

| 通道 | 轮次 | 结果 | 单轮耗时 |
| --- | --- | --- | --- |
| chromium（CFT 161） | 3 连 | 9/9 ✅ | 3.2s / 7.8s / 2.7s |
| chrome（系统 159，含 H.264 硬断言） | 3 连 | 9/9 ✅ | 5.7s / 4.4s / 4.4s |

日志：`logs/smoke-3runs-macos.log`。另有全量 chromium（含 dnd-probe、qa2-selftest 4 条）8 passed；TSR9 临时 spec 本地 TSR9_VERIFY=1 双通道预飞 2 passed（`logs/tsr9-local-preflight.log`）。
**CI 实测（阶段 2 正式 `ci` run [51732130212](https://github.com/rexrui/HRVideoCreation/actions/runs/51732130212)，head `4d3acb9`，2026-12-25）**：10 检查全绿、e2e-large skipped；e2e-chromium **8 passed (5.0s)**（全量含 dnd-probe、selftest 4 条、3 条 @p0）、e2e-chrome **3 passed (4.5s)**（@p0，含 H.264 硬断言）、e2e-msedge **3 passed (13.1s)**（windows @p0，含 H.264 硬断言及 OS 拖拽）；job 墙钟 50s / 45s / 62s（日志 `logs/ci-phase2-run-51732130212.log`）。三连跑以本地 6 轮 18 用例 + CI 三通道各 1 轮为证据，0 flake。

## 4. 质量闸自查

- `npx tsc -b --force`：**exit 0**（甲SA/PM 指出的 routes.ts 语法错等在途问题已清零并复查全 e2e/）。
- `npx eslint e2e`：exit 0；`npx prettier --check e2e`：All matched files use Prettier code style。
- 纪律遵守：TSR-9 CI 结论未闭环前，chromium project 不挂 H.264 硬断言；未批量写依赖 H.264 的 E2E。

## 5. CI 接入与 15 分钟预算

- 现有三 project 配置（DEV5-01）与本次助手完全兼容，无需改 config；webServer 自动起 preview，本地实测冒烟增量 <5s。
- 阶段 1 推送（dd88fad）后既有 `ci` run [51728996844](https://github.com/rexrui/HRVideoCreation/actions/runs/51728996844) **全绿**（10 检查全 success；e2e-chromium 中临时 spec 无 TSR9_VERIFY 自动 skip，未影响既有门禁）。
- DEV5-02 run 51714032492 实测：chromium 22s / chrome 47s（首装 chrome）/ msedge 50s（windows+ffmpeg）。M1 估 ~50–60 E2E、fullyParallel 下三 job 远低于 15min；大文件/性能仍在 e2e-large nightly。
- chrome/msedge 浏览器首装耗时建议随 DEV5-02 回填《工程环境与CI方案》§2（沿用其既有建议）。

## 6. 待 DEV-5 协同 / 阻塞清单

1. **TSR-9 CI 签收（已完成）**：run [51728996911](https://github.com/rexrui/HRVideoCreation/actions/runs/51728996911) 三通道 success，结论 ① 正式成立。阶段 1 推送 commit `dd88fad` 含 QA2 助手 + 临时 spec/workflow + 6 个探测样片。
2. **阶段 2 推送与正式 `ci`（已完成）**：commit `f4f1b32`（三条冒烟 + 全量 27 件入仓 fixture + 撤除 `qa2-tsr9-codec-verify.yml` 与 `e2e/tsr9-codec-verify.spec.ts`）、`aaa524a`（QA2-01 报告/证据/日志入库）、`4d3acb9`（DEV5-02 文档）；正式 run [51732130212](https://github.com/rexrui/HRVideoCreation/actions/runs/51732130212) **全绿**（e2e-chromium 8 passed / e2e-chrome 3 passed / e2e-msedge 3 passed，10 检查全 success）。远端树与本地 QA2 文件零差异（`git diff origin/m0-baseline -- e2e docs/qa/qa2-01` 空）。
3. **TSR-4 双 webServer**：按 `TSR4-双webServer需求单-DEV5.md` 实现 4173/4174 双 preview、build:test、CI 双产物（测试构建不归档 web-dist）——待 DEV-5 排期（M1 提测前）。
4. **TSR-12**：DEV4 暴露 PROBE_TIMEOUT 测试构建值（10000/200 断言点），QA2-02 落断言。
5. 阻塞：无。QA2-01 任务范围全部完成。
6. 次生登记：probe-decode.mjs 的 playwright 解析依赖 cwd（建议 QA1/DEV5 锁定）；H.265 CI 三通道均 err4（仅 macOS 系统 Chrome 可播），TC-NFR-009 期望按 OS/通道分写；AVI 全系不解复用，与 IMP-008 失败联动一致。
