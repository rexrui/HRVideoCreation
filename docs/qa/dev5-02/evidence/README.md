# DEV5-02 证据图索引（截图小体积 jpg）

> 截图均为 2026-12-25 实际页面；GitHub Actions run 链接与 PR 号见 `../REPORT.md` 与 `../redruns.tsv`。
> 红 run 临时 PR 用后即关闭、分支删除；run 页在仓库 Actions 历史中永久可查（PUBLIC）。

## 绿灯与分支保护

| 文件 | 内容 |
| --- | --- |
| `01-pr1-merge-blocked-required.jpg` | 首跑 msedge 红时 PR #1 Merge status：`ci/e2e-msedge Required Failing` + 审批缺失 → "Merging is blocked"，Merge 按钮置灰（保护刚配置后即生效） |
| `02-greenrun-all10.jpg` | 修复两处 workflow 缺陷后 run 51714032492：install/typecheck/lint/circular/deps-guard/unit/build/e2e 三通道共 10 项全绿，e2e-large skipped |
| `03-pr1-checks-tab.jpg` | PR #1 Checks 页十检查全绿列表 |
| `04-pr1-green-approval-blocked.jpg` | 十检查全绿后（1 skipped=e2e-large，10 successful）仍因无 approve 被拦：Review required / Merging is blocked / Merge 按钮置灰 |
| `05-repo-settings-squash-only.jpg` | Owner 2026-12-25 配置后仓库 Settings→General→Pull Requests：merge commits 未勾、squash merging 勾选、rebase merging 未勾（API 回读一致） |
| `06-stage2-green-run.jpg` | TSR-9 阶段2 后正式 ci run 51732130212：临时 workflow 已撤，十检查全绿（chromium 8 passed / chrome 3 / msedge 3） |

## 11+1 故意失败红 run（SA-03 §2.11，`red-<id>-<slug>.jpg`）

| 文件 | 注入 | 预期/实际红 job |
| --- | --- | --- |
| `red-01-type.jpg` | core 追加 `export const x: number = 'x'` | typecheck（注解：TS2322 string→number） |
| `red-02-any.jpg` | core 新增 `export const x: any = 1` | lint（core no-explicit-any: error） |
| `red-03-circular.jpg` | 两文件互调函数构成环 | circular（madge） |
| `red-04-deps.jpg` | web dependencies 加 axios@^1（含 lockfile） | deps-guard |
| `red-05-danger.jpg` | tsx 写 dangerouslySetInnerHTML | lint（react/no-danger） |
| `red-06-innerhtml.jpg` | ts 写 `document.body.innerHTML = ...` | lint（危险 HTML selector） |
| `red-07-unit.jpg` | 新增 `expect(1).toBe(2)` | unit（vitest） |
| `red-08-build.jpg` | index.html 指向不存在入口 | build（vite 构建失败；e2e 因 needs:build skip） |
| `red-09-bundle.jpg` | build job 注入 `BUDGET_FAIL_KB=1` 环境变量 | build（check-bundle 硬失败） |
| `red-10-large.jpg` | 入库 51MB 随机文件 | install（check-large-files；下游全 skip） |
| `red-11-e2e.jpg` | 反转冒烟断言标题 | e2e-chromium / e2e-chrome / e2e-msedge 三通道红 |
| `red-12-prettier.jpg` | 新增 prettier 不接受、eslint/tsc 接受的文件 | lint（prettier --check 段） |

红 required check 对 merge 的真实拦截直接见 `01-pr1-merge-blocked-required.jpg`（非 draft 的 PR #1：msedge Required Failing + 无审批，Merge 按钮置灰）。
