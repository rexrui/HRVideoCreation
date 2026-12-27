/**
 * DEV2-02 R-P1-008 真实时间轴交互 E2E（G1 必带举证；FR-08-4/5/6/8；TC-TL-002~007）。
 *
 * 与 DEV5-01 dnd-probe.spec.ts 同性质（专用验证宿 + 真实 Chromium 鼠标/键盘），
 * 但验证对象是 features/timeline 的真实 TimelineKernel 命令链：
 * - 宿页面在 apps/web/src/features/timeline/harness/timeline-harness.html，
 *   由本 spec 的 in-spec Vite dev server 提供（独立端口，不碰生产 App/bootstrap）；
 * - 生产 `pnpm preview`（4173）webServer 仍由 playwright.config 启动，互不影响；
 * - DEV5-04 把 TimelineKernel 挂进 /#editor 后，QA2-02 可直接复用本文件的
 *   testid/手势序列迁移到生产宿（Q1-03 TL-* 选择器不变）。
 *
 * 取证重点（Q1-03 §1.5 / R-P1-008）：拖拽中被拖 DOM 节点不重建（expando 标记 +
 * ElementHandle 连接性）、拖拽期零命令（仅落点一条 reorderClips）、6px 阈值、
 * 键盘完整一轮、Esc 零写入、100 片段虚拟化有界、播放 tick 不被拖拽打断。
 */
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { createServer } from 'vite';
import type { ViteDevServer } from 'vite';

const WEB_ROOT = `${process.cwd()}/apps/web`;
const HARNESS_PATH = '/src/features/timeline/harness/timeline-harness.html';

const CLIP_PREFIX = 'clip_00000000-0000-4000-8000-';
const C1 = `${CLIP_PREFIX}000000000001`;
const C2 = `${CLIP_PREFIX}000000000002`;
const C3 = `${CLIP_PREFIX}000000000003`;

const CLIP_MIME = 'application/x-studio-clip';
const MATERIAL_MIME = 'application/x-studio-material';

interface HarnessSurface {
  getClipIds(): string[];
  getClipCount(): number;
  getHistoryPastDepth(): number;
  getPlayheadMs(): number;
  getSelectedClipId(): string | null;
  simulatePlayback(running: boolean): void;
  seekPlayhead(globalMs: number): void;
  getLastDrop(): {
    kind: 'file' | 'material';
    materialId?: string;
    fileCount?: number;
    firstName?: string;
  } | null;
}

interface HarnessWindow extends Window {
  __timelineHarness?: HarnessSurface;
}

let server: ViteDevServer | undefined;
let harnessOrigin = '';
let pageErrors: string[] = [];

test.beforeAll(async () => {
  const devServer = await createServer({
    root: WEB_ROOT,
    configFile: `${WEB_ROOT}/vite.config.ts`,
    logLevel: 'error',
    server: { host: '127.0.0.1', port: 0, strictPort: false },
  });
  await devServer.listen();
  const address = devServer.httpServer?.address();
  if (
    address === null ||
    address === undefined ||
    typeof address === 'string'
  ) {
    throw new Error('timeline harness dev server 未取得临时端口');
  }
  server = devServer;
  harnessOrigin = `http://127.0.0.1:${address.port}`;
});

test.afterAll(async () => {
  await server?.close();
});

test.beforeEach(async ({ page }) => {
  pageErrors = [];
  page.on('pageerror', (error) => {
    pageErrors.push(error.message);
  });
});

test.afterEach(async () => {
  // 拖拽/FSM 链路不得有未捕获异常（NFR 红线的 E2E 侧取证）。
  expect(pageErrors).toEqual([]);
});

async function openHarness(page: Page, clips?: number): Promise<void> {
  const suffix = clips === undefined ? '' : `?clips=${clips}`;
  await page.goto(`${harnessOrigin}${HARNESS_PATH}${suffix}`);
  await expect(page.getByTestId('studio-timeline')).toBeVisible();
  await expect(page.getByTestId('studio-clip').first()).toBeVisible();
}

async function getClipIds(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const harness = (window as HarnessWindow).__timelineHarness;
    if (harness === undefined) {
      throw new Error('window.__timelineHarness 未挂载');
    }
    return harness.getClipIds();
  });
}

async function getHistoryDepth(page: Page): Promise<number> {
  return page.evaluate(() => {
    const harness = (window as HarnessWindow).__timelineHarness;
    return harness === undefined ? -1 : harness.getHistoryPastDepth();
  });
}

async function clipBox(
  page: Page,
  clipId: string,
): Promise<{ x: number; y: number; width: number; height: number }> {
  const locator = page.locator(
    `[data-testid="studio-clip"][data-clip-id="${clipId}"]`,
  );
  await locator.waitFor({ state: 'visible' });
  const box = await locator.boundingBox();
  if (box === null) {
    throw new Error(`片段 ${clipId} 无 boundingBox`);
  }
  return box;
}

/** 真实鼠标手势：移到片段中心 → 按下 → 越 6px 阈值 → 移到目标中心（不松手）。 */
async function pressAndDragToward(
  page: Page,
  fromId: string,
  toId: string,
): Promise<{ fromX: number; fromY: number; toX: number; toY: number }> {
  const from = await clipBox(page, fromId);
  const to = await clipBox(page, toId);
  const fromX = from.x + from.width / 2;
  const fromY = from.y + from.height / 2;
  const toX = to.x + to.width / 2;
  const toY = to.y + to.height / 2;

  await page.mouse.move(fromX, fromY);
  await page.mouse.down();
  // 先沿纵向移动 10px：越过 PointerSensor 的 6px 激活阈值（点击不误排）。
  await page.mouse.move(fromX, fromY + 10, { steps: 5 });
  await page.mouse.move(toX, toY, { steps: 15 });
  return { fromX, fromY, toX, toY };
}

test.describe('R-P1-008 真实片段拖拽（多片段/键盘/100 片段）', () => {
  test('TC-TL-006：鼠标拖拽片段3→片段1：顺序 3,1,2、选中跟随、被拖 DOM 不重建、落点一条历史', async ({
    page,
  }) => {
    await openHarness(page, 3);
    expect(await getClipIds(page)).toEqual([C1, C2, C3]);

    // Q1-03 §1.5 取证前提：拖拽前在被拖节点上打 expando 标记并持有句柄。
    const sourceHandle = await page
      .locator(`[data-testid="studio-clip"][data-clip-id="${C3}"]`)
      .elementHandle();
    await sourceHandle.evaluate((node) => {
      (node as HTMLElement & { __probeMark?: string }).__probeMark =
        'same-dom-node';
    });

    await pressAndDragToward(page, C3, C1);

    // 拖拽进行中：被拖片段挂 data-dnd-state="dragging"，独立指示线可见。
    const draggingClip = page.locator(
      `[data-testid="studio-clip"][data-clip-id="${C3}"]`,
    );
    await expect(draggingClip).toHaveAttribute('data-dnd-state', 'dragging');
    await expect(page.getByTestId('studio-drop-indicator')).toBeVisible();

    await page.mouse.up();

    // 落点提交：顺序变为 3,1,2；选中跟随被拖片段；恰好一条历史。
    await expect.poll(async () => getClipIds(page)).toEqual([C3, C1, C2]);
    expect(await getHistoryDepth(page)).toBe(1);
    await expect(
      page.locator(`[data-testid="studio-clip"][data-clip-id="${C3}"]`),
    ).toHaveAttribute('data-selected', 'true');

    // R-P1-008 核心证据：同一 DOM 节点仍连接且 expando 标记保留（未重建）。
    const afterLocator = page.locator(
      `[data-testid="studio-clip"][data-clip-id="${C3}"]`,
    );
    await expect(afterLocator).toHaveCount(1);
    const mark = await afterLocator.evaluate(
      (node) => (node as HTMLElement & { __probeMark?: string }).__probeMark,
    );
    expect(mark).toBe('same-dom-node');
    expect(await sourceHandle.evaluate((node) => node.isConnected)).toBe(true);

    // 一条撤销恢复原顺序（一条 reorderClips 可撤销）。
    await page.getByTestId('studio-undo-button').click();
    await expect.poll(async () => getClipIds(page)).toEqual([C1, C2, C3]);
    expect(await getHistoryDepth(page)).toBe(0);
  });

  test('R-P1-008：轻点移动 <6px 不触发排序/不入历史，仅选中', async ({
    page,
  }) => {
    await openHarness(page, 3);
    const box = await clipBox(page, C2);
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;

    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + 3, y, { steps: 2 }); // 未越 6px 阈值
    await page.mouse.up();

    expect(await getClipIds(page)).toEqual([C1, C2, C3]);
    expect(await getHistoryDepth(page)).toBe(0);
    await expect(
      page.locator(`[data-testid="studio-clip"][data-clip-id="${C2}"]`),
    ).toHaveAttribute('data-selected', 'true');
  });

  test('R-P1-008：拖到自身原地放下 = no-op，文档与历史不变', async ({
    page,
  }) => {
    await openHarness(page, 3);
    const box = await clipBox(page, C2);
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;

    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + 12, y, { steps: 6 }); // 越过阈值激活
    await page.mouse.move(x, y, { steps: 6 }); // 回到自身
    await page.mouse.up();

    expect(await getClipIds(page)).toEqual([C1, C2, C3]);
    expect(await getHistoryDepth(page)).toBe(0);
  });

  test('R-P1-008：鼠标拖拽中按 Esc 取消，零命令/零历史，指示线移除', async ({
    page,
  }) => {
    await openHarness(page, 3);
    await pressAndDragToward(page, C1, C2);
    await expect(page.getByTestId('studio-drop-indicator')).toBeVisible();

    await page.keyboard.press('Escape');
    await page.mouse.up();

    expect(await getClipIds(page)).toEqual([C1, C2, C3]);
    expect(await getHistoryDepth(page)).toBe(0);
    await expect(page.getByTestId('studio-drop-indicator')).toHaveCount(0);
    await expect(
      page.locator(`[data-testid="studio-clip"][data-clip-id="${C1}"]`),
    ).toHaveAttribute('data-dnd-state', 'idle');
  });

  test('TC-TL-006 键盘路径：聚焦片段 → Space 拾起 → ArrowRight → Space 放下，完成一轮排序', async ({
    page,
  }) => {
    await openHarness(page, 3);
    const first = page.locator(
      `[data-testid="studio-clip"][data-clip-id="${C1}"]`,
    );
    await first.focus();

    await page.keyboard.press('Space');
    await page.keyboard.press('ArrowRight');
    const indicator = page.getByTestId('studio-drop-indicator');
    await expect(indicator).toBeVisible();
    await expect(indicator).toHaveAttribute('data-target-index', '1');
    // 拖拽进行中文档顺序不变（落点才提交）。
    expect(await getClipIds(page)).toEqual([C1, C2, C3]);

    await page.keyboard.press('Space');
    await expect.poll(async () => getClipIds(page)).toEqual([C2, C1, C3]);
    expect(await getHistoryDepth(page)).toBe(1);
    await expect(
      page.locator(`[data-testid="studio-clip"][data-clip-id="${C1}"]`),
    ).toHaveAttribute('data-selected', 'true');
  });

  test('TC-EXT-004/TL-010：100 片段场景 DOM 虚拟化有界，真实拖拽仍提交一条命令', async ({
    page,
  }) => {
    await openHarness(page, 100);
    const ids = await getClipIds(page);
    expect(ids).toHaveLength(100);

    // HOOK-06：视窗化后 DOM 片段节点远少于 100（不得断言恰 100）。
    const domClipCount = await page.getByTestId('studio-clip').count();
    expect(domClipCount).toBeLessThan(20);
    // 刻度节点硬上限 3000。
    expect(
      await page.getByTestId('studio-ruler-tick').count(),
    ).toBeLessThanOrEqual(3000);

    const firstId = ids[0] as string;
    const secondId = ids[1] as string;
    const firstHandle = await page
      .locator(`[data-testid="studio-clip"][data-clip-id="${firstId}"]`)
      .elementHandle();
    await firstHandle.evaluate((node) => {
      (node as HTMLElement & { __probeMark?: string }).__probeMark =
        'hundred-list-node';
    });

    await pressAndDragToward(page, firstId, secondId);
    await page.mouse.up();

    await expect
      .poll(async () => getClipIds(page))
      .toEqual([secondId, firstId, ...ids.slice(2)]);
    expect(await getHistoryDepth(page)).toBe(1);
    // 长列表中被拖节点同样不重建。
    const mark = await page
      .locator(`[data-testid="studio-clip"][data-clip-id="${firstId}"]`)
      .evaluate(
        (node) => (node as HTMLElement & { __probeMark?: string }).__probeMark,
      );
    expect(mark).toBe('hundred-list-node');
  });
});

test.describe('DEV2-02 seek/工具条/播放同步/三类 drop', () => {
  test('TC-PLY-002/TL-05：点击刻度尺 → 全局毫秒播放头移动，跨片段切换选中', async ({
    page,
  }) => {
    await openHarness(page, 3);
    const rulerBox = await page.getByTestId('studio-ruler').boundingBox();
    expect(rulerBox).not.toBeNull();
    if (rulerBox === null) {
      throw new Error('ruler box missing');
    }

    // zoom=1 → 0.056px/ms：56px=1000ms（C1 区间）。
    await page.mouse.click(rulerBox.x + 56, rulerBox.y + 15);
    await expect(page.getByTestId('studio-playhead')).toHaveAttribute(
      'data-time-ms',
      '1000',
    );

    // 336px=6000ms（C2 [4000,8000)）：播放头移动且选中跨到 C2。
    await page.mouse.click(rulerBox.x + 336, rulerBox.y + 15);
    await expect(page.getByTestId('studio-playhead')).toHaveAttribute(
      'data-time-ms',
      '6000',
    );
    await expect(
      page.locator(`[data-testid="studio-clip"][data-clip-id="${C2}"]`),
    ).toHaveAttribute('data-selected', 'true');
  });

  test('TC-TL-002/004/005：真实点击分割/删除/前移后移走 kernel 命令链', async ({
    page,
  }) => {
    await openHarness(page, 3);

    // 播放头置 5000ms：在 C2 [4000,8000) 内，源域分割点 1000ms。
    await page.evaluate(() => {
      (window as HarnessWindow).__timelineHarness?.seekPlayhead(5000);
    });
    await page
      .locator(`[data-testid="studio-clip"][data-clip-id="${C2}"]`)
      .click();
    await page.getByTestId('studio-split-button').click();

    // C2 → 两段（源域 [0,1000]/[1000,4000]），总数 4，选中左段（data-end-ms=1000）。
    await expect.poll(async () => getClipIds(page)).toHaveLength(4);
    expect(await getHistoryDepth(page)).toBe(1);
    const selectedEndMs = await page
      .locator('[data-testid="studio-clip"][data-selected="true"]')
      .getAttribute('data-end-ms');
    expect(selectedEndMs).toBe('1000');

    // 删除选中左段 → 总数 3，选中夹紧到右邻。
    await page.getByTestId('studio-delete-button').click();
    await expect.poll(async () => getClipIds(page)).toHaveLength(3);

    // 选中首片段后后移 → 前两个 id 交换，选中跟随。
    const idsBeforeMove = await getClipIds(page);
    const firstId = idsBeforeMove[0] as string;
    const secondId = idsBeforeMove[1] as string;
    await page
      .locator(`[data-testid="studio-clip"][data-clip-id="${firstId}"]`)
      .click();
    await page.getByTestId('studio-move-next-button').click();
    await expect
      .poll(async () => getClipIds(page))
      .toEqual([secondId, firstId, ...idsBeforeMove.slice(2)]);
  });

  test('TC-TL-006 播放不中断：模拟 tick 推进播放头，拖拽排序后 tick 继续', async ({
    page,
  }) => {
    await openHarness(page, 3);
    await page.evaluate(() => {
      (window as HarnessWindow).__timelineHarness?.simulatePlayback(true);
    });

    const playhead = page.getByTestId('studio-playhead');
    await expect
      .poll(async () => Number(await playhead.getAttribute('data-time-ms')))
      .toBeGreaterThan(0);
    const beforeDragMs = Number(await playhead.getAttribute('data-time-ms'));

    await pressAndDragToward(page, C3, C1);
    await page.mouse.up();
    await expect.poll(async () => getClipIds(page)).toEqual([C3, C1, C2]);

    // 拖拽结束后 tick 仍在推进（播放头未被拖拽/命令打断或重置到 0）。
    await expect
      .poll(async () => Number(await playhead.getAttribute('data-time-ms')))
      .toBeGreaterThan(beforeDragMs);

    await page.evaluate(() => {
      (window as HarnessWindow).__timelineHarness?.simulatePlayback(false);
    });
  });

  test('TL-08/HOOK-14：material MIME 原生 drop → 高亮 + 素材载荷回调', async ({
    page,
  }) => {
    await openHarness(page, 3);
    const track = page.getByTestId('studio-video-track');

    await page.evaluate(
      ({ mime, materialId }) => {
        const dataTransfer = new DataTransfer();
        dataTransfer.setData(mime, materialId);
        const target = document.querySelector(
          '[data-testid="studio-video-track"]',
        );
        if (target === null) {
          throw new Error('video track missing');
        }
        target.dispatchEvent(
          new DragEvent('dragenter', {
            bubbles: true,
            cancelable: true,
            dataTransfer,
          }),
        );
        target.dispatchEvent(
          new DragEvent('dragover', {
            bubbles: true,
            cancelable: true,
            dataTransfer,
          }),
        );
      },
      { mime: MATERIAL_MIME, materialId: 'media_e2e_001' },
    );
    await expect(track).toHaveAttribute('data-drop-active', 'true');

    await page.evaluate(
      ({ mime, materialId }) => {
        const dataTransfer = new DataTransfer();
        dataTransfer.setData(mime, materialId);
        document
          .querySelector('[data-testid="studio-video-track"]')
          ?.dispatchEvent(
            new DragEvent('drop', {
              bubbles: true,
              cancelable: true,
              dataTransfer,
            }),
          );
      },
      { mime: MATERIAL_MIME, materialId: 'media_e2e_001' },
    );

    await expect(track).not.toHaveAttribute('data-drop-active');
    const lastDrop = await page.evaluate(
      () => (window as HarnessWindow).__timelineHarness?.getLastDrop() ?? null,
    );
    expect(lastDrop).toEqual({
      kind: 'material',
      materialId: 'media_e2e_001',
    });
  });

  test('TL-08/FR-08-6：系统文件 drop → 文件列表透传导入链', async ({
    page,
  }) => {
    await openHarness(page, 3);

    await page.evaluate(() => {
      const dataTransfer = new DataTransfer();
      dataTransfer.items.add(
        new File(['e2e-bytes'], 'e2e-a.mp4', { type: 'video/mp4' }),
      );
      document
        .querySelector('[data-testid="studio-video-track"]')
        ?.dispatchEvent(
          new DragEvent('drop', {
            bubbles: true,
            cancelable: true,
            dataTransfer,
          }),
        );
    });

    await expect
      .poll(async () =>
        page.evaluate(
          () =>
            (window as HarnessWindow).__timelineHarness?.getLastDrop() ?? null,
        ),
      )
      .toEqual({ kind: 'file', fileCount: 1, firstName: 'e2e-a.mp4' });
  });

  test('TL-08/HOOK-14：clip MIME 合成 drop → 按横坐标解析并走 reorder', async ({
    page,
  }) => {
    await openHarness(page, 3);

    await page.evaluate(
      ({ mime, clipId }) => {
        const dataTransfer = new DataTransfer();
        dataTransfer.setData(mime, clipId);
        document
          .querySelector('[data-testid="studio-video-track"]')
          ?.dispatchEvent(
            new DragEvent('drop', {
              bubbles: true,
              cancelable: true,
              clientX: 10,
              dataTransfer,
            } as DragEventInit),
          );
      },
      { mime: CLIP_MIME, clipId: C2 },
    );

    // clientX=10 在 C1 中点左侧 → C2 移到下标 0。
    await expect.poll(async () => getClipIds(page)).toEqual([C2, C1, C3]);
    expect(await getHistoryDepth(page)).toBe(1);
  });
});
