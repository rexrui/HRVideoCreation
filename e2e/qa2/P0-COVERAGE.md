# QA2-02 P0 用例 → E2E 覆盖矩阵（草稿，合并后实跑核对）

> 依据：P1-验收单 v1.4（76 条 P0）、P1-测试计划 §4、Q1-03 契约、演示脚本 16 幕。
> 通道：**4173**=生产 preview（非注入类）；**4174**=testhooks 构建（probe override / IDB 故障注入 / `window.__hrvsDebug` 钩子）。
> 组织：3 个小 PR —— A 导入编辑 / B 播放·花字·音讯 / C 持久化·导出·跨层 undo。
> 状态列在落地实跑后更新：✅绿 / 🟡挂账（Owner 书面编号）/ 🐞缺陷号。零 skip 为默认要求。

## PR-A：`e2e/p0-import-edit.spec.ts`（导入 + 裁剪/分割/排序/删除/移动 + 编辑类 undo）

| TC         | 通道      | 测试要点（test 标题含 TC 号）                                                                                    | 关键锚点                                               |
| ---------- | --------- | ---------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------ |
| TC-IMP-001 | 4173      | 多选 F-A/F-D/F-B/F-C → 3 片段序 A,B,C、末选 C、3 卡、跳过 Toast、时长 00:08/00:12/00:05                          | fileInput setInputFiles；studio-clip/media-card；toast |
| TC-IMP-002 | 4173      | OS 级 CDP 拖 F-A 到 import-zone、F-B 到 video-track；data-drop-active 高亮；顺序 A,B                             | dropFilesOs（upload.ts）                               |
| TC-IMP-003 | 4173      | A 卡 + 两次 → 3 片段共享 mediaId；分别裁剪互不影响；卡 1 张                                                      | media-add-button；data-media-id；trim                  |
| TC-IMP-004 | 4174      | slow override 导入 → pending 占位 5.0s → ready 真实时长                                                          | setBootstrapOverrides；data-probe-state                |
| TC-IMP-005 | 4174      | infinity → unknown-duration、durationMs=null（IDB/debug）、5000 占位、可播放、可删/排序/导出                     | override；clip data-probe-state；video 播放            |
| TC-IMP-006 | 4174+4173 | error override 与真实 F-F 双轨：failed 保留 + 标记；同批 F-A 可播                                                | media-state-failed                                     |
| TC-IMP-007 | 4174      | slow(F-A) pending 不编辑 → ready 后 endMs=8000/start=0，无调整 Toast，historyDepth 不增                          | debug.historyDepth                                     |
| TC-IMP-008 | 4173      | input multiple/accept=video/*；.MP4/.MOV/.WEBM/.M4V/.AVI/.MKV 选择器放行、.exe 计入跳过；.avi 探测 failed 不阻断 | setInputFiles 多扩展名（用 matrix fixtures）           |
| TC-IMP-013 | 4174      | slow+F-L(12s) pending 中 end=4000 → ready 保持 4000、无 Toast、不入栈                                            | F-L                                                    |
| TC-IMP-014 | 4174      | slow+F-M(3s) pending 中 end=4000 → 钳 3000 + 精确 Toast + 终点 max=3.0                                           | F-M；toastTrimAdjusted                                 |
| TC-IMP-015 | 4174      | slow+F-M pending 设 start=4000/end=5000 → 回退 [0,3000] + Toast；IDB 无 1ms 残段                                 | IDB 直读 clips                                         |
| TC-IMP-016 | 4174      | infinity/error 两态：5000 占位可裁、无自动 undo；unknown 可播 vs failed 不可播                                   | —                                                      |
| TC-IMP-017 | 4174      | never override + 测试构建 200ms → failed + 占位保留 + 不阻断；probeActivity 资源释放（若 HOOK-08 落地）          | debug.probeTimeoutMs=200                               |
| TC-TL-001  | 4173      | step=0.1/min/max 联动；6.0/5.0 非法、9.0 超界、负值三拒：Toast+field error+文档不变；合法 1.0–4.0 → 1000/4000ms  | trim-start/end-input；trim-field-error[data-field]     |
| TC-TL-002  | 4173      | 单片段播放头 3000ms → split：[0,3000]/[3000,8000] 同 mediaId、和 8000±1、选中前段                                | split-button                                           |
| TC-TL-003  | 4173      | 播放头在端点/他片 → 中点回退，偶数等长                                                                           | —                                                      |
| TC-TL-004  | 4173      | 3 片段删中段 → 选中夹紧；删空 → 空态 + 按钮 disabled 集                                                          | delete-button                                          |
| TC-TL-005  | 4173      | 首片 prev/末片 next disabled；中段移动交换、选中随 id、裁剪不变                                                  | move-prev/next                                         |
| TC-TL-006  | 4173      | 鼠标拖片段3→1：顺序 3,1,2、选中跟随、被拖 DOM 不重建（expando+handle）、拖拽期播放不中断                         | dragClipToClip；元素句柄                               |
| TC-TL-007  | 4173      | zoom 0.5/2/4 + 步进按钮边界；刻度密度 4000/2000/1000；播放头时间与滚动保持                                       | zoom-slider；ruler-tick                                |
| TC-TL-008  | 4173      | 空轨两按钮跳 music/caption Tab；非空轨道摘要 `♫ label · n%`、`文案 · 样式名`、宽度=总时长×pxPerMs                | open-music/open-caption；track-summary                 |
| TC-EXT-003 | 4173      | IDB 种子 7001ms 文档 → reload → 越界分割 → [0,3500]/[3500,7001]，同 mediaId，选中前段                            | idb.seedProject                                        |
| TC-UND-001 | 4173      | 添加→undo（消失/总时长0）→redo（恢复）                                                                           | undo/redo + historyDepth(可选 4174)                    |
| TC-UND-002 | 4173      | 删 3 片段中段→undo 原位/选中/可播→redo 再删                                                                      | —                                                      |
| TC-UND-003 | 4173      | 裁剪 1000–6000→undo/redo 往返；输入框与块宽同步                                                                  | —                                                      |
| TC-UND-004 | 4173      | 分割→undo 合回 [0,8000] 同 mediaId→redo 两段                                                                     | —                                                      |
| TC-UND-005 | 4173      | 拖拽排序 + 前移/后移逐项 undo/redo；裁剪不变                                                                     | —                                                      |
| TC-UND-011 | 4173      | 一次选 F-A/F-B/F-C = 1 条历史；undo 一次撤 3（卡片同步）；redo 恢复且末片选中                                    | —                                                      |
| TC-UND-012 | 4173      | 排序→分割中段→删结果；连续 undo 到底/redo 回顶无半段                                                             | —                                                      |
| TC-UND-015 | 4174      | 选中/seek/缩放/比例四会话态不入栈：historyDepth 前后不变                                                         | debug.historyDepth                                     |
| TC-UND-016 | 4174      | slow 探测 pending→ready，past 长度不变                                                                           | debug.historyDepth                                     |
| TC-UND-018 | 4173      | Ctrl/Cmd+Z、Ctrl+Shift+Z、Ctrl+Y 与按钮等价；空栈 disabled                                                       | keyboard                                               |

> P1 顺带覆盖（同文件低成本）：TC-IMP-009/010/011/012、TC-TL-009/010、TC-SHL-001/005。

## PR-B：`e2e/p0-playback-audio-caption.spec.ts`（播放 + 配乐 + 花字）

| TC         | 通道 | 测试要点                                                                                                                                     | 关键锚点                                                             |
| ---------- | ---- | -------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------- |
| TC-PLY-001 | 4173 | C 裁 0–3000、A 裁 1000–6000；播片段1 到 3000 自动暂停、不连播不切选中；时间码全局偏移；再播从 start                                          | player-video 真实 play/poll currentTime；play-button data-play-state |
| TC-PLY-002 | 4173 | ruler 跨片段点击 → 选中切换、video.currentTime=局部 start、播放头全局一致                                                                    | clickRulerAtMs                                                       |
| TC-PLY-003 | 4173 | F-B 竖屏；9:16/16:9/1:1/source 切换：select value + frame computed ratio + contain；跨片段保持                                               | ratio-select；player-frame data-ratio                                |
| TC-PLY-004 | 4173 | 字幕非空 → 全屏（stub/真实 requestFullscreen）；overlay bottom22%/居中；Esc 恢复；拒绝静默                                                   | player-stage data-fullscreen                                         |
| TC-PLY-005 | 4173 | 空工程播放/上下段/分割/删除/移动 disabled；点画面切换；AI 片段播放 Toast                                                                     | disabled 断言；AI 面板插片段                                         |
| TC-PLY-006 | 4173 | 单片段 end=3000，合成 timeupdate currentTime=3200 → 立即暂停、时间钳 3000±1、裁剪不改                                                        | dispatchEvent timeupdate                                             |
| TC-PLY-007 | 4173 | 3 片段连点 prev 到首/next 到末：夹紧不循环；就绪后 currentTime=startMs                                                                       | prev/next-button                                                     |
| TC-AUD-001 | 4173 | 音频面板恰 15 行，id 匹配冻结名单（顺序由常量单测兜底，E2E 断行数+id 集合）                                                                  | music-row                                                            |
| TC-AUD-002 | 4173 | 第3行试听→data-playing=true/按钮Ⅱ；同曲再点停复位；第8行切换                                                                                 | music-preview-button                                                 |
| TC-AUD-003 | 4173 | spy 计数 16 振荡器/音符后自停，按钮复位（poll，宽超时）                                                                                      | audio-spy.ts                                                         |
| TC-AUD-004 | 4173 | osc.type 序列 triangle 仅 [1,11,13]（expectTriangleOnlyAt）                                                                                  | audio-spy                                                            |
| TC-AUD-005 | 4173 | resume 调用栈含用户手势；（可选）addInitScript 删除 AudioContext → Toast 无 pageerror                                                        | audioLog stack                                                       |
| TC-AUD-006 | 4173 | 试听中切 Tab / 离开页面 → osc-stop/close、按钮复位                                                                                           | —                                                                    |
| TC-AUD-007 | 4173 | 默认音量 35；fill 80 → gain.value≈80/100×0.12、文案「音量 80%」、轨道摘要同步；点第5行 → music-brand-prelude data-selected；视频播放配乐不响 | volume-slider/value；track-summary                                   |
| TC-AUD-009 | 4173 | 全局无 #duck、无 denoise 控件；仅 15 行+音量+说明                                                                                            | locator count=0                                                      |
| TC-AUD-010 | 4173 | 15 fx 按钮齐全 data-style-id 冻结序列 + fx0–14 类；逐个点击 overlay data-style-id 同步（computed style 留 golden 补充）                      | fx-button；caption-overlay                                           |
| TC-AUD-011 | 4173 | 输入「夏季大促」overlay 实时文本；清空 → overlay 节点 count=0（非隐藏）                                                                      | caption-input                                                        |
| TC-AUD-012 | 4173 | 空文本点任一样式 → 输入框/overlay 出现「好生意 · 看得见」+ aria-pressed                                                                      | DEFAULT_CAPTION_TEXT                                                 |
| TC-AUD-013 | 4173 | overlay computed：position absolute、bottom 22%、left/right 5%、pointer-events none、水平居中；点击穿透                                      | getComputedStyle                                                     |

> P1 顺带：TC-PLY-008（video 无 controls）、TC-PLY-009（空态 CTA filechooser）、TC-AUD-008/014。

## PR-C：`e2e/p0-persistence-export.spec.ts`（自动/显式保存、恢复、LRU、故障、导出、跨层 undo、批量入口）

| TC             | 通道 | 测试要点                                                                                                                                                                              | 关键锚点                                                     |
| -------------- | ---- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------ |
| TC-PER-001     | 4173 | 导入 F-A→裁 1000–6000→配乐5/音量40/字幕/样式3/改名；轮询 IDB `__current__` 1s 内落信封；assets 一条 Blob；未点保存                                                                    | idb.getAll；assembly restore spec 已有同源主路径，合并后去重 |
| TC-PER-002     | 4173 | reload 恢复逐项一致；blob: URL 重建 readyState≥1；真实 play currentTime>0；可再裁剪                                                                                                   | player-video                                                 |
| TC-PER-003     | 4173 | localStorage 无工程/媒体键（qa.ls.assertNoProjectData）                                                                                                                               | storage.ts                                                   |
| TC-PER-004     | 4173 | 保存 → projects 新增快照：schemaVersion=1 数字、kind=editor、id/name/时间戳、clips id/mediaId/整数 ms、枚举 id、merchant 对象；Toast                                                  | save-button；IDB                                             |
| TC-PER-005     | 4173 | 空工程保存 → 警告 Toast「请先添加视频」；projectCount 不增                                                                                                                            | —                                                            |
| TC-PER-006     | 4173 | 递归信封无 file/blob/objectURL/dataURL 键值                                                                                                                                           | assertPureJson（复用到信封）                                 |
| TC-PER-007     | 4174 | put reject QuotaExceeded（projects/assets）→ storage-banner[data-state=quota]+重试；无成功反馈；内存编辑不丢；释放/恢复后重试成功横幅消失                                             | idb-faults.ts；storage-retry                                 |
| TC-PER-008     | 4174 | 配额注入下点保存 → 失败 Toast、无假成功快照、可重试                                                                                                                                   | —                                                            |
| TC-PER-009     | 4173 | 种子损坏 JSON / 未知 schemaVersion → reload 不白屏：storage-banner[data-state=corrupt] 或可识别降级；可新建工程                                                                       | idb.seedProject+reload                                       |
| TC-PER-010     | 4173 | 种子未知 musicId/styleId → reload 回退默认枚举 + 告警（console/debug），不白屏                                                                                                        | IDB 种子                                                     |
| TC-PER-011     | 4174 | A 独占 + B 共享；debug.deleteProject 删本工程 → A Blob 物理删、B 保留；全库无孤儿（projectCount/refCounts/idbAssetCount）                                                             | debug 钩子                                                   |
| TC-PER-012     | 4173 | download 文件名冻结；validateExportJsonText：7 字段/枚举/整数 ms/无内部 id 与 File/Blob/URL（零依赖解释器）；**2 空格缩进由单测 exportProject.test.ts:81/166 承载（G1 S7，M1.5-A1）** | export-schema.ts（不含缩进断言）                             |
| TC-PER-013     | 4173 | 空工程导出 clips=[] 合法 schema                                                                                                                                                       | —                                                            |
| TC-PER-014     | 4173 | 保存信封 vs 导出 DTO 字段集 diff 恰为白名单差集                                                                                                                                       | EXPORT_*_KEYS                                                |
| TC-PER-016     | 4174 | 连续 21 次显式保存（改名区分）→ snapshots 恰 20、最旧消失；独占 Blob GC、共享保留；`__current__` 独立；刷新恢复不受影响                                                               | debug.projectCount；IDB                                      |
| TC-PER-017     | 4174 | context 级 assets put hang → 导入 F-A 中途 reload；恢复后该片段 missing 占位（studio-clip-missing-hint + media-reimport-button）不可播；其他已落盘素材正常；文档参数完整              | installIdbPutFaultOnContext                                  |
| TC-UND-013     | 4174 | 删片段 A → 自动保存 → undo → Blob 仍在/URL 重建/可播放；redo 引用计数重新生效                                                                                                         | debug.refCounts + V 通道                                     |
| TC-UND-019     | 4174 | ≥3 步编辑自动保存后 reload → historyDepth={0,0}、undo/redo disabled、文档为落盘态                                                                                                     | debug.historyDepth                                           |
| 任务7 批量入口 | 4173 | studio-batch-button 存在可见；空工程点击 → 阻止 Toast「请先添加并编辑视频，再使用批量操作。」（M1.1 对话框不测）                                                                      | batchButton                                                  |

> TC-PER-015（P1）顺带：导出点击完成即刻 `debug.liveUrlCount()===0`（4174）。
> TC-NFR-007 为 CI 门禁本身，不写业务 spec；console error 白名单由 qa.expectNoConsoleErrors 每测收口。

## 明确不在 QA2-02 自动化范围

- TC-BAT-001～009（M1.1，QA2-04；本任务仅批量按钮存在/阻止入口）。
- TC-AI-001/002（P1，AI 面板非本任务 7 范围；如 PR-B 有余量可补 PLY-005 所需的 AI 片段插入）。
- TC-NFR-001/002/003/004/005/008/009、TC-EXT-004（性能/手工/外置大 fixture，QA2-03/人工）。
- TC-SHL-002/003/004/006 等 P1 壳走查（随 PR-A 低成本覆盖主路径，余归 QA2-03）。

---

## 实施状态（QA2-02，2026-12-26 凌晨实跑，worktree `../HRVideoCreation-qa2-e2e` @ `fe0c054`）

### 跑批证据（Playwright 1.66.1 / 本机 CFT 161）

- 三份新 spec 共 **52 个 test**（PR-A 22 / PR-B 16 / PR-C 14），**零 `test.skip`/`fixme`**。
- chromium project、`--workers=2`（对齐 CI ubuntu 4vCPU 的 worker 口径）连跑三份 spec + `restore-current-project.spec.ts`：**51 passed / 2 unexpected / 0 skipped / 0 flaky**；2 个红例即下述两个已上报、Owner 裁决合并热修的 P0 缺陷取证用例（`TC-UND-018（键盘通道·缺陷取证）`、`TC-PLY-002`），热修合入新基线后复验转绿。
- Google Chrome stable channel `--project=chrome --grep=@p0`（排除上述 2 个缺陷用例）：**48/48 passed**。
- `msedge` 本机（macOS）未安装，三通道中的 Edge 由 CI `e2e-msedge`（windows-latest）门禁；选择器全部走 testid/冻结身份属性，无通道私有 API。
- 既有 `e2e/timeline-dnd-interact.spec.ts` 单文件 **12/12 绿**；全量默认高并行本机跑曾出现 1 例该 harness 鼠标用例 + 1 例本包键盘 dnd 用例争用抖动，`--workers=2` 与单跑均稳定（CI worker=2 口径）。
- `pnpm exec tsc -b e2e/tsconfig.json --force` 0 错；`eslint e2e` 0 错；`prettier --check e2e` 全过。

### 已上报产品缺陷（不改产品代码，等 DEV 热修 ctx_877057421d91）

1. **TC-UND-018 键盘撤销/重做缺失**（escalation `msg_3ae856365f4f`）：`fe0c054` 全 `apps/web/src` 无全局 keydown 撤销/重做绑定，仅工具条按钮；Owner 裁决 **A：加急修复不挂账**（协调员 `msg_a8f0559b29e2`），要求 Cmd/Ctrl+Z、Cmd/Ctrl+Shift+Z、Ctrl+Y 复用 `kernel.undo/redo`，输入控件聚焦让位，卸载清理，补单测。
2. **TC-PLY-002 跨片段 ruler seek 不定位真实视频**（escalation `msg_75719d4511d0`）：`TimelineKernel.handleSeek` 在缺 `playback` 缝时回退 `kernel.setPlayhead`（TimelineKernel.tsx:245-251），而 `EditorShell.tsx:265-274` 未把同一 PlaybackController seam 传给 `TimelineKernel`；内核播放头/选中正确（ph=9000、片段2 selected）但唯一 video `currentTime` 恒 0。协调员 `msg_4d3d61cb6b5d` 裁决与缺陷 1 **合并同一个 DEV 加急 PR**，合入后 QA 在新基线复验两条用例。

### 与 Q1-03/验收单字面口径的实现偏差（测试按可观测语义适配，提请 PM/QA-1 完整性预审与清单变更流程）

- **跳过 Toast 文案合并**：最终实现为 success Toast「已导入 N 个视频，跳过 M 个非视频文件」（`EditorShell.handleFilesChange`），非 FB-03 独立 warning「已跳过 N 个非视频文件」；用例以语义正则 `/跳过 \d+ 个非视频文件/` 断言（TC-IMP-001/008）。
- **Tab 选择器**：最终代码仅挂冻结身份属性 `data-studio-tab`（SHELL-13 M0 锚点），未补 `data-testid="studio-tab"`；`qa2/selectors.ts tab()` 以身份属性定位（Q1-03 §1.1 允许的稳定锚点）。
- **TC-PER-017 缺失资产恢复锚点**：删除 assets 行模拟 Blob 未落盘后 reload，工程/裁剪完整恢复、选中片段舞台出现 `PlayerStage.ClipPlaceholder` 冻结文案「素材暂不可用 · 请重新导入」且无 blob 源；但 Q1-03 TL-11 的 `studio-clip-missing-hint` 黄标与 LIB-16 的 `studio-media-card[data-asset-state="missing"]`/`studio-media-reimport-button` 在「asset 行整体缺席」路径未挂载（`restore.missingMediaIds` 对缺席行为空；LibraryCard missing 分支只认该集合）。QA 断言实际稳定文案，专用重导按钮/黄标缺口请 PM 裁决是否补 DEV 小修或走清单勘误。
- **TC-AUD-004 波形口径**：验收「1/11/13 号」经 `packages/constants/src/music.ts` 核实为**曲目 0 基索引**（idx1 `music-industrial-beat`、idx11 `music-global-business`、idx13 `music-smart-factory` 为 triangle，整曲 16 振荡器同波形）；非 QA2-01 早期助手注释的「单曲 16 振荡器位置 [1,11,13]」。`p0-playback-audio-caption.spec.ts` 已按曲目索引逐首断言。
- **override 通道分流细化**：`slow`（真实探测 +2200ms 延迟）与 4174 测试构建的 200ms 压缩探测超时（TSR-12，服务 never/IMP-017）冲突会必判 failed，故 slow 用例在 **4173 生产构建 + addInitScript 白名单 override** 执行（生产超时 10s 容纳延迟，override 读取不依赖 VITE_TEST_HOOKS，已实证 pending→ready 8000）；`infinity/error/never` 脚本驱动与 `window.__hrvsDebug` 计数走 **4174**。此细化建议回写 Q1-03 HOOK-07/HOOK-10 与 TSR-1/TSR-12 执行说明。
- **TC-PLY-006 注入方式**：最终 `PlaybackController` 以 rAF 读 `video.currentTime` 投影，不订阅合成 `timeupdate`；用例改为真实播放越过 3000ms 边界断言暂停+播放头钳制（模型 1ms 钳制归内核 U 通道），符合测试计划「E2E 只留用户可观测证据」。

### PR 拆分（待热修合入 rebase 后推 3 个小 PR，走 PM 预审→甲SA G1）

1. **PR-A 导入与编辑**：`e2e/p0-import-edit.spec.ts`（22）+ 共享基建 `e2e/qa2/{selectors,studio-flows,debug}.ts`。
2. **PR-B 播放/花字/音讯**：`e2e/p0-playback-audio-caption.spec.ts`（16，堆叠 PR-A）。
3. **PR-C 持久化/导出/跨层 undo**：`e2e/p0-persistence-export.spec.ts`（14）+ `e2e/qa2/export-schema.ts` + 本矩阵（堆叠 PR-A）。

### 热修 PR#46（合并为 `07772f3`，甲SA G1 APPROVED）后复验更新

- rebase 到 `07772f3`、重建 dist 后：`TC-UND-018（键盘通道）` 按定稿五步序列（1→Cmd/Ctrl+Z=0→Cmd/Ctrl+Shift+Z=1→再 undo=0→Ctrl+Y(redo)=1）**通过**；`TC-PLY-002` 跨片段 ruler seek（PR#46 共享 `playback.seekGlobal` seam + 选中回声防护）**通过**。
- 三份 spec + `restore-current-project.spec.ts` 在 chromium `--workers=2`：**53 passed / 0 failed / 0 skipped / 0 flaky（37.8s）**；chrome channel `--project=chrome --grep=@p0`：**51/51 passed（53.7s）**。
- msedge channel 本机 macOS 无法非交互安装（sudo），三通道的 Edge 环由 PR CI `e2e-msedge`（windows-latest 预装 Edge）执行，PR 描述回填 run 链接。
- 已知本地现象（非产品缺陷）：单机高并行（默认 workers）全量跑时，`timeline-dnd-interact.spec.ts` 鼠标 harness 与本包键盘 dnd 两例在 CPU 争用下偶发手势未提交；两文件单独运行及 `--workers=2` 仅跑本包均稳定，CI 为 ubuntu 4vCPU/2 workers 且 `retries:1`，以 PR CI 结果为最终准，若 CI 复现再按 trace 加固手势。

### 交付 PR 与 CI（2026-12-26）

- **#47 PR-A（导入编辑 22 例）→ `m0-baseline`**：https://github.com/rexrui/HRVideoCreation/pull/47 —— CI 全 12 检查绿，**e2e-chromium 51s / e2e-chrome 1m01s / e2e-msedge 1m00s 三通道通过**（含本包 22 例与既有全量）。
- **#48 PR-B（播放/花字/音讯 16 例，堆叠 #47 分支）**：https://github.com/rexrui/HRVideoCreation/pull/48 —— 本地 chromium workers=2 与 chrome @p0 实证绿；堆叠 CI 待 #47 合并后 rebase/retarget `m0-baseline` 触发。
- **#49 PR-C（持久化/导出 14 例 + 本矩阵，堆叠 #47 分支）**：https://github.com/rexrui/HRVideoCreation/pull/49 —— 本地 chromium workers=2 14/14、chrome @p0 绿；堆叠 CI 同上。
- 三份 spec 合计 52 test、零 `test.skip/fixme`；P0 主路径（演示 16 幕对应导入→裁剪/分割/排序→撤销→花字→配乐→自动保存→刷新恢复可播→保存→导出→批量入口存在）全部有真实浏览器自动化承接；异常/边界（override 四态、配额、坏数据、未知枚举、LRU、孤儿 GC、跨层 undo）按通道在 4173/4174 落地。
