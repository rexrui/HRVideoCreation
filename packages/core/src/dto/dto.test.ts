/**
 * DTO/守卫/迁移/枚举回退单测骨架（契约 §4/§6；ADR-0006 §2.2 第 6/7/8 项）。
 */
import { describe, it } from 'vitest';

describe('mapper（契约 §4.2，DEV1-04）', () => {
  it.todo(
    'toProjectEnvelope：平铺、epoch ms→ISO、media[] 含 probeState、无 Blob/URL 键',
  );
  it.todo(
    'toExportProjectDTO：字段子集=FR-14-2；durationMs 取值 ready/占位/AI=5000',
  );
  it.todo(
    '递归断言序列化结果无 file/blob/objectURL/data: 键与值；空工程 clips=[]',
  );
  it.todo('parseProjectEnvelope：合法解析；缺字段/错类型/额外字段守卫');
});

describe('JSON Schema（契约 §4.3）', () => {
  it.todo('example JSON（契约 §13.1/13.2）通过对应 v1 schema');
  it.todo('导出 DTO 含 probeState/id/merchant 时 schema 拒绝');
});

describe('schemaVersion 与迁移（契约 §6，ADR-0006 §2.2-8）', () => {
  it.todo(
    '当前版本合法解析；未知高版本 → schema-unsupported-high + quarantine',
  );
  it.todo('未知低版本沿注册表迁移；缺环 shape-invalid；假 v1→v2 迁移验证机制');
  it.todo('损坏 JSON 不抛穿（parse-error/corrupt-json），UI 不白屏');
});

describe('未知枚举 id 回退（契约 §6.3，FR-13-4）', () => {
  it.todo(
    '未知 musicId/styleId → 首项 music-upbeat-commerce/fx-explosive-pop + warning',
  );
  it.todo('合法 id round-trip 不变；null 保留');
});

describe('信封 media[] 与 assets store 双源对账（契约 §11.8，甲SA P1-2；DEV4-03 恢复路径编码前关闭）', () => {
  it.todo('场景①一致：两源描述符相同 → 直接恢复，无 warning');
  it.todo(
    '场景②描述符多/冲突：信封 media[] 异于或新于 assets（或 assets 无记录）→ assets 为权威；无记录即缺失占位、禁止用信封描述符伪造可播放；冲突字段发 asset-descriptor-mismatch warning',
  );
  it.todo(
    '场景③Blob 多：assets 有记录、信封无描述符 → Blob 不删、补投影随自动保存收敛（或按孤立资产 GC），发 warning',
  );
});
