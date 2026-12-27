# P1 媒体质量基线与 fixture 集（QA1-02）

| 项 | 内容 |
| --- | --- |
| 版本 | v1.0（QA-1 交付，2026-12-25） |
| 作者 | 乙方 QA-1（测试负责人） |
| 评审 | 甲方 Owner（产品/测试侧）；**容器×编码矩阵技术口径由乙方 SA 会签**（§2.6 签字栏），甲SA 知会 |
| 依据 | PRD v1.3（FR-03-3/03-4、NFR-PERF/COMPAT）、甲SA 基线 §3.2（"先矩阵再造数"）、ADR-0006 §2.3/2.4/2.6、ADR-0007 §6、ADR-0008、ADR-0010 §4、SA-03 §5、数据契约 §12、验收单 §1（F-A～F-M） |
| 关联件 | `fixtures/`（27 个入仓样片/文件）、`fixtures/inrepo-manifest.json`、`fixtures/manifest.json`、`fixtures/tools/*`、实测原始证据 `docs/qa/media-baseline/probe-chrome-chromium-20261225.json`、《P1-测试计划.md》§7/§8 |

## 0. 结论摘要

1. **P1 唯一承诺组合 = MP4 容器 + H.264(AVC) 视频 + AAC 音频**。功能集 F-A～F-M 全部按此组合制备；Chrome 159 实测逐文件可探测、可出画，浏览器探测时长与 ffprobe **毫秒级一致**（工艺见 §3.1）。
2. Chrome 159（macOS arm64）实测已覆盖组合全部可解码：**mp4 下 H.264/H.265(hvc1+hev1)/VP9/AV1、mov 下 H.264/H.265、m4v 下 H.264、webm 下 VP8/VP9/AV1、mkv 下 H.264/H.265/VP9/AV1**；**AVI 容器（内含 MPEG-4 ASP 或 H.264 均然）不可解复用，`error.code=4`**——扩展名放行（FR-03-3）≠ 可播放，进探测 failed/「无法预览」路径，已据此提会签意见 Q1。
3. **H.265/HEVC 依赖平台硬解**：本机 macOS/VideoToolbox 可播（hvc1 与 hev1 均可）；Windows 侧取决于系统 HEVC Video Extensions，Edge 列标"待实测"，**不作为 P1 承诺组合**，仅作特征化样片留存。
4. **duration=Infinity 无法用本地静态文件稳定复现**：管道流式 WebM（无 duration 元素）在 Chrome 159 实测得 `duration=0`，截断样本得部分时长或 NaN，无一得 Infinity。F-E 按 ADR-0006 §2.4/契约 §12.3 **以 `infinity` 测试桩为准**，真文件仅作边缘特征留存。
5. **CI 风险（实测发现）**：本机 Playwright 1.66.1 内置 Chromium 134（headed/headless shell 皆然）**不带 H.264/H.265 专有编解码**，全部 error 4，仅 VP8/VP9/AV1 可播。ubuntu CI 的 e2e-chromium 全量通道必须在 QA2-01"三连跑"首验（TSR-9）；兜底已有 SA-03 §9.1 预案（chrome channel 升全量，一行配置）。
6. 入仓总量 **5.16MB**（建议线 ≤10MB、硬线 50MB 以内）；F-H（≥1GB）/F-I（30 分钟）不入库，提供可复现 ffmpeg 本地生成脚本，下载源 URL 仍占位待 Owner/PM。
7. 需 Owner 决策问题：**0**。待乙方 SA 会签 1 件（矩阵技术口径）；待 QA2-01 实测 1 组（Edge/Windows、ubuntu chromium）。

## 1. 术语与判定口径

| 术语 | 口径 |
| --- | --- |
| 可探测 | `<video preload="metadata">` 触发 `loadedmetadata`，`duration/videoWidth/videoHeight` 可读 |
| 可解码（可播放） | 探测后 seek 到中段并 play 500ms，`currentTime` 前进 >50ms（真实出画）；`canPlayType()` 仅作弱信号参考（甲SA 基线 §3.2：扩展名/MIME 不代替可解码性） |
| 不可播放 | `error` 事件且 `MediaError.code`：1 ABORTED / 2 NETWORK / 3 DECODE / 4 SRC_NOT_SUPPORTED |
| 探测时长 | 浏览器 `HTMLVideoElement.duration`（秒）；产品落库为整数毫秒（契约 §0.1） |
| ffprobe 时长 | `ffprobe -show_format` 容器时长，本基线以其为造数验收基准 |
| 承诺组合 | 写进 NFR-COMPAT、双浏览器 P0 必过的容器×编码组合；其余组合只保证"失败被正确标记" |

## 2. 容器×编码×浏览器可解码性矩阵

### 2.1 实测环境

| 项 | 值 |
| --- | --- |
| 实测日期 | 2026-12-25 |
| 机器 | Apple Silicon（Darwin 25.5.0 arm64，macOS 26） |
| Google Chrome | **159.0.8154.113**（stable channel，headless=new；代表性子集另用 headed 复核，结论一致） |
| 内置 Chromium | Playwright 1.66.1 自带 **134.0.6998.35**（headless 与 headed 均测） |
| Microsoft Edge | **本机未安装 → 全列"待实测"**；取证窗口=QA2-01 冒烟三连跑（windows-latest e2e-msedge）与 M1 双浏览器回归 |
| 探针 | `fixtures/tools/probe-decode.mjs`（内置 HTTP 服务逐文件真实加载，非 file://；原始 JSON：`docs/qa/media-baseline/probe-chrome-chromium-20261225.json`） |
| 样片 | 5s / 640×360 / 30fps，`fixtures/matrix/`（造数命令 `fixtures/tools/generate-fixtures.sh`） |

### 2.2 矩阵总表（实测 = 2026-12-25 Chrome 159 / Chromium 134，本机）

图例：✅ 实测可探测且出画；❌ 实测 `error.code=4`；🔵=待实测（注明公开数据倾向）；**粗体组合=P1 承诺**。

| 容器 | 视频编码 | 音轨 | 文件 | Chrome 159 | 内置 Chromium 134 | Edge（Windows） |
| --- | --- | --- | --- | --- | --- | --- |
| **mp4** | **H.264** | **AAC** | `mp4-h264.mp4` | ✅ | ❌（无专有编解码） | 🔵 公开数据与同核事实支持"可播"，QA2-01 实测填值 |
| mp4 | H.265/HEVC（hvc1） | 无 | `mp4-h265-hvc1.mp4` | ✅（VideoToolbox） | ❌ | 🔵 取决于系统 HEVC Video Extensions，**不承诺** |
| mp4 | H.265/HEVC（hev1 标签） | 无 | `mp4-h265-hev1.mp4` | ✅ | ❌（NO_SUPPORTED_STREAMS） | 🔵 同上，不承诺 |
| mp4 | AV1 | 无 | `mp4-av1.mp4` | ✅ | ✅ | 🔵 软件解码，预期 ✅ |
| mp4 | VP9 | 无 | `mp4-vp9.mp4` | ✅ | ✅ | 🔵 预期 ✅ |
| mov | H.264 | 无 | `mov-h264.mov` | ✅ | ❌ | 🔵 预期 ✅（同 MP4 解复用） |
| mov | H.265（hvc1） | 无 | `mov-h265.mov` | ✅ | ❌ | 🔵 平台依赖，不承诺 |
| m4v | H.264 | 无 | `m4v-h264.m4v` | ✅ | ❌ | 🔵 预期 ✅ |
| webm | VP9 | 无 | `webm-vp9.webm` | ✅ | ✅ | 🔵 公开数据全支持，预期 ✅ |
| webm | VP8 | 无 | `webm-vp8.webm` | ✅ | ✅ | 🔵 预期 ✅ |
| webm | AV1 | 无 | `webm-av1.webm` | ✅ | ✅ | 🔵 预期 ✅ |
| mkv | H.264 | 无 | `mkv-h264.mkv` | ✅ | ❌ | 🔵 同核预期 ✅，QA2-01 填值 |
| mkv | H.265 | 无 | `mkv-h265.mkv` | ✅ | ❌ | 🔵 平台依赖，不承诺 |
| mkv | VP9 | 无 | `mkv-vp9.mkv` | ✅ | ✅ | 🔵 预期 ✅ |
| mkv | AV1 | 无 | `mkv-av1.mkv` | ✅ | ✅ | 🔵 预期 ✅ |
| avi | MPEG-4 ASP | 无 | `avi-mpeg4.avi` | ❌ err4（DEMUXER_ERROR_COULD_NOT_OPEN） | ❌ err4 | 🔵 公开数据：Chromium 不支持 AVI 解复用，预期 ❌ |
| avi | H.264 | 无 | `avi-h264.avi` | ❌ err4 | ❌ err4 | 🔵 预期 ❌（容器问题，与编码无关） |

补充实测：损坏文件 `broken.mp4`（ftyp 头 + 200KB 随机字节、无 moov）在 Chrome 与 Chromium 均 `error.code=4`（ffprobe 同报 `moov atom not found`），F-F 失败路径双轨成立。

### 2.3 `canPlayType()` 弱信号对照（证明不能据此判定）

Chrome 159（实测值）：

| 查询串 | 返回 | 真实加载结果 |
| --- | --- | --- |
| `video/mp4; codecs="avc1.42E01E, mp4a.40.2"` 等 H.264 串 | `probably` | ✅ |
| `hvc1.1.6.L93.B0` / `hev1.1.6.L93.B0` | `probably` | ✅（平台硬解在场） |
| `video/x-matroska` | `maybe` | ✅（实测可播，弱信号偏保守） |
| `video/x-m4v` | `maybe` | ✅ |
| `video/quicktime; codecs=...` | **空串** | **mov-h264 实测 ✅**（空串但可播） |
| `video/avi` / `video/x-msvideo` | 空串 | ❌（一致） |

内置 Chromium 134：仅 AV1/VP9/VP8 串返回 `probably`，H.264/H.265 串为空串且真实加载失败。结论与甲SA 基线 §3.2 一致：**探测状态机以真实 `loadedmetadata/error` 为唯一判据**。

### 2.4 公开兼容数据（背景信息，不作 P1 判定依据）

查阅日期 2026-12-25；以下为公开资料口径，实测与背景不一致处以本机/CI 实测为准：

- MDN《Media container formats (file types)》《Web video codec guide》《Codecs in common media types》：MP4（H.264/AAC）与 WebM（VP8/VP9/AV1）为桌面 Chromium 普遍支持组合；AVI 不在 HTMLMediaElement 支持容器列表。
- caniuse（`mpeg4`、`webm`、`av1`、`hevc`）：MPEG-4/H.264 与 WebM 在 Chrome/Edge 全版本支持；AV1 桌面 Chrome/Edge 自 Chromium 70 起软件解码；HEVC 依赖操作系统/硬件能力。
- Chrome Platform Status「HEVC Hardware Decode Support」与 Chrome 107 发布说明（2022-10）：Chrome 107+ 在 macOS 11+、Windows 10 1709+（需 HEVC 硬件或 HEVC Video Extensions）支持 HEVC；与本机 Chrome 159 实测一致。
- Edge 自 2020 年起为 Chromium 内核，媒体管线与 Chrome 同源；Windows 11 多数 SKU 预装 HEVC（设备厂商版）扩展，但**不保证全部环境**，故 HEVC 不进 P1 承诺。

### 2.5 P1 fixture 必备组合与"明确不支持"清单

- **必备（承诺）组合**：MP4 + H.264(yuv420p) + AAC，+faststart，CFR，1280×720/720×1280；覆盖有/无音轨两种。
- **明确不作为承诺、导入侧仅保证"失败可见"**：AVI（Chrome/Chromium 实测不可解复用）、HEVC（平台依赖）、MKV/MOV/M4V 在 FR-03-3 扩展名放行清单内但 Chrome 实测可播——放行后仍以探测状态机结果为准；Edge 通道任一组合失败即按 failed 路径验收（不得静默 5s）。
- **明确排除**：任何需远程 URL/网络下载才能播放的素材、DRM 内容、HLS/DASH 流（P1 无网络流量，红线 §9.2）。

### 2.6 会签栏

| 角色 | 结论 | 签字/日期 |
| --- | --- | --- |
| 乙方 QA-1 | 矩阵基于实测+公开数据，建议按 §2.5 收口承诺组合 | QA-1，2026-12-25 |
| 乙方 SA（技术口径会签） | 待签：①承诺组合仅 MP4/H.264/AAC；②HEVC/AVI 处置；③fmp4/Infinity 走桩 | _________ |
| 甲方 SA | 知会（CI 通道风险 TSR-9） | _________ |
| 甲方 Owner | 产品/测试侧验收 | _________ |

> Edge（windows-latest）与 ubuntu chromium 两列为实测留空位：QA2-01 三连跑（M0）与 QA2-03/QA1-04（M1）按同一探针与样片填值并回写本文档；若 Edge 出现与公开数据相反的结果，24h 内升级乙方 SA 与 PM，不允许在缺陷里口头带过。

## 3. 入仓 fixture 设计（`fixtures/`，5.16MB）

### 3.1 时长精确化工艺（浏览器时长=ffprobe 时长的保证）

验收单多个用例要求浏览器探测后整数毫秒精确相等（如 TC-IMP-007 的 8000ms、TC-BAT-005 的 9980/10000ms）。浏览器对普通 CFR 素材可能给出 ε（如 8.000667s），造数工艺统一为：

1. **帧率 100fps**：帧时长恰 10ms，全部目标时长为 10ms 整数倍（9980ms=998 帧）；
2. `-video_track_timescale 1000` + 显式 `-frames:v`：轨道时长=帧数×10ms，容器层无 ε；
3. 音轨仅 F-A 保留：8000ms 在 48kHz 下恰为 375 个 AAC 帧（1024 样本/帧），无 priming/remainder 尾巴；
4. `-movflags +faststart`（moov 在前，贴近手机导出文件）；
5. 造数后双验收：ffprobe 容器时长 + Chrome 真实加载探测时长，均写入 `inrepo-manifest.json`。

实测结果（Chrome 159）：8.000 / 12.300 / 5.000 / 12.000 / 3.000 / 10.000 / 9.980 秒，与 ffprobe **逐项相等**。

> 对用户真实素材的 ε 稳健性属于产品规则缺口（浏览器值如何取整为整数毫秒未在 PRD/契约定义），已提会签意见 **Q2**（见《QA1-01-验收单会签意见.md》）；不影响本批造数。

### 3.2 功能集清单（对齐验收单 §1）

| 数据 ID | 文件 | ffprobe 规格 | 主要用途 TC |
| --- | --- | --- | --- |
| F-A | `demo-a.mp4` | mp4/H.264 1280×720 100fps，**8.000s**，AAC 48kHz 有音轨，243,684B | IMP-001/002/003/007/009/012、PLY-001、PER-001/002/017、UND-001/011/013 等（主流程/演示主片） |
| F-B | `demo-b.mp4` | mp4/H.264 **720×1280** 竖屏，**12.300s**，无音轨 | IMP-001/002、PLY-003（原画 9:16）、UND-011、BAT-002 |
| F-C | `demo-c.mp4` | mp4/H.264，**5.000s**，无音轨 | IMP-001、PLY-001（裁为 0–3000）、短片段/重复引用 |
| F-D | `notes.txt` | UTF-8 文本，107B | IMP-001/008 跳过计数与 Toast |
| F-F | `broken.mp4` | 扩展名 mp4、无 moov，ffprobe 失败 / Chrome err4，200,032B | IMP-006/016「无法预览」（另有 `error` 桩双轨） |
| F-J | `rb-ok.mp4` | **10.000s** 精确 | BAT-005 边界通过 |
| F-K | `rb-short.mp4` | **9.980s** 精确 | BAT-005 边界失败（+10ms 余量） |
| F-L | `clip-12s.mp4` | **12.000s** 精确 | IMP-013（pending 中裁到 4000 不钳制） |
| F-M | `clip-3s.mp4` | **3.000s** 精确 | IMP-014（钳制 3000）/IMP-015（整段回退 [0,3000]） |

- 每个文件的 SHA-256、字节数、ffprobe 结构化输出、Chrome/Chromium 探测值与用途 TC 全量清单：**`fixtures/inrepo-manifest.json`**（25 条，含矩阵样片）。
- 对账命令：`node fixtures/tools/verify-manifest.mjs`（SHA/字节/ffprobe 时长漂移即非 0）。
- 重新造数：`bash fixtures/tools/generate-fixtures.sh`（ffmpeg 8.1.2；合成源 testsrc/sine，零版权），造后必须重跑 `probe-decode.mjs` 与 `verify-manifest.mjs` 并回写 manifest/证据 JSON。

### 3.3 矩阵样片（18 个，`fixtures/matrix/`）

§2.2 表中每行一个样片（HEVC 含 hvc1/hev1 两种标签各一）；另含 `webm-stream-nodur.webm`（管道流式 WebM，实测 Chrome duration=0、可出画）作为 **NaN/0 时长边缘特征**样本，对应 ADR-0006 §2.4 故障矩阵"NaN/0 时长"（该路径产品单测以 fake 返回为主，本样片用于人工/特征化复核）。

### 3.4 故障类素材：测试桩优先，真文件只做佐证

| 场景 | 验收单 ID | 首选实现（桩） | 真文件佐证 |
| --- | --- | --- | --- |
| duration=Infinity | F-E / TC-IMP-005/016 | bootstrap override `infinity`（契约 §12.3 白名单） | 无稳定真文件（§0-4）；`webm-stream-nodur.webm` 仅证 0/NaN 边缘 |
| 慢 metadata（>2s） | F-G / TC-IMP-004/007/013/014/015、BAT-004 | override `slow`（语义待固化，**TSR-1**：建议=真实探测+固定约 2200ms 延迟，时长取自所选真实文件，使 F-L=12000/F-M=3000 可与桩共存） | 不建议本地代理（契约未设此机制，见会签意见 Q3） |
| loadedmetadata 永不触发/10s 超时 | F-G / TC-IMP-017、EXT-002 | override `never` + **测试构建**把 `PROBE_TIMEOUT_MS` 压到 200ms（契约 §12.3 授权）；生产值 10000ms 由常量单测断言，E2E 不等 10s | 无 |
| 解码失败/不支持编码 | F-F / TC-IMP-006/016 | override `error`（`MEDIA_DECODE_ERROR`） | `broken.mp4` 真实失败双轨 |
| 配额/IO 失败 | TC-PER-007/008 | 测试侧 addInitScript 包装 IDB `put` reject（QA2-02 封装）；内核/存储层以 fake IdbFactory 单测为主 | 无 |
| Blob 落盘挂起后刷新 | TC-PER-017 | 同上，patch assets store put 为永不 settle，reload 后走缺失占位 | 无 |
| WebAudio 拒绝/缺失 | TC-AUD-005 | 组件层 AudioContextFactory 抛错；E2E 经 addInitScript 删/替 window.AudioContext | 无 |
| Fullscreen 拒绝 | TC-PLY-004 | 组件测试 stub `requestFullscreen` reject | 无 |

## 4. 外置大 fixture（F-H/F-I，不入库）

### 4.1 规格与本地生成（优先于下载源）

| 数据 ID | manifest id | 规格 | 生成（可复现） | 用途 |
| --- | --- | --- | --- | --- |
| F-H | `large-h264-1080p-1gb` | mp4/H.264 1920×1080 ~90s，高码率，**≥1GB**（脚本生成后自检字节数，不足即非 0），AAC，+faststart，testsrc2+noise 合成 | `bash fixtures/tools/generate-large.sh large-h264-1080p-1gb` | TC-NFR-001 导入 ≤300ms；nightly/manual |
| F-I | `long-h264-720p-30min` | mp4/H.264 1280×720 **精确 1800s**，2.5Mbps（约 560MB），AAC | `bash fixtures/tools/generate-large.sh long-h264-720p-30min` | TC-NFR-002/004（30 分钟工程、200 轮长会话） |

- 产物路径与 `scripts/fetch-fixtures.mjs` 缓存布局一致：`.fixtures-cache/<id>`（已 gitignore）；同产物旁落 `<id>.report.txt`（ffprobe 规格 + SHA-256 + 字节数 + ffmpeg 版本）。
- 同机同版 ffmpeg 期望字节级一致；跨机/跨版本以 ffprobe 规格为准入、重新登记 SHA。性能测试**不以哈希为准入**（哈希只证明固定测试机文件未被替换）。
- 下载源：`fixtures/manifest.json` 两条仍为 `*.placeholder.invalid` 占位（`pnpm fetch-fixtures` skip 退出 0，已验证）；URL/外部 license 待 Owner/PM 提供后填入。
- **TSR-7**：建议 `fetch-fixtures.mjs` 增加 `--generate`（消费 manifest 的 `generate` 字段）与生成后 sha 登记子命令；该脚本不在 QA-1 写边界，归 DEV-5。

### 4.2 30 分钟工程与 20 素材/10 片段的构造方式（TC-NFR-002）

1. 先取 F-I（30 分钟单资产）：导入 1 次，添加 10 个引用片段（同 mediaId 去重），分别裁剪到覆盖 0–1800s 的 10 个 3 分钟区间，工程总时长=1,800,000ms；
2. 再导入 19 个互不相同的小素材（可用造数脚本以不同 seed/时长批量生成 5–10s 文件，单文件 <100KB），素材池达 20；
3. 该场景依赖 F-I，仅在 e2e-large（schedule/workflow_dispatch，非门禁）或 QA2-03 固定测试机运行；PR 门禁的性能断言用结构性指标（ADR-0010 §4.3）。

## 5. 性能期望指标基线表（NFR-PERF 测量口径，QA2-03 执行）

| 指标 / TC | 目标 | 测量方法 | 采样与判定口径 |
| --- | --- | --- | --- |
| 导入卡片出现 TC-NFR-001 / NFR-PERF-1 | ≤300ms（不等探测/落盘，≤2GB） | Playwright：setInputFiles 完成 mark → 占位片段挂载 mark；配合 Tracing 取主线程长任务；F-H 走 e2e-large | 固定测试机连续 10 次：**p95 ≤300ms 且单次不 >400ms**；期间无 >50ms 连续长任务；IDB Blob 写不阻塞 |
| 交互帧率 TC-NFR-002 / NFR-PERF-2 | 平均/中位 ≥55fps；p95 帧间隔 ≤18.2ms；>33.3ms 帧占比 <1% | §4.2 工程；脚本化缩放/拖拽排序/ruler seek 各 10 次；`__hrvsDebug.longFrameStats`/rAF 采样（ADR-0010 §4.1） | 固定测试机三轮取中位数轮；刻度节点 ≤3000；20 卡片滚动须启用懒加载。**PR 门禁只卡结构性指标**（DOM 节点数/长任务数），帧率不进 PR |
| seek 响应 TC-NFR-003 / NFR-PERF-3 | 每次 ≤300ms | ruler 点击 → 视频 `seeked` + rVFC 出画；元数据就绪的本地工程；20 次 | p95 ≤300ms，无单次 >400ms；跨片段同口径 |
| 长会话内存 TC-NFR-004 / NFR-PERF-4 | 无持续增长；URL/监听/video/Blob 归零 | F-I 连续导入/删除/分割/缩放 ≥200 次/30 分钟；每 20 轮 CDP（`--enable-precise-memory-info`）读 usedJSHeapSize；检查点读 `liveUrlCount()`/`idbAssetCount()`、DOM `<video>` 存活数、监听器（TSR-8 取证方案） | 首轮与末轮 GC 后偏差 **≤25%**；归零路径上 liveUrlCount=0、删除资产 idbAssetCount=0、同时存活 `<video>`=1；trace 归档 |
| TTI / 初包 TC-NFR-005 / NFR-PERF-5 | TTI ≤2.5s；JS gzip 初包 ≤800KB | 生产构建、冷缓存、localhost：Lighthouse 或 Playwright Tracing；`check-bundle.mjs` 读 manifest 实 gzip | 固定中端机 3 轮取中位数；bundle 门禁 310 目标/640 预警/800 硬失败（SA-03 §7）；TTI 非 PR 门禁 |
| undo/redo TC-UND-018 / NFR-PERF-6 | 命令应用与入口反馈 ≤50ms | Vitest 内核基准：100 片段文档 1000 次取 p95（无 DOM，PR 门禁）；UI 单步用 Tracing 复核 | 内核 p95 ≤50ms（PR 红）；固定机 UI 反馈 ≤50ms（里程碑判定） |
| ObjectURL/Blob 归零 | 删除/替换/关闭/导出后计数归零 | `liveUrlCount()`、`idbAssetCount()`、`refCounts()`（debug 九方法） | 每个归零检查点断言=0（PER-011/015/016/017、UND-013、NFR-004） |
| 探测并发 TC-EXT-002 | 活跃探测 ≤4；单探测 10s 超时 | 20 文件 normal fake 记峰值（单测 PR 门禁）；E2E 经 TSR-2 计数钩子；never+200ms 测试构建验超时 | 峰值 ≤4；超时转 failed 且资源释放 |
| 100 片段留痕 TC-EXT-004 | 设计 60fps；p95 ≥55fps；首绘 ≤300ms；虚拟化不降级 | 测试构建 `?scenario=timeline-100`（100 片段共享 1 个小资产、不同裁剪、总长 30 分钟，工厂在测试构建 dead-code 之外不存在）；longFrameStats | **非 P0 但强制留痕**：M1、M1.1 各一次报告（无报告不得过里程碑，ADR-0010 §4.3）；PR 上首绘用 500ms 宽松阈值，固定机复核 300ms |

### 5.1 采样机器规格记录要求（每次性能留痕必带）

型号/CPU/内存/GPU/OS 版本/电源模式（接电、关闭低电量）/Chrome 与 Edge 精确版本/测试日期/冷热缓存/runner 或本机；固定 QA 测试机由 QA2-03 在 QA2-01 阶段登记入测试计划附录，M1 与 M1.1 须同一台（或同型号）机器出数。

## 6. 复现实验手册（任何人可核）

```sh
# 0) ffmpeg 8.x、Node 22、pnpm i（含 Playwright 1.66.1）
bash fixtures/tools/generate-fixtures.sh                 # 造入仓样片（约 10s）
node fixtures/tools/probe-decode.mjs --root fixtures \
  --out docs/qa/media-baseline/probe-$(date +%Y%m%d).json \
  --machine "型号/OS/浏览器版本"                           # Chrome stable + 内置 chromium 实测
node fixtures/tools/build-inrepo-manifest.mjs \
  --evidence docs/qa/media-baseline/<probe>.json         # 重建 inrepo-manifest（SPEC 在脚本内）
node fixtures/tools/verify-manifest.mjs                  # ffprobe/SHA/字节对账
ffprobe -v error -show_format -show_streams fixtures/demo-a.mp4
shasum -a 256 fixtures/demo-a.mp4
# 大文件（数分钟～十几分钟，不入库）
bash fixtures/tools/generate-large.sh all
```

## 7. 待办与风险

| # | 事项 | 归属 | 时点 |
| --- | --- | --- | --- |
| 1 | 乙方 SA 会签矩阵技术口径（§2.6） | 乙方 SA | M0 出口评审前 |
| 2 | Edge（windows-latest）/ubuntu chromium 实测回填 §2.2；TSR-9 风险确认 | QA2-01 | M0 冒烟三连跑 |
| 3 | TSR-1 slow 桩语义/延迟、TSR-2 探测计数、TSR-7 fetch --generate | SA/DEV-4/DEV-5 | M0 出口前挂账，M1 提测前清 |
| 4 | F-H/F-I 外部下载源与分发 license（当前本地生成已可满足全部测试，URL 非阻塞） | Owner/PM 提供、QA1 登记 | e2e-large 启用前 |
| 5 | HEVC 在承诺外：任何用例不得把 HEVC 可播当通过条件；Edge 失败按 failed 路径验收 | QA-1/QA-2 | 全程 |

## 8. 修订记录

- 2026-12-25 v1.0（QA-1）：首版；27 个入仓 fixture 与工具脚本、Chrome 159/Chromium 134 实测矩阵、性能基线口径、大文件生成方案。
