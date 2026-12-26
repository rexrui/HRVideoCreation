# Required status checks 与分支保护清单（SA-03 §2.10 / §3）

本文件化 required checks 清单与分支保护设置项，由**仓库管理员（甲方 SA/Owner）**
在 GitHub repo Settings 点击设置；DEV5-02 在验证分支 `chore/ci-gate-proof`
上复核生效（SA-03 §2.11 故意失败举证）。

## Required status checks（11 项，名字与 `.github/workflows/ci.yml` job name 逐字一致）

1. `install`
2. `typecheck`
3. `lint`
4. `circular`
5. `deps-guard`
6. `unit`
7. `build`
8. `e2e-chromium`
9. `e2e-chrome`
10. `e2e-msedge`
11. `unit-core-coverage`（甲SA G1 PR#18 §I1 新增：@hrvs/core 项目级覆盖率硬门控，core 80/75；constants 90 同 job 出报告待开关翻转）

说明：

- `e2e-large`（schedule / workflow_dispatch）**永不进** required checks。
- `licenses`（M1 支持队列②，PR #19）在 SA-04/甲SA 裁决前**暂不进** required checks。
- `unit`（根 vitest workspace 合并覆盖率）与 `unit-core-coverage`（包目录 project 级 thresholds 求值）并存：per-project 阈值只在后者真实阻断（甲SA G1 PR#18 §I1）。
- matrix job 首次跑过后才会出现在可选 checks 列表中。
- PR 上任一检查红/缺失，合并按钮必须禁用；无人工豁免入口（豁免仅来自甲方书面，红线 §9.5）。

## Settings → Branches → main 规则

1. Require a pull request before merging：勾；Required approvals = 1
   （M0 乙方 SA 预审 + 甲方 SA 评审，OQ-9=A）。
2. Require status checks to pass before merging：勾；
   - Require branches to be up to date before merging：勾；
   - 按上表添加 10 个 checks。
3. Require conversation resolution before merging：勾。
4. Restrict force pushes：关（禁 force push）。
5. Restrict deletions：关（禁删除分支）。
6. Do not allow bypassing the above settings：勾（管理员同样受约束）。
7. 不勾 Require linear history / merge queue / Require signed commits。
8. Settings → General → Pull Requests：只保留 Allow squash merging；
   关闭 merge commit / rebase merge。

## 分支与提交约定

- 分支：`feat/<任务ID>-<短描述>`、`fix/<任务ID>-...`、`chore/...`、`docs/...`。
- 提交：Conventional Commits（`feat/fix/test/refactor/docs/chore(scope): ...`）。
- P1 期间代码是否 commit 听 PM 统一指令。
