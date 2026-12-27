/**
 * M1.5-B1 画布花字拖动 E2E（PRD §B3；PdM B3 C.3；TC-M15-026/027/028）。
 *
 * 真实鼠标（page.mouse）驱动，断言冻结在 data-* 归一化属性：
 * - TC-M15-026 @p0：选中命中块可拖；4% 安全边+外接矩形钳制；中线吸附出
 *   studio-caption-guide；松手一条 moveCaptionPosition；undo 回位；
 * - TC-M15-027 @p1：拖拽中 Esc 回原位；双击重置 (0.5,0.78) 可 undo；
 *   方向键 1px / Shift 10px 每键一条；全屏后几何仍按 .edframe 归一化；
 * - TC-M15-028 @p0：未选中首击文字仅选中（不移动/不播放）；再点空白画面穿透播放。
 *
 * 全部等待走 expect/poll（播放状态 ≥10s 超时），禁止 sleep。
 * 跑生产 preview（4173）；本地连跑 3 轮：
 *   pnpm exec playwright test e2e/m15-caption-drag.spec.ts --project=chromium --repeat-each=3
 */
import { expect, test } from './qa2/qa-test';
import { S } from './qa2/selectors';
import {
  gotoCleanEditor,
  importDataIds,
  pressUndo,
  switchTab,
} from './qa2/studio-flows';

const CAPTION_TEXT = '拖动花字';
const DEFAULT_X = '0.500';
const DEFAULT_Y = '0.780';

/** 添加一个非空字幕块（Add 后新块处于选中态，播放头 0 命中 [0,3000]）。 */
async function addCaption(
  page: import('@playwright/test').Page,
): Promise<void> {
  await gotoCleanEditor(page);
  await importDataIds(page, ['F-A']);
  await switchTab(page, 'caption');
  await page.getByTestId(S.captionAddButton).click();
  await page.getByTestId(S.captionInput).fill(CAPTION_TEXT);
  await expect(page.getByTestId(S.captionOverlay)).toHaveCount(1);
  await expect(page.getByTestId(S.captionOverlay)).toBeVisible();
}

/** 块中心客户端坐标（boundingBox 中心不受 popfx scale 影响）。 */
async function blockCenter(
  page: import('@playwright/test').Page,
): Promise<{ x: number; y: number }> {
  const box = await page.getByTestId(S.captionOverlay).boundingBox();
  if (box === null) throw new Error('caption overlay 无 boundingBox');
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

/** 真实鼠标按下→相对位移→（调用方决定何时 up）。 */
async function mouseDragBy(
  page: import('@playwright/test').Page,
  dx: number,
  dy: number,
  steps = 10,
): Promise<void> {
  const start = await blockCenter(page);
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(start.x + dx, start.y + dy, { steps });
}

/** 读块几何口径：归一化中心 + offset 外接半尺寸（不受动画 transform 影响）。 */
async function readBlockGeometry(page: import('@playwright/test').Page) {
  return page.getByTestId(S.captionOverlay).evaluate((node) => {
    const el = node as HTMLElement;
    const frame = el.closest<HTMLElement>(
      '[data-testid="studio-player-frame"]',
    );
    if (frame === null) throw new Error('overlay 不在 studio-player-frame 内');
    return {
      posX: Number(el.dataset.posX),
      posY: Number(el.dataset.posY),
      halfW: el.offsetWidth / 2 / frame.clientWidth,
      halfH: el.offsetHeight / 2 / frame.clientHeight,
      frameWidth: frame.clientWidth,
      frameHeight: frame.clientHeight,
    };
  });
}

test.describe('TC-M15-026 @p0 拖拽定位/钳制/吸附/一条命令/undo', () => {
  test('中线吸附参考线；右上角近边被 4% 安全边钳制；松手提交且 undo 回位', async ({
    page,
  }) => {
    await addCaption(page);
    const block = page.getByTestId(S.captionOverlay);
    await expect(block).toHaveAttribute('data-draggable', 'true');

    const frameBox = await page.getByTestId(S.playerFrame).boundingBox();
    expect(frameBox).not.toBeNull();
    const fw = (frameBox as { width: number }).width;
    const fh = (frameBox as { height: number }).height;

    // ── 手势 1：向右 3px（中线吸附阈值 6px）、向上到 y≈0.30 ──
    await mouseDragBy(page, 3, -fh * 0.48);
    await expect(page.getByTestId('studio-caption-guide')).toHaveCount(1, {
      timeout: 5_000,
    });
    await expect(page.getByTestId('studio-caption-guide')).toHaveAttribute(
      'data-axis',
      'x',
    );
    await expect(block).toHaveAttribute('data-pos-x', DEFAULT_X);
    await page.mouse.up();
    await expect(page.getByTestId('studio-caption-guide')).toHaveCount(0);
    // 松手一条命令：x 吸附 0.5；y 离开默认 0.78。
    await expect(block).toHaveAttribute('data-pos-x', DEFAULT_X);
    expect(await block.getAttribute('data-pos-y')).not.toBe(DEFAULT_Y);
    await pressUndo(page);
    await expect(block).toHaveAttribute('data-pos-x', DEFAULT_X);
    await expect(block).toHaveAttribute('data-pos-y', DEFAULT_Y, {
      timeout: 5_000,
    });

    // ── 手势 2：拖向右上角近边缘（期望中心 0.95/0.10，被安全边+外接矩形钳回） ──
    await mouseDragBy(page, fw * 0.45, -fh * 0.68);
    const clamped = await readBlockGeometry(page);
    // 拖拽中 data 属性即钳制结果（视觉态）。
    expect(clamped.posX + clamped.halfW).toBeLessThanOrEqual(0.96 + 0.002);
    expect(clamped.posX - clamped.halfW).toBeGreaterThanOrEqual(0.04 - 0.002);
    expect(clamped.posY + clamped.halfH).toBeLessThanOrEqual(0.96 + 0.002);
    expect(clamped.posY - clamped.halfH).toBeGreaterThanOrEqual(0.04 - 0.002);
    await page.mouse.up();

    // 松手后文档态保持钳制值（data 属性不变）。
    const committed = await readBlockGeometry(page);
    expect(committed.posX).toBe(clamped.posX);
    expect(committed.posY).toBe(clamped.posY);

    // undo 一条回默认。
    await pressUndo(page);
    await expect(block).toHaveAttribute('data-pos-x', DEFAULT_X, {
      timeout: 5_000,
    });
    await expect(block).toHaveAttribute('data-pos-y', DEFAULT_Y);
  });
});

test.describe('TC-M15-027  Esc/双击重置/键盘/全屏', () => {
  test('Esc 回原位；双击回默认可 undo；方向键 1px/Shift 10px 每键一条', async ({
    page,
  }) => {
    await addCaption(page);
    const block = page.getByTestId(S.captionOverlay);

    // ── Esc：拖拽中改了视觉态，Esc 后回原位，松手不提交 ──
    await mouseDragBy(page, 90, -140);
    await expect
      .poll(async () => block.getAttribute('data-pos-x'), { timeout: 5_000 })
      .not.toBe(DEFAULT_X);
    await page.keyboard.press('Escape');
    await expect(block).toHaveAttribute('data-pos-x', DEFAULT_X);
    await expect(block).toHaveAttribute('data-pos-y', DEFAULT_Y);
    await page.mouse.up();
    await expect(block).toHaveAttribute('data-pos-x', DEFAULT_X);

    // ── 先拖到非默认位置并提交，再双击重置 ──
    await mouseDragBy(page, 80, -120);
    await page.mouse.up();
    const movedX = (await block.getAttribute('data-pos-x')) as string;
    const movedY = (await block.getAttribute('data-pos-y')) as string;
    expect(movedX).not.toBe(DEFAULT_X);

    const center = await blockCenter(page);
    await page.mouse.dblclick(center.x, center.y);
    await expect(block).toHaveAttribute('data-pos-x', DEFAULT_X, {
      timeout: 5_000,
    });
    await expect(block).toHaveAttribute('data-pos-y', DEFAULT_Y);

    // undo 重置命令 → 回到双击前位置。
    await pressUndo(page);
    await expect(block).toHaveAttribute('data-pos-x', movedX, {
      timeout: 5_000,
    });
    await expect(block).toHaveAttribute('data-pos-y', movedY);
    // 再 redo 回默认，随后键盘从默认位置微调。
    await page.keyboard.press(
      process.platform === 'darwin' ? 'Meta+Shift+z' : 'Control+Shift+z',
    );
    await expect(block).toHaveAttribute('data-pos-x', DEFAULT_X, {
      timeout: 5_000,
    });

    // ── 键盘：块仍聚焦（双击落点）；→ 1px、Shift+→ 10px，按画框像素折算 ──
    const geom0 = await readBlockGeometry(page);
    await page.keyboard.press('ArrowRight');
    const x1 = (0.5 + 1 / geom0.frameWidth).toFixed(3);
    await expect(block).toHaveAttribute('data-pos-x', x1, { timeout: 5_000 });
    // 方向键不串到 B7 播放头步进：currentMs 保持 0。
    await expect(page.getByTestId(S.time)).toHaveAttribute(
      'data-current-ms',
      '0',
    );

    const geom1 = await readBlockGeometry(page);
    await page.keyboard.press('Shift+ArrowRight');
    const x2 = (geom1.posX + 10 / geom1.frameWidth).toFixed(3);
    await expect(block).toHaveAttribute('data-pos-x', x2, { timeout: 5_000 });

    // 每键一条：undo 两次回 0.500。
    await pressUndo(page);
    await expect(block).toHaveAttribute('data-pos-x', x1, { timeout: 5_000 });
    await pressUndo(page);
    await expect(block).toHaveAttribute('data-pos-x', DEFAULT_X, {
      timeout: 5_000,
    });
  });

  test('全屏（stub）下拖拽钳制仍按 .edframe 几何正确', async ({ page }) => {
    // 与 TC-AUD-013 同口径的测试侧 Fullscreen stub（headless 无窗口管理器）。
    await page.addInitScript(() => {
      Object.defineProperty(document, 'fullscreenElement', {
        configurable: true,
        get: () =>
          (window as unknown as { __fsEl: Element | undefined }).__fsEl ?? null,
      });
      Element.prototype.requestFullscreen = function (this: Element) {
        (window as unknown as { __fsEl: Element | undefined }).__fsEl = this;
        document.dispatchEvent(new Event('fullscreenchange'));
        return Promise.resolve();
      };
      document.exitFullscreen = function () {
        (window as unknown as { __fsEl: Element | undefined }).__fsEl =
          undefined;
        document.dispatchEvent(new Event('fullscreenchange'));
        return Promise.resolve();
      };
    });
    await addCaption(page);
    const block = page.getByTestId(S.captionOverlay);

    await page.getByTestId(S.fullscreenButton).click();
    await expect(page.getByTestId(S.playerStage)).toHaveAttribute(
      'data-fullscreen',
      'true',
      { timeout: 10_000 },
    );

    const frameBox = await page.getByTestId(S.playerFrame).boundingBox();
    const fw = (frameBox as { width: number }).width;
    const fh = (frameBox as { height: number }).height;
    await mouseDragBy(page, fw * 0.45, -fh * 0.68);
    const geom = await readBlockGeometry(page);
    expect(geom.posX + geom.halfW).toBeLessThanOrEqual(0.96 + 0.002);
    expect(geom.posY - geom.halfH).toBeGreaterThanOrEqual(0.04 - 0.002);
    await page.mouse.up();

    await page.evaluate(() => document.exitFullscreen());
    await expect(page.getByTestId(S.playerStage)).toHaveAttribute(
      'data-fullscreen',
      'false',
      { timeout: 10_000 },
    );
    await expect(block).toBeVisible();
  });
});

test.describe('TC-M15-028 @p0 首次点文字仅选中；未选中穿透仍播放', () => {
  test('首击不播放/不移动只选中；再点空白画面切换播放', async ({
    page,
    qa,
  }) => {
    await addCaption(page);

    // 刷新清掉会话选中态（块/文本经自动保存恢复，选中是会话态不持久化）。
    await expect
      .poll(
        async () => {
          const rows = await qa.idb.getAll<Record<string, unknown>>('projects');
          return rows.find((row) => row.id === '__current__')?.schemaVersion;
        },
        { timeout: 15_000 },
      )
      .toBe(2);
    await page.reload();
    await expect(page.getByTestId(S.editor)).toBeVisible();
    const block = page.getByTestId(S.captionOverlay);
    await expect(block).toHaveCount(1);
    await expect(block).toBeVisible();
    await expect(block).toHaveAttribute('data-draggable', 'false');
    await expect(block).toHaveAttribute('data-selected', 'false');

    const playButton = page.getByTestId(S.playButton);
    await expect(playButton).toHaveAttribute('data-play-state', 'paused', {
      timeout: 10_000,
    });

    // 首次点文字（真实坐标；未选中块 pointer-events:none，事件落到画面）：
    // capture 收口仅选中，不切换播放、不改位置。
    const center = await blockCenter(page);
    await page.mouse.click(center.x, center.y);
    await expect(block).toHaveAttribute('data-selected', 'true', {
      timeout: 10_000,
    });
    await expect(block).toHaveAttribute('data-draggable', 'true');
    await expect(block).toHaveAttribute('data-pos-x', DEFAULT_X);
    await expect(block).toHaveAttribute('data-pos-y', DEFAULT_Y);
    await expect(playButton).toHaveAttribute('data-play-state', 'paused');

    // 再点画面空白（块矩形外的画框上部）：穿透到舞台 → 播放。
    const frameBox = await page.getByTestId(S.playerFrame).boundingBox();
    const emptyX =
      (frameBox as { x: number; width: number }).x +
      (frameBox as { width: number }).width / 2;
    const emptyY =
      (frameBox as { y: number }).y +
      (frameBox as { height: number }).height * 0.12;
    await page.mouse.click(emptyX, emptyY);
    await expect(playButton).toHaveAttribute('data-play-state', 'playing', {
      timeout: 10_000,
    });

    // 收尾：再点同一空白暂停，避免播放到结尾产生跨用例副作用。
    await page.mouse.click(emptyX, emptyY);
    await expect(playButton).toHaveAttribute('data-play-state', 'paused', {
      timeout: 10_000,
    });
  });
});
