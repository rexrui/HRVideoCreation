# DEV5-01 脚手架技术预审（乙方 SA，预审结论待甲SA M0 实物评审）

| 项 | 内容 |
| --- | --- |
| 预审人 | 乙方 SA（OQ-9=A） |
| 日期 | 2026-12-25 |
| 对象 | DEV5-01 脚手架（根配置、`.github/`、`apps/web`、`scripts`、`e2e`）+ `docs/qa/dev5-01/`（REPORT、logs×11、licenses.json） |
| 依据 | SA-03 工程环境与 CI 方案（76fde65 有条件通过）、ADR-0001/0002/0005/0006/0009/0010、G0/SA-02 评审 |
| 方式 | 全部门禁独立复跑（不信自报）+ 配置/证据抽查 + prettier 越界目检 |

## 结论：**通过，直送甲SA M0 实物评审**

无打回项、无 P0/P1。十检查本地复跑全绿且与 logs 一致；dnd-kit×React 19 证据真实充分（G0 待复核项可关闭，ADR-0005 无需修订）；prettier 越界事件确认是工具误跑、已如实披露并还原，4 个保留磁盘版文档目检完好，防再发收口有效。3 项跟踪/观察不阻塞：①WBS L187 残留旧 D5 措辞（PM 文档，非本次损坏，转 PM 同步；ADR-0006 同类残留我已顺手修正）；②3 个 unknown 许可证待 SA-04 登记；③vendor-react 2.74KB 余量为 M1 观察项（处置建议见 §5）。

## 问题清单

| # | 级别 | 位置 | 问题 | 处置 |
| --- | --- | --- | --- | --- |
| 1 | 流程问题（不升 P0） | DEV5-01 §7 | `prettier --write .` 在 `.prettierignore` 未含 docs/ 时越界格式化 docs/ | 已还原+披露；`.prettierignore` 已加 `docs/`（实测生效）；建议沉淀纪律：**先有 ignore 白名单，再跑全仓格式化**；CI 侧无影响（lint 复跑绿） |
| 2 | 跟踪（PM） | WBS v2.3 L187（SA-02 任务描述行） | 仍写「槽位校验按 endMs−startMs」，与 Owner D5 裁决（endMs 绝对值）矛盾；属历史派遣文本陈旧，非 prettier 损坏 | 转 PM 下版同步；DEV1-05 实际任务卡（L407）口径已正确，不误导开发 |
| 3 | 跟踪（SA-04） | licenses.json | 3 个 unknown：caniuse-lite(CC-BY-4.0 数据集)、postcss-values-parser(MPL-2.0，传递)、rc(BSD-2/MIT/Apache 复合)；违禁 0 | DEV 任务引入新依赖前 SA-04 登记；当前 check-licenses 对 unknown 仅提示不红、forbidden 才红、未入十检查，机制可接受 |
| 4 | 观察（M1） | vendor-react chunk | 67.26KB/70KB，余量 2.74KB | 见 §5，不阻断 M0 |
| 5 | 提示 | scripts/check-large-files.mjs | 仅扫 git 索引（tracked+staged）；未 `git add` 的新文件本地扫不到 | 故意失败验证已用 git add 覆盖；CI 在推送后全是 tracked，无缺口；DEV5-02 无需改 |

## 1. 门禁独立复跑（本机 Node v22.x / pnpm 9.15.9，每条跑一次）

| 检查 | 命令 | 复跑结果 | 与 logs 对照 | 结论 |
| --- | --- | --- | --- | --- |
| frozen-install | `pnpm install --frozen-lockfile` | exit 0，Already up to date | part1 一致 | ✅ |
| typecheck | `pnpm typecheck`（tsc -b --force） | exit 0 | 一致；strict 五开关在 tsconfig.base 实测在位（含 useUnknownInCatchVariables、verbatimModuleSyntax） | ✅ |
| lint | `pnpm lint`（eslint . + prettier --check .） | exit 0，All matched files use Prettier code style | 09-ci-check.log 一致 | ✅ |
| madge | `pnpm madge` | No circular dependency found | 一致（文件数随 packages 自然变化） | ✅ |
| check:deps | `pnpm check:deps` | 通过，无白名单外运行时依赖，内部边合规 | 04 失败日志证明能红 | ✅ |
| check:large-files | `pnpm check:large-files` | 通过 | 08 失败日志证明能红（git add 51MB 即 exit 1） | ✅ |
| test:unit --coverage | `pnpm test:unit` | **45 passed / 53 todo / 0 failed**，10 跑/3 skip；v8 html+json-summary 产出；无 --passWithNoTests | 与 part2/09 完全一致 | ✅ |
| build | `pnpm build` | exit 0，38 modules，manifest+固定 vendor chunk | 一致 | ✅ |
| check-bundle | `pnpm check:bundle` | exit 0，JS 初包 83.88KB gzip（≤310 目标） | 逐 chunk 一致 | ✅ |
| e2e chromium | `pnpm e2e` | **2 passed (1.9s)**：@p0 外壳冒烟 + dnd 真实指针排序，跑 vite preview | 一致 | ✅ |

故意失败 7 条日志（02–08）逐条 tail 核对：any→1 error、环→Found 1 circular、axios→白名单+HTTP 客户端提示、no-danger/innerHTML→1 error、BUDGET_FAIL_KB=1→硬失败、51MB→拦截，全部"正确变红"。注入文件用后即删，当前全绿复跑确认已恢复。

## 2. ci.yml 十检查与 SA-03 一致性

- job 名：`install/typecheck/lint/circular/deps-guard/unit/build/e2e-{chromium,chrome,msedge}`，与 `.github/required-checks.md` 10 项逐字一致；e2e-large 明示 schedule+workflow_dispatch、永不进 required。
- matrix：chromium `grepArgs:''`（全量，ubuntu）；chrome `--grep @p0`（ubuntu+channel 安装）；msedge `--grep @p0`（windows 预装稳定版）——与 SA-03 裁决①/ADR-0009 §3-5 修订一致。
- artifact：coverage（unit）、web-dist（build，e2e 下载同份产物跑 preview）、e2e-trace-*（仅失败）；`permissions: contents: read`；concurrency 按 ref、PR 可取消；无部署/外网/secret job；缓存 Playwright 浏览器与 pnpm store。
- §6 偏差 1（ci.yml 由 DEV5-01 而非 DEV5-02 落地）：按任务书执行，接受；DEV5-02 剩余项（真实 GitHub 红 run/merge 禁用截图、三 job 耗时、补 lockfile/prettier 失败举证）清晰。

## 3. dnd-kit / React 19 兼容性证据（ADR-0005 G0 待复核项）

- `logs/01`：默认安装无 peer warning；`--config.strict-peer-dependencies=true` STRICT_EXIT=0（正向证明非靠关闭检查）；解析到 react/react-dom 19.3.1 peer，三包 peer 声明 `react>=16.8.0` 覆盖 19；**未用 peerDependencyRules** → ADR-0005 无需修订。
- `DndProbe.test.tsx` 非假断言：桩接两槽位 getBoundingClientRect 后真实走 KeyboardSensor——移动中断言顺序**仍为 A→B**（证明移动不提交），空格 drop 后断言 **B→A**（onDragEnd 提交）；组件确为 dnd-kit DndContext+useSortable+arrayMove，PointerSensor 6px 激活约束在位。
- e2e `dnd-probe.spec.ts`：真实 page.mouse move/down/move(steps)/up 越过阈值，非 dragTo 黑盒、非合成 HTML5 DragEvent，我复跑 801ms 通过。
- 结论：G0「React 19 + dnd-kit 三包实装可用」待复核项**证据充分，建议甲SA 关闭**。

## 4. prettier 越界事件目检（重点）

### 4.1 事实与还原
- `docs/owner-review/`（已跟踪）：`git diff` 0 行，复核零 diff（与 PM 已核一致）。
- `.prettierignore`：已含 `docs/`；实测 `prettier --list-different .` 命中 docs 文件数 = **0**，防再发对当前配置有效。
- 全 docs/ 30 个 md 扫描：代码围栏全部配对、无 U+FFFD、无 100 行以下截断；4 个保留磁盘版表格管道逐块一致（0 mismatch）、分隔行 0 损坏、中文全角标点完好（唯一"半角逗号夹中文"命中在 `max(16s,总时长,可视)` 代码表达式内，正常）。

### 4.2 四个保留磁盘版文档目检
| 文档 | 目检结果 |
| --- | --- |
| adr/README.md | 完好；SA-02/SA-03 索引行（含 todo 映射链接、D5/D4 状态）在；107 行表格一致 |
| adr/0006-测试体系.md | 完好；§2 四层表、故障矩阵 TC-IMP-015 行（4000/5000@3000 整段回退）在；发现 §2.2-11 旧 D5 措辞——**非格式化损坏**，已在本次预审顺手修正（endMs 绝对值+非 0 起点反例，加 §8 修订记录） |
| prd/README.md | 完好；PRD v1.3/验收单 116 条/WBS v2.3 链接与行数正常，4 行索引表列数一致 |
| WBS 任务拆解 | 完好；683 行/2 对围栏/表格 0 损坏；v2.3 头部（甲SA commit ff77c04、53 todo 归属、DEV1-05 解缓）在；L187 旧 D5 措辞见问题 #2（PM 改）；DEV1-05 任务卡 L407 口径已正确 |

### 4.3 性质判定
工具误跑（无 ~/.claude/owner-review 恶意写入），主动披露 + 立即 git 还原 + 16 文件会话重放重建并逐字节自校 + 4 新内容保留有词级 diff 依据。定**流程问题**（记录在案，不升 P0），整改要求：格式化命令先验 ignore；建议 DEV5-02 在 PR 模板/脚手架 README 写一行「禁对 docs/ 跑 prettier --write」。

## 5. vendor-react chunk 余量 2.74KB 观察项意见

- 性质：React 版本被 lockfile 钉死（19.3.1），M1 业务增量进 app/vendor-dnd chunk，**不会自然增长 vendor-react**；唯一触线途径是 react/react-dom 小版本升级或往该 chunk 错分模块。
- 总量无虞：83.88KB vs 310 目标，余量 226KB；70KB 分 chunk 线比 ADR-0010 原估（react+dom ~48KB）紧，是 React 19 实值偏差，非实现问题。
- 建议：①M0 不动阈值；②M1 出口评审复记一次 vendor-react 实 gzip；③lockfile 出现 react 小版本 bump 时，PR 必须附 check-bundle 结果，触 70KB 走 ADR-0010 阈值微调评审（连同 manualChunks 分组复核），不得 DEV 自改；④预警可设在 68KB（余量 2KB）时 PR 书面说明。

## 6. 包边界（constants/core 未被脚手架改动）

- packages/ 为未跟踪文件，git 无基线；以内容+测试交叉验证：D5 绝对值注释/反例、五组 pattern MIDI 数组、asset-descriptor-mismatch 类型等 SA-02 末轮内容均在；core/constants 单测数 20+22 真实断言、53 todo 与甲SA 评审快照一致（dev 侧改动会导致计数漂移）。
- eslint 叠加层 glob 精确到 `packages/{core,constants}/src/**`（配置文件不被 type-aware 规则误伤），core 纯净 selector 在位（no-restricted-globals 禁 window/document 等；URL.createObjectURL 白名单仅 `packages/media/**/object-url-registry.ts`；innerHTML 赋值/react/no-danger error）。
- 包内 COVERAGE_GATE=false 机制保持（阈值 DEV1-02 PR 翻 true）；vitest workspace per-project 形态与 SA-03 §2.7 一致。

## 7. licenses.json

471 allowed / 0 forbidden / 3 unknown（与 REPORT §5 一致，名单见问题 #3）；generatedAt 时间戳在；check-licenses.mjs 对 forbidden exit 1、unknown 仅列示，未接十检查——M0 可接受，SA-04 登记 3 项后闭环。

## 8. 给甲SA M0 实物评审的提示

1. 本地证据可独立复现（命令与本报告 §1 相同）；GitHub 侧 required checks/merge 禁用/真实红 run 截图属 DEV5-02 交付，不在本次预审范围。
2. dnd 待复核项建议随本次证据关闭。
3. 请一并确认问题 #2（WBS L187）转 PM 的流转，与我已改的 ADR-0006 §2.2-11/§8 diff。
