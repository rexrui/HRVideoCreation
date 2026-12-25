/**
 * QA2-02 主路径复用动作（全部经 Q1-03 testid/身份属性；禁坐标定位目标元素）。
 * 手势序列（dnd 6px 阈值、ruler 点击换算）是操作输入，允许由 boundingBox 计算。
 * 合并后首次实跑若与最终装配 DOM 有出入，只在本文件收敛修正，spec 不改定位口径。
 */
import { expect, type Page } from '@playwright/test';

import { fixtureAbsPath, fixtureByDataId } from './manifest';
import {
  COPY,
  S,
  clip as clipLocator,
  tab as tabLocator,
  type TabId,
} from './selectors';

/** 干净起点：同源首启 → 清双 store/localStorage → reload 走真实启动恢复。 */
export async function gotoCleanEditor(page: Page): Promise<void> {
  await page.goto('/');
  await page.evaluate(async () => {
    const dbs = await indexedDB.databases?.();
    await new Promise<void>((resolve, reject) => {
      const req = indexedDB.deleteDatabase('hrvs-studio');
      req.onsuccess = () => resolve();
      req.onerror = () => reject(req.error);
      req.onblocked = () => resolve();
    });
    localStorage.clear();
    void dbs;
  });
  await page.reload();
  await expect(page.getByTestId(S.editor)).toBeVisible();
}

/** 经唯一隐藏 input 导入 fixture（setInputFiles 支持多文件，顺序即选择顺序）。 */
export async function importDataIds(
  page: Page,
  dataIds: readonly string[],
): Promise<void> {
  const paths = dataIds.map((id) => fixtureAbsPath(fixtureByDataId(id)));
  await page.locator(`[data-testid="${S.fileInput}"]`).setInputFiles(paths);
}

export async function expectClipCount(
  page: Page,
  count: number,
  timeout = 20_000,
): Promise<void> {
  await expect(page.getByTestId(S.clip)).toHaveCount(count, { timeout });
}

/** 当前 DOM 顺序的 clip id 序列（顺序断言允许读序列，禁止用 nth 当稳定引用）。 */
export async function clipIdsInDomOrder(page: Page): Promise<string[]> {
  return page.evaluate(() =>
    Array.from(
      document.querySelectorAll<HTMLElement>(
        '[data-testid="studio-clip"][data-clip-id]',
      ),
      (n) => n.dataset.clipId as string,
    ),
  );
}

export async function firstClipId(page: Page): Promise<string> {
  const id = await page
    .getByTestId(S.clip)
    .first()
    .getAttribute('data-clip-id');
  if (!id) throw new Error('首个 studio-clip 缺少 data-clip-id');
  return id;
}

export async function selectClipById(
  page: Page,
  clipId: string,
): Promise<void> {
  await clipLocator(page, clipId).click();
  await expect(clipLocator(page, clipId)).toHaveAttribute(
    'data-selected',
    'true',
  );
}

export async function switchTab(page: Page, id: TabId): Promise<void> {
  await tabLocator(page, id).click();
}

/** Inspector 裁剪：填秒值（step 0.1）→ 应用；返回应用按钮点击 Promise。 */
export async function applyTrimSeconds(
  page: Page,
  startSec: number | string,
  endSec: number | string,
): Promise<void> {
  await page.getByTestId(S.trimStartInput).fill(String(startSec));
  await page.getByTestId(S.trimEndInput).fill(String(endSec));
  await page.getByTestId(S.trimApplyButton).click();
}

/** 等待片段探测四态之一（pending/ready/unknown-duration/failed）。 */
export async function expectClipProbeState(
  page: Page,
  clipId: string,
  state: 'pending' | 'ready' | 'unknown-duration' | 'failed',
): Promise<void> {
  await expect(clipLocator(page, clipId)).toHaveAttribute(
    'data-probe-state',
    state,
    { timeout: 20_000 },
  );
}

/**
 * 真实鼠标拖拽片段 from→to（复用 timeline-dnd-interact 已验证序列）：
 * 中心按下 → 纵向 10px 越过 PointerSensor 6px 阈值 → 移到目标点 → 松手。
 * targetAlign：水平轨排序时，落到目标中心可能被判为插到其后；要排到目标之前用 'start'（左缘内 1/4）。
 */
export async function dragClipToClip(
  page: Page,
  fromId: string,
  toId: string,
  targetAlign: 'center' | 'start' = 'center',
): Promise<void> {
  const from = await clipLocator(page, fromId).boundingBox();
  const to = await clipLocator(page, toId).boundingBox();
  if (!from || !to) throw new Error('拖拽片段缺少 boundingBox（是否可见？）');
  const fx = from.x + from.width / 2;
  const fy = from.y + from.height / 2;
  const tx =
    targetAlign === 'start'
      ? to.x + Math.min(12, to.width * 0.25)
      : to.x + to.width / 2;
  const ty = to.y + to.height / 2;
  await page.mouse.move(fx, fy);
  await page.mouse.down();
  await page.mouse.move(fx, fy + 10, { steps: 5 });
  await page.mouse.move(tx, ty, { steps: 15 });
  await page.mouse.up();
}

/**
 * 跨平台撤销/重做快捷键（TC-UND-018）：
 * macOS 产品键绑定走 Meta（Cmd），Linux/Windows CI 走 Control；Playwright 修饰键按
 * 运行机派发，故按 process.platform 选择。Ctrl+Y 为三平台通用的重做别名。
 */
export async function pressUndo(page: Page): Promise<void> {
  await page.keyboard.press(
    process.platform === 'darwin' ? 'Meta+z' : 'Control+z',
  );
}
export async function pressRedo(page: Page): Promise<void> {
  await page.keyboard.press(
    process.platform === 'darwin' ? 'Meta+Shift+z' : 'Control+Shift+z',
  );
}

/**
 * 点击刻度尺到指定全局毫秒。px/ms 由相邻 data-time-ms 刻度的真实几何反推，
 * 不写死 0.056×zoom（zoom/滚动/密度变化都自适应）；y 取 ruler 中点。
 */
export async function clickRulerAtMs(page: Page, ms: number): Promise<void> {
  const ticks = page.getByTestId(S.rulerTick);
  const count = await ticks.count();
  if (count < 2) throw new Error('ruler 刻度不足 2 个，无法反推 px/ms');
  const t0 = await ticks.nth(0).boundingBox();
  const t1 = await ticks.nth(1).boundingBox();
  const ms0 = Number(await ticks.nth(0).getAttribute('data-time-ms'));
  const ms1 = Number(await ticks.nth(1).getAttribute('data-time-ms'));
  if (!t0 || !t1 || !Number.isFinite(ms0 + ms1) || ms1 === ms0) {
    throw new Error('ruler 刻度几何/data-time-ms 不可用');
  }
  const pxPerMs = (t1.x - t0.x) / (ms1 - ms0);
  const ruler = await page.getByTestId(S.ruler).boundingBox();
  if (!ruler) throw new Error('studio-ruler 无 boundingBox');
  // 刻度起点可能与 ruler 左边有偏移：以 t0 为基准换算。
  const x = t0.x + (ms - ms0) * pxPerMs;
  const y = ruler.y + ruler.height / 2;
  await page.mouse.click(x, y);
}

/** Toast 精确/正则文案出现（FB-03 在 studio-toast-item 内）。 */
export async function expectToast(
  page: Page,
  message: string | RegExp,
): Promise<void> {
  await expect(
    page.getByTestId(S.toastItem).filter({ hasText: message }).first(),
  ).toBeVisible({ timeout: 10_000 });
}

export { COPY };
