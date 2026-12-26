# TSR-9 编解码风险首验矩阵（QA2-01）

| 项 | 内容 |
| --- | --- |
| 任务 | QA2-01 任务 A（M0 出口准入项） |
| 日期 | 2026-12-25 |
| 探针 | `fixtures/tools/probe-decode.mjs`（QA1-02，HTTP 同源真实解码：loadedmetadata→seek 中段→play 500ms 看 currentTime 真前进）+ Playwright 版 `e2e/qa2/media-probe.ts` |
| 判据 | 不信 canPlayType（红线 §3.2）；`decode=frame-advances` 为可播，error.code=4（SRC_NOT_SUPPORTED）为不可播 |
| 证据 | `docs/qa/qa2-01/evidence/probe-*.json`、`evidence/ci-tsr9-run-51728996911-matrix.json`、`logs/ci-tsr9-run-51728996911.log`、本地三连跑日志 |
| CI run（正式签收） | **https://github.com/rexrui/HRVideoCreation/actions/runs/51728996911**（head `dd88fad`，pull_request，tsr9-chromium / tsr9-chrome / tsr9-msedge **三 job success**） |

## 0. 结论（三选一）

**结论 ①（正式，已由真实 Actions 三通道签收）：现状三 project（ubuntu chromium 全量 / ubuntu chrome @p0 / windows msedge @p0）对 H.264 不需要配置变更即可全绿，ci.yml 不变、chrome 不升全量。**

- **CI 实证（run [51728996911](https://github.com/rexrui/HRVideoCreation/actions/runs/51728996911)，2026-12-25，head `dd88fad`）**：临时 workflow `qa2-tsr9-codec-verify` 在真实 runner 上三 job 全部 success；6 个探测样片结果三通道一致：F-A(demo-a.mp4, h264 8s 1280×720)、MX-MP4-H264(h264 5s)、MX-WEBM-VP9、MX-MP4-AV1 均 `frame-advances`；MX-MP4-H265-HVC1 与 F-F(broken.mp4) 均 err4（预期：Linux 无 HEVC / 损坏样本健全性）。即 **ubuntu-latest 内置 chromium（CFT 161）可播 H.264；ubuntu-latest chrome stable（现装 159）可播 H.264；windows-latest msedge 可播 H.264**。
- QA-1 在 macOS 实测的「Playwright 内置 Chromium 无 H.264（err4）」现象，根因是其探针经 `createRequire(process.cwd()+'/package.json')` 解析到了 **`$HOME/node_modules` 下的全局 playwright 1.51.0（内置 Chromium 134 / rev1161）**，并非仓库锁定的 Playwright 1.66.1。QA2-01 用 1.51.0 精确复现了 err4，用仓库锁定的 1.66.1（内置 **Chrome for Testing 161.0.8219.4 / rev1260**）在 macOS、Ubuntu noble 容器（arm64 与 amd64）及真实 Actions 上 H.264 全部 `frame-advances`。
- CFT 161 在 **Linux 上同样内置 H.264/AAC 专有编解码**（容器 + CI 实测），Ubuntu 的 H.264 覆盖不依赖 chrome 升全量。
- H.265 登记：Linux（CFT/chrome）、macOS CFT 161、windows-latest msedge（CI）四者均为 err4；仅 macOS 系统 Google Chrome 159 走硬件可播。H.265 非产品承诺格式，矩阵样片用于"不支持格式"的优雅失败路径（TC-NFR-009），期望按 OS/通道分别记录。
- 结论 ② 预案（§6 diff）**不启用**，保留作后续记录；**H.264 覆盖一条不砍（Owner 原则）**。

## 1. 实测矩阵

> 列：metadata/尺寸/duration/seek 后帧前进/error.code。✅=frame-advances，❌=err4 无 metadata。
> 全部 headless（CI 同口径；SA-03 §2.9 无 headed job）。

| 样片（dataId, 编码, 容器） | macOS 内置 chromium 1.51/134（QA-1 凌晨） | macOS CFT 161（PW 1.66.1） | macOS chrome stable 159 | **Ubuntu noble 内置 CFT 161（容器）** | **Ubuntu noble chrome 159（容器）** | **ubuntu-latest CI chromium**（run 51728996911） | **ubuntu-latest CI chrome** | **windows CI msedge** |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| F-A demo-a.mp4（h264/mp4 8s 720p） | ❌ err4 | ✅ 8s 1280×720 | ✅ | ✅ 8s 1280×720 | ✅ 8s 1280×720 | **✅ 8s 1280×720** | **✅ 8s 1280×720** | **✅ 8s 1280×720** |
| MX-MP4-H264（h264/mp4 5s） | ❌ err4 | ✅ 5s 640×360 | ✅ | ✅ | ✅ | **✅ 5s 640×360** | **✅ 5s 640×360** | **✅ 5s 640×360** |
| F-L clip-12s（h264 12s） | ❌ err4 | ✅ 12s | ✅ | ✅ | ✅ | 未在 CI 探测（容器 ✅） | 同左 | 同左 |
| F-M clip-3s（h264 3s） | ❌ err4 | ✅ | ✅ | ✅ | ✅ | 未在 CI 探测（容器 ✅） | 同左 | 同左 |
| F-B demo-b（h264 竖屏 12.3s） | ❌ err4 | ✅ 720×1280 | ✅ | ✅ | ✅ | 未在 CI 探测（容器 ✅） | 同左 | 同左 |
| F-J/F-K rb-ok/short（h264 10s） | ❌ err4 | ✅ | ✅ | ✅ | ✅ | 未在 CI 探测（容器 ✅） | 同左 | 同左 |
| MX-MKV/MOV/M4V-H264（h264 各容器） | ❌ err4 | ✅ | ✅ | ✅ | ✅（m4v/mkv/mov 均 ✅） | 未在 CI 探测（容器 ✅） | 同左 | 同左 |
| MX-WEBM-VP9 / MX-MKV-VP9 / MX-MP4-VP9（vp9） | ✅ | ✅ | ✅ | ✅ | ✅ | **✅ MX-WEBM-VP9** | **✅** | **✅** |
| MX-MP4/WEBM/MKV-AV1（av1） | ✅ | ✅ | ✅ | ✅ | ✅ | **✅ MX-MP4-AV1** | **✅** | **✅** |
| MX-WEBM-VP8（vp8） | ✅ | ✅ | ✅ | ✅ | ✅ | 未在 CI 探测（容器 ✅） | 同左 | 同左 |
| MX-MP4/MKV/MOV-H265（hevc ×4） | ❌ err4 | ❌ err4 | ✅（macOS 系统 Chrome 走硬件） | ❌ err4 | ❌ err4 | **❌ err4（MX-MP4-H265-HVC1）** | **❌ err4** | **❌ err4** |
| F-F broken.mp4 | ❌ err4 | ❌ err4 | ❌ err4 | ❌ err4 | ❌ err4 | **❌ err4（探针健全性）** | **❌ err4** | **❌ err4** |
| MX-AVI-H264 / AVI-MPEG4（avi） | ❌ err4 | ❌ err4（容器不支持 AVI 解复用） | ❌ | ❌ | ❌ | 未在 CI 探测（容器 ❌，与 TC-IMP-008 设计一致） | 同左 | 同左 |
| F-D notes.txt（非视频） | 导入侧过滤，不进 `<video>`；TC-IMP-001/008 断言跳过计数 | — | — | — | — | — | — | — |

Ubuntu 容器全量 26 个视频样片计数：内置 CFT 161 与 chrome 159 **完全一致 = 19 ✅ / 7 ❌**（broken + 2×AVI + 4×H.265）；两通道失败清单逐项相同。H.264 主集（mp4/mov/m4v/mkv）全部 ✅。

> 注：容器为 Docker Desktop（macOS arm64）上的 `mcr.microsoft.com/playwright:v1.66.1-noble`，与 GitHub ubuntu-latest（ubuntu 24.04 noble x64）同为 noble + Playwright 1.66.1 浏览器 rev1260。arm64 为原生执行；**amd64 已补测**（`--platform linux/amd64` QEMU，UA `X11; Linux x86_64 … HeadlessChrome/161.0.8219.4`，证据 `evidence/probe-ubuntu-noble-amd64-chromium-20261225.json`）：26 视频样片 19 ✅ / 7 ❌，失败清单与 arm64 逐项一致，H.264 主集全 ✅。H.264 在 CFT 内走软件 ffmpeg，编解码可行性不随 CPU 架构变化；H.265 走硬件，架构/平台相关。最终签收仍以真实 Actions（§5）为准。

## 2. 关键复现：134 为何 err4、161 为何能播

1. `fixtures/tools/probe-decode.mjs` 以 `createRequire(join(process.cwd(),'package.json'))` 找 `playwright`。在仓库外 cwd（如 QA-1 凌晨从 `$HOME` 起命令）解析到 `/Users/RexHua/node_modules/playwright@1.51.0` → rev1161 = Chromium 134（UA 实证 `HeadlessChrome/134.0.6998.35`），H.264 全样片 err4。
2. 仓库锁定 `playwright@1.66.1`（pnpm）→ `chromium.executablePath() = …/chromium-1260/…/Google Chrome for Testing 161.0.8219.4`，H.264 全部 `frame-advances`。
3. 两组 JSON 均归档：
   - `evidence/probe-macos-chrome-chromium-20261225.json`（误用 1.51/134，复现 QA-1 现象）
   - `evidence/probe-macos-repo-pw1.66.1-20261225.json`（仓库锁定 1.66.1/161）
   - `evidence/probe-ubuntu-noble-arm64-chromium-20261225.json`、`…-arm64-chrome-….json`、`evidence/probe-ubuntu-noble-amd64-chromium-20261225.json`
4. 处置含义：CI 里 `pnpm exec playwright` 始终解析仓库锁定版本，**134 err4 不会出现在 Actions**；本机脚本复跑须从仓库根执行（建议 QA1 后续给 probe-decode.mjs 的 playwright 解析加锁定/报错，属 QA-1 工具链，本任务未改 fixtures/）。

## 3. 受影响用例数估算（116 条口径）

按《P1-测试计划》§4.2 追溯矩阵 + `inrepo-manifest.json` tcs 字段统计：

- **严格口径（断言通道含 V=真实播放断言）：12 条**：TC-IMP-001/006/010、TC-PLY-001/002/003/007、TC-TL-006、TC-AUD-008、TC-AI-002、TC-PER-002、TC-UND-013。
- **宽口径（真实 H.264 文件的导入/metadata/解复用路径，即使不播）：23 条**：上 12 条中 6 条直接挂 H.264 功能集（IMP-001/006、PLY-001/003、PER-002、UND-013），另有 IMP-002/003/007/008/009/012/013/014/015、PER-001/017、UND-001/011、NFR-006/009、BAT-002/005 共 17 条经 H.264 媒体路径。
- 结论 ① 成立时：12 条 V 用例在 chromium 全量通道可直接断言真实播放，chrome/msedge P0 继续兜底；无需砍用例、无需分流到 VP9。
- 若结论 ② 被 CI 触发：受影响为上述 12（严格）/23（宽）条，按 §6 一行 matrix 变更兜底，不需要重写用例（V 断言与浏览器通道解耦）。

## 4. 三连跑与耗时

- 本地 macOS arm64：`playwright test --grep=@p0`（3 条冒烟：外壳空态 / 导入链路 / IDB 种子），chromium 与 chrome 各 3 连 = **6 轮 18 用例全绿，0 flake**；单轮 chromium 2.7–7.8s、chrome 4.4–5.7s（日志 `logs/smoke-3runs-macos.log`）。基建自检 `e2e/qa2-selftest.spec.ts` 4 项在 chromium/chrome 均 4/4 通过。
- 冒烟 2 内的真实解码断言：VP9 在三 project 硬断言；H.264 在 chrome/msedge 硬断言、在 chromium 现为附件留痕——**结论 ① 已由 CI 签收，阶段 2 后由 QA2-02 把 chromium 的 H.264 翻为硬断言**（翻转点已在 spec 注释标明）。
- **CI 实测耗时（TSR-9 run 51728996911，从 job startedAt→completedAt，含安装/构建/测试）**：tsr9-chromium **49s**（测试步 4.6s）、tsr9-chrome **74s**（含 `playwright install chrome` 首装 + 测试 5.7s）、tsr9-msedge **61s**（windows，含 ffmpeg + 测试 9.9s）。全部远低于 15min 预算。
- CI 耗时基线（DEV5-02 run 51714032492，2 用例）：e2e-chromium 22s / e2e-chrome 47s / e2e-msedge 50s。当前 3 冒烟本地增量 <5s；M1 按 ~50–60 E2E、fullyParallel 估算三 job 仍在 15min 预算的 1/3 以内（大文件/性能在 e2e-large nightly，非门禁）。

## 5. CI 实证结果与阶段 2 撤除

- **run**：[51728996911](https://github.com/rexrui/HRVideoCreation/actions/runs/51728996911)（head `dd88fad`，`qa2-tsr9-codec-verify`），tsr9-chromium / tsr9-chrome / tsr9-msedge 三 job **success**；日志 `logs/ci-tsr9-run-51728996911.log`，矩阵 JSON `evidence/ci-tsr9-run-51728996911-matrix.json`。
- 临时 workflow（`.github/workflows/qa2-tsr9-codec-verify.yml`）与 `e2e/tsr9-codec-verify.spec.ts` 已在阶段 2（commit `f4f1b32`）撤除；结论保留在本文档 + REPORT。
- **阶段 2 正式 `ci` run [51732130212](https://github.com/rexrui/HRVideoCreation/actions/runs/51732130212)**（head `4d3acb9`）：10 检查全绿；e2e-chromium 8 passed（5.0s）、e2e-chrome 3 passed（4.5s）、e2e-msedge 3 passed（13.1s）；其中 `smoke-import-fixture.spec.ts` 在 chrome/msedge 对 F-A(H.264) 的硬断言通过，chromium 对 VP9 硬断言通过（H.264 附件留痕，待 QA2-02 全量翻硬断言）。日志 `logs/ci-phase2-run-51732130212.log`。
- 既有 ci.yml 未改动；三 project 配置未改动。

## 6. 结论 ② 预案（仅当 CI 与容器结论不一致时启用）

`.github/workflows/ci.yml` matrix 一行变更（SA-03 §9.1 已预先授权口径，需甲SA复核）：

```diff
           - name: chrome
             os: ubuntu-latest
             project: chrome
-            grepArgs: '--grep=@p0'
+            grepArgs: ''
```

配套（无需改 ADR 的覆盖口径，但需 SA+Owner 书面）：chromium project 仅保留 VP9/WebM/AV1 fixture 与全部非媒体用例；H.264 媒体用例全量走 chrome；Edge @p0 不变。预计执行时长：chrome 全量 ≈ 当前 chromium 全量水平，15min 预算不触发 ADR 微调条件。

## 7. 登记的次生发现（不阻断 M0）

1. `probe-decode.mjs` 的 playwright 解析依赖 cwd（§2.4），建议 QA1/DEV5 加仓库锁定保护。
2. H.265：CI 三通道（Linux CFT/chrome、Windows msedge）全部 err4，仅 macOS 系统 Chrome 159 硬件可播；TC-NFR-009 矩阵验收文案需按 OS/通道写期望（CI 用三通道期望优雅失败；不要假定 msedge 可播 HEVC），QA1-03 用例细化时落实。
3. AVI（h264/mpeg4）在 Chrome 全系不解复用（err4），与 TC-IMP-008「放行后失败联动」一致，非缺陷。
