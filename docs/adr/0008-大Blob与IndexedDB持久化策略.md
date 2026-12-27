# ADR-0008　大 Blob 生命周期与 IndexedDB 持久化策略（原则层）

| 项 | 内容 |
| --- | --- |
| 状态 | 待甲方 SA 评审（G0/M0），2026-12-25 提交 |
| 决策人 | 乙方 SA（SA-01）；**库表字段级契约由 SA-02 据此细化**，DEV4-01/DEV4-03 实现 |
| 落地任务 | DEV4-01（URL 注册表/媒体记录）、DEV4-03（IDB/自动保存/GC/导出）、DEV1-04（DTO）、QA2-02/03 |
| 基线对应 | **§3.1 ObjectURL 红线**、**§3.3 内存红线**、**§4 持久化全条红线**（IDB 分层/失败显式/刷新恢复/upgradeneeded/孤立 Blob）、§2.5（导出纯参数）；裁决 5/D-7、R-P1-002/006；FR-13/14 |

## 1. 背景

原型：ObjectURL 创建后几乎不释放（删除不 revoke、分割共享 URL 无计数、mediaCache 无界、批量结果泄漏，L1099/1104/1105/1134）；保存把剥掉 file/src 的参数写 localStorage 且 `try/catch` 吞异常（L1061/1105），刷新后重开退化为 `src:''` 占位（L1107）；另有未被主流程使用的 IDB 雏形（`video-studio-16`，L1299）。Owner 裁决 5（偏差 D-7 书面批准）加码红线：**M1 必须 IndexedDB 存 Blob + 元数据分离，刷新后自动恢复当前工程且素材可播放，是正式验收项**；存储失败必须显式报错；删除工程清理孤立 Blob。

## 2. 决策总览

四条不可分割的原则：

1. **一份 Blob 只存一处**：运行时一条媒体记录（内存，按 mediaId）+ IndexedDB 一份 Blob（按 mediaId）。片段、历史栈、素材池、保存记录全部只持 mediaId（ADR-0003 §2.8）。
2. **文档参数与媒体物理分离**：IDB 分 store；工程记录里不含 Blob/URL，DTO 类型层面放不进。
3. **ObjectURL 全部经注册表获取与释放**，引用计数，页面卸载全释放。
4. **任何存储失败都有用户可见结果**（Toast/横幅），禁止静默成功（D-4）。

## 3. IndexedDB 库表设计方向（SA-02 出字段级契约）

- 数据库名：**`hrvs-studio`**（新库，不沿用/不迁移原型 `video-studio-16`——原型数据非产品数据，无迁移义务）。
- **DB 版本号从 1 起整数递增**，与文档 DTO 的 `schemaVersion` 是两个独立版本（一个是 IDB 物理 schema，一个是编辑方案逻辑 schema），各自走升级链。
- v1 object stores（对齐 PRD v1.3 §6.4 会签确认的**双 store** 语义）：

| store | keyPath | 内容 | 说明 |
| --- | --- | --- | --- |
| `projects`（工程元数据 store） | `id` | 工程信封：`{id, kind:'editor', name, schemaVersion, merchant, createdAt, updatedAt, doc: ProjectDTO}` | doc 为纯参数（clip 只含 mediaId/裁剪 ms/枚举 id），**永不含 Blob/URL/dataURL**；键空间：当前工程单例 `id='__current__'`、显式保存快照（新 uuid，P2-3 复核其与 `__current__` 无键冲突）、损坏隔离记录 `quarantine::<uuid>`（见 §7）；索引 `by_updatedAt` |
| `assets`（Blob store） | `mediaId` | `{mediaId, blob: Blob, name, mime, size, ext, durationMs, width, height, probeState, createdAt, orphanedAt}` | 大 Blob 唯一存放点；探测未完成时 durationMs 可空、probeState='pending'；同 mediaId put 幂等（去重） |

小型非关键偏好（如最近比例）只进 **localStorage**（`hrvs.*` 前缀、单项 <4KB、try/catch，NFR-PERSIST-5：工程文档与媒体数据严禁进 localStorage，E2E 断言存储位置）；不设第三个 IDB store。

- `onupgradeneeded`：SA-02 维护 **vN→vN+1 纯函数迁移注册表**（与 DTO schema 迁移注册表同构），迁移在 versionchange 事务内完成；收到 `versionchange`（另一标签页要升级）时关闭本连接并重连；`onblocked` 提示用户关闭旧标签页。v1 仅建 store/索引。
- 所有读写经 `@hrvs/storage` 的 `ProjectStoragePort` 实现（接口在 core，ADR-0011）；UI/内核不直接开 IDB 事务。
- 事务纪律：工程信封写与引用关系变更必须在同一 `readwrite` 事务内完成 refCount 调整（见 §6），避免崩溃产生半状态；启动时另有一次**全量对账**（扫描所有 projects.doc 重建引用计数）兜底修复漂移。

## 4. 写 Blob 策略：导入即写、自动保存只写参数

### 4.1 导入路径（兼顾 NFR-PERF-1 的 ≤300ms 卡片出现与 D-7 刷新可播放）

1. 文件选定/拖入后：内存建媒体记录（`probeState:'pending'`）+ ObjectURL 注册表 acquire，片段 **立即**上时间轴（不等探测、不等落盘）——保证 ≤300ms。
2. 并发队列执行探测，上限与超时使用 `@hrvs/constants` 命名常量 **`PROBE_CONCURRENCY = 4` / `PROBE_TIMEOUT_MS = 10000`**（会签 P1-2 固化项，非建议值；ADR-0003 §2.7 为状态机定义）。
3. **Blob 在导入后异步 put 到 `assets`（只写这一次）**：UI 不 await 完成；媒体记录带 `blobStorageState: 'pending'|'persisted'|'failed'`，失败自动重试 1 次，仍失败则持久横幅提示"部分素材未能本地保存，刷新后将不可播放"并提供"重试"（P1 不做更多恢复 UI）。
4. 自动保存节流（见 §5）只写 `projects` 信封（小 JSON），**不触碰 Blob**；因此连续编辑/缩放不会重复写大文件。
5. 替换/重新选择（批量槽位）：新文件 = 新 mediaId 新 Blob；旧 mediaId 按 §6 回收。

### 4.2 落盘中途刷新的确定语义（Owner 裁决，PRD v1.3 FR-13-8/NFR-PERSIST-7，G0-P1-3）

恢复保证**自资产 `persisted` 起成立**，四条确定规则（"四不语义"）：

1. **不半资产**：Blob 经单个 IDB `put` 写入，事务提交对恢复是原子的——恢复时要么读到完整 `assets` 记录（含 blob），要么读不到，不存在半截 Blob；写事务未提交页面即卸载则该资产不存在。
2. **不半工程**：`projects/__current__` 信封是独立小 JSON 写，1s 节流队列（§5）只在命令应用后写入完整文档；恢复以已持久化信封为准，文档参数（片段/裁剪 ms/枚举 id）完整，不产生半条工程。信封引用了尚未 persisted 的 mediaId 时按第 3 条呈现，不回滚文档。
3. **缺失资产确定呈现**：恢复时 doc 中任一 mediaId 在 `assets` 取不到记录（写一半被卸载、blobStorageState 非 persisted、单记录读取失败——与 §7"单个 asset Blob 读取失败"同一代码路径），该片段进入**素材缺失占位态**：标黄提示「素材未完成本地保存，请重新导入」+ 重导引导（P1 不做 relink，OQ-3）；文档参数仍可编辑（裁剪/排序/删除/导出参数），但不可播放，播放器走 FR-05 占位路径，应用不白屏。
4. **不混入可播放断言**：E2E「刷新后可播放」断言只统计恢复时已 persisted 的资产——测试先经 debug 表面等待全部 persisted 再 reload；非 persisted 资产由专门用例（模拟写入中途卸载）断言第 3 条占位行为。

机制配套：`pagehide`/`visibilitychange=hidden` 时 flush 信封写（不等 Blob）并 abort 未落盘资产的探测（令牌作废，ADR-0003 §2.7 第 5 条）；迟到落盘回调先查代际令牌与当前引用计数（§6.2），资产已不被任何引用持有则立即 delete。`blobStorageState: 'pending'|'persisted'|'failed'` 仅存于运行时媒体记录，信封不持久化该状态——恢复真相以 `assets` 是否取到记录为准。

### 4.3 2GB 文件语义

- 产品不读文件内容（无 FileReader/base64，FR-03-7），内存占用与文件大小解耦；IDB 结构化克隆写 Blob 为浏览器内部流式落盘，不整读入 JS 堆。
- 卡片 300ms 响应只取决于建记录速度，与落盘时长无关；大文件落盘窗口内刷新即落入 §4.2 第 3 条占位语义，不白屏、不产生坏工程。

### 4.3 探测 URL

- 单文件导入：探测直接用注册表中该 mediaId 的**唯一规范 URL**（不为探测再造第二份临时 URL，红线 §3.2"不得长期持有第二份"的更优解）。
- 批量对话框槽位文件：未生成工程前只是探测对象，经注册表 `withTempUrl(blob, async url => …)` 获取**临时 URL**，`finally` 立即 revoke；对话框取消/重跑/关闭释放全部槽位临时 URL（修原型 L1134 泄漏）。生成套版并打开预览/全部保存时，才升级为媒体记录并按 §4.1 落 Blob。模板中的 AI 占位片段同样生成槽位且必须选真实视频替换、无豁免（PRD v1.3 FR-15-11，见 ADR-0006 §5）。

## 5. 当前工程自动保存与显式保存

| 行为 | 机制 |
| --- | --- |
| 自动保存（裁决 5：刷新自动恢复） | 文档/媒体状态变化触发 **trailing 1000ms 节流**（常量 `AUTOSAVE_DEBOUNCE_MS=1000`），单飞写队列（旧版本被新值覆盖），写 `projects/__current__`；`pagehide`/`visibilitychange=hidden` 立即 flush 一次（IDB 事务在隐藏阶段可执行）；不弹 Toast，仅在持久状态指示区显示"已保存/保存中/保存失败" |
| 刷新恢复 | 启动读取 `__current__`：恢复文档（v 校验/迁移）；按 doc 中 mediaId 批量取 `assets`，为每条 Blob 重建内存记录与规范 URL；未取到的 mediaId（含落盘中途刷新，§4.2 四不语义）→ 素材缺失占位态（**禁止静默生成错误时长片段**，红线 §2.5），标黄 + 重导引导，文档参数完整可编辑，P1 不做 relink UI（OQ-3）；探测状态直接以库里 durationMs/probeState 恢复，不重新探测 |
| 「保存作品」按钮 | 空工程阻止（FR-01-6）；非空：把当前 doc 快照以**新 uuid** 写入 `projects`（FR-13-5 每次新记录），引用同一批 mediaId（**不复制 Blob**）；成功/失败 Toast（D-4 失败必须显式）。**LRU 上限 20 条（Owner 裁决，PRD v1.3 FR-13-3，常量 `SAVED_PROJECT_LRU = 20`）**：第 21 条写入的同一事务内，按 `by_updatedAt` 淘汰最旧显式快照，使显式快照保持 ≤20；被淘汰记录导致引用计数归零的独占 asset 在同事务物理删除（§6.2）。`__current__` 与 `quarantine::*` **不计入 20 条、永不被 LRU 淘汰** |
| 批量「全部保存」 | 一个 `readwrite` 事务批量写 N 条工程信封 + 批量确保 assets 引用；逐条结果返回，失败给组级明细（FR-15-7/R-8）；id 加 `-batch-i` 风格后缀的策略由 SA-02 定（仍为 uuid 体系，不用时间戳下标） |
| localStorage | 仅 `hrvs.*` 非关键偏好（如最近比例），≤4KB，try/catch；**工程与素材绝不写入** |

导出 JSON（FR-14）与持久化解耦：core mapper 产出纯参数 DTO（枚举 id、毫秒、schemaVersion 数字），`@hrvs/io` 用临时 blob URL 触发下载；释放时机以**点击完成后立即 revoke** 为主（FR-14-1），由 E2E 在 Chrome/Edge 验证立即释放不中断下载（会签 P2-2）；若实测有浏览器差异，回退为注册表内 **1000ms 短租约**（原型 1s 口径集中管理），不散落业务代码；空工程允许 clips=[]。

## 6. ObjectURL 注册表与 Blob 引用计数（红线 §3.1/§3.3 的落法）

### 6.1 URL 注册表（@hrvs/media，唯一 createObjectURL 调用点）

```ts
interface ObjectUrlRegistry {
  acquire(mediaId: string, blob: Blob): { url: string; lease: number }; // 同 mediaId 复用同一 URL，计数+1
  release(lease: number): void;                                         // 计数归零：revoke + 删除
  acquireTemp(blob: Blob, ttlMs?: number): { url: string; cancel(): void }; // 探测/导出短租约
  withTemp<T>(blob: Blob, fn: (url: string) => Promise<T>): Promise<T>;      // finally 必释放
  liveCount(): number;  // debug/测试：当前未释放 URL 数（G2 证据接口，ADR-0006/0010）
}
```

- 页面 `pagehide`：释放全部 lease（正常使用计数应已归零，卸载是兜底）。
- 业务代码（apps/web、audio、io）禁止直接调 `URL.createObjectURL/revokeObjectURL`——ESLint `no-restricted-syntax` 限定只有 media 包注册表文件允许调用。
- 分割共享素材：两片段同 assetId，**不新建 URL**（修原型 L1104 splitClip）。

### 6.2 Blob 存活根（GC roots）

一条 asset 可被删除当且仅当**三类引用计数全部为 0**：

1. 当前工程文档片段引用（含 AI 占位无 assetId，不计数）；
2. **历史栈引用**：past/future 命令载荷中出现的 mediaId（撤销删除后仍可播放的保证；计数随命令 push/丢弃/undo 移动同步增减）；
3. 已保存工程快照引用：所有 `projects` 记录 doc 中的 mediaId。

规则与触发点：

- **删除片段**：文档引用 -1；计数仍 >0（历史栈/已保存）→ 保留；计数归 0 → assets 记录打 `orphanedAt=Date.now()` **逻辑删除标记但本会话不物理删**（undo 可恢复：栈引用仍在时计数本就 >0；栈滚动丢弃该命令后才真正归零）。
- **物理 GC 时机**：①启动对账时——历史栈不持久化，凡是 `orphanedAt!=null` 且对账计数为 0 的记录直接 delete（上次会话的 undo 窗口已随刷新关闭）；②删除已保存工程记录或 **LRU 淘汰最旧显式快照（§5，第 21 条写入触发）**：同一 `readwrite` 事务内删信封、重新计数、归零的 asset 物理删除（P1 无作品列表 UI，存储层必须提供 `deleteProject(id)`，满足"删除工程清理孤立 Blob"验收）；仍被 `__current__`/其他快照/历史栈引用的 asset 保留；③存储配额压力（见 §7）触发的保守清理（仅清 orphaned 资产）。
- **迟到落盘**：片段在 Blob 落盘完成前被删除：落盘完成回调先查存活（代际 token + 当前计数），已死则立即 delete 该 asset。
- **测试证据**：E2E/单测断言：导入→删除→liveCount=0；删除→undo→可播放；保存→删除工程→assets 计数归零；200 次导入删除后 liveCount=0 且 assets 行数不增长。

## 7. 配额与损坏

| 情形 | 处理 |
| --- | --- |
| 预检 | 导入前读 `navigator.storage.estimate()`：若 `usage + file.size > quota×0.95`，先 Toast 风险并不自动阻断（estimate 可能不准）；put 失败再走失败路径 |
| 写失败 `QuotaExceededError` | assets：blobStorageState='failed' + 横幅 + 重试；projects（自动保存）：状态指示"保存失败"+ Toast；显式保存：**失败 Toast，不出"已保存"**（红线 §4/D-4）；批量：组级失败明细。全部经统一错误分类，UI 只认类型化结果 |
| 首次导入手势 | `navigator.storage.persist()` 尝试持久授权（降低被系统回收概率），结果不阻塞 |
| IDB 打不开/被禁（隐私模式等） | 内存降级模式：编辑/导出可用，持久横幅告知刷新丢失，保存按钮给失败反馈；不白屏（红线 §4） |
| 工程 JSON 损坏/逻辑 schemaVersion 未知高版本 | 不解析为工程：当前工程回退空工程 + Toast 告知；已损坏信封在同一 `projects` store 内改键为 `quarantine::<uuid>` 隔离（P1 不做修复 UI），不直接删除用户数据；未知**低**版本走迁移链（SA-02 注册表） |
| 单个 asset Blob 读取失败 | 与落盘中途刷新同路径处理（§4.2 第 3 条）：仅该素材置缺失占位+标黄+重导引导，不拖垮整个工程、不白屏 |
| localStorage 损坏/配额 | 包装器 try/catch，回退默认值（FR-13-4），偏好丢失不提示 |

## 8. 与历史栈/内核的边界（回应"互不持有 File 副本"）

- core 的命令与文档类型只允许 string(number) id 与整数毫秒；ESLint + 类型双重隔离（ADR-0001 §2.6/ADR-0003 §2.8）。
- media/storage 是有副作用的服务层，经组合根注入；内核回放/undo 不触发 Blob 操作，只发引用变化通知（订阅机制）：storage 监听引用计数事件做 GC 判定，URL 注册表由 UI/服务按片段生命周期 acquire/release。
- 素材池不独立存数据：由 core 按 mediaId 派生（修原型 syncMaterials 浅克隆双源，L1230）。
- **与 P1-1 探测裁决的一致性**：assets 记录的 `durationMs/probeState/width/height` 在 ready 时**无条件以探测结果更新**（资产描述符是素材物理事实的唯一出处）；片段裁剪点的再校验/钳制（可能在用户先裁剪后异步发生）是 core 的瞬态文档修正（ADR-0003 §2.7），经自动保存节流落入 projects.doc——恢复时 assets 描述符与文档裁剪点均已一致，不需要在恢复路径重放探测。failed/unknown 的描述符也持久化，刷新后直接恢复"时长未知/无法预览"标记，不重新探测。

## 9. 取舍理由

- **导入即异步落 Blob 而非"保存时才落"**：刷新恢复可播放（D-7）不依赖用户点保存；代价是配额失败要处理半成品（§6 迟到落盘/§7）。
- **历史栈参与 GC 根但不持久化**：会话内撤销必须可播放；跨刷新后栈清空，启动 GC 顺势清理——语义简单且无需"删除后保留几天"策略。
- **显式保存用新记录而非覆盖**：遵循 FR-13-5 与原型行为；Blob 共享 mediaId 使成本仅一条小 JSON。
- **不用第三方存储库（Dexie 等）**：仅白名单 `idb`（Promise 包装，~2KB）薄封装，事务/迁移/计数逻辑自持，避免库的活动记录模型把 Blob 带进工程对象；如 SA-02 评估裸 IDB 样板可控，可在评审后改为零依赖——本 ADR 不锁死，但**禁止引入含同步/远程同步能力的库**。

## 10. 影响与成本

- DEV4-03 14h（v1.2 已从 8h 上调）：库表/自动保存/恢复/GC/配额/导出接线；DEV4-01 12h 含注册表。
- 自动保存使"未点保存刷新也恢复"，与 FR-13-5"每次保存新记录"并存：当前工程单例 + 历史快照两类记录，SA-02 契约必须区分（UI 在 P1 不展示历史快照列表）。
- **显式快照 LRU（Owner 2026-12-25 裁决，G0-P1-2，PRD v1.3 FR-13-3）**：显式保存记录 LRU 上限 **20 条**（`SAVED_PROJECT_LRU = 20`，@hrvs/constants）。第 21 条 `saveSnapshot` 在同一 IDB 事务内完成"写新记录→按 by_updatedAt 取最旧显式快照删除→重算其 mediaId 引用计数→归零 asset 物理 GC"，事务原子性保证不出现"信封已删 Blob 未清"的中间态；计数根仍是 §6.2 三根（当前工程/历史栈/全部快照），LRU 只是第 2 类根（快照集合）的有界化，不改变 GC 规则。当前工程自动恢复槽位 `__current__` 独立键空间、不计数、不淘汰；配额压力的显式提示（§7）保留。E2E（QA2-02 持久化专项）：连续保存 21 条后断言第 1 条消失、计数恰为 20、其独占 Blob 的 idbAssetCount 归零、与其他快照共享的 Blob 保留。
- debug 表面：`window.__hrvsDebug`（test/开发构建）至少暴露 `liveUrlCount()`、`idbAssetCount()`、`projectCount()`、`refCounts()`，供 QA2-02/03 与 G2 举证。
- **P1-1 架构代价（本 ADR 侧）**：用户先裁剪、探测后完成时，系统可能异步改写用户裁剪点——存储侧无可行性障碍（描述符更新与文档钳制都是幂等写），代价在可见性与一致性：Toast/字段标记（DEV3-03）、播放头钳制（DEV3-01）、自动保存前若探测尚未 ready 会先存一次 provisional、ready 后再存一次（两次小 JSON 写，节流队列单飞已覆盖，不产生额外 Blob 写）。无新增任务，需求侧待 PRD v1.2 FR-03-4 与 AC 成文。

## 11. 被否决方案

1. **继续 localStorage 存方案**：红线 §4 与裁决 5 直接禁止用于工程；2GB Blob 根本无法存，配额静默失败是 R-P1-006 本体。
2. **File System Access Access Handle（showSaveFilePicker/OPFS）**：能力合适处仅 OPFS，但 API 形态（权限、Safari 缺失、句柄持久化语义）在 P1 工期内风险高，且不可写用户视频原位置；IDB 是红线指定期望方向。P2 远程化时随 repository 端口替换。
3. **Cache API 存 Blob**：语义为 HTTP 资源缓存，无事务/查询，不适合与工程信封做一致性管理。
4. **撤销栈深拷贝整个工程（含 Blob 句柄）**：违反"栈不持 File"红线；命令仅 id+ms。
5. **每个片段自建 URL（原型方式）+ 卸载时统一 revoke**：同素材多 URL、计数缺失，长会话必然泄漏；注册表单 URL+计数取代。
6. **自动保存每次整库重写（含 Blob）**：大文件重复写，卡顿与配额双杀；Blob 只写一次。

## 12. 红线自查

- 红线 §3.1：唯一 createObjectURL 点、计数释放、删除/分割/批量/卸载四类泄漏点逐一封堵、G2 举证接口。
- 红线 §3.3：Clip 只引用 mediaId、单一 Blob、栈/保存不持副本、素材池派生。
- 红线 §4：IDB 分离存储、失败显式、刷新恢复为正式功能、upgradeneeded/配额/孤立清理全覆盖、下载 URL 纳入注册表。
- 红线 §2.5：projects.doc 与导出 DTO 类型上不含 File/Blob/URL/dataURL/会话态。
- 裁决 5/D-7：当前工程节流自动保存 + 刷新恢复且素材可播放，写入 M1 验收（E2E 专项）。
