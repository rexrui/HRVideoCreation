# fixtures

- 功能 E2E 小体积 fixture（H.264 mp4 <2MB、损坏 mp4、非视频 txt 等，ADR-0006 §2.6）由 QA1-02 造数后直接入库；**总量建议 ≤10MB，clone 后零下载全绿**（SA-03 §5.1，甲SA 认可）。
- 大 fixture（≥50MB/长时长）禁止入仓（红线 §9.1，`scripts/check-large-files.mjs` 门禁）：在 `manifest.json` 登记元数据，用 `pnpm fetch-fixtures` 下载到仓库外 `.fixtures-cache/`（已 gitignore），流式 SHA-256 + 字节数双校验。
- 占位条目的 URL 主机为 `*.placeholder.invalid`，脚本默认 skip 退出 0；来源与 license 必须经 Owner/甲SA 确认后才可填真实值。
