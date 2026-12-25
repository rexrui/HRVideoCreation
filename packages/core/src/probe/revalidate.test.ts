import { describe, expect, it } from 'vitest';
import { revalidateClipAfterProbe } from './revalidate';
import type { Project } from '../model/project';

/**
 * revalidateClipAfterProbe 五分支单测骨架（契约 §5.3；ADR-0006 §2.2-9/§2.4）。
 * DEV1-02 实现后把 it.todo 转为真实用例；断言历史长度不变在内核集成层补。
 */
describe('revalidateClipAfterProbe（DEV1-02 实现）', () => {
  const doc = null as unknown as Project;

  it.todo('分支1 untrimmed：endMs=realDurationMs、→confirmed、不提示');
  it.todo('分支2 confirmed 且 endMs≤real（1ms 容差）：裁剪点不变、原引用');
  it.todo(
    '分支3 endMs>real 且钳制后 start<real：endMs=real、adjusted+marker=true+Toast',
  );
  it.todo(
    '分支4 4000/5000@真实3000：整段回退 [0,3000]、无 1ms 残段（TC-IMP-015）',
  );
  it.todo('分支5 unknown/failed/非有限值/片段不存在/AI 占位：文档不变');
  it.todo('8200@12000 裁剪点不变；8200@8000 钳制到 8000');
  it.todo('内核集成：回写经 dispatchTransient，past.length 前后不变');

  it('当前为骨架占位（DEV 实现后删除）', () => {
    expect(() => revalidateClipAfterProbe(doc, 'clip_x', 3000)).toThrow(
      /SA-02 skeleton/,
    );
  });
});
