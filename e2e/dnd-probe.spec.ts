import { expect, test } from '@playwright/test';

/**
 * DEV5-01 首日 G0 验证（ADR-0005 待复核项）：
 * dnd-kit 指针传感器在 React 19 + 真实 Chromium 下用真实鼠标序列完成排序。
 * ADR-0005 §2.2 维度 4：不用 dragTo 黑盒、不合成 HTML5 DragEvent。
 */
test.describe('dnd-kit × React 19 运行时验证', () => {
  test('指针拖拽两个列表项可交换顺序', async ({ page }) => {
    await page.goto('/#dnd-probe');

    const order = page.getByTestId('sortable-order');
    await expect(order).toHaveText('当前顺序：片段 A → 片段 B');

    const rows = page.getByTestId('sortable-row');
    const first = rows.nth(0);
    const second = rows.nth(1);
    const firstBox = await first.boundingBox();
    const secondBox = await second.boundingBox();
    if (!firstBox || !secondBox) {
      throw new Error('sortable rows missing bounding boxes');
    }

    const centerX = firstBox.x + firstBox.width / 2;
    const startY = firstBox.y + firstBox.height / 2;
    const endY = secondBox.y + secondBox.height / 2 + 12;

    await page.mouse.move(centerX, startY);
    await page.mouse.down();
    // 越过 6px 激活阈值（ADR-0005：点击不误触发排序）
    await page.mouse.move(centerX, startY + 10, { steps: 5 });
    // 拖到第二项下方触发碰撞换位
    await page.mouse.move(centerX, endY, { steps: 12 });
    await page.mouse.up();

    await expect(order).toHaveText('当前顺序：片段 B → 片段 A');
  });
});
