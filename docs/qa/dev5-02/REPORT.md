# DEV5-02 交付报告：CI 远端实证、分支保护与首次入库

| 项 | 内容 |
| --- | --- |
| 任务 | DEV5-02（M0 出口远端硬条件），task_ff15c5e1c2b8 |
| 日期 | 2026-12-25 |
| 远端 | https://github.com/rexrui/HRVideoCreation.git （PUBLIC，gh 账号 rexrui，ADMIN） |
| 授权 | Owner 2026-12-25 书面授权：仅推 `m0-baseline` 并开 PR；不推 main、不改 main 保护之外的仓库设置、不合并 PR、不 force |
| PR | **https://github.com/rexrui/HRVideoCreation/pull/1**（全程 Open，未合并） |
| 结论 | 首次入库完成；**十检查真实 run 全绿**（含 windows/msedge）；**11+1 故意失败红 run 全部按预期变红并归档**（见 §4）；**main 分支保护已用 API 配置成功并实证拦截 merge**；仅 1 项仓库设置（squash-only）超授权边界留 Owner 手动 |

---

## 1. 首次入库

基于 main（含甲方评审提交链 0f470ac，未改动 `docs/owner-review/` 任何内容）建分支 `m0-baseline`，两个语义化 commit：

| commit | 内容 |
| --- | --- |
| `1cf0533` chore(scaffold) | 脚手架+CI+契约骨架：根配置/lockfile、apps/web、packages/constants、packages/core、scripts、e2e、fixtures 占位、.github（107 文件） |
| `93a181c` docs | PRD v1.3 / ADR-0001~0011 / 数据契约 / CI 方案 / 验收单 / dev5-01 证据（35 文件） |
| `23e74ab` fix(ci) | DEV5-02 首跑修复①：grepArgs 改 `--grep=@p0`（PowerShell 拆参） |
| `4e37a36` fix(ci) | DEV5-02 首跑修复②：windows e2e 显式安装 Playwright ffmpeg |

- 推送前 `node scripts/check-large-files.mjs` 自检：151 个 tracked 文件均 <50MB；`.gitignore` 覆盖 node_modules/dist/coverage/test-results/.fixtures-cache（dist-types/*.map 亦排除）。
- 入库范围不含：node_modules、dist/dist-types、coverage、test-results、.fixtures-cache、并行 lockfile、任何 ≥50MB 文件、fixtures 大文件（manifest 占位，走 scripts/fetch-fixtures）。
- commit 信息引用全部评审依据（a35b89f/9720e77/cf616d8/c7af1a6/fc3a3f7/0eff61c/76fde65/263df5e/ff77c04/acc78c2/0f470ac）。
- 本地复跑 `pnpm ci:check` exit 0（日志 `logs/00-local-ci-check.log`）：typecheck/lint/madge/deps/large-files 全过，单测 45 passed/53 todo，初包 83.88KB gzip。
- PR 正文按 `.github/pull_request_template.md` 全量填写实际输出（非"本地跑过"一句话）。

> 注：origin/main 此前只有 `c9ea4b7 Initial commit`，甲SA/Owner 的 12 个 owner-review 提交在本地链上随 PR diff 一并展示（作者均为甲方提交，乙方未改动其内容）。合入后 main 即得到完整甲方评审历史。

## 2. 真实 GitHub Actions 十检查证据（绿灯）

- 全绿 run：**https://github.com/rexrui/HRVideoCreation/actions/runs/51714032492**（事件 pull_request，HEAD 4e37a36，总时长约 2 分钟墙钟；截图 `evidence/02-greenrun-all10.jpg`、PR Checks 页 `evidence/03-pr1-checks-tab.jpg`）。
- PR checks 实测：install ✅ / typecheck ✅ / lint ✅ / circular ✅ / deps-guard ✅ / unit ✅ / build ✅ / e2e-chromium ✅ / e2e-chrome ✅ / **e2e-msedge (windows-latest) ✅**；e2e-large 按设计 skipped（永不进 required）。
- e2e 三 project 均对 build 归档的同一份 web-dist artifact 实测：chromium 全量 2 用例；chrome（ubuntu stable channel）仅 @p0；msedge（windows 系统 Edge，仅 @p0）真实跑通。

### 实测耗时回填（run 51714032492，`logs/03-green-job-timings.tsv`）

| job | 执行秒数（completedAt−startedAt） | gh pr checks 墙钟 |
| --- | --- | --- |
| install | 10s | 10s |
| typecheck | 18s | 18s |
| lint | 16s | 16s |
| circular | 11s | 11s |
| deps-guard | 13s | 13s |
| unit | 14s | 14s |
| build | 13s | 13s |
| e2e-chromium（含装浏览器/起 preview） | 22s | 22s |
| e2e-chrome（@p0） | 47s | 47s |
| e2e-msedge（windows，@p0） | 50s | 50s |

远低于 SA-03 的 timeout（10/15min），不触发"msedge >15min 走 ADR 微调"条件。建议 PM 把上述实测行回填《工程环境与CI方案》§2 与进度看板对应栏（乙方写作范围限 docs/qa/dev5-02，未代改 ADR/看板）。

### 首跑发现并修复的两处 workflow 真实缺陷（非环境问题、未放宽检查）

1. run 51711153242：`e2e-msedge` 43s 红，`error: option '-g, --grep <grep>' argument missing`。根因：PowerShell 7 把 `--grep @p0` 拆参时吞掉 `@p0`。修复：matrix 统一 `--grep=@p0`（bash/PowerShell 等价；本地实测只选中 1 条 @p0）。日志 `logs/10-msedge-fail-powerShell-splatting.log`，commit 23e74ab。
2. run 51713337262：grep 修复后 msedge 真正起跑，但 1m7s 红：`Video rendering requires ffmpeg binary … ffmpeg-win64.exe`（windows runner 不自带 Playwright ffmpeg；Linux 侧由 `--with-deps chromium` 顺带装齐）。修复：Windows 步骤显式 `playwright install ffmpeg`（Playwright CDN，SA-03 §1.1 允许域名），edge 仍用系统预装。日志 `logs/11-msedge-fail-missing-ffmpeg.log`，commit 4e37a36。修复后 run 51714032492 全绿。
- 另有平台提示：actions/checkout@v4、setup-node@v4 当前以 Node 24 兼容运行（GitHub 侧 Node20 弃用公告），不影响结果；升级 action 主版本留后续工程任务，不在本任务自改。

## 3. 分支保护

见 **[分支保护设置清单.md](./分支保护设置清单.md)**：账号实测有 ADMIN，`gh api PUT /branches/main/protection` 一次成功并回读验证——10 个 required checks（strict/up-to-date 勾选）、1 个必需 PR 审批、conversation resolution、禁直推（必经 PR）、禁 force push、禁删除、enforce_admins=true。

- 实证拦截：保护生效后 PR #1 API 状态 `mergeable=true / mergeable_state=blocked`；红检查时 Merge status 面板明示 "Merging is blocked"、"ci/e2e-msedge Required Failing"、Merge 按钮置灰（`evidence/01-pr1-merge-blocked-required.jpg`）。
- 全绿后仍因"至少 1 个有写权限者 approve"保持 blocked（截图 §evidence）。
- squash-only 项：Owner 2026-12-25 已配置（API 回读 squash=true/merge=false/rebase=false），设置页截图 `evidence/05-repo-settings-squash-only.jpg`，清单 §3 已勾销。

## 4. 11+1 故意失败红 run 实证（SA-03 §2.11）

方法：每条违规基于 origin/m0-baseline（4e37a36，全绿基线）建独立临时分支 `ci-proof/<id>-<slug>`，开 draft PR 触发**真实远端 run**；全部 12 条注入先在本地 detached worktree `/tmp/ciproof` 预飞（目标 gate 必红、交叉 gate 保绿，预飞日志），再推远端。每条 run 完成后：归档 run 页截图（`evidence/red-*.jpg`）、失败日志（`logs/red-*.log`）、关闭 PR、删除远端临时分支（无 force、无历史改写）。机器记录 `redruns.tsv`。

| # | 注入 | 预期红灯 | PR | run | 实际红 job | 判定 |
| --- | --- | --- | --- | --- | --- | --- |
| 01 | core/index.ts 追加 export const x: number = 'x' | typecheck 专属 | [#2](https://github.com/rexrui/HRVideoCreation/pull/2)（closed） | [51714586376](https://github.com/rexrui/HRVideoCreation/actions/runs/51714586376) | typecheck | ✅ MATCH |
| 02 | core 新增 export const x: any = 1 | lint no-explicit-any | [#3](https://github.com/rexrui/HRVideoCreation/pull/3)（closed） | [51714946059](https://github.com/rexrui/HRVideoCreation/actions/runs/51714946059) | lint | ✅ MATCH |
| 03 | core 两文件互调函数成环 | circular (madge) | [#4](https://github.com/rexrui/HRVideoCreation/pull/4)（closed） | [51715307240](https://github.com/rexrui/HRVideoCreation/actions/runs/51715307240) | circular | ✅ MATCH |
| 04 | web dependencies 加 axios@^1（含 lockfile） | deps-guard | [#5](https://github.com/rexrui/HRVideoCreation/pull/5)（closed） | [51715671751](https://github.com/rexrui/HRVideoCreation/actions/runs/51715671751) | deps-guard | ✅ MATCH |
| 05 | tsx 写 dangerouslySetInnerHTML | lint react/no-danger | [#6](https://github.com/rexrui/HRVideoCreation/pull/6)（closed） | [51715969905](https://github.com/rexrui/HRVideoCreation/actions/runs/51715969905) | lint | ✅ MATCH |
| 06 | ts 写 document.body.innerHTML = ... | lint 危险HTML selector | [#7](https://github.com/rexrui/HRVideoCreation/pull/7)（closed） | [51716310586](https://github.com/rexrui/HRVideoCreation/actions/runs/51716310586) | lint | ✅ MATCH |
| 07 | 新增 expect(1).toBe(2) | unit (vitest) | [#8](https://github.com/rexrui/HRVideoCreation/pull/8)（closed） | [51716692832](https://github.com/rexrui/HRVideoCreation/actions/runs/51716692832) | unit | ✅ MATCH |
| 08 | index.html 指向不存在的入口 | build (vite) | [#9](https://github.com/rexrui/HRVideoCreation/pull/9)（closed） | [51717090420](https://github.com/rexrui/HRVideoCreation/actions/runs/51717090420) | build | ✅ MATCH |
| 09 | build job 注入 BUDGET_FAIL_KB=1 | build (check-bundle) | [#12](https://github.com/rexrui/HRVideoCreation/pull/12)（closed） | [51720093783](https://github.com/rexrui/HRVideoCreation/actions/runs/51720093783) | build | ✅ MATCH |
| 10 | 入库 51MB 随机文件 | install (large-files) | [#13](https://github.com/rexrui/HRVideoCreation/pull/13)（closed） | [51720346885](https://github.com/rexrui/HRVideoCreation/actions/runs/51720346885) | install | ✅ MATCH |
| 11 | 反转冒烟断言标题 | e2e 三通道 | [#10](https://github.com/rexrui/HRVideoCreation/pull/10)（closed） | [51717586659](https://github.com/rexrui/HRVideoCreation/actions/runs/51717586659) | e2e-msedge,e2e-chrome,e2e-chromium | ✅ MATCH |
| 12 | 新增 prettier 不接受/eslint/tsc 接受文件 | lint (prettier --check) | [#11](https://github.com/rexrui/HRVideoCreation/pull/11)（closed） | [51718007575](https://github.com/rexrui/HRVideoCreation/actions/runs/51718007575) | lint | ✅ MATCH |

说明：
- 08-build/09-bundle 红时三个 e2e job 按 `needs: build` 设计被 skip（预期）；10-large 红在 install 时，下游全部 skip（预期）；11-e2e 三个通道同红（断言反转对全量与 @p0 都生效，符合 SA-03"对应 e2e project 红"）。
- 红 required check 对 merge 的真实拦截见非 draft 的 PR #1 实证：`evidence/01-pr1-merge-blocked-required.jpg`（msedge Required Failing 时 merge 禁用）；全绿后仍被审批要求拦截见 `evidence/04-pr1-green-approval-blocked.jpg`。
- 本地预飞修正了 4 个注入设计：type 用 export 避免 no-unused-vars 连带 lint 红；循环用互调函数避免 TS7022 连带 typecheck/lint 红；51MB 需 git add 后才进 git ls-files；e2e 反转文案用等宽汉字避免 prettier 连带红。

## 5. 证据清单

- `evidence/`：绿灯 run 页、PR checks 页、merge 禁用态（红/绿两种）、12 张红 run 页。
- `logs/`：本地 ci:check 全量日志、两次 msedge 红日志、12 条红 run 失败日志、绿灯 job 耗时。
- `redruns.tsv`：红 run 机器记录（PR 号、run id、预期/实际红 job、MATCH/DIFF、各 job 秒数）。

## 6. 许可证 unknown 三项登记

已登记 **`docs/adr/SA04-输入-许可证登记.md`**（SA-04 输入）：caniuse-lite CC-BY-4.0（Babel/browserslist 构建期数据集）、postcss-values-parser MPL-2.0（madge→precinct 链路、CI 工具用、文件级弱 copyleft 不触发）、rc 复合 BSD/MIT/Apache（madge 配置读取，三分支全在允许集，M1 加 SPDX OR 解析即自动转绿）。均 devDependencies 传递依赖、不进 bundle；违禁 0。CI 接 licenses 检查按任务书留 M1 首周，本任务只登记不实现。

## 7. 未决问题 / 请乙SA 预审 → 甲SA 复核

1. 两处 workflow 修复（23e74ab/4e37a36）属工程文件正常修复，已随 PR #1 提交；请复核"未放宽任何检查/未改 required 清单"的判断。
2. ~~squash-only 合并方式 1 项待 Owner 手动~~ **已关闭**：Owner 2026-12-25 配置完成，截图 `evidence/05-repo-settings-squash-only.jpg`。
3. 实测耗时建议回填 SA-03 文档与看板（§2 表）。
4. vendor-react 67.26/70KB 观察项（DEV5-01 已披露）无变化。
5. actions/checkout、setup-node Node20 弃用提示：后续统一升级 v4→v5/适配版本，非本任务范围。

## 8. TSR-9 临时编解码三通道实证（QA2-01，两阶段推送）

Owner 授权的追加任务：在真实 GitHub Actions（amd64）签收 Playwright 1.66.1 内置 CFT 的编解码能力，排除 QA-1 凌晨 err4 的"误用全局 playwright 1.51/Chromium134"探针因素。

**阶段1**（commit `dd88fad`）：临时 workflow `.github/workflows/qa2-tsr9-codec-verify.yml`（非 required、不动 ci.yml）+ `e2e/tsr9-codec-verify.spec.ts`（无 TSR9_VERIFY 时 beforeEach skip，正式 ci 实测 2 passed/1 skipped）。run **https://github.com/rexrui/HRVideoCreation/actions/runs/51728996911** 三 job 全 success：

| job | runner | 耗时 |
| --- | --- | --- |
| tsr9-chromium（内置 CFT 161） | ubuntu-latest | 49s |
| tsr9-chrome（stable channel） | ubuntu-latest | 74s |
| tsr9-msedge（系统 Edge） | windows-latest | 61s |

TSR9_MATRIX 日志原文（三通道一致，完整日志 `logs/tsr9/{chromium,chrome,msedge}-full.log`）：

| dataId（编码族） | chromium | chrome | msedge |
| --- | --- | --- | --- |
| F-A / MX-MP4-H264（h264） | frame-advances（8s/720p、5s/360p） | frame-advances | frame-advances |
| MX-WEBM-VP9（vp9） | frame-advances | frame-advances | frame-advances |
| MX-MP4-AV1（av1） | frame-advances | frame-advances | frame-advances |
| MX-MP4-H265-HVC1（h265） | err4 NO_SUPPORTED_STREAMS（无 HEVC 许可，符合预期） | 同左 err4 | 同左 err4 |
| F-F broken（无 moov） | err4 COULD_NOT_OPEN（探针健全性，符合预期） | 同左 | 同左 |

结论：**Linux amd64 内置 chromium 的 H.264 全部 frame-advances，无 err4**——与 QA-2 amd64 容器证据（19✅/7❌）、arm64 失败清单逐项一致，架构差异与 1.51 探针误用均排除；按 Owner 裁决①ci.yml 不改、chrome 不升全量、H.264 全保留。H.265/HVC1 三通道均不解码（平台许可编解码，本就不承诺）；broken 必报错保证探针不假阳性。

**阶段2**（commits `f4f1b32`/`aaa524a`，Owner 批准后执行）：删除临时 workflow 与 tsr9 spec；三条 QA2-01 冒烟转正式件（`smoke-import-fixture`、`smoke-idb-seed` 两条 @p0 + `qa2-selftest` 四条非 @p0 基建自检）；QA1-02 已审 27 件 inrepo fixture 与 tools 全量入库（约 5.4MB，最大 828KB，大文件 F-H/F-I 仍外置）；docs/qa/qa2-01 报告/矩阵/证据/日志（含本 run 矩阵附件）入库。推送前本地三连：tsc 0 错误、lint/prettier 干净、chromium 全量 **8 passed**（无 tsr9 skip；日志 `logs/13~15-stage2-*.log`）。正式 ci run **https://github.com/rexrui/HRVideoCreation/actions/runs/51732130212**（head 4d3acb9）十检查全绿：e2e-chromium 8 passed (5.0s)、e2e-chrome 3 passed @p0 (4.5s)、e2e-msedge 3 passed @p0 (13.1s)，临时 workflow 不再触发；截图 `evidence/06-stage2-green-run.jpg`。TSR-4 双 webServer 需求单随 docs/qa/qa2-01 挂账（M1 提测前关闭项，非 M0 阻断）。
