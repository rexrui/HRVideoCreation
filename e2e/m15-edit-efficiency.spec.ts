/**
 * M1.5-A3 E2E（PRD §B5/§B7；TC-M15-033/034/039/040）。
 *
 * - TC-M15-033 @p0：去「视频拼接」Tab，工具轨恰 5 Tab，data-edtool 保留 0/3/4/5、1 不复用；
 * - TC-M15-034：冻结空态文案不动、Cut 面板拼接心智说明、多段导入首尾相接；
 * - TC-M15-039 @p0：B7 八项快捷键族（真实 page.keyboard，参考 TC-UND-018 手法）；
 * - TC-M15-040：播放头自动滚动跟随（70% 触发、保持 30%、手动横滚本次暂停、重播恢复）。
 *
 * 跑生产 preview（4173，三通道）。快捷键修饰键按运行平台派发（同 studio-flows/pressUndo）。
 */
import { expect, test } from './qa2/qa-test';
import { S } from './qa2/selectors';
import {
  clickRulerAtMs,
  expectClipCount,
  gotoCleanEditor,
  importDataIds,
  switchTab,
} from './qa2/studio-flows';

const MOD = process.platform === 'darwin' ? 'Meta' : 'Control';

/**
 * body/刻度尺焦点：点击非 focusable 的刻度尺后键盘事件目标为 body。
 * 时间轴主体在轨道行高于可视区时会纵向溢出，Playwright 点击块会把主体
 * 纵向滚动到底（刻度尺与工具条重叠），先复位 scrollTop 再按真实几何点击。
 */
async function focusBodyViaRuler(
  page: import('@playwright/test').Page,
  ms = 0,
): Promise<void> {
  await page.getByTestId(S.timelineBody).evaluate((el) => {
    el.scrollTop = 0;
  });
  await clickRulerAtMs(page, ms);
}

async function currentMs(
  page: import('@playwright/test').Page,
): Promise<number> {
  const raw = await page.getByTestId(S.time).getAttribute('data-current-ms');
  return Number(raw);
}

async function playState(
  page: import('@playwright/test').Page,
): Promise<string> {
  const state = await page
    .getByTestId(S.playButton)
    .getAttribute('data-play-state');
  return state ?? '';
}

async function bodyScrollLeft(
  page: import('@playwright/test').Page,
): Promise<number> {
  return page.getByTestId(S.timelineBody).evaluate((el) => el.scrollLeft);
}

async function bodyWidth(
  page: import('@playwright/test').Page,
): Promise<number> {
  return page.getByTestId(S.timelineBody).evaluate((el) => el.clientWidth);
}

/** 播放头相对时间轴视口左缘的像素横坐标。 */
async function playheadOffsetPx(
  page: import('@playwright/test').Page,
): Promise<number> {
  return page.evaluate(() => {
    const body = document.querySelector<HTMLElement>(
      '[data-testid="studio-timeline-body"]',
    );
    const head = document.querySelector<HTMLElement>(
      '[data-testid="studio-playhead"]',
    );
    if (!body || !head) return Number.NaN;
    // 原点取粘性「轨道标签」列右缘（时间轴坐标原点）：标签列 sticky left:0
    // 占 68px 文档流，播放头在 .main 内按时间定位；直接对 body 左边测量会把
    // 该槽宽计入（M1.5-A2 跑批定位的 A3 测量口径修正）。
    const labels = body.querySelector<HTMLElement>('[class*="labels"]');
    const gutter = labels ? labels.getBoundingClientRect().width : 0;
    return (
      head.getBoundingClientRect().left -
      body.getBoundingClientRect().left -
      gutter
    );
  });
}

test.describe('TC-M15-033 @p0 去「视频拼接」Tab（FR-M15-05）', () => {
  test('恰 5 Tab：顺序/文案/data-studio-tab/data-edtool；无 join；逐一切换标题', async ({
    page,
  }) => {
    await gotoCleanEditor(page);
    const rail = page.getByTestId(S.toolRail);
    const buttons = rail.locator('button');
    await expect(buttons).toHaveCount(5);

    const expected = [
      { id: 'materials', label: '素材', edTool: null },
      { id: 'cut', label: '视频剪辑', edTool: '0' },
      { id: 'ai', label: 'AI素材', edTool: '3' },
      { id: 'music', label: '音频', edTool: '4' },
      { id: 'caption', label: '动态字幕', edTool: '5' },
    ] as const;

    for (const item of expected) {
      const button = rail.locator(`button[data-studio-tab="${item.id}"]`);
      await expect(button).toHaveText(item.label);
      if (item.edTool === null) {
        await expect(button).not.toHaveAttribute('data-edtool');
      } else {
        await expect(button).toHaveAttribute('data-edtool', item.edTool);
      }
    }

    // M15-T2 退役锚点：join 按钮与 data-edtool=1 均不存在。
    await expect(rail.locator('button[data-studio-tab="join"]')).toHaveCount(0);
    await expect(rail.locator('button[data-edtool="1"]')).toHaveCount(0);

    // 逐一切换标题正确，非素材 Tab 挂 studio-panel-<id>。
    await switchTab(page, 'cut');
    await expect(page.getByTestId(S.libraryTitle)).toHaveText('视频剪辑');
    await expect(page.getByTestId('studio-panel-cut')).toBeVisible();
    await switchTab(page, 'ai');
    await expect(page.getByTestId(S.libraryTitle)).toHaveText('AI视频素材生成');
    await switchTab(page, 'music');
    await expect(page.getByTestId(S.libraryTitle)).toHaveText('音频');
    await switchTab(page, 'caption');
    await expect(page.getByTestId(S.libraryTitle)).toHaveText('动态字幕');
    await switchTab(page, 'materials');
    await expect(page.getByTestId(S.materialView)).toBeVisible();
  });
});

test.describe('TC-M15-034 拼接心智迁移文案', () => {
  test('空轨/素材库冻结文案不动；Cut 面板含首尾相接说明；多文件导入首尾相接', async ({
    page,
  }) => {
    await gotoCleanEditor(page);

    await expect(page.getByTestId(S.dropHint)).toHaveText(
      '将视频素材拖拽到这里，开启剪辑',
    );
    await expect(page.getByTestId(S.libraryEmpty)).toHaveText(
      '导入视频后，可预览、剪辑或拼接素材',
    );

    await switchTab(page, 'cut');
    await expect(page.getByTestId(S.editJoinHint)).toHaveText(
      /导入多段视频即自动首尾相接.*拖动片段可调整顺序/,
    );

    // 多文件导入：2 段首尾相接，总时长=8+12.3s（data-total-ms 毫秒投影）。
    await importDataIds(page, ['F-A', 'F-B']);
    await expectClipCount(page, 2);
    await expect(page.getByTestId(S.time)).toHaveAttribute(
      'data-total-ms',
      '20300',
    );
    const starts = await page
      .getByTestId(S.clip)
      .evaluateAll((nodes) =>
        nodes.map((n) => Number(n.getAttribute('data-start-ms'))),
      );
    expect(starts).toEqual([0, 0]);
  });
});

test.describe('TC-M15-039 @p0 B7 编辑效率快捷键族', () => {
  test.beforeEach(async ({ page }) => {
    await gotoCleanEditor(page);
    await importDataIds(page, ['F-A', 'F-B']);
    await expectClipCount(page, 2);
  });

  test('空格/K 播放暂停；J/L 与 ↑/↓ 上下段（夹紧不循环）', async ({ page }) => {
    const video = page.getByTestId(S.playerVideo);
    await expect
      .poll(() => video.evaluate((el) => (el as HTMLVideoElement).readyState), {
        timeout: 15_000,
      })
      .toBeGreaterThanOrEqual(1);
    await focusBodyViaRuler(page, 0);

    await page.keyboard.press('Space');
    await expect(page.getByTestId(S.playButton)).toHaveAttribute(
      'data-play-state',
      'playing',
      { timeout: 10_000 },
    );
    await page.keyboard.press('Space');
    await expect(page.getByTestId(S.playButton)).toHaveAttribute(
      'data-play-state',
      'paused',
      { timeout: 10_000 },
    );
    await page.keyboard.press('k');
    await expect(page.getByTestId(S.playButton)).toHaveAttribute(
      'data-play-state',
      'playing',
      { timeout: 10_000 },
    );
    await page.keyboard.press('k');
    await expect(page.getByTestId(S.playButton)).toHaveAttribute(
      'data-play-state',
      'paused',
      { timeout: 10_000 },
    );

    // 选中第 2 段，J/↑ 回第 1 段，L/↓ 到第 2 段；首段 J 夹紧不循环。
    const ids = await page
      .getByTestId(S.clip)
      .evaluateAll((nodes) =>
        nodes.map((n) => n.getAttribute('data-clip-id') as string),
      );
    await page.locator(`[data-clip-id="${ids[1]}"]`).click();
    await page.keyboard.press('j');
    await expect(page.locator(`[data-clip-id="${ids[0]}"]`)).toHaveAttribute(
      'data-selected',
      'true',
    );
    await page.keyboard.press('l');
    await expect(page.locator(`[data-clip-id="${ids[1]}"]`)).toHaveAttribute(
      'data-selected',
      'true',
    );
    await page.keyboard.press('ArrowUp');
    await expect(page.locator(`[data-clip-id="${ids[0]}"]`)).toHaveAttribute(
      'data-selected',
      'true',
    );
    await page.keyboard.press('j');
    await expect(page.locator(`[data-clip-id="${ids[0]}"]`)).toHaveAttribute(
      'data-selected',
      'true',
    );
    await page.keyboard.press('ArrowDown');
    await expect(page.locator(`[data-clip-id="${ids[1]}"]`)).toHaveAttribute(
      'data-selected',
      'true',
    );
    await page.keyboard.press('l');
    await expect(page.locator(`[data-clip-id="${ids[1]}"]`)).toHaveAttribute(
      'data-selected',
      'true',
    );
    // 切段只定位不自动播放
    expect(await playState(page)).not.toBe('playing');
  });

  test('Ctrl/Cmd+B 播放位置分割；Delete 块优先于片段', async ({ page }) => {
    await focusBodyViaRuler(page, 2000);
    await page.keyboard.press(`${MOD}+b`);
    await expectClipCount(page, 3);

    // 配乐块：音频 Tab 点第 1 行加块（播放头位置），Delete 删块不删片段。
    await switchTab(page, 'music');
    await page.locator(`[data-testid="${S.musicRow}"]`).first().click();
    const block = page.locator(
      `[data-testid="${S.block}"][data-block-kind="music"]`,
    );
    await expect(block).toHaveCount(1);
    await block.click();
    await focusBodyViaRuler(page, 2000);
    await page.keyboard.press('Delete');
    await expect(block).toHaveCount(0);
    await expectClipCount(page, 3);

    // 无块选中：Delete 删选中视频片段。
    await page
      .locator(`[data-testid="${S.clip}"][data-selected="true"]`)
      .click();
    await focusBodyViaRuler(page, 2000);
    await page.keyboard.press('Delete');
    await expectClipCount(page, 2);
  });

  test('←/→ 100ms、Shift 10ms 步进（1ms 容差），钳制 [0,total]；只 seek 不播放', async ({
    page,
  }) => {
    await focusBodyViaRuler(page, 2000);
    expect(await currentMs(page)).toBe(2000);

    await page.keyboard.press('ArrowRight');
    expect(await currentMs(page)).toBe(2100);
    await page.keyboard.press('ArrowLeft');
    expect(await currentMs(page)).toBe(2000);
    await page.keyboard.press('Shift+ArrowRight');
    expect(await currentMs(page)).toBe(2010);
    await page.keyboard.press('Shift+ArrowLeft');
    expect(await currentMs(page)).toBe(2000);

    // 右缘钳制到 totalMs：连续 → 步进直到不再增加，最终必为 data-total-ms。
    let prev = -1;
    let cur = await currentMs(page);
    while (cur > prev && cur < 20_300) {
      prev = cur;
      await page.keyboard.press('ArrowRight');
      cur = await currentMs(page);
    }
    expect(cur).toBe(20_300);
    expect(await playState(page)).not.toBe('playing');
  });

  test('Ctrl/Cmd+滚轮以指针为锚缩放（步长 0.25，范围 0.5–4）', async ({
    page,
  }) => {
    const body = page.getByTestId(S.timelineBody);
    const box = await body.boundingBox();
    expect(box).not.toBeNull();
    await page.mouse.move(
      (box as { x: number; width: number }).x +
        (box as { x: number; width: number }).width * 0.5,
      (box as { y: number; height: number }).y +
        (box as { y: number; height: number }).height * 0.5,
    );
    const zoomValue = async (): Promise<string> =>
      page
        .getByTestId(S.zoomSlider)
        .evaluate((el) => (el as HTMLInputElement).value);
    expect(await zoomValue()).toBe('1');

    await page.keyboard.down(MOD);
    await page.mouse.wheel(0, -100);
    await page.keyboard.up(MOD);
    await expect.poll(zoomValue, { timeout: 5_000 }).toMatch(/1\.25|1,25/);

    // 连续放大到顶 4 后不再变化。
    await page.keyboard.down(MOD);
    for (let i = 0; i < 20; i += 1) {
      await page.mouse.wheel(0, -100);
    }
    await page.keyboard.up(MOD);
    await expect.poll(zoomValue, { timeout: 5_000 }).toBe('4');
  });

  test('双击刻度尺=seek+播放；双击片段=选中+起点播放', async ({ page }) => {
    const ruler = page.getByTestId(S.ruler);
    const rulerBox = await ruler.boundingBox();
    const ticks = page.getByTestId(S.rulerTick);
    const t0 = await ticks.nth(0).boundingBox();
    const t1 = await ticks.nth(1).boundingBox();
    const ms0 = Number(await ticks.nth(0).getAttribute('data-time-ms'));
    const ms1 = Number(await ticks.nth(1).getAttribute('data-time-ms'));
    const pxPerMs = (t1!.x - t0!.x) / (ms1 - ms0);
    const x2s = t0!.x + (2000 - ms0) * pxPerMs;

    await page.mouse.dblclick(x2s, rulerBox!.y + rulerBox!.height / 2);
    await expect(page.getByTestId(S.playButton)).toHaveAttribute(
      'data-play-state',
      'playing',
      { timeout: 10_000 },
    );
    await expect
      .poll(() => currentMs(page), { timeout: 3_000 })
      .toBeGreaterThanOrEqual(1900);
    await page.keyboard.press('Space'); // 暂停
    await expect(page.getByTestId(S.playButton)).toHaveAttribute(
      'data-play-state',
      'paused',
      { timeout: 10_000 },
    );

    // 双击第 2 段：选中 + 定位全局起点 8000 + 播放。
    const ids = await page
      .getByTestId(S.clip)
      .evaluateAll((nodes) =>
        nodes.map((n) => n.getAttribute('data-clip-id') as string),
      );
    const clip2 = page.locator(`[data-clip-id="${ids[1]}"]`);
    const cb = await clip2.boundingBox();
    await page.mouse.dblclick(cb!.x + cb!.width / 2, cb!.y + cb!.height / 2);
    await expect(clip2).toHaveAttribute('data-selected', 'true');
    await expect
      .poll(() => currentMs(page), { timeout: 3_000 })
      .toBeGreaterThanOrEqual(7900);
    await expect(page.getByTestId(S.playButton)).toHaveAttribute(
      'data-play-state',
      'playing',
      { timeout: 10_000 },
    );
  });

  test('边缘 ew-resize 光标（片段/块）与块体 grab', async ({ page }) => {
    const clipCursor = await page
      .locator(`[data-testid="${S.clipEdge}"][data-edge="start"]`)
      .first()
      .evaluate((el) => getComputedStyle(el).cursor);
    expect(clipCursor).toBe('ew-resize');

    await switchTab(page, 'music');
    await page.locator(`[data-testid="${S.musicRow}"]`).first().click();
    const blockEdgeCursor = await page
      .locator(`[data-testid="${S.blockResize}"][data-edge="start"]`)
      .first()
      .evaluate((el) => getComputedStyle(el).cursor);
    expect(blockEdgeCursor).toBe('ew-resize');
    const blockCursor = await page
      .locator(`[data-testid="${S.block}"]`)
      .first()
      .evaluate((el) => getComputedStyle(el).cursor);
    expect(blockCursor).toBe('grab');
    await switchTab(page, 'materials');
  });

  test('时间码 MM:SS.s 文本 + data-current-ms/data-total-ms 毫秒属性', async ({
    page,
  }) => {
    await focusBodyViaRuler(page, 1500);
    const time = page.getByTestId(S.time);
    await expect(time).toHaveAttribute('data-current-ms', '1500');
    await expect(time).toHaveAttribute('data-total-ms', '20300');
    const text = (await time.textContent()) ?? '';
    expect(text).toMatch(/\d{2}:\d{2}\.\d\s*\/\s*\d{2}:\d{2}\.\d/);
    expect(text).toContain('00:01.5');
  });

  test('让位：文本输入时空格不播放；片段排序 Space 激活中不触发快捷键', async ({
    page,
  }) => {
    // 作品名输入框聚焦：输入空格不切换播放。
    await page.getByTestId(S.projectName).dblclick();
    const nameInput = page.getByTestId(S.projectNameInput);
    await nameInput.waitFor({ state: 'visible' });
    await nameInput.fill('演示');
    await page.keyboard.press('Space');
    expect(await playState(page)).not.toBe('playing');
    await page.keyboard.press('Enter');

    // dnd-kit 键盘排序 Space 激活（片段按钮聚焦）：全局播放让位，Esc 取消手势。
    const clip = page.locator(`[data-testid="${S.clip}"]`).first();
    await clip.click();
    await page.keyboard.press('Space');
    expect(await playState(page)).not.toBe('playing');
    await page.keyboard.press('Escape');
  });
});

test.describe('TC-M15-040 播放头自动滚动跟随（B7-7）', () => {
  test('越过 70% 自动保持 30%；播放中手动横滚本次暂停跟随；重播恢复', async ({
    page,
  }) => {
    await gotoCleanEditor(page);
    // 12.3s 两段共 24.6s，给 4× 缩放下的跟随/暂停/恢复留足播放时长。
    await importDataIds(page, ['F-B', 'F-B']);
    await expectClipCount(page, 2);

    const video = page.getByTestId(S.playerVideo);
    await expect
      .poll(() => video.evaluate((el) => (el as HTMLVideoElement).readyState), {
        timeout: 15_000,
      })
      .toBeGreaterThanOrEqual(1);

    // 4× 缩放（滑杆受控），点击刻度尺 0 并播放。
    await page.getByTestId(S.zoomSlider).fill('4');
    await clickRulerAtMs(page, 0);
    await page.keyboard.press('Space');
    await expect(page.getByTestId(S.playButton)).toHaveAttribute(
      'data-play-state',
      'playing',
      { timeout: 10_000 },
    );

    const width = await bodyWidth(page);
    // 跟随触发：scrollLeft 离开 0。
    await expect
      .poll(async () => (await bodyScrollLeft(page)) > 0, {
        timeout: 12_000,
      })
      .toBeTruthy();
    // 触发是越 70% 后一次性回写到 30%，随后播放头继续推进：以 100ms 密采样轮询
    // 捕获回写后的稳定窗口（容差到 45%），避免单帧测量竞态（A3 flake 加固；禁 sleep）。
    await expect
      .poll(() => playheadOffsetPx(page), {
        timeout: 8_000,
        intervals: [100],
      })
      .toBeLessThan(width * 0.45);
    expect(await playheadOffsetPx(page)).toBeGreaterThan(0);

    // 用户手动向左横滚（deltaX 负值 → scrollLeft 减小、播放头右移），暂停本次跟随。
    const bodyBox = (await page.getByTestId(S.timelineBody).boundingBox()) as {
      x: number;
      y: number;
    };
    await page.mouse.move(bodyBox.x + 200, bodyBox.y + 30);
    await page.mouse.wheel(-300, 0);
    // 用真实播放推进作为时钟：先让滚轮平滑滚动落定（≥400ms 媒体时间）再取基线。
    const msWheel = await currentMs(page);
    await expect
      .poll(() => currentMs(page), { timeout: 8_000 })
      .toBeGreaterThan(msWheel + 400);
    const scrollBase = await bodyScrollLeft(page);
    // 播放头再推进 ≥1200ms（4× 缩放≈269px）：若跟随未暂停，scrollLeft 会明显跳变。
    const msBase = await currentMs(page);
    await expect
      .poll(() => currentMs(page), { timeout: 8_000 })
      .toBeGreaterThan(msBase + 1200);
    expect(Math.abs((await bodyScrollLeft(page)) - scrollBase)).toBeLessThan(
      100,
    );

    // 暂停再播放：跟随恢复（播放头越过 70% 立即重定位到 30%，scrollLeft 明显跳回）。
    await page.keyboard.press('Space');
    await expect(page.getByTestId(S.playButton)).toHaveAttribute(
      'data-play-state',
      'paused',
      { timeout: 10_000 },
    );
    await page.keyboard.press('Space');
    await expect(page.getByTestId(S.playButton)).toHaveAttribute(
      'data-play-state',
      'playing',
      { timeout: 10_000 },
    );
    await expect
      .poll(async () => (await bodyScrollLeft(page)) > scrollBase + 50, {
        timeout: 8_000,
      })
      .toBeTruthy();
    await expect
      .poll(() => playheadOffsetPx(page), {
        timeout: 8_000,
        intervals: [100],
      })
      .toBeLessThan(width * 0.45);

    await page.keyboard.press('Space');
  });
});
