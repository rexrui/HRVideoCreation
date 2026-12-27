# SA-02 骨架 todo / notImplemented → DEV 任务映射表（M0 出口核无孤儿）

| 项 | 内容 |
| --- | --- |
| 产出 | 乙方 SA（SA-02），2026-12-25，应甲SA 评审 P1-3 |
| 基线 | `packages/core`、`packages/constants` 当前快照：**54 个 `it.todo` + 12 处 notImplemented 符号**（2026-12-25 QA-1 Q2 补丁 +1 ε 集成 todo）；vitest 实测 46 passed / 54 todo |
| 用途 | ① Owner/PM 派 DEV1-01～DEV1-05、DEV4-03 任务书的输入；② 每个 DEV PR 验收要求「名下 todo 全部转正（真实断言）或显式书面移交流向」；③ M0 出口甲SA 核无孤儿 |
| 规则 | todo 标题与契约节号/TC 号一一对应；转正 = 删除 `it.todo` 改为真实断言，不得空断言（红线 §7）；notImplemented 消息串已含任务号，转正时删除占位抛错 |

## 1. `it.todo` 逐条映射（按测试文件，共 54；18+8+9+14+5）

### 1.1 `packages/core/src/command/commands.test.ts`（18 条 → 全归 DEV1-02，22h）

| # | todo 要点 | 归属 | 契约/验收依据 |
| --- | --- | --- | --- |
| 1 | addClips：多选导入 1 条、保序、选中最后、一次 undo 全撤 | DEV1-02 | §7.2-1；ADR-0006 §2.2-10 |
| 2 | deleteClips：首/中/末夹紧、原位插回、选中恢复 | DEV1-02 | §7.2-2；ADR-0006 §2.2-3 |
| 3 | trimClip：合法 apply；负/空/超时长非法拒绝且无历史条目 | DEV1-02 | §7.2-3；FR-07-3；validateTrim |
| 4 | splitClip：开区间分割/端点越界 floor 中点/共享 mediaId/选中 leftId | DEV1-02 | §0.1、§7.2-4；ADR-0006 §2.2-2 |
| 5 | reorderClips：基于 id、单步与拖拽同命令、no-op 不入栈、逆排列 undo | DEV1-02 | §7.2-5；ADR-0006 §2.2-4 |
| 6 | setMusic：选曲/取消、prev 逆数据 | DEV1-02 | §7.2-6 |
| 7 | setVolume：50 次 input 合并 1 条、undo 回手势起点、键盘步进不合并 | DEV1-02 | §7.2-7/§7.4；ADR-0006 §2.2-9 |
| 8 | setCaptionText：begin/change 不入栈→commit 1 条；Esc cancel 不留痕 | DEV1-02 | §7.4；FR-11-3 |
| 9 | setCaptionStyle：每点 1 条；空文本点样式派两条命令 | DEV1-02 | §7.2-9；FR-11-4 |
| 10 | setProjectName：一手势 1 条；空/超 50 拒绝；隐式 commit 排序 | DEV1-02 | §7.2-10/§7.4 |
| 11 | 10 类命令 JSON.stringify 往返不丢字段、无 File/Blob/URL | DEV1-02 | §0.3；ADR-0006 §2.2-12 |
| 12 | composite：顺序 apply/逆序 undo、历史恰增 1 条 | DEV1-02 | §7.3；ADR-0003 §2.10 |
| 13 | composite：中途校验失败整体不生效（无半截文档） | DEV1-02 | 同上 |
| 14 | composite：一次通知；coalesceKey null；子命令 assetId 计 GC 根 | DEV1-02 | §7.3；ADR-0008 §6.2 |
| 15 | dispatchTransient：两步前后 past/future 长度不变 | DEV1-02 | §7.5；ADR-0006 §2.2-9 |
| 16 | dispatchTransient：过期 generation action 丢弃 | DEV1-02 | §7.5；ADR-0003 §2.7-5 |
| 17 | undo/redo 后 playhead 超长钳 totalMs（空工程 0），不入栈不触发播放 | DEV1-02（接线），依赖 DEV1-03 的 clampPlayheadMs | §7.2 总则；FR-16-4 |
| 18 | zoom/ratio/activeTab 在任何历史操作中不被改动 | DEV1-02 | §7.2/§7.6 |

### 1.2 `packages/core/src/probe/revalidate.test.ts`（8 条 → DEV1-02）

| # | todo 要点 | 归属 | 依据 |
| --- | --- | --- | --- |
| 1 | 分支1 untrimmed：endMs=real、→confirmed、不提示 | DEV1-02 | §5.3 表行1 |
| 2 | 分支2 endMs≤real：不变、原引用 | DEV1-02 | 行2 |
| 3 | 分支3 钳制 endMs=real：adjusted+marker=true+Toast | DEV1-02 | 行3 |
| 4 | 分支4 4000/5000@3000→[0,3000] 无 1ms 残段（TC-IMP-015） | DEV1-02 | 行4；验收单 TC-IMP-015 |
| 5 | 分支5 unknown/failed/非有限/片段不存在/AI 占位：不变 | DEV1-02 | 行5 |
| 6 | 8200@12000 不变；8200@8000 钳 8000 | DEV1-02 | §5.3；ADR-0006 §2.4 矩阵 |
| 7 | **QA-1 Q2 ε 集成**：fake driver 7.9997 秒→取整 8000 后 revalidate 按整数处理（TC-IMP-007）；入口对浮点入参防御 Math.round | DEV1-02 | 契约 §5.4（Q2 补丁） |
| 8 | 内核集成：经 dispatchTransient，past.length 不变 | DEV1-02 | §7.5；ADR-0006 §2.2-9 |

另：该文件含 1 条真实占位断言（skeleton throw），转正时随实现删除，不计 todo。ε 取整纯函数断言（`roundToMs(7.9997)===8000` 等）已在 `model/time.test.ts` 为真实断言，不计 todo。

**DEV4-01 侧 Q2 要求（packages/media 落地时，本仓尚无该包故无 todo 行）**：`MediaProbeDriver` 实现必须在驱动边界对 `video.duration` 执行唯一取整 `Math.round(seconds*1000)`（契约 §5.4-1），并自带 ε 用例（fake/真实元素返回 7.9997 秒 → `ProbeResult.ready.durationMs===8000`；`+Infinity`→unknown-duration；NaN/≤0/取整 0→failed/invalid-duration）；禁止把浮点秒或 floor 截断值写入 MediaRef。

### 1.3 `packages/core/src/selectors/selectors.test.ts`（9 条）

| # | todo 要点 | 归属 | 依据 |
| --- | --- | --- | --- |
| 1 | totalMs = Σ(end−start)；空工程 0；含 AI 片段 5000 | **DEV1-02**（WBS 明示派生选择器在其任务） | WBS DEV1-02；§8 |
| 2 | offsetMs 逐片段累加；不存在→null | DEV1-02 | 同上 |
| 3 | clipAtTime 左闭右开；空工程/越界 null；边界确定 | DEV1-02 | 同上；ADR-0006 §2.2-5 |
| 4 | selectMaterialPool 去重/首次序/usedByClipIds/AI 不入池 | DEV1-02 | WBS DEV1-02；§8 |
| 5 | selectCanDelete/selectMoveBounds 空工程与首末禁用态 | DEV1-02 | §8；FR-05-8/FR-08-7 |
| 6 | clampPlayheadMs 超长钳 totalMs、空工程 0 | **DEV1-03**（DEV1-02 接线，见 1.1-17） | WBS DEV1-03；FR-16-4 |
| 7 | selectVisibleTicks：视窗+overscan、三档密度、任意滚动 ≤3000 | **DEV1-03**（虚拟化选择器，评审 §4 口径） | ADR-0004 §2.3/§5；§8 |
| 8 | selectVisibleClips：相交+两侧 overscan 2、二分 | DEV1-03 | ADR-0004 §2.4 |
| 9 | selectTimelineWindow：四要素一次投影一致 | DEV1-03 | §8 |

> 归属口径说明：文档派生选择器（total/offset/clipAtTime/素材池/禁用态）按 WBS DEV1-02 任务文「派生选择器：总时长、offset、素材池去重派生」归 DEV1-02；虚拟化三选择器与播放钳制按甲SA 评审 §4「geometry 续作、虚拟化签名锁死」归 DEV1-03。DEV1-02/03 同属 DEV-1，PR 可同批，但验收条目分列。

### 1.4 `packages/core/src/dto/dto.test.ts`（14 条）

| # | todo 要点 | 归属 | 依据 |
| --- | --- | --- | --- |
| 1 | toProjectEnvelope：平铺、epoch→ISO、media[] 含 probeState、无 Blob/URL 键 | **DEV1-04** | §4.2；评审 P2（round-trip 必交） |
| 2 | toExportProjectDTO：字段子集=FR-14-2；durationMs 取值三分支 | DEV1-04 | §1.7/§4.2 |
| 3 | 递归无 file/blob/objectURL/data: 键值；空工程 clips=[] | DEV1-04 | ADR-0006 §2.2-7 |
| 4 | parseProjectEnvelope：合法/缺字段/错类型/额外字段守卫 | DEV1-04 | §4.3/§6 |
| 5 | §13.1/13.2 example 通过对应 v1 schema | DEV1-04 | §4.3 |
| 6 | 导出 DTO 含 probeState/id/merchant 时 schema 拒绝 | DEV1-04 | §1.7；D4 Owner 确认条 |
| 7 | 当前版本合法解析；高版本 schema-unsupported-high+quarantine | DEV1-04 | §6.2 |
| 8 | 低版本迁移链/缺环 shape-invalid；假 v1→v2 验证机制 | DEV1-04 | §6.2；ADR-0006 §2.2-8 |
| 9 | 损坏 JSON 不抛穿、不白屏 | DEV1-04 | §6.2 |
| 10 | 未知 musicId/styleId 回退首项 + warning | DEV1-04 | §6.3；FR-13-4 |
| 11 | 合法 id round-trip 不变；null 保留 | DEV1-04 | §6.3 |
| 12 | 对账①两源一致直接恢复无 warning | **DEV4-03**（恢复路径；core 对账纯函数签名由 DEV1-04 配合） | §11.8 |
| 13 | 对账②信封描述符冲突/多余：assets 权威、缺失占位不伪造、mismatch warning | DEV4-03 | §11.8（甲SA P1-2） |
| 14 | 对账③assets 有 Blob 信封无描述符：不删、补投影/GC、warning | DEV4-03 | §11.8 |

> 12–14 关闭时点：**DEV4-03 恢复路径编码前**（甲SA P1-2）。若对账纯函数落在 core，由 DEV4-03 提需求、DEV1-04 出函数，测试仍归 DEV4-03 PR 转正。

### 1.5 `packages/core/src/batch/validate.test.ts`（5 条 → DEV1-05，缓开工至 D5 diff 复核通过）

| # | todo 要点 | 归属 | 依据 |
| --- | --- | --- | --- |
| 1 | 空选 → empty（含 AI 占位槽位无豁免，TC-BAT-009） | DEV1-05 | §10.3；FR-15-11 |
| 2 | 读取中 → probing | DEV1-05 | §10.2；FR-15-3 |
| 3 | probe-failed/unknown-duration → probe-failed（时长 0） | DEV1-05 | §10.2 |
| 4 | duration-insufficient，requiredMs=模板 **endMs 绝对值**（含非 0 起点 [4000,10000]+9000ms 反例，D5）；精确到组/槽 aria-live | DEV1-05 | §10.2（Owner D5）；TC-BAT-005 |
| 5 | 全部就绪 ok:true；AI 槽位必须真实视频替换 | DEV1-05 | §10.3 |

> 同文件 3 条真实断言（9980/10000 边界、[4000,10000]@9000 反例、skeleton throw）已在仓；DEV1-05 实现后删除 skeleton 断言。FR-15-10 两路径（composite/边界操作）结论待 SA-04 走查回填契约 §10.4，DEV1-05 实现以走查结论为准。

## 2. notImplemented 符号映射（12 处，转正与同名 todo 同 PR）

| 符号（文件） | 归属 DEV 任务 | 关联 todo/验收 |
| --- | --- | --- |
| `createEditorKernel`（kernel.ts） | DEV1-02 | 1.1 全部；ADR-0003 §2.9 |
| `composite` / `applyChildren`（command/composite.ts） | DEV1-02 | 1.1-12/13/14 |
| `revalidateClipAfterProbe`（probe/revalidate.ts） | DEV1-02 | 1.2 全部 |
| `validateTrim`（validation/trim.ts） | DEV1-02 | 1.1-3；FR-07-3 |
| 文档选择器 8 个（selectors/index.ts：totalMs/offsetMs/clipAtTime/selectMaterialPool/selectCanDelete/selectMoveBounds/clampPlayheadMs/selectVisibleTicks/selectVisibleClips/selectTimelineWindow） | 前 7 中前 6 个 DEV1-02；clampPlayheadMs+虚拟化 3 个 DEV1-03 | 1.3 全部 |
| `playbackTransition`（playback/playbackFsm.ts） | DEV1-03 | 逐片段 FSM（WBS DEV1-03；ADR-0003 §2.5）；该文件无 todo，DEV1-03 PR **须自带 FSM 分支单测**（idle/playing/到点暂停/跨片段 seek/越界钳制） |
| `toProjectEnvelope`/`parseProjectEnvelope`/`toExportProjectDTO`（dto/mappers.ts） | DEV1-04 | 1.4-1/2/3/4 |
| `isProjectDTO`/`isExportProjectDTO`/`narrowMusicId`/`narrowFxId`（dto/guards.ts） | DEV1-04 | 1.4-4/5/6/10/11 |
| `createDtoMigrationRegistry`（dto/migrate.ts） | DEV1-04 | 1.4-7/8/9 |
| `validateBatchSlots`（batch/validate.ts） | DEV1-05 | 1.5 全部 |
| 六端口 + 6 seam（ports/*，仅接口无 throw） | 实现归 DEV4-01（Media/URL/探测；**Q2：MediaProbeDriver 边界 Math.round 取整 + ε 用例，见 §1.2 末**）、DEV4-03（Storage）、DEV3-04（Ai 占位 apps/web 实现）、DEV5-03（Render unsupported/Merchant/Navigation 装配）、audio 包 DEV3-04（AudioPreviewPort 合成器） | ADR-0011 §3；契约 §5.4；bootstrap 唯一装配在 DEV5-03 |
| IDB v1 记录/迁移常量（idb/records.ts，IDB_V1_MIGRATION 已是真实实现） | DEV4-03 直接消费；存储层迁移实现归 DEV4-03 | §11；1.4-12/13/14 |

## 3. constants 侧（DEV1-01，3h）

- 30 枚举 id/label/mood/bpm/color/fxClassName/decoration/animation/waveform 与 6 常量**已全部逐字落盘并有 22 条真实断言**，DEV1-01 不得改 id/顺序/值；
- **D3 已由 SA-02 于 2026-12-25 直接关闭**：10–14 号 5 组 independent pattern（MIDI 编号×16）已从 clean 原型 `playMusic()` L1093 逐字移植入 `music.ts`，music.test.ts 含逐字快照断言；DEV1-01 剩余职责仅音频包侧公式实现（#0–9 `(j+i*2)%8`、freq=`440*2^((n-69)/12)`、triangle[1,11,13]、16 拍自停），G1 甲SA 仍按原型逐音核对。

## 4. 孤儿核查与流转纪律

- 当前每条 todo/每个 throw 均在上表有唯一 DEV 归属；无标注「待定」的实现项。
- 例外的跨任务依赖仅两条：1.1-17（DEV1-02 依赖 DEV1-03 clampPlayheadMs）、1.4-12～14（DEV4-03 可向 DEV1-04 提 core 对账函数需求）；均在同 DEV-1 编制内或已列关闭时点。
- PR 验收：名下 todo 未转正则不合入；确需移交必须在 PR 说明新 owner 并同步更新本表（甲SA 留痕）。
- DEV1-05 缓开工：D5 绝对值口径小改经甲SA diff 复核通过后开工。
