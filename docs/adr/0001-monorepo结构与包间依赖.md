# ADR-0001　monorepo 结构与包间依赖规则

| 项 | 内容 |
| --- | --- |
| 状态 | 待甲方 SA 评审（G0/M0），2026-12-25 提交 |
| 决策人 | 乙方 SA（SA-01） |
| 落地任务 | DEV5-01（脚手架）、DEV-1/DEV-3/DEV-4（各包） |
| 基线对应 | §1.1（结构/依赖方向/单一事实源/公开入口，全部红线）、§1.2（内核零 DOM）、§8.5（循环依赖门禁）、§9.1（仓库轻量） |

## 1. 背景

P1 要把单文件原型重写为可维护产品代码。甲方基线 §1.1 以红线方式要求 monorepo、至少拆出纯 TS 内核包与契约包、依赖方向单向、禁止包间循环并由 CI 门禁强制、共享契约单一出处、禁止深路径引用。团队 5 名开发按模块并行（WBS 第 2 章代码归属表），目录边界即并行边界。

## 2. 决策

### 2.1 包管理与 workspace

- 使用 **pnpm workspace**（pnpm 9.x，详见 ADR-0009），仓库根 `pnpm-workspace.yaml` 声明 `apps/*` 与 `packages/*`。
- 包统一作用域 `@hrvs/*`（HR Video Studio）。
- **P1 阶段 packages 不做独立构建/发布**：各包 `package.json` 的 `exports`/`main`/`types` 直接指向 `src/index.ts`，由 Vite（应用构建/Vitest）统一编译 TS 源码。不引入 tsup/tsc 多包构建编排；类型检查用 TypeScript project references（`tsc -b`）。P2 需要独立发包或被仓库外复用时再引入构建链。

### 2.2 目录树

```
HRVideoCreation/
├── apps/
│   └── web/                         # 唯一可运行应用：Studio 编辑器 SPA
│       ├── index.html
│       ├── public/
│       ├── src/
│       │   ├── main.tsx             # 组合根：注入端口实现、挂载 React
│       │   ├── bootstrap.ts         # 手动 DI：组装 core/media/storage/audio 与端口
│       │   ├── shared/              # 公共组件/主题 token（DEV-5 所有）
│       │   ├── features/
│       │   │   ├── shell/           # 顶栏/工具轨/布局/Toast/路由壳（DEV-5）
│       │   │   ├── timeline/        # 刻度尺/播放头/片段块/工具条/seek/DnD（DEV-2）
│       │   │   ├── player/          # 播放器与 video 适配/花字叠加（DEV-3）
│       │   │   ├── inspector/       # 片段属性（DEV-3）
│       │   │   ├── panels/          # 音频/字幕/AI 面板（DEV-3）
│       │   │   ├── library/         # 素材库（DEV-4）
│       │   │   ├── persistence/     # 保存/导出 UI 接线（DEV-4）
│       │   │   └── batch/           # 批量套版对话框（M1.1，DEV-5）
│       │   └── styles/              # 全局样式/原型 CSS 移植/fx0–fx14 动画
│       ├── vite.config.ts
│       └── package.json
├── packages/
│   ├── constants/                   # @hrvs/constants
│   │   └── src/index.ts             # FX_STYLES[15]/MUSIC_TRACKS[15]/枚举/比例/默认值
│   ├── core/                        # @hrvs/core（纯 TS，零 DOM/零框架/零平台 API）
│   │   └── src/
│   │       ├── index.ts             # 唯一公开入口
│   │       ├── model/               # Project/Clip/Trim/MediaRef/Caption/Music 类型
│   │       ├── command/             # 10 类命令 + 历史栈引擎（ADR-0003）
│   │       ├── playback/            # 逐片段播放纯状态机、毫秒↔像素换算（DEV1-03）
│   │       ├── selectors/           # totalMs/offsetMs/clipAtTime/素材池派生
│   │       ├── dto/                 # 保存 DTO/导出 DTO mapper、schemaVersion、迁移
│   │       ├── validation/          # JSON Schema 对应的手写校验器/时间校验
│   │       ├── batch/               # 套版快照与槽位校验纯函数（M1.1）
│   │       └── ports/               # 6 个边界端口 + 探测驱动等接口（ADR-0011）
│   ├── media/                       # @hrvs/media（浏览器 API：导入过滤/探测/URL 注册表）
│   │   └── src/index.ts
│   ├── storage/                     # @hrvs/storage（IndexedDB 实现 ProjectStoragePort）
│   │   └── src/index.ts
│   ├── audio/                       # @hrvs/audio（WebAudio 合成试听 AudioPreviewPort）
│   │   └── src/index.ts
│   └── io/                          # @hrvs/io（导出 JSON 下载等浏览器文件侧效）
│       └── src/index.ts
├── e2e/                             # Playwright 测试（QA-2 所有）
├── fixtures/                        # 仅小体积 fixture（单文件 <50MB，见 ADR-0009）
├── scripts/
│   ├── fetch-fixtures.mjs           # 大 fixture 外置下载 + SHA-256 校验（不入 git）
│   ├── check-bundle.mjs             # 包体积预算校验（Node 内置 zlib，零依赖）
│   └── check-deps.mjs               # 运行时依赖白名单校验（零依赖）
├── .github/workflows/ci.yml
├── pnpm-workspace.yaml
├── tsconfig.base.json
├── tsconfig.json                    # project references 根
├── eslint.config.js
├── .gitignore
└── package.json
```

P1 **不设 `packages/ui`**：只有一个应用，公共组件放 `apps/web/src/shared`（与 WBS 代码归属一致）。P2 出现第二个应用时再抽包，避免 speculative 分层。

### 2.3 包职责红线

| 包 | 允许依赖（npm） | DOM/浏览器 API | React | 内容 |
| --- | --- | --- | --- | --- |
| `@hrvs/constants` | 零运行时依赖 | 禁止 | 禁止 | 15 花字/15 配乐枚举（稳定 id+属性）、比例枚举、默认音量 35、占位时长 5000ms 等常量 |
| `@hrvs/core` | 仅 `@hrvs/constants` | **禁止**（`typeof window`、`document`、`localStorage`、`indexedDB` 一律不允许出现） | 禁止 | 模型、命令/历史、播放状态机、选择器、DTO mapper、校验、迁移、端口接口 |
| `@hrvs/media` | `@hrvs/core`、`@hrvs/constants` | 允许（File/Blob/URL/HTMLVideoElement） | 禁止 | 类型过滤、并发探测、ObjectURL 注册表、媒体运行时记录 |
| `@hrvs/storage` | `@hrvs/core`、`@hrvs/constants`、`idb` | 允许（IndexedDB） | 禁止 | Blob/元数据分离持久化、自动保存、GC、配额处理 |
| `@hrvs/audio` | `@hrvs/core`、`@hrvs/constants` | 允许（WebAudio） | 禁止 | 合成试听服务（实现 AudioPreviewPort） |
| `@hrvs/io` | `@hrvs/core` | 允许（URL/anchor download） | 禁止 | JSON 导出下载（DTO 由 core mapper 产出） |
| `apps/web` | 上述全部 + react、@dnd-kit、clsx | 允许 | 允许 | 唯一 React 应用 |

`@hrvs/core` 内禁止出现 `File/Blob/object URL` 类型（端口接口中以抽象句柄/描述符表达），违反即红线 §2.5/§3.3。CI 用静态扫描兜底（见 2.6）。

### 2.4 依赖方向（唯一允许的边）

```
                         ┌──────────────┐
                         │ apps/web     │
                         └──┬───┬───┬───┬──────────┐
              ┌────────────┘   │   │   └──────┐   │
              ▼                ▼   ▼          ▼   ▼
        ┌──────────┐    ┌──────────┐  ┌─────────┐ ┌─────────┐
        │ media    │    │ storage  │  │ audio   │ │ io      │
        └────┬─────┘    └────┬─────┘  └────┬────┘ └────┬────┘
             │               │             │            │
             ▼               ▼             ▼            ▼
        ┌──────────────────────────────────────────────────┐
        │ @hrvs/core（模型/命令/状态机/DTO/端口接口，纯 TS） │
        └──────────────────────┬───────────────────────────┘
                               ▼
                        ┌──────────────┐
                        │ @hrvs/constants（枚举单一事实源） │
                        └──────────────┘
```

规则（硬约束）：

1. 方向只能是 `apps/web → 基础设施包（media/storage/audio/io）→ core → constants`。允许同层不互引（media/storage/audio/io 之间**禁止互相依赖**）。
2. core 不反向依赖任何基础设施包；基础设施能力差异经 core 中定义的端口接口反转（如 storage 实现 core 的 `ProjectStoragePort`、audio 实现 `AudioPreviewPort`，见 ADR-0011），装配只在 `apps/web/src/bootstrap.ts`。
3. 契约类型（Project/Clip/Caption/Music/DTO/枚举）只有**一个出处**：模型与 DTO 在 core，枚举在 constants。UI、持久化、导出禁止再声明同形类型，只能 `import type { ... } from '@hrvs/core'`。
4. 包间只允许从包名导入：`import { ... } from '@hrvs/core'`。禁止 `@hrvs/core/src/command/xxx` 一类深路径（ESLint 强制，见 2.6）。每个包只通过 `src/index.ts` 公开 API；未在 index 导出的模块视为包私有。
5. 例外：包内测试（`*.test.ts` 与测试夹具目录）允许导入本包内部模块；跨包仍不允许。

### 2.5 TypeScript project references

- 根 `tsconfig.base.json`：`"strict": true`、`"noUncheckedIndexedAccess": true`、`"noImplicitOverride": true`、`"noFallthroughCasesInSwitch": true`、`"exactOptionalPropertyTypes": true`、`target/module: ES2022/ESNext`、`moduleResolution: bundler`、`isolatedModules: true`。**strict 不得放宽**（红线 §8.1）。
- 每个包/app 一个 tsconfig，`composite: true`，根 tsconfig 以 `references` 串联；`paths` 仅用于编辑器体验，运行时以 pnpm 软链 + 包名解析为准。
- 类型检查命令：`pnpm exec tsc -b --force`（CI 与本地同一命令）。

### 2.6 强制工具（全部入 CI，具体流水线见 ADR-0009）

| 规则 | 工具 | 配置要点 |
| --- | --- | --- |
| 包间循环依赖 | **madge**（红线 §1.1 指定） | `madge --circular --extensions ts,tsx packages apps/web/src --ts-config tsconfig.base.json`；有环即退出非 0 |
| 依赖方向 + 禁深路径 | ESLint `eslint-plugin-import` 的 `no-restricted-paths`（按 2.4 边表白名单）与 `no-internal-modules`（`@hrvs/*/src/**` 禁引，测试文件除外） |
| core 纯净性 | ESLint 自定义限制：`packages/core/**` 禁用 `window/document/localStorage/indexedDB/HTMLVideoElement/File/Blob` 等全局标识符（`no-restricted-globals` + `no-restricted-syntax` 命中 `MemberExpression` 访问），测试文件除外 |
| 共享契约重复定义 | 评审 + 搜索兜底；SA-02 契约定稿后，`Project/Clip` 等同名 interface 在 core 之外出现即打回 |
| 包导出面 | 各包 `package.json` 必须有 `"exports"` 且仅暴露 `"."`（与 `"./package.json"` 视工具需要）；PR 检查 |

### 2.7 单一事实源的运行方式

- 花字/配乐枚举（id、label、BPM、色值、fxClass、pattern）只存在于 `@hrvs/constants`；UI 渲染、内核校验、保存/导出 mapper、单测断言全部引用它（回应红线 §2.6、R-P1-009/010）。
- 时间单位类型与毫秒换算只存在于 core（`startMs/endMs/durationMs`，ADR-0003 引）。
- DTO 形状与 schemaVersion 常量只存在于 core 的 `dto/`，storage 与 io 只消费，不另定义。

## 3. 取舍理由

- **pnpm**：硬链接 store 省盘、严格 node 布局能暴露未声明依赖（5 人并行最怕"在我机器上能引到"）；基线点名建议。
- **包不预构建、源码直消费**：M0 阶段 6 个内部包全部在本仓库内消费，预构建只增加 watch/编排成本与接口变更等待；Vite 与 Vitest 原生处理 TS。代价是 P2 独立发包时要补构建链（已在决策中注明触发条件）。
- **内核零 DOM 而非"内核尽量少 DOM"**：这是红线 §1.2 与可测试性红线 §7 的共同要求；Node 单测可以秒级跑全部模型/命令/播放分支，不依赖 jsdom。
- **不设 packages/ui**：YAGNI（红线 §10），单应用抽 UI 包只增加发布面与评审面。
- **基础设施包之间互禁依赖**：media↔storage 最容易互相调用（刷新恢复时互相需要），用端口+应用层装配断开（ADR-0008），从结构上杜绝 R-P1-001 式多头耦合。

## 4. 影响与成本

- DEV5-01 脚手架工作量包含：workspace、tsconfig references、eslint flat config（上述规则）、madge、占位包与 index、CI 接线（WBS 估 8h，ADR-0009 再拆 CI 6h）。
- 所有开发第一天即需理解"包名导入/公开入口/core 零 DOM"三条纪律，由 DEV-5 在 README 与脚手架注释中写示例。
- 新增包或新增包间边必须改本 ADR 与 eslint 白名单并经甲方 SA 评审，不允许临时加边。
- 需求侧注意：PRD v1.0 §1 已写 `apps/web` 命名，与本 ADR 一致；基线示例名 `apps/studio` 不采用，以本 ADR 为准（同一语义）。

## 5. 被否决方案

1. **单包 SPA（src/ 下分目录）**：开发并行时无物理边界，core 零 DOM 只能靠自觉，循环依赖无法按包门禁；否决。
2. **pnpm + 各包 tsc 预构建 + 发内部版本**：对仅本仓库消费的包是过度工程，接口联调被 watch/build 拖慢；推迟到 P2 真有独立消费方。
3. **Nx/Turborepo 等 monorepo 框架**：P1 仅 7 个包、一条 build/test 命令，任务编排收益为零，却新增工具链与锁文件复杂度；CI 缓存用 actions/cache 直接做（ADR-0009）。
4. **packages/ui 提前抽公共组件库**：单应用、无外部消费者，违反 YAGNI。
5. **npm/yarn workspace**：npm workspace 依赖提升过宽（易隐式引用未声明包）；yarn 与基线点名的 pnpm 不一致且团队无既有用法约束。
6. **循环检查只用 ESLint import 插件、不上 madge**：基线红线明确点名 madge（或等效），import 插件对类型导出/重导出环的覆盖弱于 madge 静态分析；两者并用，madge 为门禁。

## 6. 红线自查（基线 §1.1/§1.2）

- 红线「monorepo + apps/packages 语义」：满足（2.1/2.2）。
- 红线「依赖方向单向 + 循环检查 CI 门禁」：满足（2.4 + 2.6 madge 命令）。
- 红线「契约单一出处」：满足（2.3/2.7，constants 与 core 唯一定义点）。
- 红线「内核纯 TS 零 DOM/框架/平台 API」：满足（2.3 表 + 2.6 静态扫描）。
- 「公开入口、禁深路径」：满足（ESLint no-internal-modules）。
- 「禁范围外联网/后端依赖」：依赖白名单与零依赖 constants/core 见 ADR-0010。
