# Q1-03　data-testid 选择器契约清单（TSR-5）

| 项 | 内容 |
| --- | --- |
| 版本 | **v0.9 提出稿（QA-1，2026-12-25）→ 待乙 SA 会签技术可行 → v1.0 冻结** |
| 作者 | 乙方 QA-1（测试负责人） |
| 任务编号 | QA1-03；对应《QA1-01 测试支持需求单》**TSR-5**（M1 提测前关闭项；D7/B4/B5 硬前置，先于 DEV2-01/DEV3-01/DEV3-03/DEV4-02 开工冻结） |
| 上游依据 | ADR-0006《测试体系》§2.5 选择器策略（`data-testid` 为主、命名 `studio.*`、`studio.clip[data-clip-id]` 原则、禁样式/坐标）；《编辑方案数据契约》§12 测试钩子契约（`window.__hrvsDebug` 九方法、§12.2 `?scenario=`、§12.3 override 白名单）；PRD **v1.5** FR-01～FR-16；《P1-验收单》**v1.4 共 116 条**（TC-IMP/PLY/TL/AUD/AI/PER/UND/SHL/BAT/NFR/EXT）；《P1-测试计划》§4 逐条会签、§6.4「选择器只认 TSR-5 清单」 |
| 下游消费者 | QA2-02/03 全部 Playwright E2E（`e2e/`）；DEV-2/3/4/5 按本单落地 `data-testid` 与状态属性；乙 SA/甲 SA 代码评审按本单核对 |
| 目录主权（WBS §2） | `features/shell`、`components/ui`→DEV-5；`features/timeline`→DEV-2；`features/player`、`features/inspector`、`features/panels/*`→DEV-3；`features/library`、`persistence`→DEV-4；`features/batch`→DEV-5（DEV-1 内核 + DEV-4 领域对接） |
| 写入边界 | 本文档仅写入 `docs/qa/`；不写 `~/.claude/`、不写 `docs/owner-review/`；不写业务代码 |

> 命名说明：ADR-0006 §2.5 的 `studio.*` 是**逻辑命名空间**（点号表达层级）；落到 HTML 属性时统一为扁平 kebab-case 的 `data-testid="studio-<区域>-<元素>"`（M0 PR#15 已按此落地，如 `studio-topbar`）。实体身份不进 testid 字符串，而由独立的 `data-clip-id` / `data-media-id` / `data-music-id` / `data-style-id` / `data-group-index` 等属性承载，与 ADR 示例 `studio.clip[data-clip-id]` 同构。

---

## 0. 冻结与变更流程（TSR-5 关闭定义）

1. **v0.9（本稿）**：QA-1 依据 116 条验收单逐条反推选择器，覆盖全部 E2E 所需元素、状态属性与测试钩子。
2. **乙 SA 会签（技术可行）**：重点裁决 §5 的 8 个开放点（目录归属、只读诊断属性是否强制、生产构建保留策略等）；会签意见以文档评论或会签补丁形式留痕于本文件修订记录。
3. **v1.0 冻结（D7 前）**：乙 SA 会签通过后由 QA-1 升版冻结；冻结稿是 DEV2-01/DEV3-01/DEV3-03/DEV4-02 及 DEV5-03 续作的编码输入，也是 QA2 写选择器的**唯一白名单**（《P1-测试计划》§6.4）。
4. **DEV 落地**：各 DEV PR 描述勾选「已按 QA1-03 v1.0 §2.x 落地」；代码评审（乙 SA 预审→甲 SA）核对 testid 与属性。M0 已存在的选择器见 §4，改名/删除视同破坏契约。
5. **变更走清单 PR**：冻结后任何新增、改名、语义变更，必须先提 **QA1-03 清单变更 PR**（QA-1 + 乙 SA 会签，目标分支 `m0-baseline` 或当时集成分支），清单版本升 v1.x 并在 §7 登记；**禁止在业务 PR 中私自造名后让 QA 适配**。紧急情况下可在业务 PR 中临时使用 `data-testid`，但须同 PR 补清单条目并经 QA-1 事后会签，否则评审打回。
6. **TSR-5 关闭证据**：v1.0 冻结文档入库 + DEV 各 PR 落地核对记录 + QA2 选择器字典（建议 `e2e/qa2/selectors.ts`，与本单 §2 同源，见 §6）在 M1 提测前覆盖全部 P0/P1 用例。

---

## 1. 总则（QA2 与 DEV 共同遵守）

### 1.1 定位优先级

1. **第一选择：`data-testid` 精确匹配**（Playwright `getByTestId('studio-...')`）。
2. **列表/实体元素：testid 定类 + 身份属性定位单体**，例如：
   - 片段：`[data-testid="studio-clip"][data-clip-id="clip_..."]`
   - 素材卡：`[data-testid="studio-media-card"][data-media-id="media_..."]`
   - 曲目行：`[data-testid="studio-music-row"][data-music-id="music-brand-prelude"]`
   - 花字按钮：`[data-testid="studio-fx-button"][data-style-id="fx-neon-outline"]`
   - 批量槽位：`[data-testid="studio-batch-slot"][data-group-index="0"][data-slot-index="0"]`
3. **第二选择：无障碍角色 + 可访问名称**（`getByRole('button', { name: '保存作品' })`、`getByLabel('画面比例')`），用于无歧义的原生控件与焦点/键盘断言（TC-NFR-008、TC-BAT-008）。
4. **文本仅作辅助**：仅允许用于验收单已冻结的**精确中文文案**（Toast、空态引导、按钮文案、轨道摘要、批量报错），且优先在 testid 容器内做文本断言（如 `studio-toast-item` 内的消息），不允许全局模糊文本定位作为唯一手段。

### 1.2 禁止事项（ADR-0006 §2.5 红线细化）

- **禁坐标选择器**：不得用 `page.click('div:nth-child(3) ...')` 的层级坐标、绝对 XPath、DOM 深度路径定位元素。注意区分：**拖拽/鼠标手势过程中的坐标序列是操作输入**（TC-TL-006、TC-IMP-002 必需），允许由 testid 解析出起点/终点元素的 `boundingBox()` 后计算鼠标序列；但**元素解析本身必须经 testid/身份属性**，禁止写死 `mouse.click(400, 300)` 式坐标作为目标定位。
- **禁样式选择器作为定位手段**：不得依赖 CSS module 哈希类名、原型类名（`.on`/`.chosen`/`.edframe`/`.fx10`）、标签层级、`:nth-child`、内联样式值定位。样式类只允许作为**被断言对象**（如 TC-AUD-010 断言花字按钮/叠加层携带 `fx0`–`fx14` 类、TC-AUD-007 断言选中行高亮类），不得用于「找到元素」。
- **禁易变文本单独定位**：未在验收单冻结的文案（如开发期 placeholder、title 提示）不得作为主定位；文案调整走清单变更。
- **禁止 `nth()`/下标贯穿业务身份**：列表单体一律以稳定 id 属性定位；测试中的 `nth()` 只允许用于「数量/顺序断言」本身（如「时间轴第 3 个片段在排序后变为第 1 个」时读取 id 序列），不允许用于操作目标的稳定引用。
- **禁止用 testid 承载业务状态或被产品逻辑查询**：产品代码不得 `querySelector('[data-testid=...]')` 驱动行为；`data-studio-open` 等原型遗留事件钩子在 React 实现中仅作兼容标记，行为由 props/状态内核驱动，QA 一律使用 testid。

### 1.3 命名规范

- 格式：`studio-<区域>-<元素>[-子元素/状态]`，全小写 kebab-case；区域前缀固定为 `topbar / tab / library / media / timeline / ruler / playhead / clip / track / inspector / trim / player / transport / caption / audio / music / volume / fx / ai / edit / batch / toast / modal / storage` 等（以 §2 已登记名称为准，不得新造同义前缀）。
- 根容器每个功能区域恰好一个（如 `studio-timeline`、`studio-inspector`、`studio-library`、`studio-player`），用于作用域隔离。
- 同一 testid 可以在列表项上**重复出现**（如多个 `studio-clip`、`studio-media-card`、`studio-fx-button`），但必须与稳定身份属性联用；非列表元素的 testid 全页唯一。
- 状态不编码进 testid 名（不要 `studio-save-button-disabled`），状态由原生 `disabled`/`aria-*` 或 §1.4 的 `data-*` 属性表达。
- 新增名称须先入本清单（§0 流程 5）；M0 已落地名称（§4）保持拼写不变。

### 1.4 状态属性契约（E2E 显式等待的锚点，禁 sleep）

| 属性 | 取值 | 挂载点 | 服务的关键用例 |
| --- | --- | --- | --- |
| `data-probe-state` | `pending` / `ready` / `unknown-duration` / `failed`（四态，契约 §5.1/FR-03-4） | `studio-media-card`；**建议同时挂 `studio-clip`**（片段占位与标记同源，便于不经过素材池断言） | TC-IMP-004/005/006/007/013～017、TC-BAT-004、TC-EXT-002 |
| `data-asset-state` | `present`（默认）/ `missing`（§11.6 落盘中途刷新的素材缺失占位） | `studio-media-card` 与 `studio-clip` | TC-PER-017 |
| `data-selected` | `"true"` / `"false"`（选中态；同时保留 `aria-selected` 或 `aria-pressed` 语义） | `studio-clip`、`studio-media-card`、`studio-music-row`、`studio-fx-button`（花字用 `aria-pressed` 为准，本属性冗余可选）、`studio-batch-result-item` | TC-IMP-001/003/010、TC-TL-004/005/006、TC-AUD-007/014 |
| `data-drop-active` | `"true"` 时存在；dragover 高亮结束移除 | `studio-import-zone`（导入按钮区）、`studio-video-track`（视频轨） | TC-IMP-002（两处放置区高亮） |
| `data-play-state` | `playing` / `paused` / `ended` | `studio-play-button`、`studio-player-video`（建议） | TC-PLY-001/005/006、TC-AUD-002（试听按钮用 `data-playing`） |
| `data-tone` | `info` / `success` / `warning` / `error`（M0 Toast 已实现） | `studio-toast-item` | TC-IMP-001 跳过 Toast、TC-PER-004/005/008、TC-TL-001 等全部 Toast 精确文案断言 |
| `data-ratio` | `9:16` / `16:9` / `1:1` / `source`（用户选择）；画框实际生效比例可另挂 `data-effective-ratio`（含 metadata 未就绪回退 `9:16`） | `studio-player-frame` | TC-PLY-003 |
| `data-fullscreen` | `"true"`/`"false"` | `studio-player-stage`（全屏请求的画面容器） | TC-PLY-004、TC-AUD-013 |
| `data-time-ms` | 整数毫秒字符串（只读反映模型，禁止测试写入驱动状态） | `studio-playhead`（当前全局时间）、`studio-time`（可拆 `data-current-ms`/`data-total-ms`）、`studio-ruler-tick`（刻度毫秒值） | TC-PLY-001/002/006、TC-TL-007、TC-EXT-004 |
| `data-start-ms` / `data-end-ms` | 整数毫秒字符串（片段当前裁剪区间，只读） | `studio-clip` | TC-TL-002/003、TC-UND-003/012、TC-EXT-003（7001ms 种子后 reload 断言） |
| `data-style-id` | 15 个冻结枚举 id 之一（`fx-explosive-pop`…`fx-neon-trend`） | `studio-caption-overlay`、`studio-fx-button` | TC-AUD-010/011/012/013 |
| `data-music-id` | 15 个冻结枚举 id 之一（`music-upbeat-commerce`…`music-shining-moment`） | `studio-music-row`、`studio-music-track`（轨道摘要可选挂） | TC-AUD-001/007、TC-UND-006 |
| `data-group-index` / `data-slot-index` | **0 基**整数（E2E 数组口径；验收单文案中的「组 1/片段 1」为 1 基，断言报错文案时注意换算） | `studio-batch-group`、`studio-batch-slot`、`studio-batch-result-item` | TC-BAT-003/004/005/009 |
| `data-state`（批量槽位） | `empty` / `reading` / `ready` / `failed` | `studio-batch-slot`（与 `data-probe-state` 区分：槽位状态含「未选文件」empty） | TC-BAT-004/005/009 |
| `data-saved` | `"true"`（全部保存成功后置位，按钮同时禁用并改文案） | `studio-batch-save-all-button` | TC-BAT-007 |

### 1.5 列表稳定 key 约定（TC-TL-006「被拖 DOM 节点不重建」取证前提，测试计划 §4.2 TL-006 备注「TSR-5 含 key 约定」）

React 列表 `key` 必须使用**稳定业务 id**，禁止数组下标：

| 列表 | key |
| --- | --- |
| 时间轴片段块 | `clip.id`（契约 DTO `clip_*`） |
| 素材池卡片 | `mediaId`（AI 占位派生卡用 `ai:<name+aiPrompt>` 稳定派生键，与 FR-04-3 去重口径一致） |
| 曲目行 / 花字按钮 | `musicId` / `styleId` 枚举字符串 |
| 批量素材组 / 槽位 / 结果项 | 组用会话内稳定 `groupId`（增删不回收已用 id）；槽位用 `${groupId}:${templateClipId}`；结果项用 `${groupId}` |

QA2 对 TC-TL-006 的取证方式：拖拽前记录目标 `studio-clip[data-clip-id]` 的 ElementHandle/节点引用，拖拽序列后断言同一 DOM 节点仍连接（`evaluate(node => node.isConnected && node === window.__probeNode)` 或 Playwright handle 相等）且 `data-clip-id` 不变、顺序属性变化；不得用重渲染后 testid 仍存在来冒充「节点未重建」。

### 1.6 构建保留策略（提请乙 SA 会签确认，§5-3）

- `data-testid` 与 §1.4 的 `data-*` 状态属性在**生产构建保留**：常规 E2E（含 TSR-4 要求的生产 preview 真实路径冒烟）跑生产构建，需要选择器可用；这些属性为惰性标记，无运行时行为与敏感信息（id 为本地生成的随机 id，非用户隐私）。
- `window.__hrvsDebug` 挂载仍按契约 §12.1/ADR-0006 §2.6：**dev/test 构建挂 window，生产构建保留计数实现但不挂 window**；`?scenario=`/`loadScenario` 工厂仅测试构建打包（dead-code 剔除），不变更。
- 若乙 SA 基于包体积要求在生产构建剔除 testid，须由 DEV-5 提供等价的 E2E 专用构建（TSR-4 已立「测试构建 preview」）并书面确认全部常规 E2E 改跑测试构建；QA-1 不接受两套构建选择器不一致的方案。

---

## 2. 选择器契约清单（按区域）

> **归属目录标注方式**：每张分表标题即该表全部条目的归属组件目录与 WBS 责任人（逐组标注，覆盖任务指定的 `features/shell|timeline|player|inspector|panels|library` 六类，另加 WBS §2 划定的 `features/batch` 与 `components/ui`）；跨目录或归属待定的个别条目（SHELL-16 撤销重做、EDIT-01/02 剪辑面板、FB-* 公共组件）在条目内另行注明。
>
> 「状态」列：**M0** = PR#15 已在 `m0-baseline` 落地（§4 有核对）；**M1** = 待 DEV 按本单新增；**M1.1** = 批量阶段新增。「首次使用 TC」取该选择器在验收单中最早被依赖的用例编号（多用途者列关键多条）。

### 2.1 应用壳：顶栏 / 作品名 / 商家上下文 / 工具轨（`features/shell`，DEV-5）

| # | 契约选择器 | 元素与必备属性 / 断言要点 | 首次使用 TC | 状态 |
| --- | --- | --- | --- | --- |
| SHELL-01 | `studio-editor` | 编辑器根容器（`div.studio` 壳）；`#editor` 默认路由由 `App`/`main` 保证，QA 用 `studio-editor` 判定应用就绪，不靠 URL hash | TC-SHL-001 | M0 |
| SHELL-02 | `studio-topbar` | 顶栏 `<header>`，高 44px（TC-SHL-006 计算样式断言，非选择器依赖）；子元素自左至右顺序以 DOM 顺序读取 | TC-SHL-006 | M0 |
| SHELL-03 | `studio-back-button` | 「‹ 返回工作台」按钮；M1 全程 `disabled` + `aria-disabled="true"`；hover/focus 出现 SHELL-12 tooltip「工作台将在后续阶段开放」；代码存在单一 `goWorkbench()` 端口（X 通道静态核查，无 `#home` 路由） | TC-SHL-004 | M0 |
| SHELL-04 | `studio-project-name` | 作品名**展示态**元素（InlineProjectName）；文本 trim 后的当前名；与 SHELL-05 切换不丢失 | TC-SHL-002、TC-UND-010 | M0 |
| SHELL-05 | `studio-project-name-input` | 内联编辑输入框；Enter/blur 提交、Esc 取消；maxlength 不作为唯一拦截（须验证 51 字符被拒）；提交期间与展示态互斥 | TC-SHL-002 | M0 |
| SHELL-06 | `studio-project-name-error` | 名称校验错误提示（空/纯空白/超 50 字符）；出现时输入框挂 `aria-invalid="true"`（建议 DEV-5 补） | TC-SHL-002 | M0 |
| SHELL-07 | `studio-merchant-context` | 文案「视频编辑 · 演示商家」（商家名经 MerchantContextPort，默认「演示商家」）；只读、无切换控件 | TC-SHL-003 | M0 |
| SHELL-08 | `studio-batch-button` | 「▦ 批量操作」；空工程时 `disabled` **或**点击出阻止 Toast（二选一实现，但同一版本行为须一致；QA 按 TC-SHL-005/TC-BAT-001 断言）；M1.1 接批量对话框 | TC-SHL-005、TC-BAT-001 | M0（M1.1 接线） |
| SHELL-09 | `studio-save-button` | 「保存作品」；空工程禁用或点击 Toast「请先添加视频」等价文案；非空可点；保存中建议 `aria-busy`（非强制） | TC-SHL-005、TC-PER-004/005 | M0（M1 接线） |
| SHELL-10 | `studio-export-button` | 「⇧ 导出编辑方案」；**空工程也必须可点**（TC-PER-013 导出 clips=[]），不得随空态禁用；点击触发 download 事件，文件名精确 `AI视频创作工具_编辑方案.json` | TC-SHL-005、TC-PER-012/013 | M0（M1 接线） |
| SHELL-11 | `studio-tool-rail` | 左侧 6 Tab `<nav aria-label="编辑工具">`；Tab 按钮顺序固定：`materials / cut / join / ai / music / caption` | TC-SHL-001 | M0 |
| SHELL-12 | `studio-tooltip` | Tooltip 浮层 `role="tooltip"`（M0 `components/ui/Tooltip` 已有组件，需给浮层挂该 testid）；用于返回按钮禁用说明及图标按钮 title 类提示；无 tooltip 组件的原生 `title` 由 QA 直接读属性 | TC-SHL-004、TC-NFR-008 | M1（补 testid） |
| SHELL-13 | `[data-testid="studio-tab"][data-studio-tab="<id>"]` | 工具轨 Tab 按钮。**身份属性沿用 M0 已冻结的 `data-studio-tab`**（六枚举，见 SHELL-11），`data-testid="studio-tab"` 为 DEV5-03 补挂的类 testid；同时保留 `aria-pressed`/`aria-current`；「视频拼接」(`join`) 点击须同时打开 `studio-file-input` 文件选择器 | TC-SHL-001 | M0（属性已有，补 testid） |
| SHELL-14 | `studio-panel-materials` / `studio-panel-cut` / `studio-panel-join` / `studio-panel-ai` / `studio-panel-music` / `studio-panel-caption` | 右侧/左侧面板挂载点。M0 仅功能型 Tab（cut/ai/music/caption）渲染 `studio-panel-<id>`；`materials`、`join` 为素材网格型，挂载点是 `studio-material-view`（LIB-02）。DEV3/DEV2 真实面板落地后，功能面板根 testid 以 §2.7 为准，本挂载点保留为外层容器 | TC-SHL-001 | M0 |
| SHELL-15 | `studio-file-input` | 全局共享隐藏文件输入 `<input type="file" accept="video/*" multiple>`（M0 已在 EditorShell 落地）；TC-IMP-008 断言 `multiple` 与 `accept="video/*"`；素材库导入、视频拼接 Tab、时间轴「＋ 添加」、空态大按钮、播放器空态导入全部触发同一 input（FR-03-1 四路径行为一致；若 DEV 实现为多 input，每个都必须带本 testid 且属性一致，QA 以可见触发路径逐个验证） | TC-IMP-001/008、TC-SHL-001、TC-TL-009、TC-PLY-009 | M0 |
| SHELL-16 | `studio-undo-button` / `studio-redo-button` | 撤销/重做图标按钮（FR-01-7/FR-08-7），带 `aria-label`（撤销/重做）与禁用态；栈空 `disabled`；快捷键与按钮行为一致（TC-UND-018）。**物理位置待定（时间轴工具条 vs 顶栏溢出区），testid 与目录归属不随位置变，见 §5-1** | TC-UND-001/018/019 | M1 |

### 2.2 反馈区域：Toast / aria-live / 持久化横幅 / 对话框基座（`features/shell` + `components/ui`，DEV-5）

| # | 契约选择器 | 元素与必备属性 / 断言要点 | 首次使用 TC | 状态 |
| --- | --- | --- | --- | --- |
| FB-01 | `studio-toast-region` | 常驻 Toast 容器，`aria-live="polite"`、`aria-relevant="additions text"`（M0 已实现）；批量错误等即时播报复用 Toast 或 BAT-12 独立 live 区 | TC-IMP-001 | M0 |
| FB-02 | `studio-toast-item` | 单条 Toast；`data-tone="info/success/warning/error"`；error  tone 时 `role="alert"`，其余 `role="status"`（M0 已实现）；多条并存时 QA 在容器内按 FB-03 精确文案过滤 | TC-IMP-001 | M0 |
| FB-03 | `studio-toast-message` | Toast 文案节点（M0 为无 testid 的 `span.message`，需补挂）；断言验收单冻结文案：「已跳过 N 个非视频文件」「请输入有效裁剪范围」「素材「{name}」实际时长 x.x 秒，裁剪终点已自动调整」「已保存编辑方案至我的作品」「示例片段无实际视频，无法播放。」「当前浏览器无法播放合成音乐」「请先添加视频」「请先添加并编辑视频，再使用批量操作。」等；**文案中的文件名/秒值为动态插值，QA 用正则与部分文本匹配，不做整串硬编码** | TC-IMP-001 | M1（补 testid） |
| FB-04 | `studio-toast-close` | Toast 关闭按钮（M0 仅有 `aria-label="关闭提示"`，建议补 testid；QA 也可直接按 role+name 定位） | TC-NFR-008 | M1（建议） |
| FB-05 | `studio-storage-banner` | 持久化失败/降级**持久横幅**（区别于短时 Toast）：配额/`QuotaExceededError`、IDB 不可用内存降级模式、自动保存 failed；挂 `data-state="quota\|unavailable\|autosave-failed\|corrupt"` 与 `role="alert"`（建议） | TC-PER-007/009 | M1 |
| FB-06 | `studio-storage-retry-button` | 横幅上的显式重试入口（FR-13-4「可见错误态 + 可重试」）；重试成功后横幅移除且不出现假成功 | TC-PER-007/008 | M1 |
| FB-07 | `studio-modal` | 通用 Modal 基座（M0 `components/ui/Modal` 默认 testid）：`role="dialog"`、`aria-modal="true"`、`aria-labelledby` 指向标题 id；Esc/遮罩关闭、焦点圈定/归还由基座保证；批量对话框传 `testId="studio-batch-dialog"` 覆盖（BAT-01） | TC-BAT-002/008 | M0 |
| FB-08 | `studio-modal-close` | Modal 内置关闭按钮（M0 仅有 `aria-label="关闭对话框"`）。**若不便加 testid，QA 统一用 `getByRole('button', { name: '关闭对话框' })`**；批量专用关闭键 BAT-03 | TC-BAT-008 | M1（可选） |

### 2.3 素材库面板（`features/library`，DEV-4；面板外壳 `features/shell` DEV-5）

| # | 契约选择器 | 元素与必备属性 / 断言要点 | 首次使用 TC | 状态 |
| --- | --- | --- | --- | --- |
| LIB-01 | `studio-library` | 素材库 `<section>` 根；在素材/拼接 Tab 显示网格，其余 Tab 由 SHELL-14 面板替换（同一区域切换） | TC-IMP-001 | M0 |
| LIB-02 | `studio-material-view` | 素材网格型面板容器（素材/视频拼接两个 Tab 共用，M0 已落地） | TC-SHL-001 | M0 |
| LIB-03 | `studio-library-title` | 面板标题，随 Tab 切换：「我的素材」（素材/拼接）、「视频剪辑」「AI视频素材生成」「音频」「动态字幕」（FR-04-1）；功能型 Tab 标题若由各面板自绘，须保持本 testid 唯一实例或在 §2.7 面板根内提供 `studio-panel-title` 并在清单登记 | TC-SHL-001 | M0 |
| LIB-04 | `studio-import-button` | 「＋ 导入」按钮（M0 已落地，内含「视频，支持拖动导入」副文案）；点击打开 SHELL-15 input；同时是拖放区宿主之一（LIB-05） | TC-IMP-001/002 | M0 |
| LIB-05 | `studio-import-zone` | 导入按钮拖放高亮区域（可直接以 `studio-import-button` 为根挂 `data-drop-active`，DEV-4/5 二选一，乙 SA 会签确认）；拖文件进入时 `data-drop-active="true"`，离开/drop 后移除（TC-IMP-002 路径①高亮） | TC-IMP-002 | M1 |
| LIB-06 | `studio-material-grid` | 素材卡网格容器（M0 空容器已落地）；≥20 卡片时滚动懒加载（TC-NFR-002），卡片为派生去重状态（FR-04-3） | TC-IMP-001 | M0（M1 填充） |
| LIB-07 | `studio-library-empty` | 空池引导文案节点，精确文案「导入视频后，可预览、剪辑或拼接素材」（M0 已落地，当前无标点版本，**以 PRD 无句号文案为准，若 DEV 补句号须走清单变更**）；有卡片后隐藏或移除 | TC-IMP-009 | M0 |
| LIB-08 | `studio-media-card[data-media-id="<id>"]` | 素材卡根；**必备 `data-media-id`**（同一物理文件全应用唯一，TC-IMP-003/012 断言三片段共享 mediaId、素材池仅 1 卡）；**必备 `data-probe-state` 四态**（§1.4）；恢复缺失资产时 `data-asset-state="missing"`；选中同源片段时 `data-selected="true"`（建议）；AI 占位不产生素材卡（无 mediaId，FR-04-3 按 name+prompt 派生，若产品决定显示 AI 派生卡，须另立 `studio-media-card[data-ai-key]` 并走清单变更，M1 默认不显示） | TC-IMP-001/004/012 | M1 |
| LIB-09 | `studio-media-thumb` | 卡片缩略图（本地 `<video preload="metadata" muted playsinline>` 或其容器）；QA 可断言 tagName 与 preload 属性；懒加载视口外不解码 | TC-IMP-009、TC-NFR-002 | M1 |
| LIB-10 | `studio-media-duration` | 右下角时长 `MM:SS`（ready 后由 durationMs 格式化：8000→`00:08`、12300→`00:12`、5000→`00:05`）；pending/unknown 时不显示伪造时长（显示 LIB-13/14 状态标记）；failed 显示 `00:00` 或状态文案以实现为准但须可断言（建议 failed 不渲染本节点） | TC-IMP-001/005/006 | M1 |
| LIB-11 | `studio-media-name` | 文件名节点；超长省略（CSS）且元素 `title` 属性为完整文件名（TC-IMP-009）；QA 断言 `title` 而非依赖省略样式 | TC-IMP-009 | M1 |
| LIB-12 | `studio-media-add-button` | 卡片右下角「+」按钮（FR-04-2/4）；连续点击产生多个引用同一 mediaId 的独立片段，末片段选中 | TC-IMP-003 | M1 |
| LIB-13 | `studio-media-state-pending` | 「读取中」标记（probeState=pending；与批量槽位 reading 文案同源语义）；pending→ready 后节点移除/替换，QA 用 `data-probe-state` 等待而非文本 | TC-IMP-004 | M1 |
| LIB-14 | `studio-media-state-unknown` | 「时长未知」标记（unknown-duration，F-E Infinity）；该卡对应片段**可播放**、保留 5000ms 占位 | TC-IMP-005/016 | M1 |
| LIB-15 | `studio-media-state-failed` | 红色「无法预览」标记（failed，F-F/超时/.avi err4）；对应片段不可播放但保留在工程中、可删除/排序/导出；红色仅作样式断言补充，定位用 testid | TC-IMP-006/016/017 | M1 |
| LIB-16 | `studio-media-reimport-button` | 缺失资产卡/片段上的重新导入引导按钮（FR-13-8「请重新导入」）；点击打开 SHELL-15 input 并对该 mediaId 走重导/替换流程（P1 不做 relink 管理 UI，但本引导按钮是 TC-PER-017 必需） | TC-PER-017 | M1 |

### 2.4 时间轴（`features/timeline`，DEV-2；工具条壳由 DEV-5 M0 骨架过渡）

| # | 契约选择器 | 元素与必备属性 / 断言要点 | 首次使用 TC | 状态 |
| --- | --- | --- | --- | --- |
| TL-01 | `studio-timeline` | 时间轴 `<section>` 根（M0 已落地） | TC-IMP-001 | M0 |
| TL-02 | `studio-timeline-bar` | 上方工具条（添加/分割/删除/前后移/缩放/撤销重做，M0 容器已落地，按钮 M0 多为无 testid 的 disabled 骨架，按 TL-09～TL-16 补名接线） | TC-TL-007、TC-UND-018 | M0（M1 接线） |
| TL-03 | `studio-timeline-body` | 可横向滚动主体（M0 已落地）；QA 读取 `scrollWidth/scrollLeft` 断言滚动保持（TC-TL-007） | TC-TL-007 | M0 |
| TL-04 | `studio-timeline-note` | 底部说明条，精确文案「支持片段裁剪、拼接、音乐试听及字幕效果预览；导出为编辑方案 JSON，非渲染成片。」（M0 文案已在，补 testid） | TC-TL-010 | M1（补 testid） |
| TL-05 | `studio-ruler` | 刻度尺轨道（点击/拖动 seek，FR-08-5）；点击坐标由 ruler 的 `getBoundingClientRect()` + 内核 `pxPerMs=0.056×zoom` 换算，**禁止写死坐标**；空工程点击无效 | TC-PLY-002、TC-NFR-003 | M1 |
| TL-06 | `studio-ruler-tick[data-time-ms]` | 刻度节点，`data-time-ms` 为该刻度毫秒值（短码 `MM:SS` 为文本）；三档密度（zoom<0.75→4000ms、>2→1000ms、其余 2000ms）由相邻 tick 的 data-time-ms 差断言；节点总数硬上限 3000（TC-TL-010/TC-NFR-002 直接计数） | TC-TL-007/010 | M1 |
| TL-07 | `studio-playhead` | 播放头竖线；`data-time-ms` 反映当前全局时间（会话态，不入 undo 栈）；缩放/seek/播放时移动；TC-UND-015 断言缩放/seek 后 historyDepth 不变 | TC-PLY-001、TC-TL-007 | M1 |
| TL-08 | `studio-video-track` | 视频轨行（片段块的放置容器）；dragover 挂 `data-drop-active="true"`（TC-IMP-002 路径②高亮、TC-IMP-011 素材卡拖入）；三类 drop 载荷互斥（`application/x-studio-clip` / `application/x-studio-material` / 系统文件）由 QA 合成 DataTransfer 验证 | TC-IMP-002/011、TC-TL-006 | M1（M0 仅有内层空按钮） |
| TL-09 | `studio-clip[data-clip-id="<id>"]` | 片段块根（FR-08-4，ADR 点名契约 `studio.clip[data-clip-id]` 的 HTML 形态）；**必备 `data-clip-id`（=Clip.id，禁止下标）**、`data-selected`、`data-kind="video\|ai-placeholder"`；建议只读 `data-start-ms/data-end-ms/data-probe-state/data-asset-state`（§1.4）；宽度 `(endMs−startMs)×0.056×zoom`、最小 2px，QA 用 boundingBox 宽度做容差断言；选中描边类仅作样式旁证 | TC-IMP-001、TC-TL-006 | M1 |
| TL-10 | `studio-clip-name` / `studio-clip-duration` | 片段块内文件名与 `x.xs` 时长文本（如 `4.0s`，界面秒 1 位小数）；AI 片段显示 aiPrompt trim 后的名称或「AI生成示例」 | TC-TL-006、TC-AI-001 | M1 |
| TL-11 | `studio-clip-missing-hint` | 缺失占位片段上的黄色提示文案「素材未完成本地保存，请重新导入」（契约 §11.6 第 3 条，标黄为样式断言，文案/testid 为定位锚点）；配合 LIB-16 重导按钮；该片段不可播放 | TC-PER-017 | M1 |
| TL-12 | `studio-drop-hint` | **空视频轨大按钮**「将视频素材拖拽到这里，开启剪辑」（M0 已落地）；点击等价打开 SHELL-15 文件选择器（TC-TL-009 监听 filechooser） | TC-TL-009 | M0 |
| TL-13 | `studio-music-track` | 配乐轨行；有曲目时摘要节点 TL-15，空态显示 TL-14 | TC-TL-008 | M1（M0 轨道行无 testid） |
| TL-14 | `studio-open-music` | 配乐轨空态按钮「＋ 添加配乐」（M0 已落地，带遗留 `data-studio-open="music"`）；点击切到 `music` Tab（SHELL-13） | TC-TL-008 | M0 |
| TL-15 | `studio-caption-track` | 字幕轨行；空态 TL-16，有字幕时 TL-17 | TC-TL-008 | M1 |
| TL-16 | `studio-open-caption` | 字幕轨空态按钮「＋ 添加动态字幕」（M0 已落地，`data-studio-open="caption"`）；点击切到 `caption` Tab | TC-TL-008 | M0 |
| TL-17 | `studio-track-summary[data-track-kind="music\|caption"]` | 轨道摘要内容节点：配乐 `♫ {曲目名 label} · {volume}%`（如 `♫ 品牌序章 · 35%`）；字幕 `{字幕文本} · {样式名}`（如 `夏季大促 · 霓虹描边`）；宽度=总时长×pxPerMs（boundingBox 断言）；曲目/样式名由枚举 id 解析中文 label，QA 不以下标断言 | TC-TL-008、TC-AUD-007、TC-UND-006 | M1 |
| TL-18 | `studio-add-button` | 工具条「＋ 添加」按钮（FR-08-7，M0 骨架无 testid 且 disabled，需补名并接线）；打开 SHELL-15 input | TC-TL-009（FR-03-1 路径 4） | M1 |
| TL-19 | `studio-split-button` | 工具条「✂ 分割」按钮；点击先切到 `cut`（视频剪辑）面板并触发「在播放位置分割」（与 EDIT-02 同一命令入口）；无选中/播放头不在有效区间时按 FR-08-8 中点回退，不报错 | TC-TL-002/003 | M1 |
| TL-20 | `studio-delete-button` | 「× 删除」当前选中片段；删到空工程后回到空态（TL-12/SHELL 空按钮禁用集生效），选中索引夹紧 | TC-TL-004 | M1 |
| TL-21 | `studio-move-prev-button` / `studio-move-next-button` | 「←」「→」前移/后移；首片段的 prev、末片段的 next 必须 `disabled`（TC-TL-005、TC-PLY-005 禁用集）；交换后选中随片段走（`data-clip-id` 不变） | TC-TL-005 | M1 |
| TL-22 | `studio-zoom-out-button` / `studio-zoom-in-button` | 缩放「⊖/⊕」按钮（M0 仅有 aria-label 且 disabled）；步进 0.25 并在 0.5/4 夹紧，到达边界 disabled | TC-TL-007 | M1 |
| TL-23 | `studio-zoom-slider` | 缩放滑杆（M0 已落地，`input[type=range]`，min 0.5/max 4/step 0.25，`aria-label="时间轴缩放"`）；QA 用键盘/`fill` 设值并断言刻度密度、滚动位置与播放头时间不变；缩放为会话态不入栈（TC-UND-015） | TC-TL-007 | M0 |

> 工具条上的撤销/重做按钮见 SHELL-16（FR-01-7 允许位于顶栏溢出区或时间轴工具条，§5-1 裁决物理位置；无论位置如何，testid 固定）。

### 2.5 Inspector 片段属性（`features/inspector`，DEV-3）

| # | 契约选择器 | 元素与必备属性 / 断言要点 | 首次使用 TC | 状态 |
| --- | --- | --- | --- | --- |
| INSP-01 | `studio-inspector` | 右侧属性面板 `<aside>` 根（M0 已落地） | TC-TL-001 | M0 |
| INSP-02 | `studio-inspector-empty` | 无选中片段时的占位/引导容器（M0 为 DEV 占位文案，**M1 须替换为 FR-07-6 引导语**「选择时间轴片段，调整起止时间或片段顺序。」；testid 保留，文案变更走本清单版本登记） | TC-TL-004、TC-PLY-005 | M0（M1 改文案/语义） |
| INSP-03 | `studio-inspector-hint` | 无选中引导语文本节点（若 INSP-02 容器直接承载文案可不另设；QA 以 INSP-02 文本断言即可，本号为可选细粒度锚点） | TC-TL-004 | M1（可选） |
| INSP-04 | `studio-inspector-foot` | 面板底部固定说明，**P1 文案定稿为**「P1 演示 · AI 素材及最终渲染将在后续阶段接入」（FR-07-6；M0 骨架为旧文案「原型演示 · AI素材及最终渲染未接入」，DEV3-03 须改） | TC-TL-001（走查） | M1 |
| INSP-05 | `studio-trim-form` | 选中片段后的裁剪表单根；无选中时不渲染（或 hidden） | TC-TL-001、TC-UND-003 | M1 |
| INSP-06 | `studio-inspector-clip-name` | 片段名只读展示（FR-07-5，跟随素材文件名；AI 片段为其名称）；非 input | TC-TL-001 | M1 |
| INSP-07 | `studio-trim-start-input` | 起点 `NumberInput`（`type=number step=0.1`，单位秒）；`min=0`、`max=终点秒值` 联动；提交时换算整数毫秒（100ms 栅格） | TC-TL-001、TC-IMP-013 | M1 |
| INSP-08 | `studio-trim-end-input` | 终点输入；`min=起点秒值`、`max=durationMs/1000`（探测 ready 后为真实时长；pending 时为 5.0s 占位上限；unknown/failed 按 5000ms 占位上限，FR-03-4 c）；TC-IMP-014 断言钳制后上限变为 3000ms | TC-TL-001、TC-IMP-014 | M1 |
| INSP-09 | `studio-trim-apply-button` | 「应用裁剪」按钮；一次点击=一条 undo 历史（TC-UND-003）；非法时不写文档态、出 FB-03 Toast「请输入有效裁剪范围」并显示 INSP-10 字段错误 | TC-TL-001 | M1 |
| INSP-10 | `studio-trim-field-error[data-field="start\|end\|form"]` | 字段级错误态节点（FR-07-3「字段错误态可见」）；对应输入框挂 `aria-invalid="true"`；错误态在下次合法输入/应用后清除 | TC-TL-001 | M1 |

### 2.6 播放器与花字叠加层（`features/player`，DEV-3；花字样式数据 DEV-1）

| # | 契约选择器 | 元素与必备属性 / 断言要点 | 首次使用 TC | 状态 |
| --- | --- | --- | --- | --- |
| PLY-01 | `studio-player` | 播放器区 `<section>` 根（M0 已落地） | TC-PLY-001 | M0 |
| PLY-02 | `studio-player-stage` | 画面区可点击容器（点击等价播放/暂停，FR-05-5）；全屏请求的容器（FR-05-3），挂 `data-fullscreen`；全屏下字幕层定位以此为包含块 | TC-PLY-004/005 | M1 |
| PLY-03 | `studio-player-frame` | `.edframe` 画框（contain 视频、container query 适配）；挂 `data-ratio`（用户选择）与建议的 `data-effective-ratio`（原画未就绪回退 `9:16`）；TC-PLY-003 用 getComputedStyle 断言画框比例与视频完整 contain，选择器只用本 testid | TC-PLY-003 | M1 |
| PLY-04 | `studio-player-video` | 唯一 `<video>` 元素（FR-09-6 单播放元素，TC-NFR-004 断言存活 video 不出现多个）；**不得有 `controls` 属性**（TC-PLY-008）；建议挂 `data-active-clip-id`（当前加载片段）与 `data-play-state`；恢复后由 IDB Blob 重建 ObjectURL 且可真实播放（TC-PER-002 V 通道） | TC-PLY-008、TC-PER-002 | M1 |
| PLY-05 | `studio-player-empty` | 播放器空态根（FR-05-1：「+ 导入」按钮 +「点击导入素材，开启剪辑」）。**M0 冒烟契约使用 `editor-empty-state`（h1「空项目」，e2e/smoke-editor.spec.ts 在用）：DEV3-01 必须在同一空态节点同时保留 `editor-empty-state` 与本 testid 作为冻结别名**，QA2 迁移完成前不得删除旧名（§4） | TC-PLY-009 | M1（旧名 M0） |
| PLY-06 | `studio-preview-import` | 空态「＋ 导入」按钮（M0 已落地）；点击打开 SHELL-15 input（filechooser 断言） | TC-PLY-009 | M0 |
| PLY-07 | `studio-caption-overlay[data-style-id]` | 花字字幕叠加层（FR-06）；字幕为空时**节点从 DOM 移除**（TC-AUD-011，非仅 `visibility/opacity`）；非空时挂当前 `data-style-id` 与 `fx0`–`fx14` 类（类为被断言对象）；计算样式断言 `position:absolute; bottom:22%; left/right:5%; pointer-events:none;` 与水平居中（TC-AUD-013）；全屏下保持（TC-PLY-004） | TC-AUD-011/013、TC-PLY-004 | M1 |
| PLY-08 | `studio-transport` | 传输条容器（M0 已落地） | TC-PLY-001 | M0 |
| PLY-09 | `studio-time` | 时间码 `当前 / 总时长`，格式 `HH:MM:SS / HH:MM:SS`（M0 初始 `00:00:00 / 00:00:00`）；建议拆挂 `data-current-ms`/`data-total-ms` 整数毫秒，供 1ms 容差断言与显式等待（禁 sleep）；显示全局时间（含前序片段偏移，TC-PLY-001） | TC-PLY-001/006 | M0（M1 补 data 属性） |
| PLY-10 | `studio-prev-button` / `studio-next-button` | 上一段（原型字形 `\|◀`）/ 下一段（`▶\|`）（M0 IconButton 仅有 aria-label「上一段/下一段」，需补 testid）；首/尾夹紧不循环；空工程 disabled（TC-PLY-005/007） | TC-PLY-007 | M1（补 testid） |
| PLY-11 | `studio-play-button` | 播放/暂停主按钮（M0 已挂 testid，当前 disabled 骨架）；挂 `data-play-state`；图形 `▶/Ⅱ` 切换仅作辅助断言（文本/字符可能随图标方案变化，以 data 属性为准）；空工程 disabled；AI 片段点击出 FB-03 Toast | TC-PLY-001/005 | M0（M1 接线） |
| PLY-12 | `studio-fullscreen-button` | 全屏 `⛶` 按钮（M0 仅有 aria-label「全屏预览」且 disabled）；调用 Fullscreen API，拒绝/不可用时静默降级无错误弹窗（TC-PLY-004，组件测试 stub requestFullscreen reject） | TC-PLY-004 | M1（补 testid） |
| PLY-13 | `studio-ratio-select` | 比例选择原生 `<select aria-label="画面比例">`（M0 已落地，option 值冻结 `9:16` / `16:9` / `1:1` / `source`，默认 `9:16`）；TC-PLY-003 用 select value 断言回显、用 PLY-03 computed style 断言画框；跨片段后用户选择保持（会话态） | TC-PLY-003 | M0（M1 接线） |

### 2.7 功能面板：视频剪辑 / 音频 / 动态字幕 / AI 素材（`features/panels/*`，DEV-3；剪辑面板归属见 §5-5）

#### 2.7.1 视频剪辑面板（Tab=`cut`）

| # | 契约选择器 | 元素与必备属性 | 首次使用 TC | 状态 |
| --- | --- | --- | --- | --- |
| EDIT-01 | `studio-edit-panel` | 「视频剪辑」功能面板根（挂载于 SHELL-14 `studio-panel-cut` 内）；含分割说明与分割按钮（FR-02-2） | TC-TL-002 | M1 |
| EDIT-02 | `studio-split-clip-button` | 「在播放位置分割」按钮（FR-08-8 主入口，等价 TL-19）；播放头不在片段开区间时走中点回退（TC-TL-003）；奇数毫秒 7001ms 种子工程走 TC-EXT-003 | TC-TL-002/003 | M1 |
| EDIT-03 | `studio-edit-hint` | 面板内分割规则说明文本（播放位置/中点回退口径的用户可见说明；文案不冻结为强断言，testid 仅作作用域） | TC-TL-002 | M1（可选） |

#### 2.7.2 音频面板（Tab=`music`，`features/panels/audio`，DEV-3；常量 DEV-1）

| # | 契约选择器 | 元素与必备属性 | 首次使用 TC | 状态 |
| --- | --- | --- | --- | --- |
| AUD-01 | `studio-audio-panel` | 音频面板根；标题「广告配乐 · 15首」（可用 `studio-panel-title`，§2.3 LIB-03 说明）；恰 15 个 `studio-music-row` | TC-AUD-001/002 | M1 |
| AUD-02 | `studio-music-row[data-music-id="<id>"]` | 曲目行；`data-music-id` 取 PRD FR-10-2 冻结枚举（`music-upbeat-commerce` 等 15 个，正则 `^[a-z0-9-]+$`、顺序冻结由常量单测保证，E2E 按 id 取值不断言下标）；选中行 `data-selected="true"` 并保留高亮类（`.on` 仅作样式断言）；点击行主体（非试听按钮）设置 musicId 并入 undo 栈 | TC-AUD-002/007、TC-UND-006 | M1 |
| AUD-03 | `studio-music-preview-button` | 行内试听按钮 `▶/Ⅱ`（在 AUD-02 行作用域内定位）；建议挂 `data-playing="true/false"`；语义：未播→播放、同曲再点→停止复位、他曲→切换；16 拍自停后复位（TC-AUD-003 由 AudioContext spy + 按钮态双断言，TSR-6） | TC-AUD-002/003 | M1 |
| AUD-04 | `studio-volume-slider` | 音量滑杆 `input[type=range]`（0–100，默认 **35**）；拖动会话（pointerdown→up/change 提交）只产生 1 条历史（TC-UND-007）；增益公式 `/100×0.12` 由 spy/单测断言 | TC-AUD-007、TC-UND-007 | M1 |
| AUD-05 | `studio-volume-value` | 音量文案「音量 {n}%」（默认「音量 35%」，拖到 80 显「音量 80%」）；与 TL-17 配乐轨摘要同步 | TC-AUD-007 | M1 |
| AUD-06 | `studio-audio-disclaimer` | 底部说明，精确文案「合成试听示例，非正式商用曲库」（FR-10-6） | TC-AUD-008 | M1 |
| AUD-07 | （负向契约，无 testid） | 面板与全页**不得存在**原型旧控件 `#duck`（人声自动降低背景音勾选）与任何 `denoise`/降噪控件（FR-10-7，TC-AUD-009 用 `page.locator('#duck')`/文本全局检索断言 count=0；此处登记是为防止 DEV 按原型旧页复刻） | TC-AUD-009 | M1（禁建） |

#### 2.7.3 动态字幕/花字面板（Tab=`caption`，`features/panels/caption`，DEV-3）

| # | 契约选择器 | 元素与必备属性 | 首次使用 TC | 状态 |
| --- | --- | --- | --- | --- |
| CAP-01 | `studio-caption-panel` | 字幕面板根；标题「综艺动态花字 · 15组」；含输入框与 2 列样式网格 | TC-AUD-010/011 | M1 |
| CAP-02 | `studio-caption-input` | 字幕文本输入框（`<input>` 或 `<textarea>`，placeholder 精确「输入字幕」）；实时更新 PLY-07 叠加层但**不入 undo 栈**，Enter/失焦提交产生 1 条历史（TC-UND-008）；清空提交后叠加层移除 | TC-AUD-011、TC-UND-008 | M1 |
| CAP-03 | `studio-fx-grid` | 15 个样式按钮的 2 列网格容器 | TC-AUD-010 | M1 |
| CAP-04 | `studio-fx-button[data-style-id="<id>"]` | 样式按钮；`data-style-id` 取 FR-11-5 冻结枚举（`fx-explosive-pop`…`fx-neon-trend`），建议同时挂 `data-fx-index="0..14"`（对应 CSS 类 `fx0`–`fx14`，类名是被断言对象）；选中态 `aria-pressed="true"`（其余 false，TC-AUD-014）；点击后 `scrollIntoView({block:'nearest'})`（spy 断言）；空字幕时点击任一样式自动填入「好生意 · 看得见」（TC-AUD-012） | TC-AUD-010/012/014、TC-UND-009 | M1 |

#### 2.7.4 AI 素材面板（Tab=`ai`，`features/panels/ai`，DEV-3）

| # | 契约选择器 | 元素与必备属性 | 首次使用 TC | 状态 |
| --- | --- | --- | --- | --- |
| AI-01 | `studio-ai-panel` | AI 面板根；标题「AI视频素材生成」 | TC-AI-001 | M1 |
| AI-02 | `studio-ai-prompt-input` | 多行描述框 `<textarea>`，placeholder 精确「例如：商品旋转展示」 | TC-AI-001 | M1 |
| AI-03 | `studio-ai-insert-button` | 「插入AI示例片段」主按钮；空 trim→片段名「AI生成示例」，非空 trim→trim 后文本；插入 5000ms `kind:"ai-placeholder"` 片段、无 src/无 Blob/mediaId=null，新片段选中；一次插入一条 undo 历史（FR-16-1①） | TC-AI-001 | M1 |
| AI-04 | `studio-ai-unconnected-badge` | 「未接入生成模型」标识（FR-12-1/4，面板或 Inspector 可见；若两处都有，同一 testid 允许各一，QA 断言至少面板处可见）；`AiGenerationPort` 占位实现唯一性由 X 通道代码检索保证（TC-AI-002） | TC-AI-001 | M1 |

### 2.8 批量对话框（`features/batch`，DEV-5；M1.1，TC-BAT-001～009）

> 对话框经 FB-07 Modal 基座渲染，根 testid 覆盖为 `studio-batch-dialog`。所有组/槽位索引为 **0 基** `data-group-index`/`data-slot-index`，验收单报错文案中的「素材组 1 的片段 1」为 1 基，QA 断言文案时做 +1 换算。

| # | 契约选择器 | 元素与必备属性 / 断言要点 | 首次使用 TC | 状态 |
| --- | --- | --- | --- | --- |
| BAT-01 | `studio-batch-dialog` | 批量模态根（`role="dialog" aria-modal="true"`，覆盖默认 `studio-modal`）；空工程点击 SHELL-08 时对话框**不打开**并出阻止 Toast（TC-BAT-001） | TC-BAT-002 | M1.1 |
| BAT-02 | `studio-batch-title` | 标题精确「批量操作 · 素材替换」（Modal `aria-labelledby` 指向其 id） | TC-BAT-002 | M1.1 |
| BAT-03 | `studio-batch-close` | 标题栏关闭按钮（等价 FB-08 的「关闭对话框」；三关闭路径：Esc/遮罩/取消，TC-BAT-008） | TC-BAT-008 | M1.1 |
| BAT-04 | `studio-batch-description` | 说明文案「将当前满意的视频作为模板，仅替换各片段素材，复用剪辑顺序、裁剪时间、配乐及动态字幕。」（FR-15-2 逐字） | TC-BAT-002 | M1.1 |
| BAT-05 | `studio-batch-summary` | 模板摘要区；建议挂只读 `data-template-name`、`data-clip-count`、`data-total-ms`（界面 1 位小数 `20.3s` 为文本断言）；子项 BAT-06 | TC-BAT-002 | M1.1 |
| BAT-06 | `studio-batch-summary-music` / `-volume` / `-style` | 摘要中的配乐名（枚举解析 label「品牌序章」）、音量（`35%`）、样式名（「霓虹描边」）；模板名/片段数/总时长可直接在 BAT-05 文本内断言，不强制拆 testid | TC-BAT-002 | M1.1 |
| BAT-07 | `studio-batch-groups` | 素材组列表容器；初始恰 1 个 BAT-08，最多 4 个 | TC-BAT-003 | M1.1 |
| BAT-08 | `studio-batch-group[data-group-index]` | 素材组根（0 基，稳定 groupId 作 key） | TC-BAT-003 | M1.1 |
| BAT-09 | `studio-batch-add-group-button` | 「＋ 添加一组素材」；连点 3 次到 4 组后禁用/隐藏（上限 4） | TC-BAT-003 | M1.1 |
| BAT-10 | `studio-batch-group-remove` | 组移除按钮（组作用域内）；最后 1 组时必须 `disabled` 或不渲染（TC-BAT-003 尝试移除最后组失败） | TC-BAT-003 | M1.1 |
| BAT-11 | `studio-batch-slot[data-group-index][data-slot-index]` | 槽位根，数量=模板片段数（含 AI 占位片段，**无豁免**，TC-BAT-009）；挂 `data-state="empty/reading/ready/failed"`；建议 `data-template-clip-id` | TC-BAT-004/009 | M1.1 |
| BAT-12 | `studio-batch-slot-label` | 槽位标签「片段 j+1 · {模板片段名}」与「保留 {start–end 秒}」（界面秒；内部 startMs/endMs 为绝对值口径，Owner D5 裁决） | TC-BAT-004 | M1.1 |
| BAT-13 | `studio-batch-slot-input` | 槽位内**单文件** `<input type="file" accept="video/*">`（非 multiple）；每槽独立；改选触发重新探测，旧结果不残留（TC-BAT-004） | TC-BAT-004 | M1.1 |
| BAT-14 | `studio-batch-slot-status` | 槽位状态文案节点，随 BAT-11 `data-state` 切换：empty→「请选择替换视频」；reading→「{文件名} · 读取中」；ready→「{文件名} · x.x秒」（durationMs 毫秒格式化 1 位小数）；failed→「{文件名} · 0s」（探测失败时长记 0） | TC-BAT-004 | M1.1 |
| BAT-15 | `studio-batch-generate-button` | 「批量生成」；逐组逐槽校验（已选 && 探测完 && durationMs>0 && `durationMs + BATCH_DURATION_MARGIN_MS(10) ≥ 模板 endMs`，绝对源时间口径，契约 D5）；任一不过中止并写 BAT-16，不产出部分结果 | TC-BAT-005/009 | M1.1 |
| BAT-16 | `studio-batch-error` | 结果/错误区，**`aria-live="polite"`**（TC-BAT-005/008 强制可读）；精确文案「素材组 {i+1} 的片段 {j+1} 未就绪或时长不足（至少 {end 秒} 秒）。」；错误精确到组/槽，QA 用 BAT-11 索引与文案双重定位 | TC-BAT-005/009 | M1.1 |
| BAT-17 | `studio-batch-results` | 生成结果列表容器（成功后渲染） | TC-BAT-006 | M1.1 |
| BAT-18 | `studio-batch-result-item[data-group-index]` | 单组结果；方案名 `{模板名} · 套版 {i+1}`；片段继承模板 startMs/endMs/顺序与 musicId/volume/caption/styleId（TC-BAT-006 经 DB 与 UI 双断言） | TC-BAT-006 | M1.1 |
| BAT-19 | `studio-batch-open-preview-button` | 每组「打开编辑预览」；关闭对话框并以套版方案打开编辑器；预览编辑不回写模板/其他组（重开 BAT-05 摘要为快照不变，TC-BAT-008） | TC-BAT-006 | M1.1 |
| BAT-20 | `studio-batch-save-all-button` | 「全部保存至我的作品」；经同一 StoragePort 写 N 条作品记录（id 含 `-batch-i` 后缀）；成功后 `disabled` + 文案变「已保存全部编辑方案」+ `data-saved="true"`；失败展示组/记录级明细（BAT-16 或 BAT-21） | TC-BAT-007 | M1.1 |
| BAT-21 | `studio-batch-save-detail` | 组/记录级失败明细区（部分成功部分失败时逐条可读，aria-live） | TC-BAT-007 | M1.1 |
| BAT-22 | `studio-batch-cancel-button` | 对话框「取消」按钮（与 Esc/遮罩等价关闭）；关闭后焦点归还 SHELL-08 触发按钮（TC-BAT-008 用 `document.activeElement` 断言） | TC-BAT-008 | M1.1 |

### 2.9 测试钩子、场景、种子与注入（无 UI testid；契约 §12 + TSR 系列 + QA2 工具）

> 本节是「E2E 所需选择器」的非 DOM 部分：116 条中 H/O/S/DB/T 通道（测试计划 §4.1）全部依赖以下冻结名。QA2 已在 `e2e/qa2/` 实现部分工具（`idb.ts`/`storage.ts`/`bootstrap.ts`/`audio-spy.ts`/`media-probe.ts`），名称以本节与数据契约为准。

| # | 钩子 / 选择器 | 契约与断言要点 | 首次使用 TC | 状态 / TSR |
| --- | --- | --- | --- | --- |
| HOOK-01 | `window.__hrvsDebug.liveUrlCount()` | 未释放 ObjectURL 数；TC-PER-015 断言导出点击完成**即刻**归零（非 1s 悬挂）；TC-NFR-004 长稳采样 | TC-PER-015、TC-NFR-004 | 契约 §12.1 已冻结；DEV4 |
| HOOK-02 | `idbAssetCount()` / `projectCount()` / `refCounts()` | assets 记录数；`{current,snapshots,quarantined}`；mediaId→引用计数。TC-PER-011/016 断言 LRU 20 条淘汰、独占 Blob 物理删、共享保留、`__current__` 槽独立 | TC-PER-011/016 | 同上 |
| HOOK-03 | `historyDepth()` | `{past,future}`；探测异步回写前后不变（TC-IMP-007、TC-UND-016）；刷新后 `{0,0}`（TC-UND-019）；会话态操作（选中/seek/缩放/比例）前后不变（TC-UND-015） | TC-UND-015/016/019 | 同上 |
| HOOK-04 | `persistState()` / `blobStorageState(mediaId)` | 持久化状态机与单 Blob 状态（`persisted`/`failed`/…/`unknown`）；TC-PER-001/017 显式等待锚点 | TC-PER-001/017 | 同上 |
| HOOK-05 | `waitForPersisted()` | E2E「等落盘」唯一合法等待（**禁 sleep**，ADR-0006 §2.5）；「刷新可播放」用例必须先 await 再 reload（契约 §11.6 第 4 条） | TC-PER-001/002/017 | 同上 |
| HOOK-06 | `loadScenario('timeline-100')` 与 `?scenario=timeline-100` | **仅测试构建**可用，生产构建 dead-code 剔除；构造 ≥100 片段压力场景。注意视窗化：DOM 中 `studio-clip` 节点按视窗挂载，**不得断言 DOM 恰 100 个**；片段总数经 debug/内核态或场景工厂返回值断言，DOM 计数用于虚拟化窗口与 `studio-ruler-tick` ≤3000 断言（TC-EXT-004、TC-TL-010） | TC-EXT-004、TC-TL-010 | 契约 §12.2；TSR-4 测试构建 |
| HOOK-07 | `window.__hrvsBootstrapOverrides__.probeDriver` | 白名单五字面量：`normal` / `infinity` / `error` / `slow` / `never`；bootstrap 启动消费一次；只接受字符串名、不接受载荷/函数。语义：`infinity`→F-E 时长 Infinity 路径；`error`→F-F 解码错路径；`never`+测试构建 200ms 超时→TC-IMP-017；`slow`=真实探测出结果后固定延迟约 2200ms 再返回（TSR-1 待 SA 口径最终冻结）；`normal` 或无 override 走真实实现（冒烟断言真实路径生效） | TC-IMP-004/005/006/017、TC-EXT-002、TC-BAT-004 | 契约 §12.3；TSR-1 |
| HOOK-08 | `probeActivity(): { active:number; peakActive:number }`（**拟增补**） | 探测并发活跃/峰值计数，支撑 TC-EXT-002「20 文件峰值 ≤4」；仅测试构建挂 window（或 SA 指定等价计数点）。命名随 TSR-2 会签在本清单 v1.0 冻结，DEV4-01 落地 | TC-EXT-002 | **TSR-2 待 SA 裁决**（§5-6） |
| HOOK-09 | `deleteProject(id)`（**拟增补**） | 契约 §11.4 已定义端口语义（同事务删信封→重算→归零 asset 物理删），仅需在 debug 面暴露；TC-PER-011「经 StoragePort 测试入口删除作品记录」的指定通道 | TC-PER-011 | **TSR-3① 待 SA 裁决**（§5-6） |
| HOOK-10 | 超时常量两构建可分 | 生产 `PROBE_TIMEOUT_MS=10000`、测试构建压缩 `200`；E2E 不在生产构建真实等 10s；测试构建暴露只读当前值（debug 只读方法或同文件配置导出，TSR-12），QA 断言两构建值不被串改；10000 由常量单测/代码审查保证 | TC-IMP-017、TC-EXT-002 | TSR-12 |
| HOOK-11 | IndexedDB 库表种子：`hrvs-studio` v1，stores `projects`（键 `id`，索引 `by_updatedAt`）/ `assets`（键 `mediaId`） | QA2 工具 `e2e/qa2/idb.ts` 已冻结库名/版本/store 名（`IDB_DB_NAME/DB_VERSION/STORE_*`）；用途：①TC-EXT-003 写入 **7001ms** 奇数毫秒裁剪文档后 reload（TSR-10，UI 100ms 栅格无法构造）；②TC-PER-009 写损坏 JSON/未知 schemaVersion；③TC-PER-010 写未知 musicId/styleId；④TC-PER-017 Blob 挂起/缺失恢复；⑤每测独立 context 清库 | TC-EXT-003、TC-PER-009/010/017 | QA2-01 工具已具备种子函数骨架 |
| HOOK-12 | IDB 故障注入（测试侧 addInitScript 包装 `put`） | 包装 `IDBObjectStore.prototype.put`：reject `QuotaExceededError`（TC-PER-007/008）或永不 settle（TC-PER-017）；**测试侧代码、不进产品代码**；或 SA 提供官方注入 seam（TSR-3② 二选一裁决） | TC-PER-007/008/017 | TSR-3② 待裁决 |
| HOOK-13 | AudioContext spy（addInitScript，TSR-6） | 在应用脚本前包装 `window.AudioContext`/`webkitAudioContext`，记录 `createOscillator`（含 `type` 与调用时刻）、`createGain`、`start/stop`、`resume` 调用栈标记；产品侧保证 AudioContext 仅经 `AudioContextFactory` seam 创建（ADR-0006，DEV3-04 不得在组件直连）；断言 TC-AUD-003（16 拍/调度序列）、TC-AUD-004（#1/11/13 triangle）、TC-AUD-005（resume 在手势栈内；删除/替换 AudioContext 模拟不可用→Toast）、TC-AUD-006（三路径 stop） | TC-AUD-003/004/005/006 | TSR-6；QA2 `audio-spy.ts` 已有雏形 |
| HOOK-14 | 拖拽 MIME 载荷常量 | `application/x-studio-clip`（片段排序）、`application/x-studio-material`（素材卡追加）；QA 合成 DataTransfer 并断言 `types` 含对应载荷（TC-IMP-011），三类载荷互斥处理（FR-08-6） | TC-IMP-011、TC-TL-006 | 无 DOM 钩子；契约 FR-08-6 冻结 |
| HOOK-15 | 下载与 Blob 计数 | 导出下载经 Playwright `download` 事件取文件名与流内容做 Schema 校验（TC-PER-012）；下载 ObjectURL 点击完成即释放并由 HOOK-01 归零（TC-PER-015）；禁止用等待固定秒数代替计数断言 | TC-PER-012/015 | 已可用 |
| HOOK-16 | 键盘操作锚点 | 撤销/重做快捷键 `Ctrl/Cmd+Z`、`Ctrl/Cmd+Shift+Z`、`Ctrl+Y` 作用于 page/body（TC-UND-018）；花字/素材按钮 Tab 序与焦点样式走 TC-NFR-008；dnd-kit 键盘排序作用于聚焦的 `studio-clip`（空格/方向键，TC-TL-006 键盘一轮，测试计划 §2.5 P0 路径第 4 条）；批量对话框焦点圈定/归还见 BAT-22 | TC-UND-018、TC-NFR-008、TC-BAT-008 | 无需新 testid |

---

## 3. TC 域 → 选择器包速查（QA2 用例组织索引）

| TC 域（条数） | 主要选择器包 | 关键钩子 |
| --- | --- | --- |
| TC-IMP（17，导入/素材库） | SHELL-15、LIB-01～16、TL-08/09/12、FB-01～03 | HOOK-07 slow/infinity/error/never、HOOK-11/12、HOOK-01/02 |
| TC-PLY（9，播放器） | PLY-01～13、TL-05/07、SHELL-16 | V 通道真实播放、HOOK-03、HOOK-07（metadata 未就绪） |
| TC-TL（10，Inspector/时间轴） | TL-01～23、INSP-01～10、EDIT-01/02、PLY-09 | HOOK-11（7001ms）、HOOK-14、HOOK-03 |
| TC-AUD（14，音频/花字/字幕） | AUD-01～07、CAP-01～04、PLY-07 | HOOK-13 AudioContext spy、TSR-11 golden（固定 chromium + computed style） |
| TC-AI（2） | AI-01～04、TL-09/10、PLY-11、FB-03 | X 通道端口唯一检索 |
| TC-PER（17，持久化/保存/导出） | SHELL-08/09/10、FB-01～06、LIB-16/TL-11、BAT-20 | HOOK-01/02/04/05/09/11/12/15、HOOK-10 |
| TC-UND（19，撤销重做） | SHELL-16、TL-19～23、INSP-07～09、AUD-02/04、CAP-02/04、SHELL-04/05 | HOOK-03 historyDepth、HOOK-01/02/05 |
| TC-SHL（6，应用壳/导航） | SHELL-01～15、FB-07/08 | X 通道（goWorkbench 单端口、无 #home） |
| TC-BAT（9，批量 M1.1） | BAT-01～22、FB-07、SHELL-08 | HOOK-07（槽位慢探测）、HOOK-11（DB 断言 `-batch-i`） |
| TC-NFR（9，非功能） | 全部（键盘走查 TC-NFR-008 用 SHELL/TL/BAT 全量） | HOOK-01/02/08、HOOK-06 scenario、Tracing/CDP（TSR-8）、TSR-9 通道矩阵 |
| TC-EXT（4，会签扩展） | TL-06/07/09、LIB-08、HOOK-06/08/10/11 | 内核 U 通道为主；E2E 经 scenario/种子/计数钩子 |

### 3.1 未在 §2 逐字挂名的 25 条 TC 的覆盖说明（116 条闭环核对）

以下用例不产生新选择器：要么复用同域已登记条目，要么走 DB/静态/性能通道（测试计划 §4 已标通道），列出以防 QA2 误判为清单缺项。

| TC | 复用的已登记选择器 / 通道 |
| --- | --- |
| TC-IMP-010 | LIB-08 卡片本体点击（同源选中第一条/无同源等价 LIB-12 追加）、PLY-01/04 联动 |
| TC-IMP-012 | SHELL-15 再次选同文件；LIB-06 卡片数=1、LIB-08 同 mediaId；HOOK-02 `idbAssetCount/refCounts` 不增 |
| TC-IMP-015 | INSP-07/08/09 提交非法区间、FB-03 调整 Toast、TL-09 回退后 `data-start-ms/data-end-ms`、HOOK-11 DB 断言无 1ms 残段 |
| TC-IMP-016 | LIB-14/LIB-15 两态标记、TL-09 `data-probe-state`、INSP-08 占位上限 5000、HOOK-03 无新增历史 |
| TC-PLY-006 | PLY-09 `data-current-ms` 钳制、PLY-11 `data-play-state=ended/paused`；越界 timeupdate 由 T 通道合成注入 |
| TC-PER-003 | 无 DOM 选择器：T 通道枚举 `localStorage` 键（仅允许商家/UI 偏好小键） |
| TC-PER-005 | SHELL-09 空工程阻止态、FB-03「请先添加视频」、HOOK-02 `projectCount` 无新增 |
| TC-PER-006 | 无 DOM 选择器：HOOK-11 读 projects 信封递归断言无 file/blob/objectURL/dataURL 键 |
| TC-PER-008 | FB-05 `data-state=quota`、FB-06 重试、FB-02/03 失败 Toast；HOOK-12 配额注入 |
| TC-PER-014 | 无新增选择器：HOOK-11 保存信封 + HOOK-15 导出文件做字段集 diff |
| TC-PER-016 | HOOK-02 `projectCount/refCounts/idbAssetCount` + HOOK-05 等待 + HOOK-11 直读 LRU 20 条与 `__current__` 槽 |
| TC-UND-002、TC-UND-004、TC-UND-005、TC-UND-011、TC-UND-012、TC-UND-013、TC-UND-014、TC-UND-017 | 复用对应操作入口：TL-20 删除（TC-UND-002）、EDIT-02/TL-19 分割（TC-UND-004）、TL-21/TL-09+HOOK-14 排序（TC-UND-005/012）、SHELL-15 多文件（TC-UND-011）、SHELL-16 撤销重做（全部）、LIB-08/PLY-04 可播放（TC-UND-013）；统一以 HOOK-03 `historyDepth` 与 TL-09/PLY-09/TL-17 派生状态断言（TC-UND-014/017） |
| TC-NFR-001 | Tracing/长任务通道 + LIB-08 占位卡片出现计时；F-H 外置 nightly |
| TC-NFR-005 | Lighthouse/构建产物检查（X 通道），无产品选择器 |
| TC-NFR-006 | 同一套选择器在 chromium/chrome/msedge 三 project 执行（TSR-9 通道差异，非选择器差异） |
| TC-NFR-007 | X/CI 通道（六查、覆盖率、console error 白名单），无新增选择器 |
| TC-NFR-009 | `scripts/fetch-fixtures` 与仓扫（QA1-02），无产品选择器 |
| TC-EXT-001 | U 通道内核组合命令单测（无 UI）；如 E2E 旁证复用 HOOK-03 通知/历史计数 |

---

## 4. M0 已落地选择器基线（PR#15 应用壳，2026-12-25 核对）

以下 testid 已存在于 `m0-baseline` 代码中，**v1.0 冻结时原样收编**；DEV 续作不得改名（改名=破坏 M0 冒烟 `e2e/smoke-*.spec.ts`，须走 §0 变更流程并同步 QA2）：

```
studio-editor            studio-topbar           studio-back-button
studio-project-name      studio-project-name-input  studio-project-name-error
studio-merchant-context  studio-batch-button     studio-save-button
studio-export-button     studio-tool-rail        studio-tab（data-studio-tab 已存在，testid 待补）
studio-file-input        studio-library          studio-library-title
studio-material-view     studio-import-button    studio-material-grid
studio-library-empty     studio-panel-<tab>      studio-timeline
studio-timeline-bar      studio-timeline-body    studio-drop-hint
studio-open-music        studio-open-caption     studio-zoom-slider
studio-inspector         studio-inspector-empty  studio-player
studio-preview-import    studio-transport        studio-time
studio-play-button       studio-ratio-select     studio-toast-region
studio-toast-item        studio-modal（Modal 默认）
editor-empty-state（M0 冒烟别名，PLY-05 要求与 studio-player-empty 并存）
qa-dropzone / qa-drop-result / sortable-row / sortable-order（e2e 自检/dnd-probe 临时页，非产品契约；
    dnd-probe.spec.ts 与 DndProbe 在 DEV2-02 真实拖拽落地后按 WBS 移除，不进入本清单正式命名）
```

M0 已实现但需 M1 补挂的关键属性：`data-studio-tab`（已有）、Toast 的 `data-tone`/`role`（已有）、Slider/NumberInput/Modal 的 testId 透传机制（已有）。**尚缺**：全部实体身份属性（`data-clip-id`/`data-media-id`/`data-probe-state` 等）、列表项与面板内元素 testid、撤销重做/分割/删除/前后移/全屏/上下段等按钮 testid——即 §2 中标注 M1/M1.1 的条目。

---

## 5. 提请乙 SA 会签裁决点（v0.9 开放项；不阻塞 QA 写稿，冻结前必须关闭）

1. **SHELL-16 撤销/重做按钮物理位置**：FR-01-7 允许「工具条或顶栏溢出区」，FR-08-7 又将其列在时间轴工具条。QA 主张随 FR-08-7 放时间轴工具条（与编辑上下文一致、M0 `studio-timeline-bar` 已是工具条宿主）；若 SA/PM 定顶栏溢出区，testid 不变，仅 §2.1/§2.4 归属说明与目录责任调整（DEV-5/DEV-2）。
2. **只读毫秒诊断属性的强制级别**：§1.4 中 `data-time-ms`/`data-current-ms`/`data-total-ms`/`data-start-ms`/`data-end-ms`/`data-effective-ratio` 建议为**强制**（显著提升 1ms 容差断言与显式等待稳定性，替代 sleep 与文本解析）；请 SA 评估 DOM 面积/渲染成本后裁决强制或降级为测试构建注入。QA 底线：`data-probe-state`、`data-clip-id`、`data-media-id`、`data-selected`、`data-play-state`、`data-group/slot-index` 必须在生产构建可用。
3. **生产构建保留 testid/data-* 属性**：见 §1.6，QA 主张保留（常规 E2E 与生产冒烟同构，TSR-4 双 webServer 已区分测试构建职责，不应再让选择器随构建漂移）。
4. **批量目录 `features/batch` 主权**：WBS §2 已划 DEV-5（DEV-1 内核 + DEV-4 领域对接），本清单按此标注；请 SA 确认 Batch 对话框组件不落入 `features/panels` 或 `components/shell` 造成主权歧义。
5. **`studio-edit-panel`（视频剪辑面板）归属**：FR-02-2 的「视频剪辑」Tab 面板（含分割按钮）在 WBS 未显式列目录；QA 建议归 `features/timeline`（DEV-2，分割命令与播放头交互同主权，EDIT-02 与 TL-19 同命令两入口），面板外壳挂载仍由 shell 负责；请 SA 裁决（备选 DEV-3 `features/panels/edit`）。
6. **HOOK-08 `probeActivity` 与 HOOK-09 `deleteProject` 命名/挂载**：TSR-2、TSR-3① 的 debug 面增补方法名以本单建议稿送 SA 裁决；若 SA 指定等价计数点/测试入口，QA1-03 出 v1.x 勘误对齐，不影响其余条目冻结。
7. **`editor-empty-state` 别名退役时点**：建议 DEV3-01 落地 PLY-05 时双挂，QA2 在 M1 P0 用例迁移完成后的清单 v1.x 标注废弃，M1 出口后由 DEV-5 删除；冻结稿需确认 M1 全程保留。
8. **文案标点口径**：M0 `studio-library-empty` 为「导入视频后，可预览、剪辑或拼接素材」（无句号），PRD FR-04-2 带句号；本清单按「代码现状与验收单操作描述不强调标点」处理，QA 用子串/正则断言；若 PdM 要求逐字带句号，由 PDM-03 变更记录确认后 DEV-4 统一文案，不算 testid 契约变更但需在 §7 登记。

---

## 6. DEV 落地与 QA2 同源字典建议

1. **DEV PR 检查单**（DEV2-01/DEV3-01/DEV3-03/DEV4-02 及 DEV3-02/04、DEV2-02、DEV4-03/04、DEV5-03/04 适用）：
   - [ ] 本 PR 新增的所有可交互/可断言元素均能在 QA1-03 最新冻结版 §2 找到条目；新增条目已附清单变更 PR 链接（§0 流程 5）。
   - [ ] 列表项使用稳定 id 属性与 §1.5 key；无 index 身份贯穿。
   - [ ] 异步状态（探测/保存/播放/批量槽位）均有 §1.4 状态属性，QA 无需 sleep。
   - [ ] 未使用坐标/样式/层级选择器驱动产品逻辑；testid 不被产品代码查询。
   - [ ] `data-testid` 与状态属性在生产构建保留（除非 §5-3 另有裁决）。
   - [ ] 文案与验收单/PRD 冻结文案一致；动态插值（文件名、秒值、N）保留可断言结构（独立节点或稳定 testid 容器）。
2. **QA2 选择器字典**：建议在 `e2e/qa2/selectors.ts` 集中导出与本清单同名的常量/定位工厂（`clipSelector(id)`、`mediaCardSelector(mediaId)`、`batchSlotSelector(g,s)` 等），用例禁止散落裸字符串；字典文件头注释标注「与 docs/qa/Q1-03 v1.0 同源，改动须先改清单」。QA1-03 冻结后 QA2-02 可据此并行写全部 P0 用例骨架，不再等待面板 UI 完成。
3. **一致性自动核查（建议 DEV5/QA2 共建，非本任务交付）**：可加一个轻量脚本在 CI 扫描 `apps/web/src/**/*.tsx` 中 `data-testid="studio-*"` 字面量与本清单/QA2 字典的差集，未登记的新 testid 给 warning（M1 阶段不阻断，稳定后转阻断）；实体身份属性（`data-clip-id` 等）的存在性由组件测试/E2E 首用例保证。
4. **TSR-11 golden 联动**：花字 15 样式（CAP-04/PLY-07）与比例/全屏（PLY-03/12）的截图基线由 QA-1 在固定 Chromium 通道锁版；定位一律走本清单 testid，截图仅作 computed-style 之外的补充证据（《P1-测试计划》§7.7）。

---

## 7. 修订记录

| 版本 | 日期 | 作者 | 内容 | 会签/状态 |
| --- | --- | --- | --- | --- |
| v0.9 | 2026-12-25 | QA-1 | 首版：依据 PRD v1.5、验收单 v1.4（116 条）、数据契约 §12、ADR-0006 §2.5、测试计划 §4/§6 反推；9 个区域分组共 140 余条选择器/状态属性/测试钩子条目，含 M0 已落地基线核对与 8 个会签开放点 | 待乙 SA 会签（TSR-5）；冻结目标 D7 前，先于 B4/B5（DEV2-01/DEV3-01/DEV3-03/DEV4-02） |
| v1.0 | （冻结时填） | QA-1 + 乙 SA | 会签意见并入；§5 开放点关闭；TSR-5 转「已关闭（清单冻结，落地核验随 DEV PR）」 | 冻结 |
