# DEV5-04 最终装配 PR · 生产构建手动冒烟与 G1 四核查项证据

| 项 | 内容 |
| --- | --- |
| 日期 | 2026-12-26 |
| 分支 | `dev5-04-final-assembly` → PR 目标 `m0-baseline`（基线 `origin/m0-baseline@d99cef3`） |
| 构建 | `pnpm build`（apps/web production，vite，199 modules）后 `vite preview --port 4173` |
| 脚本 | 本地 Playwright（chromium）驱动真实 4173；产物见本目录两张截图、`exported-edit-plan.json`、`smoke-result.json` |
| 结论 | **导入→裁剪 1.0–4.0s→配乐（品牌序章/音量 40）→花字（夏季大促/fx3 霓虹描边）→改名→自动保存→刷新恢复→视频真实播放→导出合法 JSON 全链路通过；console error=0、pageerror=0** |

## 1. 操作要点（与截图/机器结果一致）

1. `http://localhost:4173/` 干净启动（先删库清 localStorage），空态 `editor-empty-state` 可见。
2. 隐藏文件输入导入 `fixtures/matrix/webm-vp9.webm`（VP9，三 channel 均可解码）：片段上轨、Inspector 裁剪表单出现。
3. 裁剪：起点 `1` 秒、终点 `4` 秒 →「应用裁剪」，无字段错误；时间轴片段时长 `3.0s`，落库 `startMs=1000/endMs=4000`。
4. 改名「冒烟恢复工程」（InlineProjectName Enter 提交）。
5. 音频 Tab：选 `music-brand-prelude`（品牌序章），音量滑杆填 `40`，`音量 40%` 回显；时间轴配乐行 `品牌序章 · 40%`。
6. 花字 Tab：输入「夏季大促」，点 `fx-neon-outline`（fx3）；播放器 `.edframe` 内正式花字层真实渲染（霓虹青色发光），全页 `studio-caption-overlay` count=**1**。
7. 未点「保存作品」：停止操作约 1s 后顶栏 SaveStatusPill 到 `data-state="saved"`（绿色「已保存」，见 `01-editing-saved.png` 右上角）。
8. IDB 直读（`smoke-result.json.idb`）：`projects` 仅 `__current__` 一行；`assets` 1 行且 `blob instanceof Blob`、`blobSize=282176`（与源文件同尺寸）；信封字段 `name/caption/styleId/musicId/volume/clipTrim/mediaCount` 全部符合。
9. `page.reload()` 刷新：工程名、片段（3.0s）、配乐行、字幕行全部恢复；花字 overlay 恢复为「夏季大促」+`data-style-id=fx-neon-outline`，count=**1**（见 `02-refresh-playing-caption.png`）；素材库卡片用恢复 Blob 重建的 URL 显示缩略图与 `00:05`。
10. 选中恢复片段 → 唯一 `studio-player-video` 的 `currentSrc` 为 `blob:`、`readyState≥1`；静音自动播放后 `currentTime` 推进，seek 到 1.6s 取帧：`readyState=4、videoWidth=640、videoHeight=360`，证明 **IDB Blob→ObjectUrlRegistry 重建 URL→视频可真实播放**（非占位/非伪造时长）。
11. 「导出编辑方案」：浏览器下载 `AI视频创作工具_编辑方案.json`（短租约 URL，点击完成即 revoke）；内容为纯参数 DTO（见 `exported-edit-plan.json`）：无 id/merchant/时间戳/Blob/`blob:` 令牌，`clips[0]={name,durationMs:5000,startMs:1000,endMs:4000}`、`musicId/volume/caption/styleId` 与编辑态一致。

机器可读全过程（含每步时间戳、IDB 全量摘要、console/page error 数组）：[`smoke-result.json`](./smoke-result.json)。

## 2. 对应甲 SA G1 快评四个核查项（REVIEW-20261225-G1-PR43 §4.2）

| # | 甲 SA 核查项 | 本 PR 证据 |
| --- | --- | --- |
| ① | 删除 `features/panels/caption/CaptionOverlay.tsx` 临时件（含 `CaptionOverlay/KernelCaptionOverlay` 导出、CSS）；全树唯一 `studio-caption-overlay` 挂载点在 `features/overlay`（PR#41 正式件），PlayerKernelHost/PlayerArea 实际 import 并挂载；E2E/组件断言 count=1、设样式后真实出现、空文本消失 | 临时 `.tsx/.module.css` 已 `git rm`，barrel 导出移除；`PlayerKernelHost.tsx` 静态 `import { KernelCaptionOverlay } from '../overlay'` 并经 `Player overlay` 槽 → `PlayerStage` 的 `.edframe` 内 `{overlay}` 挂载（videoHost 之后）。组件测试 `PlayerKernelHost.test.tsx` 新增「唯一 overlay」用例（空文本 0、提交+fx3 后 getAllByTestId 长度 1 且 closest(`studio-player-frame`)）；E2E `e2e/restore-current-project.spec.ts` 编辑态与刷新后两次断言 count=1；本报告两张截图为肉眼证据。全 `apps/web/src` 非测试生产代码仅 `features/overlay/CaptionOverlay.tsx` 一处声明 testid 字符串。 |
| ② | storage 真实接线：实例化 `IdbProjectStorage`（含 InMemory 降级 + StorageBanner）；PersistenceProvider 包 App 且仅一个 AutosaveController 订阅 kernel；启动 `restoreOnBoot` 恢复文档 + Blob URL 重建；顶栏保存/导出接真实命令；四态 Pill + role=alert Banner + pagehide/visibilitychange flush；调试面合并 `idbAssetCount/waitForPersisted`；生产 4173 手动刷新恢复证据 | `bootstrap.ts bootDefaultServices`（restoreOnBoot→unavailable 检测→InMemory 降级/横幅→Blob `registry.retain` 重建→恢复文档建内核→信封 media 描述符回灌）；`studioRuntime.ts` 默认 `new IdbProjectStorage()` + 新增 `mediaAssetSync.ts`（Blob→`putAsset` 唯一落盘路径）；`App.tsx` 唯一 `PersistenceProvider`（注入 envelope/exportSource/urlOwner/initialBanner）+ 唯一 `KernelAutosaveBridge`（kernel 文档订阅→`autosave.schedule`，trailing 1000ms/单飞/生命周期 flush 均复用 #44 控制器，无第二 timer）；`EditorShell/TopBar` 保存→`persistence.save()`（flush+saveSnapshot+Toast）、导出→`persistence.exportJson()`（DTO+短租约下载），`SaveStatusPill`（role=status 四态）入 TopBar、`StorageBanner`（role=alert）挂壳根；调试面在既有 `attachDebugSurface` 同一 `window.__hrvsDebug` 对象合并 `idbAssetCount/waitForPersisted/projectCount/refCounts/persistState/...`，仍由 `shouldAttachDebugSurface`（dev/VITE_TEST_HOOKS）门控，生产构建不挂。手动证据见上 §1 与截图；自动化见 `App.persistence.test.tsx`、`bootDefaultServices.test.ts`、E2E。 |
| ③ | #35/#37/#38/#40/#41/#42/#44 合并后无重复 import、无第二 overlay/Autosave | `pnpm madge` 359 文件无环；`pnpm check:deps` 内部边合规（web 仅新增白名单内 `@hrvs/storage`）；overlay 仅一条挂载链（overlay→Player overlay 槽→PlayerStage）；AutosaveController 仅 `PersistenceProvider` ref 懒构造一处，全 App 仅 `KernelAutosaveBridge` 一个 kernel→schedule 订阅（#44 的 `attachAutosaveLifecycle` 只挂 pagehide/visibility，不订阅 kernel 文档）；ObjectURL 仍只在 `@hrvs/media` 注册表收口（导出下载走 `withTempUrl`）。 |
| ④ | 12 检查在最终头复跑绿 | 本地已复跑：`pnpm typecheck` ✅、`pnpm lint`（eslint + prettier）✅、`pnpm madge` ✅、`pnpm check:deps` ✅、`pnpm build` + `check-bundle` ✅（app gzip 46.25KB / 上限 380）、web 单测 **39 files / 315 tests** ✅、Playwright **chromium 20/20** ✅（含新增 TC-PER-001/002/003 恢复用例）。`licenses` 与 chrome/msedge 三 channel 以 CI 最终头为准（新增 E2E 选用三 channel 均可解码的 VP9 并标 `@p0`）。 |

## 3. 新增/补充测试

- `e2e/restore-current-project.spec.ts`（新增，`@p0`）：TC-PER-001 自动保存信封+Blob、TC-PER-002 刷新恢复+真实播放、TC-PER-003 localStorage 干净，并覆盖花字唯一 count=1 与导出 JSON 合法。
- `apps/web/src/App.persistence.test.tsx`（新增）：真实 `<App>` 树唯一 Provider/桥，文档变迁→`saveCurrent` 一次、Pill idle→saved、保存按钮→`saveSnapshot`。
- `apps/web/src/bootstrap/bootDefaultServices.test.ts`（新增）：恢复文档/描述符/Blob URL 重建/资产回写、IDB unavailable→InMemory+unavailable 横幅、损坏→corrupt 横幅空工程启动。
- `PlayerKernelHost.test.tsx`：新增 G1 门①唯一 overlay 组件断言。
- `bootstrap.test.ts`：storage 由 null 更新为真实 `IdbProjectStorage`；新增调试面持久化绑定合并断言。
- `CaptionPanel.test.tsx`：删除对临时 `./CaptionOverlay` 的依赖，配对挂载改用正式 `features/overlay`（纯组件重复断言归 `features/overlay/CaptionOverlay.test.tsx`）。

## 4. 边界声明

- 产品代码改动全部在 `apps/web`（bootstrap / App / shell / player 装配 / persistence 接线）与新增 E2E；`packages/*` 零改动（#42 storage、#44 persistence 特性、#41 overlay 均按已批准面消费，未修改冻结包）。
- 本目录为 PR 取证产物（截图/JSON/机器结果），非运行时代码。
- 跨层 **undo×LRU×刷新**（TC-PER-016/TC-UND-013）按甲 SA §4.3 仍为 G2/QA2 的 P1 验收物，不在本最终装配 PR 豁免范围；本 PR 已为其铺好唯一存储/租约/恢复接线与调试锚点。
