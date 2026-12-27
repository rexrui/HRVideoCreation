# ADR-0012 技术 Spike：浏览器端视频合成导出

> ⚠️ **合规横幅（甲SA G1 评审 §2-②-3 要求）**：本目录的 `@ffmpeg/*` 依赖为 **GPL-2.0-or-later**，
> 仅作为 ADR-0012 方案二（ffmpeg.wasm）的**路线否决证据**保留于此。**严禁**将本目录纳入
> pnpm workspace、**严禁**复制到 `apps/` 或 `packages/`、**严禁**任何生产构建引用；
> CI 不安装本目录依赖（独立 npm 工程，自带 package-lock，不属 pnpm workspace 与 deps-guard 扫描范围）。
> 产品实际采用的 `mp4-muxer@5.2.2` 为 MIT，经白名单与 SA-04 登记后由 `apps/web` 导出管线动态 import。

> 隔离 Spike 工程（`package.json.spikeEvidenceOnly=true`），**不属于 pnpm workspace**（`pnpm-workspace.yaml` 仅含 `apps/*`、`packages/*`），
> 不进 `apps/web` 主包，不受 `scripts/check-deps.mjs` 白名单约束（扫描范围不含 `scripts/spike` 是经 G1 评审确认的例外，未来扩大扫描范围须先处理本目录）。结论与实证见
> [`../../../docs/adr/ADR-0012-视频合成导出.md`](../../../docs/adr/ADR-0012-视频合成导出.md)。

## 复现

```bash
# 1. 安装隔离依赖（mp4-muxer MIT；@ffmpeg/* 仅用于方案二实测，@ffmpeg/core 为 GPL-2.0）
cd scripts/spike/export
npm install

# 2. 一键跑全部实证（能力矩阵 × Chromium/系统Chrome/WebKit；三条路线；ffprobe；播放验证）
node run.mjs
#   可选：HEADFUL=1 显示浏览器；ONLY=cap-chromium,webcodecs 选择性执行；SKIP_FFMPEG=1

# 3. 单独复验 ffmpeg.wasm 路线（不写 out/evidence.json）
node run-ff-only.mjs

# 4. 人工 Playground
node server.mjs            # http://127.0.0.1:8799/public/lab.html
COEP=1 node server.mjs     # 附加 COOP/COEP，验证 crossOriginIsolated / SharedArrayBuffer
```

## 目录

| 路径 | 说明 |
| --- | --- |
| `server.mjs` | 零依赖静态服务器 + `POST /upload` 产物落盘 + 可选 COOP/COEP |
| `public/lab.html` / `lab.mjs` | 三路线 PoC：A=MediaRecorder，C=WebCodecs+mp4-muxer，B=ffmpeg.wasm；含能力矩阵与 `?autorun=` |
| `public/verify.html` | 产物在真实浏览器内 metadata/seek/play 验证（记录 MediaError code） |
| `run.mjs` | Playwright 实证 runner（复用主仓 `node_modules/.pnpm/playwright-core@1.66`；WebKit 用本机 playwright 1.51 匹配 `webkit-2140`） |
| `wk-diag.mjs` | WebKit H.264 解码器对照诊断（已知良好 fixture 同测） |
| `out/evidence.json` | 全量结构化证据（能力矩阵、指标、ffprobe、播放验证、控制台错误） |
| `out/route-*` | 实际产出的 mp4/webm（gitignore，本机保留） |

## 统一 PoC 规格

720×1280（9:16）/ 30fps / 3s / 源 `public/assets/demo-a-8s-aac.mp4`（1280×720 H.264 + AAC 48k mono，8s 取前 3s）
contain 适配 + 上下黑边 / 一条黄色花字（x=48,y=210）/ 原音 + 三角波配乐混音。
变体：`?asset=silent`（无音轨素材 `clip-3s-silent.mp4`）、`?mute=1`（原音增益 0）。

## 素材出处（G1 评审 M6）

- `public/assets/demo-a-8s-aac.mp4` 为主仓 `fixtures/demo-a.mp4` 的副本（ffmpeg 合成彩条，非第三方版权素材；SHA-256 与主仓文件完全一致：`a6a297f143bd90a6f2aad6fdecbcca6bc64a00b75158fcc8e7c1ad62580b8a08`）。
- `public/assets/clip-3s-silent.mp4` 由前者去音轨生成：
  `ffmpeg -i demo-a-8s-aac.mp4 -an -c:v copy -t 3 clip-3s-silent.mp4`。
