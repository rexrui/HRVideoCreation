import { describe, expect, it } from 'vitest';
import { isSlotDurationSufficient, validateBatchSlots } from './validate';
import type { BatchTemplate } from './template';

describe('isSlotDurationSufficient — 批量 10ms 余量边界（契约 §10.2；TC-BAT-005）', () => {
  // Owner D5 裁决：requiredMs = 模板片段 endMs（source-relative 绝对值）
  it('startMs=0/endMs=10000：9980ms 失败（9980+10=9990 < 10000），10000ms 通过', () => {
    expect(isSlotDurationSufficient(9980, 10_000)).toBe(false);
    expect(isSlotDurationSufficient(10_000, 10_000)).toBe(true);
  });

  it('非 0 起点反例（D5）：模板 [4000,10000] 配 9000ms 素材必须拒绝', () => {
    // 错误的长度模型：9000 ≥ (10000−4000)=6000 会误放行——
    // 但替换后要在 9000ms 的素材上 seek 到第 10 秒，必坏；
    // 绝对模型 requiredMs=endMs=10000：9000+10=9010 < 10000，正确拒绝。
    expect(9000).toBeGreaterThanOrEqual(10_000 - 4_000); // 先证明长度模型会误放行
    expect(isSlotDurationSufficient(9000, 10_000)).toBe(false);
    // 同模板下 10000ms 素材覆盖到源终点，通过
    expect(isSlotDurationSufficient(10_000, 10_000)).toBe(true);
  });
});

describe('validateBatchSlots — DEV1-05 实现（契约 §10.2/§10.3；P1-1 关闭后开工）', () => {
  const template: BatchTemplate = {
    name: 't',
    clips: [],
    musicId: null,
    volume: 35,
    caption: '',
    styleId: null,
    totalMs: 0,
  };

  it.todo('空选 → empty（含 AI 占位槽位无豁免，TC-BAT-009）');
  it.todo('读取中 → probing');
  it.todo('probe-failed/unknown-duration → probe-failed（时长记 0）');
  it.todo(
    '时长不足 → duration-insufficient，requiredMs=模板 endMs 绝对值（含非 0 起点 [4000,10000]+9000ms 反例，D5）；错误精确到组/槽，aria-live',
  );
  it.todo('全部就绪 → ok:true，AI 槽位必须真实视频替换');

  it('当前为骨架占位（DEV 实现后删除）', () => {
    expect(() => validateBatchSlots(template, [])).toThrow(/SA-02 skeleton/);
  });
});
