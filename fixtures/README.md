# fixtures（QA1-02 媒体质量基线，v1.0 / 2026-12-25）

P1 测试媒体分两层：**入仓小 fixture**（本目录，clone 后零下载全绿）与**外置大 fixture**
（`.fixtures-cache/`，不入库）。规格与判定口径见 `docs/qa/P1-媒体质量基线与fixture基线.md`，
测试计划见 `docs/qa/P1-测试计划.md`。

## 目录内容

| 路径                                       | 内容                                                                                                                                                                    |
| ------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `demo-a.mp4` / `demo-b.mp4` / `demo-c.mp4` | F-A 8000ms 720p 有音轨 / F-B 12300ms 竖屏 / F-C 5000ms 无音轨                                                                                                           |
| `rb-ok.mp4` / `rb-short.mp4`               | F-J 精确 10000ms（批量通过）/ F-K 精确 9980ms（批量失败）                                                                                                               |
| `clip-12s.mp4` / `clip-3s.mp4`             | F-L 12000ms / F-M 3000ms（先裁剪后探测用例）                                                                                                                            |
| `broken.mp4`                               | F-F：mp4 扩展名但无 moov（ffprobe 失败、Chrome err4）                                                                                                                   |
| `notes.txt`                                | F-D：非视频文本                                                                                                                                                         |
| `matrix/`                                  | 容器×编码矩阵样片 18 个（mp4/mov/m4v/webm/mkv/avi × H.264/H.265(hvc1+hev1)/VP9/VP8/AV1/MPEG-4，含两个 AVI 反例与 0 时长流式 WebM）                                      |
| `inrepo-manifest.json`                     | 入仓清单：ffprobe 规格、Chrome/Chromium 实测结果、SHA-256、用途 TC                                                                                                      |
| `manifest.json`                            | 外置大 fixture 清单（`scripts/fetch-fixtures.mjs` 消费，占位 URL + 本地生成命令）                                                                                       |
| `tools/`                                   | `generate-fixtures.sh`（造数）、`generate-large.sh`（大文件）、`probe-decode.mjs`（浏览器实测）、`build-inrepo-manifest.mjs`（清单构建）、`verify-manifest.mjs`（对账） |

## 常用命令

```sh
bash fixtures/tools/generate-fixtures.sh          # 重新造入仓小文件（需 ffmpeg 8.x）
node fixtures/tools/probe-decode.mjs \
  --root fixtures \
  --out docs/qa/media-baseline/probe-$(date +%Y%m%d).json \
  --machine "机器型号/OS/浏览器版本"                # Chrome/Chromium 真实加载探测
node fixtures/tools/build-inrepo-manifest.mjs \
  --evidence docs/qa/media-baseline/<probe>.json  # 重建清单（SPEC 在脚本内维护）
node fixtures/tools/verify-manifest.mjs           # ffprobe + SHA-256 对账
bash fixtures/tools/generate-large.sh all         # 生成 F-H/F-I 到 .fixtures-cache/（数分钟）
pnpm fetch-fixtures                               # 外置清单（当前占位条目 skip，退出 0）
```

- 总量 5.16MB（SA-03 §5.1 建议 ≤10MB，硬线 50MB 由 `scripts/check-large-files.mjs` 卡）。
- 时长以 ffprobe 为准，且 Chrome 159 实测逐文件等于 ffprobe 值（100fps/帧时长 10ms 工艺）。
- **F-E（duration=Infinity）/F-G（慢 metadata）不造真文件**：以 bootstrap override
  `infinity`/`slow`/`never` 测试桩实现（数据契约 §12.3）；`matrix/webm-stream-nodur.webm`
  仅证明"流式 WebM 在 Chrome 159 得 duration=0 而非 Infinity"，不作为 F-E。
- 占位条目的 URL 主机为 `*.placeholder.invalid`；来源与 license 经 Owner/甲SA 确认前禁止私自上传分发。
