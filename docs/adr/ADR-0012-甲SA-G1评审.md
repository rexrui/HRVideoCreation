# ADR-0012 甲SA G1 技术评审——浏览器端视频合成导出（M1.5-c）

| 项 | 内容 |
| --- | --- |
| 评审人 | 甲方 SA（G1） |
| 评审日期 | 2026-12-26 |
| 评审对象 | `docs/adr/ADR-0012-视频合成导出.md`（草案，spike 分支 `spike/export-adr-0012` @ `fda6e8e`）、`scripts/spike/export/` PoC、`out/evidence.json` |
| 评审方式 | 只读评审：ADR/证据/PoC 源码通读（`run.mjs` 242 行、`public/lab.mjs` 632 行、`server.mjs` 91 行）；主仓 ADR-0007/0008/0010/0011、SA04、`check-deps.mjs`/`check-bundle.mjs`/`check-licenses.mjs`/`check-large-files.mjs`、CI workflow、core/media/audio 源码逐项比对；`npm view` 只读核实包元数据；本地实测 mp4-muxer gzip 体积与类型面；未重跑 Spike（任务授权证据直采，且日志↔evidence↔产物↔fixture SHA 交叉核验一致，见 §1） |
| **总结论** | **有条件通过**。路线成立、证据可信、边界基本正确；阻断项均为文档事实订正与门禁/契约落地动作，不涉及路线推翻。条件分"阻断合入"与"阻断开工"两级，见 §3 |

---

## 0. 评审独立核验记录（不只采信 ADR 自述）

| 核验项 | 方法 | 结果 |
| --- | --- | --- |
| mp4-muxer 许可证/体积 | `npm view mp4-muxer@5.2.2`；`gzip -9 build/mp4-muxer.mjs`；读 `LICENSE` | MIT（Copyright Vanilagy）属实；**实测 gzip 14,342 B（14.0KB）**，与 ADR 14.4KB 口径一致；deprecated 提示属实（superseded by Mediabunny） |
| **Mediabunny 许可证** | `npm view mediabunny` 及 1.0.0→1.60.0 多个历史版本 | **全部版本均为 `MPL-2.0`，无任何 MIT 版本**；最新 1.66.8，解包 **12,041,298 B / 298 文件**。ADR §3.3/§5.4/§9-R6 所称"同协议的 Mediabunny（MIT）""二者同构切换低成本"**事实错误**（详见 §2-②） |
| StreamTarget 流式写盘可行性 | 读 `mp4-muxer@5.2.2` 类型声明 | 5.2.2 已导出 `ArrayBufferTarget`、`StreamTarget`、`FileSystemWritableFileStreamTarget`；C3 流式方案在锁定版本上即可实现，无需换库 |
| 是否需要 SAB/跨域隔离 | `grep SharedArrayBuffer mp4-muxer.mjs` 计数 0；evidence 三引擎 `crossOriginIsolated:false` 成功 | 路线 C 不依赖 SAB 属实 |
| mp4-muxer 能否写 edit list 裁 AAC priming | 通读 5.2.2 `.d.ts` 全部公开面 | **无 edit list/elst/priming 任何 API**；`addAudioChunk(chunk, meta, timestamp?)` 仅能改音频块时间戳。ADR §3.3"产品需在 mux 时……写 edit list"在选定库上**不可实现**，须改口径（见 §2-⑨） |
| core 契约现状 | 读 `packages/core/src/model/project.ts` | `Caption` 确为单条 `{text, styleId}`，无 x/y/时间区间/多条；`Clip` 确无 volume/muted；`MusicSelection.volume` 存在；`RatioId='9:16'|'16:9'|'1:1'|'source'` 存在。R3 外部契约依赖识别准确 |
| 复用资产存在性 | grep 主仓源码 | `buildPlaybackPlan/trackNotes/beatSeconds/clampVolume/toMasterGain`（audio/synthesis.ts）、`toExportProjectDTO`（core/dto/mappers.ts）、`ObjectUrlRegistry.retain/release/withTempUrl/liveUrlCount` 全部属实 |
| 证据完整性 | `run-final.log` 与 evidence.json 逐数比对；`git ls-files`/SHA-256 | 字节数（158497/153879/154157）、播放 code=4 对照结论与日志一致；`demo-a-8s-aac.mp4` 与主仓已入库 `fixtures/demo-a.mp4` **SHA-256 完全相同**（`a6a297f1…b8a08`），出处清白（合成彩条 fixture，非第三方版权内容） |
| CI/门禁对 spike 目录的可见性 | 读 ci.yml、四个 check 脚本、pnpm workspace、eslint/prettier/tsconfig 配置 | deps-guard、licenses（pnpm workspace 仅 `apps/* packages/*`）、madge、typecheck（project references）、build、frozen-lockfile（独立 package-lock.json 对 pnpm 不可见）、check-large-files（spike 入库总量约 420KB）**天然不扫 scripts/spike**；**唯一会扫到的是 `pnpm lint`（eslint . + prettier --check .）**，须显式例外（见 §2-⑪） |
| 分支拓扑 | `git merge-base` | `m0-baseline`（3969c17）是 spike 分支祖先，`fda6e8e` 为纯新增提交（ADR 218 行 + spike 工程 2373 行，另 docs/adr/README.md +1），PR rebase 干净 |

---

## 1. 逐项评审意见

### ① 路线决策（WebCodecs+mp4-muxer 主 / MediaRecorder 兜底 / ffmpeg.wasm 否决）——**通过**

证据链完整且相互印证，支持"可做"结论：

- 主路线关键数字可信：720×1280@30、90 帧精确（ffprobe r_frame_rate=30/1）、墙钟 432ms≈6.95× 实时（另两变体 15.8×/7.61×）、H.264 High + AAC LC、moov 置前（fastStart in-memory）、Chromium 实播 seek/play 通过、AVFoundation `isPlayable=true`。
- 三路线对比方法公允（同素材、同规格、同画面函数），MediaRecorder≈1.0× 实时且 webm 无容器时长、r_frame_rate 漂到 60/1 的固有缺陷被实证，定为兜底而非主路线判断正确。
- ffmpeg.wasm 否决五项理由（GPL、30.7MB wasm/9.75MB gzip、0.48× 实时慢于实时、deps-guard 明文禁列、canvas/WebAudio 资产无法复用）全部有据。
- 降级链确保不存在"浏览器完全产不出可分享文件"的升级情形，不触发 Owner 升级条件，判断成立。

附带提醒（不阻断）：Spike 仅实证了 **720p/9:16**；1080p 与 16:9/1:1 画幅未经实证（High@4.0 对 1080p30 在规格内：8160 宏块/帧×30≈244800 < L4.0 上限 245760，但"规格允许"不等于"各环境编码器接受"），列为 C1 必证项（§2-④、R9）。

### ② 许可证（mp4-muxer / Mediabunny / GPL spike 保留 / 动态 import）——**有条件通过**

1. **mp4-muxer@5.2.2 = MIT，核实通过**，允许作为运行时依赖走 SA-04 登记。npm deprecated 不等于下架/不可锁版：5.2.2 可永久安装，实际使用面仅 Muxer/Target 数个导出、69KB 源码，最坏情况可自行 fork 维护，供应链风险可接受。**裁决：M1.5-c 锁定 `mp4-muxer@5.2.2`（精确版本，不加 `^`），不在本期迁移 Mediabunny。**
2. **Mediabunny 是 MPL-2.0，不是 MIT（阻断合入订正项 M1）**：ADR 三处"同协议 MIT"为事实错误。按 SA04 输入既定分层口径（"MPL-2.0/LGPL 等弱 copyleft：devDependencies 可用、dependencies 禁用、运行时引用禁用"），Mediabunny 进运行时 chunk 需要 SA-04 正式例外裁决（MPL 文件级弱 copyleft 义务：随静态站点向浏览器投递 MPL 文件属分发，须保留声明、提供源码获取路径；未修改文件时义务可满足，但**绝不能按 MIT 认知放行**），且其解包体积 12MB/298 文件，动态 chunk 实际 tree-shake 后 gzip 必须实测。ADR §9-R6 的"0.5 人日同协议复评"应改为：**仅当 mp4-muxer 出现实际维护/能力缺口（见 §2-⑨ edit list）时，单独立项做 MPL-2.0 合规评审 + chunk 体积实测，通过后方可迁移。**
3. **Spike 中 @ffmpeg/core（GPL-2.0-or-later）保留为证据：可接受，不要求移除。** 依据：独立 package.json，不属 pnpm workspace，CI 不执行该目录 `npm install`，无任何构建产物/部署物包含它——GPL 程序既未分发也未投递，仓库内保留依赖声明与复现代码属于"评审证据留存"，不构成产品分发。移除反而使路线 B 的否决结论不可复现、不可审计。条件（M2）：README 顶部加显著合规横幅——"本目录 @ffmpeg/* 为 GPL-2.0 路线否决证据，**严禁**纳入 pnpm workspace、严禁复制到 apps/packages、严禁任何生产引用；CI 不安装本目录依赖"；并在 `check-deps.mjs` 注释中登记"扫描范围不含 scripts/spike 是经 G1 评审确认的例外（ADR-0012），未来扩大扫描范围须先处理本目录"。
4. **动态 `await import()` 不进初包的保证不能只靠约定**，必须三层落地（C0 出口项）：
   - 代码面：仅导出管线模块内出现 `await import('mp4-muxer')`；ESLint 增加 `no-restricted-syntax` 规则，全仓禁止静态 `import ... from 'mp4-muxer'`（规则对该动态模块自身豁免）；
   - 构建面：Vite `manualChunks` 固定分组名（如 `vendor-export`），保证产物文件名可判定；
   - 门禁面：`check-bundle.mjs` 增加断言——`vendor-export*` chunk 不得出现在入口闭包（现有脚本只沿 manifest `imports` 静态闭包遍历，动态块本就不计入初包，但须从"隐式正确"升级为"显式断言防回归"），并在 `bundle-stats.json`/输出中增列异步 chunk（gzip、dynamicImporters）报告段。异步块不占 800KB 初包预算，建议报告性软上限 30KB（实测 muxer 14KB，留编码胶水余量）。
5. SA-04 登记动作（C0）：按 SA04 表式登记 mp4-muxer@5.2.2（MIT、用途"仅导出动态 chunk"、gzip 14,342B 实测、不联网、随 LICENSE 文件保留版权声明）；`pnpm licenses:check` 对 MIT 自动放行，无需改脚本。

### ③ 包体积/依赖门禁最小变更——**有条件通过**（给定具体修改要求，C0 落地）

需改动三处，全部为小改动：

1. **ADR-0010 §2 白名单表新增一行并同步合计**（≈78KB → ≈92KB gzip）：

   | 包 | 版本下限 | 用途 | 估算 gzip | 许可证 | 运行时联网 |
   | --- | --- | --- | --- | --- | --- |
   | `mp4-muxer` | 5（锁 5.2.2，**仅动态 chunk**） | MP4 封装（M1.5-c 视频导出，ADR-0012） | 14.0KB（实测 14,342B） | MIT | 否 |

   表下加注：deprecated 锁版理由；Mediabunny（MPL-2.0）非等价替代，迁移另走 SA-04。
2. **`scripts/check-deps.mjs`**：`EXTERNAL_WHITELIST` 增加 `'mp4-muxer': 5`。`INTERNAL_EDGES` 中 `@hrvs/web` 的 external 为 `Object.keys(EXTERNAL_WHITELIST)` 自动获得授权，其余包 external 均为显式枚举不会误得授权，**无需改边表**；ffmpeg 禁列 `BANNED_HINTS` 原样保留。
3. **`scripts/check-bundle.mjs`**：如上 ②-4 增加"导出 vendor 块不在入口闭包"断言 + 异步 chunk 报告；**初包 800KB 硬失败/640 预警与各 chunk 上限一律不变**，C3 验收以 `check-bundle` 输出证明初包合计零增长（mp4-muxer 不在闭包即天然为 0，断言防回归）。

### ④ 能力门与降级策略——**有条件通过**

四级分流（WebCodecs AVC+AAC → MediaRecorder mp4 → WebM VP9/VP8 → 显式失败）方向完备，Spike `collectCapabilities` 可直接产品化。C0 必须补齐：

1. **按实际导出参数逐档探测**：Spike 候选配置写死 720×1280/4Mbps；生产探测必须用将要使用的完整配置（720p 与 1080p 两档各自的 width/height/bitrate/framerate/profile）调用 `isConfigSupported`，并以返回的归一化 `support.config` 为准（Spike 已示范合并）。探测结果会话级缓存、每次点击导出时 fresh 复核一次。
2. **AAC 必须同探**（`mp4a.402` 48k/2ch）：AVC 可编码但 AAC 不可编码的环境应整体降到 MediaRecorder 路线，不允许出"无音轨 MP4"。
3. **编码中途失败**（GPU 挂起/编码器资源丢失，R2 的真实形态不仅是探测期 false）：`encoder.error` 后不得静默产出坏文件；UI 给"使用兼容模式重试（耗时约等于片长）/取消"的显式选择，不自动跳实时录制（3 分钟片要用户等 3 分钟，须用户知情）。
4. **版本事实订正（写能力矩阵注释）**：MediaRecorder 出 MP4 依赖 Chromium ~126+（Spike 为 159/161），基线 Chrome/Edge ≥120 的低版本段只能走 WebM——这是预期内降级而非缺陷；WebM 产物无容器时长（Spike 实证 duration=N/A），告知文案须包含"WebM 格式、部分播放器可能不显示总时长/进度，建议使用 Chrome/Edge 导出 MP4"。
5. Windows 精简版/虚拟机/无 GPU 风险（R2）：探测+降级+提示是必须交付路径的方向正确；**额外要求利用现有 CI**——e2e 已有 `msedge / windows-latest / @p0` 矩阵（Windows Server 虚拟机，恰是典型无独显/编码器可能缺失的环境），导出 P0 用例必须进该 project，既自动化覆盖 Edge 又为 R2 提供持续证据，不必等手工真机。
6. 失败分类 `ExportError.kind` 八类齐备，认可；补一类 `'capability-changed'`（探测通过但配置失败）或在 `'unsupported-codec'` 中覆盖均可，实现方自定。

### ⑤ 真机验收口径（OSS WebKit code=4 对照实验 / CI 口径）——**通过**

对照实验设计可信，结论采纳：

- 变量隔离成立：ffmpeg 产出的标准 H.264/AAC 对照样本（主仓 `fixtures/demo-a.mp4`）在同一 Playwright WebKit 18.4 同样报 code=4，而 VP8/VP9 WebM 同环境可播；Chromium 下全部 MP4 可播；AVFoundation `isPlayable=true`。"OSS WebKit 构建不含专利解码器、非产物问题"的因果排除成立。
- 同意 CI 只卡 Chromium + Edge（Edge 走现有 windows-latest msedge project，见 ④-5）；Safari/QuickTime/微信走真机手工矩阵 + ffprobe + AVFoundation 证据组合，清单见 §4。
- 补充要求：C4 归档的真机证据须含 ADR §2 已承诺的"真实 Safari 26.x 打开抽检"——`avfoundation-check.json` 是系统栈证据，不替代人工打开播放，二者都要。

### ⑥ 端口边界（RenderPort 冻结 / app 层承载）——**通过（采纳乙方后一方案），但 ADR 措辞自相矛盾须订正**

- 同意：core 六端口保持冻结，**RenderPort 本期维持恒 `unsupported` 不激活**（ADR-0011 不修订）；M1.5-c 导出能力落在 **`apps/web` 内新 feature 模块（建议 `features/export/`），不新增 pnpm 包、不新增 INTERNAL_EDGES 条目、不进 core**。理由：导出目前只有一个调用方与一个实现，不满足 ADR-0011 §2.1 开端口条件；"本地用户发起导出"与 RenderPort 占位的"P2 服务端渲染任务"是两种能力，激活/扩面 RenderPort 反而是 speculative 膨胀。
- `buildFrameSchedule(doc, ratio, quality)` 纯函数同样留 **app 层可单测模块**，不进 core（需要第二调用方时再提升，YAGNI）。
- **阻断合入订正（M1）**：ADR §5.4 表中"M1.5-c 在 app/新 `@hrvs/export` 包内定义导出作业面"与 §5.3 乙方建议（app 层、不进 core、不新增包）直接冲突。统一改为上述裁决表述；并在 ADR 显式写一句"RenderPort 在 M1.5 仍返回 unsupported，视频导出不经该端口"，避免后人误读为占位已激活。
- 测试替身（fake exporter / fake capability driver）作为 app 内 seam 即可，不需要 core 端口位。

### ⑦ COOP/COEP——**通过**

`crossOriginIsolated=false` 下路线 C 在 Chromium 161、系统 Chrome 159、WebKit 18.4 三环境全部成功，mp4-muxer 源码零 SAB 引用（独立 grep 复核），足以支持"静态部署不加 COOP/COEP 跨域隔离头"。COEP=1 对照实验仅服务于 ffmpeg 多线程否决论证，不引入任何部署变更。防漂移小要求（C3）：导出 E2E 中断言 `self.crossOriginIsolated === false` 且预览/测试服务器未注入 COEP 头，防止未来依赖无意中拉高部署要求。

### ⑧ 内存与流式写盘——**有条件通过**

1. 内存模型正确：源 Blob 不整读入堆（ADR-0008 §4.3 既有语义）、`decodeAudioData` PCM 驻留估算 10min≈230MB/轨可接受（要求多音轨串行解码、渲染完即释放 AudioBuffer 引用）、VideoFrame 逐帧 close + 编码队列背压（Spike 已实现 queue>8 背压）。
2. **输出侧 `StreamTarget`（直接用 5.2.2 已提供的 `FileSystemWritableFileStreamTarget`）+ showSaveFilePicker 是 C3 必达项，不是可选项**：ArrayBufferTarget 仅允许用于短片段兜底路径；>400MB 走 Blob 兜底时必须有显式提示。`showSaveFilePicker` 必须在用户手势（点击"导出"）调用栈内发起。
3. **2GB 导入工程峰值 <1.5GB 的 DoD 数字合理，批准**，但固定测量口径：CDP `--enable-precise-memory-info` 读 `performance.memory.usedJSHeapSize`（ADR-0010 既有方法），记录峰值/均值；场景 = 2GB 素材库 + 12s/1080p 与 ≥10min/720p 两档导出；至少在 QA 固定机器 + windows-latest msedge（低内存 VM 代表）各跑一次归档；标签页不崩、不触发浏览器 aw-snap/RSS kill。若 R1 触发导致引入 demuxer+VideoDecoder 备选，内存模型必须重测（备选改变缓冲结构）。

### ⑨ 音频（OfflineAudioContext / 静音床 / AAC priming / ±80ms）——**有条件通过**

1. OfflineAudioContext 确定性混音、三种片段形态（无音轨不建 source、增益 0 静音、分离音频独立 BufferSource 按偏移 start）在 Spike 中均有对应变体实证（silent/mute 两产物 ffprobe+播放通过），方案成立。
2. 无声音工程编静音 AAC 立体声床：认可（兼容性保险，成本极低）。
3. **±80ms 阈值接受，但 ffprobe 口径必须固定，且 ADR 的技术手段描述须订正（阻断合入 M1）**：
   - mp4-muxer 5.2.2 **不能写 edit list**（已核类型面，无 elst/priming API），ADR §3.3"mux 时裁剪/写 edit list"不可实现，应改为：首块时间戳补偿 encoder priming（`addAudioChunk` 第三参）做音画起点对齐；**容器 `format.duration` 尾部 AAC 量化 padding 承诺不裁齐**（3.072s 中约 44ms priming + ≤21.3ms 帧尾 padding，量级不随片长增长）。
   - 验收口径固定为三条分列：**(a) 时长正确性以视频流为准**——帧数 = 目标秒数×30（±1 帧，即 ±33.3ms），Spike 产物 90/90 帧精确；**(b) 音画同步**以烧录节拍/帧号 fixture 做音频-视频 PTS 偏差断言，阈值 ±80ms；**(c) `format.duration` 仅记录、与视频流时长差 ≤80ms（实测 72ms，余量 8ms 偏紧但理论上界 ≈65ms，可接受）**，并同时记录 AVFoundation 读法（3.028s）。DoD §8.1 第 1 条按此改写，不得用 format.duration 单口径卡时长。
4. C2 补一项：**配乐循环**——`buildPlaybackPlan` 现产出有限音符计划，导出长度超过模式长度时由离线适配层循环铺开到全片，验收含"片长 > 单段模式长度"用例。
5. 响度只做"可主观接受 + 无削波"抽查即可，本期不引入 loudnorm 类要求。

### ⑩ 进度/取消/失败/导出期编辑器策略——**通过（同意 PM 一期"模态只读+可取消"）**

同意一期模态只读，架构上附硬性条件（不这样做则只读简化会留下真实缺陷）：

1. **即使只读，导出输入仍必须是启动时刻的不可变快照**（复用 `toExportProjectDTO` 同款纯数据），导出器不得持有活动 doc 引用；所用 mediaId 经 `ObjectUrlRegistry.retain/release` 租约（API 已存在），导出结束（含取消/失败）在 finally 释放——只读期间 UI 不能删除，但页面关闭/工程切换/存储 GC 路径不能假设"用户点不到就不存在"。
2. 模态期间禁止发起第二次导出（按钮禁用或队列单槽）；提供可见取消且取消语义完整：停 seek 队列 → encoder reset/close → 未消费 VideoFrame/AudioData close → 撤 fetch/decode → 释放输出 Blob/临时 URL → 1s 内进入 cancelled；**取消后 `liveUrlCount` 归零是 E2E 必断言项**（ADR-0008/TC-PER-015 既有计数面）。
3. 后台标签节流（R5）：一期主线程方案下，模态文案含"导出期间请保持本页面前台"；`document.visibilitychange` 隐藏时给非阻断警告，不取消。
4. 状态机阶段划分（probing→preparing→rendering-video i/N→rendering-audio→muxing→finalizing→done）认可；进度以帧 i/N 为主刻度，muxing/finalizing 作为不确定进度段显示。
5. 快照+可继续编辑（ADR §5.3 的更优方案）不在本期做，但代码结构（快照入参、不读活动态）要保证未来放开只读不需要重写管线——此点作为 C3 评审检查项，不另立工时。

### ⑪ Spike 资产处置——**裁决：随 ADR 合入 `m0-baseline`，原目录保留**

**裁决：方案 A（整体合入），不移 docs/、不删除。** 理由：①本仓证据原则是"可复现实证、禁止演示代替证据"（红线 §6/§9.5），只留 evidence.json 而删除 runner/PoC，证据不可再生、数字不可审计，评审结论失去复算基础；②入库内容轻（总计约 420KB，其中 310KB 是与主仓同源的合成 fixture，无版权问题；二进制产物/日志/PNG 已被 .gitignore 正确排除，仅 4 个 JSON 证据入库）；③隔离工程设计干净，不污染 workspace。

合入要求（与 ADR 同一 PR，目标分支 **`m0-baseline`**；拓扑已核：m0-baseline 是当前 spike 分支祖先，纯新增，rebase 无冲突）：

1. **CI 例外（仅两项，已核实其余门禁天然不可见）**：eslint flat config `ignores` 增加 `'scripts/spike/**'`；`.prettierignore` 增加 `scripts/spike/export/**`。两处均加注释"ADR-0012 独立证据工程（自带 npm/package-lock，CI 不安装），不适用产品 lint/格式门禁"。**不允许**为让证据代码过 lint 而改造 PoC（会造成"为评审美化代码"的返工，且复现脚本与证据可能失配）。
2. README 顶部加 GPL 证据依赖合规横幅（见 ②-3）；`package.json` 已 `private:true`，description 已含隔离说明，再加一个 `"spikeEvidenceOnly": true` 自定义字段便于将来脚本识别。
3. fixture 出处补一行：`demo-a-8s-aac.mp4` = 主仓 `fixtures/demo-a.mp4` 副本（SHA-256 `a6a297f1…b8a08`，ffmpeg 合成彩条，非第三方素材）；`clip-3s-silent.mp4` 补生成命令（`ffmpeg -i clip-3s.mp4 -an -c:v copy …` 同义命令，乙方按实际补全）。
4. `out/` 维持现状入库清单：仅 `evidence.json`、`avfoundation-check.json`、`capabilities-chromium.json`、`capabilities-safari.json`；mp4/webm/png/log 继续不入库（README 已有一条命令再生说明）。
5. 不需要 lockfile 一致性例外：该 package-lock.json 对 pnpm workspace 与 `--frozen-lockfile` 完全不可见（已核 workspace glob 与 CI 命令）；不需要改 check-deps/check-licenses/madge/tsconfig/build/check-large-files 任何一个。
6. 合入后 ADR §10 证据索引路径保持有效；后续若主仓重构移动 scripts/ 目录，须同步移动或更新 ADR 链接。

### ⑫ C0–C4 拆分与工时——**有条件通过**

1. 4 个堆叠 PR、先契约门后实现的拆法合理，与本仓 stacked PR 惯例一致。
2. **工时合计算术不符（订正项）**：表中各档相加为 **10.5–14.5 净人日**（1–1.5 + 3–4 + 1.5–2 + 2.5–3.5 + 2.5–3.5），不是 ADR 写的 11.5–15.5，请按实际改。另：R1 若触发 demuxer+VideoDecoder 备选（+3–5 人日）目前未计入，建议 PM 按"10.5–14.5 基准 + R1 专项 3–5 人日风险缓冲"管理预期；C4 的真机矩阵（5 环境×两档）+2GB/10min 内存实测在 2.5–3.5 内偏紧，允许 QA 侧工时另计（ADR 已声明不含 QA 全量回归，保持该口径即可）。
3. **C0 契约门识别不完整，补齐后才算识别完整**（阻断 C1 开工）：
   - 花字：x/y **坐标语义必须钉死**——建议归一化坐标（0..1，相对画布）而非 720px 像素坐标，否则 720p/1080p 两档导出与预览的缩放换算会产生半像素偏移；多条花字的层级（z-order）、时间区间（startMs/endMs 端点包含语义）、字号/颜色/字体回退契约；
   - `Caption` 单条 → 多条是 **Project 文档 schema 变更（v2）**，连带 IDB envelope 版本号、upgradeneeded/迁移与旧工程恢复（ADR-0008 §4.x 已有 v 校验/迁移框架）必须在契约门内列明，不只是渲染侧字段；
   - 片段 `clipVolume`（0..100，默认 100）/`muteOriginal`（布尔）字段；
   - 分离音频素材模型（ClipKind 是否新增 audio 类、mediaId 指向音频 Blob、时间轴偏移/裁剪字段）schema v2；
   - 纯图片片段、`ai-placeholder` 片段在导出帧调度中的语义（占位画面/默认图，必须显式定义，不允许导出器临时猜测）；
   - **缺失素材（TL-11 黄标态）导出语义：建议阻断导出并弹窗列出缺失片段**（禁止用黑帧/上一帧静默替代——对齐 D-4"绝不静默"）；
   - 导出设置契约：`'source'` 比例映射到输出尺寸的规则、16:9/1:1 画布尺寸表、两档码率（720p 4Mbps / 1080p 8Mbps 已在 Spike 用，落入契约）、文件名冻结规则（参照 persistence 现有命名）；
   - 配乐循环语义（见 ⑨-4）。

---

## 2. 结论

**有条件通过。** 主路线技术实证达到 G1 放行标准，准予在下列条件关闭后将 ADR-0012 合入 `m0-baseline` 并启动 M1.5-c；条件全部为文档订正、门禁接线与契约前置，不要求补做路线级 Spike。

### 3. 条件清单

#### A. 阻断合入（ADR/Spike 合入 m0-baseline 前必须关闭；甲SA 只异步复核修订 diff，不做二次全评）

| # | 条件 | 位置 |
| --- | --- | --- |
| M1 | 订正 Mediabunny 许可证事实：全部版本为 **MPL-2.0**（非 MIT）、解包 12MB/298 文件；§3.3/§5.4/§9-R6 统一改为"本期锁定 mp4-muxer@5.2.2（MIT）；Mediabunny 迁移须另走 SA-04 MPL 运行时使用裁决 + chunk 实测"，删除"0.5 人日同协议复评"表述 | ADR §3.3、§5.4 表白名单行、§9 R6、§7 C0 行 |
| M2 | 解决 **yuvj420p（full-range）与 DoD `pix_fmt=yuv420p` 的实证矛盾**：Spike 全部 MP4 产物（含 MediaRecorder 路线）ffprobe 均为 yuvj420p。二选一并写定：①C1 配置 `colorSpace:{primaries:'bt709',transfer:'bt709',matrix:'bt709',range:'limited'}` 后以 ffprobe 实测 yuv420p 为验收（推荐，与 DoD 一致、对低端播放器/微信最稳）；或②修订 DoD 显式接受 yuvj420p，但必须以真机矩阵色彩无发灰/发白验证为前提（§4 清单已含此项） | ADR §3.3 注意点、§8 DoD-1 |
| M3 | 订正"写 edit list 裁 AAC priming"的不可实现表述（mp4-muxer 5.2.2 无 elst API），改为 ⑨-3 的三口径 ffprobe 验收（视频流帧数 ±1 帧 / PTS 偏差 ±80ms / format.duration 记录性 ≤80ms） | ADR §3.3、§5.2、§8 DoD-1 |
| M4 | 统一端口/包归属表述：删除"新 @hrvs/export 包"，钉死"apps/web features/export 新模块、不新增包、core 六端口与 RenderPort 维持冻结 unsupported、ADR-0011 不修订"，并显式声明导出不经 RenderPort | ADR §5.3、§5.4 |
| M5 | 工时合计改为 10.5–14.5 净人日，增列 R1 触发时 +3–5 人日缓冲说明 | ADR §7、§9 R1 |
| M6 | Spike 合入三项配套：eslint/prettier 忽略例外（带注释）、README GPL 证据横幅 + spikeEvidenceOnly 字段、两个 fixture 出处/SHA/生成说明 | spike PR（见 §2-⑪） |

#### B. 阻断 C1 开工（C0 出口必须满足；C0 本身可与 M1–M6 并行）

1. ADR-0010 §2 白名单增行 + `check-deps.mjs` 加 `'mp4-muxer': 5` + 锁版 5.2.2（精确）；SA-04 完成登记。
2. `check-bundle.mjs` 增"vendor-export 不在入口闭包"断言与异步 chunk 报告；ESLint 禁止静态 import mp4-muxer；Vite manualChunks 固定导出 vendor 分组；以 check-bundle 输出证明初包零增长。
3. 契约 v2 按 §2-⑫-3 清单与 PdM 锁定（含坐标归一化、schema v2/IDB 迁移、缺失素材阻断、图片/AI 占位语义、source 比例、文件名规则）。
4. `detectExportCapabilities()` 设计评审：分档实参探测、AAC 同探、中途编码器错误的"兼容模式重试"分支、WebM 告知文案定稿。
5. C1 验收定义中写入 1080p、16:9、1:1 三档 Spike 未覆盖场景的 ffprobe+像素断言。

#### C. 阶段内验收条件（不阻断开工，写进对应 PR DoD）

- C1：烧帧号/节拍 fixture 逐帧断言（R1 关闭证据）；limited-range 色彩配置（M2 方案①）；Seek 8s 超时。
- C2：三种音频片段节点图单测；配乐循环用例；⑨-3 三口径 ffprobe。
- C3：StreamTarget/FileSystemWritableFileStreamTarget 流式写盘为主路径，ArrayBuffer 仅短片段兜底；取消后 liveUrlCount=0；模态只读+快照+租约；crossOriginIsolated=false 防漂移断言；初包零增长。
- C4：windows-latest msedge P0 导出用例；§4 真机矩阵签字归档；2GB 工程内存峰值报告（两档场景、两环境）；失败注入矩阵（探测不支持/编码中途错/seek 超时/取消）。

### 4. 真机验收清单草案（M1.5 验收单必含；每环境至少 720p 与 1080p 各一次）

通用用例片单（每个环境都用这一套，便于横向比对）：①标准 9:16 片（横屏素材 letterbox + 多条花字 + 原音+配乐混音，≥30s）；②含静音片段 + 分离音频的片；③全程无声音片（验静音 AAC 床）；④1080p 片（验清晰度/色彩/码率）。通用检查点：可直接打开无需第三方解码器；显示总时长正确（误差不可感知）；播放到末尾不黑帧/不截断；可拖动进度条 seek；花字位置/颜色正确、**画面无发灰/发白（yuvj420p 对照）**；音画同步无可感偏移；音频响度正常无削波。

| 环境 | 方式 | 附加检查 |
| --- | --- | --- |
| macOS Safari 26.x（真机，非 OSS WebKit） | Finder 双击 + Safari 打开文件，各档一次 | 补 ADR §2 承诺的人工抽检；QuickTime Player 同样打开一次；AirDrop 到 iPhone 能播（可选） |
| macOS QuickTime Player | 直接打开 | 时长/seek/音画 |
| Windows 11 自带"媒体播放器"（Media Player） | Edge 下载后打开 | 系统 MF 解码器链路；缩略图与时长显示 |
| Windows 10/11 "电影和电视"（Films & TV） | 打开 | 旧版系统应用兼容（两版至少覆盖一版，另一版可由 QA 资源决定） |
| iOS 微信（真机 iPhone，近两个大版本 iOS 各一台更好） | 发到文件传输助手：会话内直接播放 + 存到"文件"后用系统播放器打开 | WKWebView 内 seek/全屏；切后台音频；moov 前置（边下边播起播速度） |
| Android 微信（真机主流机型，X5/TBS 内核） | 同上 | 另验"用其他应用打开"（系统 MediaPlayer） |
| Edge 桌面（Windows） | 下载 + `<video>` 播放 + CI msedge project 自动化 | CI 已含，手工补"另存到磁盘"（showSaveFilePicker）与大文件提示路径 |

归档要求：每环境记录设备型号/系统版本/微信版本/浏览器版本、720p 与 1080p 结论（通过/问题截图），随 C4 里程碑报告归档（同 QA2-03 固定机器留痕口径）；任一环境"无法播放/音画不同步/色彩错误"即 M1.5-c 不通过，不允许以"Chromium 已过"降级关闭。另注产品事实（非阻断，转 PdM）：10min/1080p 约 600MB 可能超微信会话文件发送常见上限，分享引导文案需覆盖"保存本地后发送/其他渠道"。

### 5. 风险登记建议（对 ADR §9 的修改/新增）

| 编号 | 建议 |
| --- | --- |
| R1（维持，补口径） | 烧帧号 fixture 逐帧断言为 C1 关闭条件；触发 demuxer 备选时 +3–5 人日且重测内存模型（⑧-3） |
| R2（增强） | 缓解证据除真机矩阵外，增加 windows-latest msedge CI（VM/可能无硬件编码器）持续跑能力门与导出 P0；补"编码中途失败"分支（④-3） |
| R3（增强） | 契约项补全：归一化坐标、多条花字 schema v2 + IDB 迁移、clipVolume/muteOriginal、分离音频、图片/AI 占位片段、缺失素材阻断导出、source 比例映射、配乐循环 |
| R4（增强） | StreamTarget 从"建议"升为 C3 必达；ArrayBuffer 兜底仅限短片段；内存测量口径固定（⑧-3） |
| R6（改写） | mp4-muxer deprecated：锁版 5.2.2 可接受；Mediabunny 为 **MPL-2.0（非 MIT）**+12MB 解包，迁移另走 SA-04 与体积实测；注意 mp4-muxer 无 edit list 能力（见新 R8） |
| R7（维持） | 表述与本评审 §2-⑤ 一致：CI 卡 Chromium + Edge（含 Windows VM），Safari/微信真机矩阵为里程碑硬性签字项 |
| **R8（新增）** | **色彩范围**：WebCodecs 默认 full-range 产出 yuvj420p，与 DoD yuv420p 不一致；低端/微信播放器存在发灰风险。缓解：C1 显式配置 limited BT.709 并 ffprobe 验证，真机矩阵含色彩对照（M2） |
| **R9（新增）** | **1080p/非 9:16 未经 Spike 实证**（Spike 仅 720p/9:16）；C1 必须补齐三档实测，不通过则降级发布档位或调整 codec profile |
| **R10（新增）** | **MediaRecorder MP4 需 Chromium ~126+**，基线 120–125 段用户的兜底产物是 WebM（无容器时长）；能力矩阵与告知文案须覆盖该预期，不作为缺陷 |
| **R11（新增）** | **AAC priming/容器时长**：mp4-muxer 不支持 edit list，format.duration 存在 ≤72ms 尾部 padding 且无法经该库消除；按固定 ffprobe 三口径验收；若真机出现 >80ms 可感不同步，重新评估封装库（触发 R6 迁移流程） |

---

*评审完毕。本报告为唯一评审产出；ADR 正文未改动，所有修改意见以 M1–M6/B/C 条件形式给出，由乙方在 C0 PR 中落实。*
