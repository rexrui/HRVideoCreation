## 变更说明（做了什么、为什么）

<一句话摘要 + 必要背景>

## 关联任务 / ADR / 契约

- 任务：<如 DEV2-02；无则写无>
- ADR：<如 ADR-0005；无则写无>
- **schemaVersion 是否变更：否 / 是（文档 DTO schemaVersion：**；IDB 物理版本：**；迁移注册表与 round-trip 测试是否同步：是/否）**

## 自测证据（粘贴命令实际输出，不接受“本地跑过”一句话）

- [ ] `pnpm typecheck`：<结果>
- [ ] `pnpm lint`（含 prettier --check）：<结果>
- [ ] `pnpm madge`：<结果>
- [ ] `node scripts/check-deps.mjs` / `check-large-files.mjs`：<结果>
- [ ] `pnpm test:unit -- --coverage`：<贴 core/constants 覆盖率摘要行>
- [ ] `pnpm build` + `check-bundle.mjs`：<贴初包 gzip 实际值与阈值结论>
- [ ] `pnpm e2e`（本地 chromium；CI 三 project 链接）：<结果/run 链接>

## 契约 / ADR 影响

<有无改 DTO/枚举/端口/包边界/阈值；有则列出同步修改的 ADR、JSON Schema、mapper/校验器；无则写“无”>

## 风险自评

<媒体生命周期（ObjectURL 释放）/ 探测竞态 / 性能 / a11y / Chrome-Edge 兼容；无则写“无”>

## 清单核对

- [ ] 无未注释 any（core/constants 无 any）
- [ ] 无 innerHTML / insertAdjacentHTML / document.write / dangerouslySetInnerHTML
- [ ] 无未释放 ObjectURL（createObjectURL 仅经注册表）
- [ ] 未引入白名单外运行时依赖（ADR-0010 §2）
- [ ] 大文件/外置 fixture 未入库
- [ ] 新增命令/分支已补单测；导出/持久化 DTO 不含 File/Blob/URL/dataURL
