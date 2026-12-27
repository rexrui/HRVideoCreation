# @hrvs/web

HR Video Studio 唯一可运行应用：Vite 7 + React 19 + TypeScript strict 的纯客户端 SPA（ADR-0002）。

## 命令

在仓库根执行：

```sh
pnpm --filter ./apps/web dev       # 或根目录 pnpm dev
pnpm --filter ./apps/web build
pnpm --filter ./apps/web preview   # http://localhost:4173（生产产物）
```

类型检查/测试在根目录统一跑（project references + Vitest workspace）：

```sh
pnpm typecheck
pnpm test:unit -- --coverage
pnpm e2e        # 需先 pnpm build；playwright.config.ts 以 vite preview 为 webServer
```

## M0 页面

- `#editor`（默认）：编辑器空外壳，空态文案渲染冒烟由 `src/features/shell/EditorShell.test.tsx` 与 `e2e/smoke-editor.spec.ts`（@p0）覆盖。
- `#dnd-probe`：@dnd-kit/core 6 + sortable 9 在 React 19 下的最小排序 demo（指针 + 键盘），DEV2-02 时间轴拖拽落地后移除。

## 约定

- 函数组件 + Hooks；样式 CSS Modules + 全局 token（`src/styles/tokens.css`，暗色 `--ed-*` 变量）。
- 不引入路由库/组件库/CSS-in-JS/Tailwind/图标包/字体包（ADR-0002）。
- 运行时依赖仅限 ADR-0010 §2 白名单；任何新增先走 ADR 变更。
