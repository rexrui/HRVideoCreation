# scripts/export-verify — M1.5 导出产物验证工具链

ADR-0012 §8 验收标准与甲 SA G1 C1 报告（R8 分层 CI 裁决）的可复现脚本集。
所有大体积产物落仓库根 `.fixtures-cache/export-verify/`（已 gitignore，不入库）。

## 依赖

- Node 22 + pnpm 9（仓库 `pnpm install --frozen-lockfile`，使用 `@playwright/test`）
- ffmpeg / ffprobe 在 PATH（macOS：`brew install ffmpeg`；Ubuntu：runner 镜像预装或 `sudo apt-get install -y ffmpeg`）
- Python 3 + Pillow（仅 `make_fixtures.py` 绘制烧帧号 PNG）：
  `python3 -m pip install pillow==11.2.1`
- 系统 Google Chrome（推荐；`--channel=chrome` 或 `EXPORT_VERIFY_CHANNEL=chrome`）。
  未显式指定时 `verify.mjs` 自动探测本机系统 Chrome/Edge；探测不到回退 Playwright
  内置 Chromium 并打印警告——该通道在 macOS headless 的 VideoToolbox 路径已知会
  忽略 colorSpace 出 `yuvj420p`（环境问题，非产品缺陷），色彩硬断言请走系统通道。

## 脚本

| 脚本               | 作用                                                                                                                                                                                                                                                                                                                |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `make_fixtures.py` | Pillow 逐帧绘制帧号/时间码/24bit 条码 + ffmpeg 编码。`--all` 出 R1/R9 全套（含 2×30s 长 GOP）；`--beats` 出 C4 节拍片 3s/10s（每 500ms 一个 1kHz/50ms 拍点，AAC 48k 立体声）；单片加 `--with-beats`                                                                                                                 |
| `verify.mjs`       | 起 preview(4317)+Range 静态服务(4319)，用系统浏览器通道跑 C1 harness 四规格（720×1280/1080×1920/1920×1080/1080×1080），ffprobe 断言 h264/yuv420p/color_range=tv/30fps/帧数±1/moov 前置，产物条码逐帧验序（R1），含音轨时自动跑节拍断言。`--long` 加长 GOP 900 帧；`--only=<id>`；`--skip-build`；`--channel=chrome` |
| `beat_sync.mjs`    | 独立节拍音画同步断言：解码 PCM → 10ms RMS 窗检测拍首 → 对拍点/视频帧时间戳，≤80ms 才 pass。可作 CLI 或被 `verify.mjs` import（`analyzeBeatSync`）                                                                                                                                                                   |
| `memory.mjs`       | CDP `--enable-precise-memory-info` 采 `performance.memory.usedJSHeapSize` 峰值/均值。`--scenario=short`（12s/1080p）/ `long`（600s/720p，ffmpeg testsrc2 自动生成素材）/ `--all`；阈值默认 1536MB，`--threshold-mb` 覆盖                                                                                            |

## 常用命令

```bash
# 1) 生成节拍 fixture 并自测检测链（不依赖浏览器/构建）
python3 scripts/export-verify/make_fixtures.py --beats
node scripts/export-verify/beat_sync.mjs \
  --input .fixtures-cache/export-verify/beatburn-720x1280-3s.mp4 --label fixture-self-3s

# 2) 完整产物验证（先 pnpm build，或让脚本自动构建）
EXPORT_VERIFY_CHANNEL=chrome node scripts/export-verify/verify.mjs

# 3) 内存实测
node scripts/export-verify/memory.mjs --scenario=short --channel=chrome
node scripts/export-verify/memory.mjs --scenario=long  --channel=chrome
```

## 证据文件（.fixtures-cache/export-verify/）

```
out/evidence.json                 # verify 全量结构化证据（含 color_* 字段/checks/r1/beat）
out/<case-id>.mp4                 # 四规格产物
beat-evidence/beat-<label>.json   # beat_sync 报告（matches/missed/extra/maxΔ）
memory/<scenario>-<ts>.json       # 内存证据（归档）
memory/<scenario>-latest.json     # 最近一次同场景证据
beatburn-*.mp4 / frameburn-*.mp4  # 源 fixture（可再生）
```

JSON 字段 schema 见 `docs/qa/M1.5-C4-真机走查包.md` 附录 B。CI 证据由
`.github/workflows/export-verify.yml` 上传为 artifact（保留 14 天）。

## CI 策略（R8 分层裁决；F2 经 PR#68 G1 修订）

`.github/workflows/export-verify.yml` 仅 `schedule`（每日 UTC 18:47）与
`workflow_dispatch` 触发，**没有 pull_request/push 触发、不进 required checks**，
先非阻断孵化；稳定后由 PM/甲 SA 决定提升。PR 门禁仍由 `.github/workflows/ci.yml`
承担，Playwright 三 e2e project 不做 yuv420p 色彩硬断言。

**注册前提（F2，2026-12-27 gh 实证）**：GitHub 的 `schedule` 与
`workflow_dispatch` 注册都要求 workflow 文件已在仓库**默认分支**（当前为 `main`，
而 M1.5 集成分支是 `m0-baseline`）。文件仅在 PR/m0-baseline 时
`gh workflow run export-verify.yml` 返回 404、Actions 页无入口、夜间 schedule
不触发。因此 m0-baseline 阶段的首次 ubuntu 实跑由 PM/QA 在文件进入 `main`
（m0-baseline→main 合并）或仓库默认分支切换为 `m0-baseline` 后，用 Actions 页
`workflow_dispatch` 手动值守调度；**孵化「1–2 周」时钟从首次手动 dispatch 全绿
起算**，而非 PR 合并日。首次 run URL 回填走查包 §6.3。

## 节拍断言门控（F1，PR#68 G1）

`beat_sync.mjs` 的 CLI 是显式分析工具：对给定文件严格判定（无拍即 fail），CI 用它
对 `--beats` 生成的 beatburn fixture 做检测链回归。`verify.mjs` 对每个产物都跑
分析并把完整报告写入 evidence，但 beat fail **只有在以下任一条件成立时才阻断
退出码**（`beatGate=enforced`）：

- `--require-beat`（或环境变量 `REQUIRE_BEAT=1`）全局强制；
- 该 case 在 `CASES` 中显式标 `requireBeat: true`（C3 接 beatburn 源/节拍工程片
  时使用）；
- 报告的 `beatTrack.detected === true`：≥3 个检出拍首与 500ms 网格匹配、覆盖率
  ≥80% 且最大偏差 ≤80ms（`analyzeBeatSync` 自动识别节拍轨）。

普通混音产物与 C3 全程无声工程的**静音 AAC 立体声床**（RMS 无突起、matches=0）
为 `beatGate=report-only-not-beat-track`，beat 报告留证但不判失败——避免拿节拍
检测器分析不含节拍的产物而误红。音轨**规格**断言 `checks.audioAac48kStereo`
（aac/48kHz/2ch）不受此门控影响：C3 产物一含音轨即从 `null`(SKIP) 转为布尔硬断言。

## C3 音频总装合入后的行为

- `verify.mjs` 对含音轨产物自动启用 `checks.audioAac48kStereo`（aac/48kHz/2ch）；
  当前 C1 harness 为 video-only，该检查为 `null`(SKIP)、beat 为
  `skipped(no-audio-track)`，均不计失败。节拍 ≤80ms 按上面的 F1 门控启用，
  **不是对所有含音轨产物无条件自动硬断言**（C3 节拍工程片应配 beatburn 源 +
  `requireBeat`/`--require-beat`，或依赖节拍轨自动标记）。
- 全程无声工程也必须由 C3 写入静音 AAC 立体声床（ADR-0012 §8.1）；该床只触发
  音轨规格断言，不会触发 beat fail。
- `memory.mjs` 当前经 C1 harness 的 base64 回传桥，末段峰值是保守上界；C3 真实
  下载路径就绪后需补测（见走查包 §7）。
