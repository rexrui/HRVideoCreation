import { expect, test } from './qa2/qa-test';

/**
 * QA2-01 冒烟3（@p0）：IndexedDB 种子/直读/隔离 + localStorage 红线。
 * TSR-10：UI 100ms 栅格无法输入 7001ms，E2E 经种子工具写入 7001ms 裁剪文档后
 * reload，供 QA2-02 触发越界中点分割（TC-EXT-003：floor 3500/3501）。
 * M0 产品尚未消费 IDB，本冒烟只验证测试基建自身：写入/读回/reload 存活/计数/隔离。
 */
const ENVELOPE_7001 = {
  schemaVersion: 1,
  kind: 'editor',
  id: '__current__',
  name: 'QA2 种子工程',
  merchant: { id: 'demo', name: '演示商家' },
  clips: [
    {
      id: 'clip-seed-1',
      kind: 'video',
      name: '7001ms 奇数片段',
      startMs: 0,
      endMs: 7001,
      mediaId: 'media-seed-1',
      aiPrompt: null,
      trimState: 'confirmed',
      trimAdjustedByProbe: false,
    },
  ],
  media: [],
  musicId: null,
  volume: 35,
  caption: '',
  styleId: null,
  createdAt: '2026-12-25T00:00:00.000Z',
  updatedAt: '2026-12-25T00:00:00.000Z',
} as const;

test.describe('QA2-01 冒烟3：IDB 种子与存储断言', () => {
  test.beforeEach(async ({ qa }) => {
    await qa.installRoutes();
    await qa.gotoStub();
    await qa.idb.clear();
    await qa.ls.clear();
  });

  test.afterEach(async ({ qa }) => {
    await qa.idb.clear();
  });

  test('种子 7001ms 裁剪文档可直读且 reload 存活 @p0 @qa2-smoke', async ({
    page,
    qa,
  }) => {
    await qa.idb.seedProject({ ...ENVELOPE_7001 });

    const rows = await qa.idb.getAll<{ clips: Array<{ endMs: number }> }>(
      'projects',
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]?.clips[0]?.endMs).toBe(7001);
    expect(await qa.idb.count('projects')).toBe(1);

    // reload 后文档仍在（page.route 拦截在同 Page 生命周期内持续生效）。
    await page.reload();
    await qa.gotoStub();
    const afterReload = await qa.idb.getAll<{
      clips: Array<{ endMs: number }>;
    }>('projects');
    expect(afterReload[0]?.clips[0]?.endMs).toBe(7001);

    // TC-PER-003：localStorage 枚举无工程/媒体键（只允许 hrvs.* 小偏好）。
    await qa.ls.assertNoProjectData();
  });
});
