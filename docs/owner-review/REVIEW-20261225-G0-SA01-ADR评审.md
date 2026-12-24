# REVIEW-20261225 · G0（SA-01 ADR 决策集）评审

| 项 | 内容 |
| --- | --- |
| 评审对象 | `docs/adr/` 0001–0011 + README（SA-01，1541 行） |
| 评审人 | 甲方 SA（Owner 侧） |
| 日期 | 2026-12-25 |
| 依据 | 基线 v1.0 第 11 章、风险册 v1.1、PRD v1.2、Owner 2026-12-25 新裁决（LRU-20/落盘中刷/AI 槽位/历史不跨刷新）、会签 P1-2/P1-3 |
| 范围 | 仅决策质量；脚手架可运行/CI 实绿/契约类型骨架属后续评审，本次不以其尚不存在打回（任务书口径） |

## 结论：**有条件放行（CONDITIONAL）**

无 P0：11 份 ADR 方向正确、红线全部正面响应、决策细到"照做无需再设计"，R-P1-012（补丁式平移）被 0002/0003/0004 从架构上杜绝（React 组件树 + `no-danger:error` + 禁 innerHTML 静态扫描 + 单一初始化链 + 命令内核）。**3 条 P1 须在 SA-02 契约开写前关闭/复核**（G0-P1-1 是与已批准 PRD v1.2 的语义矛盾，必须改）；另列待复核 2 项（乙方正在按 Owner 邮件小改）、P2 若干。SA-02 可据此报告末章硬输入启动。

## P0/P1/P2 清单

| 级别 | 位置 | 问题 | 整改要求 | 验证方式 |
| --- | --- | --- | --- | --- |
| P1 | ADR-0003 §2.7 第3步；ADR-0006 §2.4 矩阵"探测晚于裁剪"行 | **与 Owner 裁决/PRD v1.2 矛盾**：manual 片段钳制后 `startMs≥endMs` 时 ADR 写"`startMs=max(0,endMs−1)` 保留 1ms 残段"，PRD FR-03-4 b)/AC-3/TC-IMP-015 要求**回退整段 `[0,durationMs]`**；0006 矩阵行文同为"再钳制"。DEV 照此实现直接挂 P0 验收 | 两处改为：钳制后 startMs≥endMs → 整段回退 `[0,realDurationMs]` + 同一 Toast；删除"1ms 最小片段"表述 | 改后我复核 diff；`revalidateClipAfterProbe` 单测：4000/5000@3000→[0,3000]；TC-IMP-015 通过 |
| P1 | ADR-0008 §10（L136） | 仍为旧表述"全保留待裁决/推荐 LRU 10"，与 Owner 新裁决不符（**乙方正在改，按任务书不算打回**） | 改为：显式保存快照 **LRU 上限 20**；`__current__` 独立槽位，不计数不淘汰；淘汰记录独占 Blob 走 §6.2 `deleteProject` 同一事务级联计数；SA-02 契约写清淘汰触发点 | 改后我复核 §10 + SA-02 契约；E2E：存 21 条后第 1 条消失且其独占 Blob 计数归零 |
| P1 | ADR-0008 §4.2/§5/§6 | **落盘中途刷新**口径未显式成文（Owner 要求：以 persisted 为准、未写完资产标缺失提示重导、不白屏、不产生半条工程；**乙方正在改**） | 明确：恢复只认 persisted 资产；未 persisted 的 mediaId → 素材缺失占位+标黄+重导引导，文档本身完整（非半条工程）；`blobStorageState` 非 persisted 的资产不参与"可播放"断言；与 §7 单资产读取失败路径合并表述 | 改后复核；E2E（PRD NFR-PERSIST 新增）：导入后立即刷新（拦在 put 完成前）断言四不（不白屏/不半条/有缺失标记/可重导） |
| 待复核 | ADR-0005 §2.4 | `@dnd-kit/core ^6` peer 官方上限 React 18，React 19 下安装 peer 警告风险；ADR 已留"回 ADR 评审换指针自实现"降级路径 | DEV5-01 脚手架首日验证 React 19 + dnd-kit 三包实装可用；如用 pnpm `peerDependencyRules`/`--strict-peer-dependencies=false` 处置须在 ADR-0005 登记，**不得静默绕过** | M0 脚手架评审时核 lockfile 与安装日志；不占用 SA-02 |
| 待复核 | README L4；0008 §4.2；0006 §5 | 陈旧版本引用："依据 PRD v1.0"、"建议 PRD v1.1 补 AC"、"请 PM 在 PRD v1.1 FR-15 补 AI 槽位确认"（Owner 已裁 AI 槽位无豁免、PRD 已到 v1.2） | 随本次小改批量更新为 v1.2 与"裁决已落" | 下轮材料复核 |
| P2 | ADR-0003 §2.2 vs §2.7第4步 | probeState 枚举不一致：三分 store 为 `pending/ready/failed`，第4步冒出 `'unknown'`（Infinity 与 decode-error 是否区分未定）；同句"导出 DTO 的素材描述符带 probeState"与 FR-14-2 导出 DTO（clip 仅 name/durationMs/startMs/endMs）不符 | SA-02 定稿四态或三态（建议 `pending/ready/unknown-duration/failed` 区分 Infinity 与解码失败，UI 文案不同）；probeState 只在**保存 DTO 的 MediaRef**，不进导出 DTO | SA-02 契约评审 |
| P2 | ADR-0008 §3 vs PRD FR-14-2 | 信封 `{…, doc: ProjectDTO}` 嵌套，PRD 保存 DTO 示例为扁平字段 | SA-02 定稿一种形状（建议信封即 DTO 平铺），mapper 与 JSON Schema 随之 | SA-02 契约评审 |
| P2 | ADR-0003 §2.7 | `trimAdjustedByProbe` 标记的生命周期未界定（持久化则属 DTO 字段；Toast 为瞬态） | SA-02 明确：钳制结果入文档态持久化，标记随片段保存（恢复后 Inspector 仍可知曾调整），Toast 仅当时一次 | SA-02 契约评审 |
| P2 | 0002 §2.4/0003 §2.3 | `use-sync-external-store/with-selector` 手写浅比较，团队易写错相等性导致 60fps 订阅过度渲染 | SA-02 给出 `useKernel(selector, equals)` 完整签名与数组/对象选择器必传 equals 的 lint/示例约束 | G1 代码评审抽查订阅写法 |
| P2 | ADR-0009 §3 | windows-latest 跑 Edge P0 集，CI 时间/flaky 成本未估 | M0 跑通后在报告记录实际耗时；若 >15min 由乙方 SA 提 ADR 微调（不接受砍 Edge 通道） | M0 出口复核 |

## 三个风险决策的单独意见

1. **自研纯 TS 命令内核 + useSyncExternalStore（0003）——认可。** 三分 store（文档/会话/媒体）、10 命令逆数据表、coalescing 与 commit-gesture 双机制、瞬态通道、composite 扩展点均具体到可直接实现；通用状态库确实不解决 undo 与"探测回写不入栈"这两个要害，自研 <100 行订阅器的风险被纯内核 + 0006 的 12 项单测清单兜住。唯一硬伤是 §2.7 的 1ms 残段语义（G0-P1-1），改掉即无保留；栈不跨刷新已按 Owner 最新确认为正式语义写入（0003 §2.3/0008 §6.2），一致。
2. **导入即落 Blob + URL 引用计数 + GC 三引用根（0008）——认可方向，补两处口径。** 单副本、三 GC 根（当前文档/历史栈/已存快照）、删除→undo 可播放、迟到落盘代际令牌、启动全量对账、quarantine 损坏隔离，四类原型泄漏点逐一封堵且 G2 举证接口（liveUrlCount/idbAssetCount）可测；比"保存时才写"更能兑现 D-7。待 LRU-20 与中途刷新四不语义落入文本（G0-P1 的 2/3）。
3. **性能反提案分层（0004/0010）——认可，闭环成立。** 10 片段/20 素材 P0 阻断、`?scenario=timeline-100` 非 P0 但 QA2-03 强制留痕"缺报告不得过里程碑"、虚拟化/rAF/三层分离为 M1 强制实现项不随定级下降，且明确"30 分钟长轴不能替代 100 片段节点验证"——会签 P1-3 要求逐条兑现；CI 卡结构指标、固定机器卡帧率的防抖分层合理。

## 其他红线核查（均通过，仅列结论）

- 包间依赖单向 + madge 门禁 + core 零 DOM 静态扫描 + 禁深路径（0001 §2.4/2.6）：到位，超出基线要求。
- CI 先于业务代码（0009 §3：骨架 PR 先合、M0 出口做"故意失败能阻断"演示）：满足。
- 内核零 DOM 可单测、constants/core `no-explicit-any:error`、strict 五开关（0002/0006/0009）：满足。
- P1-2 三项：composite（0003 §2.10，单条整体回滚+中途失败原子+M1 仅工厂无业务调用方）、中点 floor（§2.4 奇数长度 ⌊d/2⌋+⌈d/2⌉ 与边界单测）、`PROBE_CONCURRENCY=4/PROBE_TIMEOUT_MS=10000/PROVISIONAL_DURATION_MS=5000` 常量化：全部到位。
- 六端口最小面（0011）：无 HTTP/重试/队列/鉴权/DI 容器，bootstrap 唯一装配，RenderPort 锁"unsupported"、AI 仅占位、deps 白名单机防偷渡：满足。
- 运行时白名单 7 包逐包核：react/react-dom（MIT，~48KB）、@dnd-kit/core+sortable+utilities（MIT，~28KB，纯前端指针 DnD 不联网）、idb（ISC，~2KB，IDB Promise 薄封装无同步能力）、clsx（MIT，~0.5KB）；均本地运行不联网、许可证合规、用途不可替代性成立；deps-guard 机器门禁 + 310/640/800 三级预算闭环。
- 浏览器矩阵/降级（0007）：Chrome/Edge ≥120、容器查询 @supports 双路径、IDB 隐私模式内存降级、Safari 风险只登记不适配：与 NFR-COMPAT 一致。
- 大文件治理：412MB 原型与 base64 禁入库、fixture <50MB 入仓、大文件外置 SHA-256 脚本：满足红线 §9.1。

## SA-02 契约必须固化要点（派 SA-02 的硬输入）

1. 字段级类型：Project/Clip(含 `kind:'video'|'ai-placeholder'`)/MediaRef/RuntimeMedia/ProjectEnvelope；时间全整数毫秒；id 全部 uuid；信封/DTO 形状定稿（G0-P2 嵌套问题）。
2. `revalidateClipAfterProbe` 签名与**整段回退 `[0,durationMs]`** 语义（随 G0-P1-1 改）；probeState 枚举定稿（Infinity 与 failed 区分）；probeState 仅保存 DTO MediaRef；trimState 三态与调整标记生命周期。
3. 命令契约：10 类命令 + CompositeCommand 工厂 + EditSession（begin/commit/cancel/隐式 commit）+ `dispatchTransient`；选中跟随表；history 不跨刷新、不入 DTO。
4. DTO：保存/导出两份字段集与 mapper、JSON Schema + 手写类型守卫、`schemaVersion=1` + vN→vN+1 迁移注册表、未知高版本拒绝/隔离、未知枚举 id 回退首项+告警、导出 DTO 类型层无 File/Blob/URL/dataURL。
5. 30 个枚举 id 按 PRD v1.2/FR-10-2/FR-11-5 逐字固化（`^[a-z0-9-]+$`、顺序快照断言）；常量：PROBE_CONCURRENCY=4、PROBE_TIMEOUT_MS=10000、PROVISIONAL_DURATION_MS=5000、BATCH_DURATION_MARGIN_MS=10、AUTOSAVE_DEBOUNCE_MS=1000、LRU=20。
6. IDB：库 hrvs-studio v1 双 store 字段、`__current__`/快照 uuid/`quarantine::` 键空间、LRU-20 淘汰同级联 GC、blobStorageState 三态、批量 `-batch-i` id 规则、onupgradeneeded 迁移链。
7. 选择器签名全集：totalMs/offsetMs/clipAtTime/selectMaterialPool/selectVisibleTicks/selectVisibleClips/selectTimelineWindow（虚拟化投影归内核，UI 不得私算坐标）。
8. 端口与驱动方法面按 0011 §3 冻结（Storage/Media/Ai/Render/Merchant/AudioPreview + 6 个技术 seam），不得加 P2 形状。
9. 批量：槽位校验按 `endMs−startMs` 所需区间 +10ms 余量；**模板含 AI 占位片段的槽位必须选真实视频、无豁免**（Owner 已裁）；FR-15-10 二选一结论在 SA-04 走查后补入契约，M1 内核两路径均已具备。
10. 测试钩子契约：`window.__hrvsDebug` 计数面、`?scenario=timeline-100` 仅测试构建、bootstrap override 白名单机制。

## 闸门处置

G0（SA-01 ADR 决策集）**有条件放行**：SA-02 可启动，但 SA-02 契约评审时我将逐项核对上述 10 条与 G0-P1 关闭证据；G0-P1 的 2/3 待乙方小改后我做 diff 复核（不走全流程）。脚手架/CI 实物证据留给后续 M0 评审，不在本次结论内。
