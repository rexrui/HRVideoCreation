import { expect, test } from '@playwright/test';

// QA2-01/QA2-02 后续在此补全 11 条 @p0 路径（ADR-0006 §2.5）；
// M0 脚手架冒烟：生产构建启动后 #editor 空态可见。
test.describe('编辑器外壳冒烟', () => {
  test('启动后空态文案可见 @p0', async ({ page }) => {
    await page.goto('/#editor');

    await expect(page.getByTestId('editor-empty-state')).toBeVisible();
    await expect(page.getByRole('heading', { name: '空项目' })).toBeVisible();
  });
});
