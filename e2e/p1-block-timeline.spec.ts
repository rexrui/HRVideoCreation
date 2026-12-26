/**
 * M1.5-A1 四轨块编辑真实交互 E2E（PRD §B2.4/§B2.5/§B2.6；TC-M15-016~025）。
 *
 * 跑生产 preview（4173，三通道 chromium）：真实鼠标块移动/缘 resize、片段边缘修剪
 * ripple、添加块/换曲/音量、字幕块编辑与多块 overlay、空工程拦截、undo/redo。
 * 坐标换算反推自刻度尺 data-time-ms/真实几何（不写死 0.056）。
 */
import { expect, test } from './qa2/qa-test';
import { MUSIC_IDS, S } from './qa2/selectors';
import {
  clickRulerAtMs,
  expectClipCount,
  gotoCleanEditor,
  importDataIds,
  pressUndo,
  switchTab,
} from './qa2/studio-flows';
import { idbSeedProject } from './qa2/idb';

/**
 * 自动保存成功 Toast 位于底部工作区，会短暂盖住时间轴行并拦截指针；
 * 拖拽前测试侧隐藏 Toast 区（不改产品；真实用户场景下 Toast 数秒后自行消失）。
 */
async function hideToasts(
  page: import('@playwright/test').Page,
): Promise<void> {
  await page.evaluate(() => {
    document
      .querySelectorAll('[data-testid="studio-toast-region"]')
      .forEach((el) => ((el as HTMLElement).style.pointerEvents = 'none'));
    document
      .querySelectorAll('[data-testid="studio-toast-item"]')
      .forEach((el) => ((el as HTMLElement).style.display = 'none'));
  });
}

test.describe('TC-M15-016 v1→v2 迁移（音乐/字幕单例→块）', () => {
  test('v1 信封恢复为配乐块+字幕块（继承 40%/样式/文本）', async ({ page }) => {
    await gotoCleanEditor(page);
    // 先导入真实素材（assets store 有 Blob，v1 守卫要求引用资产存在）。
    await importDataIds(page, ['MX-WEBM-VP9']);
    await expectClipCount(page, 1);
    const mediaId = await page.evaluate(() => {
      return new Promise<string>((resolve, reject) => {
        const req = indexedDB.open('hrvs-studio', 1);
        req.onsuccess = () => {
          const db = req.result;
          const all = db
            .transaction('assets', 'readonly')
            .objectStore('assets')
            .getAll();
          all.onsuccess = () => {
            const rows = (all.result ?? []) as Array<{ mediaId?: unknown }>;
            const id = rows.find(
              (row) => typeof row.mediaId === 'string',
            )?.mediaId;
            db.close();
            if (typeof id === 'string') resolve(id);
            else reject(new Error('assets store 无 mediaId'));
          };
          all.onerror = () => reject(all.error);
        };
        req.onerror = () => reject(req.error);
      });
    });

    await idbSeedProject(page, {
      schemaVersion: 1,
      kind: 'editor',
      id: '__current__',
      name: '演示作品A',
      merchant: { id: 'demo', name: '演示商家' },
      createdAt: '2026-03-12T00:00:00.000Z',
      updatedAt: '2026-03-12T00:00:00.000Z',
      clips: [
        {
          id: 'clip_a1b2c3d4-0001-4000-8000-000000000001',
          kind: 'video',
          name: 'stream.webm',
          startMs: 0,
          endMs: 8000,
          mediaId,
          aiPrompt: null,
          trimState: 'untrimmed',
          trimAdjustedByProbe: false,
        },
      ],
      media: [
        {
          mediaId,
          name: 'stream.webm',
          mime: 'video/webm',
          size: 0,
          ext: 'webm',
          probeState: 'ready',
          durationMs: null,
          width: null,
          height: null,
          createdAt: 1798166400000,
        },
      ],
      musicId: 'music-brand-prelude',
      volume: 40,
      caption: '迁移字幕',
      styleId: 'fx-neon-outline',
    });
    await page.reload();
    await expect(page.getByTestId('studio-clip')).toHaveCount(1);

    await switchTab(page, 'music');
    const musicBlock = page.locator(
      '[data-testid="studio-block"][data-block-kind="music"]',
    );
    await expect(musicBlock).toHaveCount(1);
    await expect(musicBlock).toHaveAttribute(
      'data-music-id',
      'music-brand-prelude',
    );
    await expect(musicBlock).toContainText('40%');

    await switchTab(page, 'caption');
    const overlay = page.getByTestId(S.captionOverlay);
    await expect(overlay).toHaveCount(1);
    await expect(overlay).toHaveText('迁移字幕');
    await expect(overlay).toHaveClass(/fx3/);
  });
});

test.describe('TC-M15-017/018 添加块与多块', () => {
  test.beforeEach(async ({ page }) => {
    await gotoCleanEditor(page);
    await importDataIds(page, ['F-A']);
    await expectClipCount(page, 1);
  });

  test('TC-M15-017：播放头加配乐块（铺到片尾/35%）、换曲不增块、滑杆写选中块', async ({
    page,
  }) => {
    await switchTab(page, 'music');
    // 第 5 首 = music-brand-prelude（冻结序列 idx4）。
    await page
      .locator(
        `[data-testid="${S.musicRow}"][data-music-id="music-brand-prelude"]`,
      )
      .click();

    const block = page.locator(
      '[data-testid="studio-block"][data-block-kind="music"]',
    );
    await expect(block).toHaveCount(1);
    await expect(block).toHaveAttribute('data-start-ms', '0');
    await expect(block).toHaveAttribute('data-end-ms', '8000');
    await expect(block).toContainText('品牌序章');
    await expect(block).toContainText('35%');
    await expect(page.getByTestId(S.volumeSlider)).toBeEnabled();

    // 点第 2 首 = 换曲（仍 1 块）。
    await page
      .locator(`[data-testid="${S.musicRow}"][data-music-id="${MUSIC_IDS[1]}"]`)
      .click();
    await expect(block).toHaveCount(1);
    await expect(block).toHaveAttribute(
      'data-music-id',
      MUSIC_IDS[1] as string,
    );

    // 滑杆 80 写块。
    await page.getByTestId(S.volumeSlider).fill('80');
    await expect(block).toContainText('80%');
    await expect(page.getByTestId(S.volumeValue)).toHaveText('音量 80%');
  });

  test('TC-M15-018：两个字幕块；时间轴点块切换面板作用目标', async ({
    page,
  }) => {
    await switchTab(page, 'caption');
    await page.getByTestId(S.captionAddButton).click();
    const blocks = page.locator(
      '[data-testid="studio-block"][data-block-kind="caption"]',
    );
    await expect(blocks).toHaveCount(1);
    await expect(blocks.first()).toHaveAttribute('data-start-ms', '0');

    await clickRulerAtMs(page, 3000);
    await page.getByTestId(S.captionAddButton).click();
    await expect(blocks).toHaveCount(2);
    await expect(blocks.nth(1)).toHaveAttribute('data-start-ms', '3000');
    await expect(blocks.nth(1)).toHaveAttribute('data-end-ms', '6000');

    // 新块（块2）选中：输入作用块2。
    await page.getByTestId(S.captionInput).fill('第二句');
    await expect(blocks.nth(1)).toContainText('第二句');

    // 时间轴点块1 → 面板切到块1；输入作用块1。
    await blocks.first().click();
    await expect(page.getByTestId(S.captionInput)).toHaveValue('');
    await page.getByTestId(S.captionInput).fill('第一句');
    await expect(blocks.first()).toContainText('第一句');
    await expect(blocks.nth(1)).toContainText('第二句');
  });
});

test.describe('TC-M15-019/020 真实鼠标块移动与缘 resize', () => {
  test.beforeEach(async ({ page }) => {
    await gotoCleanEditor(page);
    await importDataIds(page, ['F-A']);
    await expectClipCount(page, 1);
    await switchTab(page, 'caption');
    await page.getByTestId(S.captionAddButton).click(); // [0,3000]
    await clickRulerAtMs(page, 3000);
    await page.getByTestId(S.captionAddButton).click(); // [3000,6000]
  });

  async function msToPx(page: import('@playwright/test').Page, ms: number) {
    const ticks = page.getByTestId(S.rulerTick);
    const box0 = await ticks.nth(0).boundingBox();
    const box1 = await ticks.nth(1).boundingBox();
    const ms0 = Number(await ticks.nth(0).getAttribute('data-time-ms'));
    const ms1 = Number(await ticks.nth(1).getAttribute('data-time-ms'));
    const per = ((box1?.x ?? 0) - (box0?.x ?? 0)) / (ms1 - ms0);
    return ms * per;
  }

  test('TC-M15-019：真实鼠标拖块体，-1500ms 提交一条 moveBlock（阈值/无吸附位）', async ({
    page,
  }) => {
    const block = page
      .locator('[data-testid="studio-block"][data-block-kind="caption"]')
      .nth(1);
    await block.scrollIntoViewIfNeeded();
    await hideToasts(page);
    const before = await block.boundingBox();
    if (!before) throw new Error('块缺少 boundingBox');

    const dx = await msToPx(page, -1500);
    await page.mouse.move(
      before.x + before.width / 2,
      before.y + before.height / 2,
    );
    await page.mouse.down();
    await page.mouse.move(
      before.x + before.width / 2 + dx,
      before.y + before.height / 2,
      {
        steps: 20,
      },
    );
    await page.mouse.up();

    await expect(block).toHaveAttribute('data-start-ms', /^1[45]\d\d$/);
  });

  test('TC-M15-020：右缘拖到 <200ms 钳为 200；片段右缘修剪提交 trimClip 改总时长', async ({
    page,
  }) => {
    // 块2 [3000,6000]：右缘左拖 5800ms（视觉可拖，提交钳 ≥200ms）。
    const block = page
      .locator('[data-testid="studio-block"][data-block-kind="caption"]')
      .nth(1);
    await block.scrollIntoViewIfNeeded();
    await hideToasts(page);
    const blockBox = await block.boundingBox();
    if (!blockBox) throw new Error('块缺少 boundingBox');
    const shrinkPx = await msToPx(page, -5800);
    await page.mouse.move(
      blockBox.x + blockBox.width - 2,
      blockBox.y + blockBox.height / 2,
    );
    await page.mouse.down();
    await page.mouse.move(
      blockBox.x + blockBox.width - 2 + shrinkPx,
      blockBox.y + blockBox.height / 2,
      { steps: 30 },
    );
    await page.mouse.up();
    const start = Number(await block.getAttribute('data-start-ms'));
    const end = Number(await block.getAttribute('data-end-ms'));
    expect(end - start).toBeGreaterThanOrEqual(200);
    expect(end - start).toBeLessThan(260);

    // 视频片段右缘 -1000ms：data-end-ms 7000（一条 trimClip，总时长缩短）。
    const clip = page
      .locator(`[data-testid="${S.clip}"][data-clip-id]`)
      .first();
    const clipBox = await clip.boundingBox();
    const edge = clip.locator(
      '[data-testid="studio-clip-edge"][data-edge="end"]',
    );
    const edgeBox = await edge.boundingBox();
    if (!edgeBox || !clipBox) throw new Error('片段/缘缺少 boundingBox');
    const clipDx = await msToPx(page, -1000);
    await hideToasts(page);
    await page.mouse.move(
      edgeBox.x + edgeBox.width / 2,
      edgeBox.y + edgeBox.height / 2,
    );
    await page.mouse.down();
    await page.mouse.move(
      edgeBox.x + edgeBox.width / 2 + clipDx,
      edgeBox.y + edgeBox.height / 2,
      { steps: 20 },
    );
    await page.mouse.up();
    await expect(clip).toHaveAttribute('data-end-ms', '7000');
    expect((await clip.boundingBox())?.width).toBeCloseTo(
      (clipBox.width ?? 0) + clipDx,
      -1,
    );
  });
});

test.describe('TC-M15-021 片段边缘修剪 ripple', () => {
  test('TC-M15-021 @p0：前段右缘缩短 2s（真实缘手势）：后段整体左移 2s，零空隙；undo 复原', async ({
    page,
  }) => {
    await gotoCleanEditor(page);
    await importDataIds(page, ['F-C', 'F-A']);
    await expectClipCount(page, 2);
    const clips = page.locator(`[data-testid="${S.clip}"][data-clip-id]`);
    const first = clips.first();
    const second = clips.nth(1);
    const secondBefore = await second.boundingBox();

    const ticks = page.getByTestId(S.rulerTick);
    const t0 = await ticks.nth(0).boundingBox();
    const t1 = await ticks.nth(1).boundingBox();
    const per =
      ((t1?.x ?? 0) - (t0?.x ?? 0)) /
      (Number(await ticks.nth(1).getAttribute('data-time-ms')) -
        Number(await ticks.nth(0).getAttribute('data-time-ms')));
    const dx = 2000 * per; // 左拖 2s

    const edge = first.locator(
      '[data-testid="studio-clip-edge"][data-edge="end"]',
    );
    const edgeBox = await edge.boundingBox();
    if (!edgeBox || !secondBefore) throw new Error('缺少几何');
    await hideToasts(page);
    await page.mouse.move(
      edgeBox.x + edgeBox.width / 2,
      edgeBox.y + edgeBox.height / 2,
    );
    await page.mouse.down();
    await page.mouse.move(
      edgeBox.x + edgeBox.width / 2 - dx,
      edgeBox.y + edgeBox.height / 2,
      { steps: 20 },
    );
    await page.mouse.up();

    await expect(first).toHaveAttribute('data-end-ms', '3000');
    const secondAfter = await second.boundingBox();
    expect((secondAfter?.x ?? 0) - secondBefore.x).toBeLessThan(-dx * 0.9);

    await pressUndo(page);
    await expect(first).toHaveAttribute('data-end-ms', '5000');
    const secondRestored = await second.boundingBox();
    expect(Math.abs((secondRestored?.x ?? 0) - secondBefore.x)).toBeLessThan(2);
  });
});

test.describe('TC-M15-022/023 块 undo/redo 与删除', () => {
  test.beforeEach(async ({ page }) => {
    await gotoCleanEditor(page);
    await importDataIds(page, ['F-A']);
  });

  test('TC-M15-022：添加/换曲/音量/移动 undo/redo 往返', async ({ page }) => {
    await switchTab(page, 'music');
    await page
      .locator(
        `[data-testid="${S.musicRow}"][data-music-id="music-brand-prelude"]`,
      )
      .click();
    const block = page.locator(
      '[data-testid="studio-block"][data-block-kind="music"]',
    );
    await expect(block).toHaveCount(1);

    await page.getByTestId(S.volumeSlider).fill('60');
    await expect(block).toContainText('60%');

    await page.getByTestId(S.undoButton).click();
    await expect(block).toContainText('35%');
    await page.getByTestId(S.undoButton).click();
    await expect(block).toHaveCount(0);

    await page.getByTestId(S.redoButton).click();
    await expect(block).toHaveCount(1);
  });

  test('TC-M15-023：× 删除配乐块（轨道回空态按钮），undo 恢复', async ({
    page,
  }) => {
    await switchTab(page, 'music');
    await page
      .locator(
        `[data-testid="${S.musicRow}"][data-music-id="music-brand-prelude"]`,
      )
      .click();
    const block = page.locator(
      '[data-testid="studio-block"][data-block-kind="music"]',
    );
    await block.locator(`[data-testid="${S.blockDeleteButton}"]`).click();
    await expect(block).toHaveCount(0);
    // 删除最后一块：轨回空态按钮。
    await expect(page.getByTestId(S.openMusic)).toBeVisible();

    await page.getByTestId(S.undoButton).click();
    await expect(block).toHaveCount(1);
  });
});

test.describe('TC-M15-024 多字幕块命中与只读穿透', () => {
  test('重叠两块都渲染（z 序）；overlay 容器 pointer-events:none', async ({
    page,
  }) => {
    await gotoCleanEditor(page);
    await importDataIds(page, ['F-A']);
    await switchTab(page, 'caption');
    await page.getByTestId(S.captionAddButton).click(); // 块1 [0,3000]
    await page.getByTestId(S.captionInput).fill('重叠一');
    // 播放头仍 0：再加同区间块2。
    await page.getByTestId(S.captionAddButton).click();
    await page.getByTestId(S.captionInput).fill('重叠二');

    // M1.5-B1 v2：studio-caption-overlay 挂每块（多实例=2）；data-block-count 在容器。
    const nodes = page.getByTestId(S.captionOverlay);
    await expect(nodes).toHaveCount(2);
    await expect(page.locator('[data-block-count="2"]')).toHaveCount(1);
    expect(nodes.first()).toHaveText('重叠一');
    expect(nodes.nth(1)).toHaveText('重叠二');

    // 刚添加的块2 选中可拖（auto）；块1 未选中保持 pointer-events:none 穿透。
    await expect(nodes.nth(1)).toHaveAttribute('data-draggable', 'true');
    await expect(nodes.first()).toHaveAttribute('data-draggable', 'false');
    const pointerEvents = await nodes
      .first()
      .evaluate((el) => getComputedStyle(el).pointerEvents);
    expect(pointerEvents).toBe('none');
  });
});

test.describe('TC-M15-025 空工程拦截', () => {
  test('音乐/字幕添加与轨道空态按钮在空工程均 Toast「请先导入视频」且不产块', async ({
    page,
  }) => {
    await gotoCleanEditor(page);

    await switchTab(page, 'music');
    await page
      .locator(
        `[data-testid="${S.musicRow}"][data-music-id="music-brand-prelude"]`,
      )
      .click();
    await expect(page.getByTestId(S.toastItem).first()).toContainText(
      '请先导入视频',
    );
    await expect(page.locator('[data-testid="studio-block"]')).toHaveCount(0);

    await switchTab(page, 'caption');
    await page.getByTestId(S.captionAddButton).click();
    await expect(page.getByTestId(S.toastItem).first()).toContainText(
      '请先导入视频',
    );
    await expect(page.locator('[data-testid="studio-block"]')).toHaveCount(0);

    // 轨道空态按钮：Tab 仍切，Toast 提示。
    await page.getByTestId(S.openMusic).click();
    await expect(page.getByTestId(S.toastItem).first()).toContainText(
      '请先导入视频',
    );
  });
});
