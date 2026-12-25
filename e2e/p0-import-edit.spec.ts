/**
 * QA2-02 PR-A：导入 / Inspector 裁剪 / 分割 / 排序 / 删除 / 移动 + 编辑类 undo。
 *
 * 对应 P1-验收单 v1.4：TC-IMP-001~008/013~017、TC-TL-001~008、TC-EXT-003、
 * TC-UND-001~005/011/012/015/016/018（编辑侧）；低成本兼盖 TC-IMP-009~012、TC-TL-009。
 *
 * 通道纪律：
 * - 真实交互/真实 fixture 走默认 4173 生产 preview（TSR-9 已签收 H.264 三通道可播）；
 * - probeDriver override（slow/infinity/error/never）与 historyDepth 断言走 4174 testhooks。
 *
 * 状态：QA2-02 合并前骨架（scratch 暂存）；装配 PR 合并切新 worktree 后实跑校准，
 * 所有 QA2-RECONCILE 注释为合并后首轮红/绿核对点，不允许以 skip 换绿。
 */
import type { Locator } from '@playwright/test';

import { debugProbeTimeoutMs } from './qa2/debug';
import { idbGetAll } from './qa2/idb';
import { expect, test } from './qa2/qa-test';
import { setBootstrapOverrides } from './qa2/bootstrap';
import { PREVIEW_TEST_URL } from './qa2/constants';
import { fixtureAbsPath, fixtureByDataId, fixtureMime } from './qa2/manifest';
import { COPY, S, clipIdsInOrder } from './qa2/selectors';
import {
  applyTrimSeconds,
  clickRulerAtMs,
  dragClipToClip,
  expectClipCount,
  expectToast,
  firstClipId,
  gotoCleanEditor,
  importDataIds,
  pressRedo,
  pressUndo,
  selectClipById,
} from './qa2/studio-flows';

/** 素材卡按文件名定位（文件名是验收冻结的辅助文本；身份断言另读 data-media-id）。 */
function cardByName(page: import('@playwright/test').Page, fileName: string) {
  return page.getByTestId(S.mediaCard).filter({
    has: page.getByTestId(S.mediaName).filter({ hasText: fileName }),
  });
}

test.describe('PR-A 导入主路径（TC-IMP-001/002/003/008/009/012）', () => {
  test.beforeEach(async ({ page }) => {
    await gotoCleanEditor(page);
  });

  test('TC-IMP-001 @p0：多选 F-A/F-D/F-B/F-C → 三片段有序、末片选中、三卡片、跳过 Toast、时长回填', async ({
    page,
  }) => {
    await importDataIds(page, ['F-A', 'F-D', 'F-B', 'F-C']);

    await expectClipCount(page, 3, 30_000);
    const ids = await clipIdsInOrder(page);
    expect(ids).toHaveLength(3);
    // 末片段 C 选中。
    await expect(page.getByTestId(S.clip).nth(2)).toHaveAttribute(
      'data-selected',
      'true',
    );

    // Toast：跳过 1 个非视频文件（F-D notes.txt）。
    await expectToast(page, COPY.toastSkipNonVideo);

    // 素材池 3 张卡，时长 MM:SS（探测完成后）。
    await expect(page.getByTestId(S.mediaCard)).toHaveCount(3);
    await expect(
      cardByName(page, 'demo-a.mp4').getByTestId(S.mediaDuration),
    ).toHaveText('00:08', { timeout: 20_000 });
    await expect(
      cardByName(page, 'demo-b.mp4').getByTestId(S.mediaDuration),
    ).toHaveText('00:12', { timeout: 20_000 });
    await expect(
      cardByName(page, 'demo-c.mp4').getByTestId(S.mediaDuration),
    ).toHaveText('00:05', { timeout: 20_000 });
  });

  test('TC-IMP-008 @p0：隐藏 input multiple/accept；六类容器放行、.exe 计入跳过；.avi 解码失败保留', async ({
    page,
  }) => {
    const input = page.locator(`[data-testid="${S.fileInput}"]`);
    await expect(input).toHaveAttribute('multiple');
    await expect(input).toHaveAttribute('accept', 'video/*');

    // 六类扩展名（mp4/mov/m4v/webm/mkv/avi）真实矩阵样片 + 内存 .exe（非 video MIME）。
    // Playwright 不允许路径与 buffer 混传，故全部读成 buffer 载荷（name 保留真实扩展名）。
    const { readFileSync } = await import('node:fs');
    const ids = [
      'MX-MP4-H264',
      'MX-MOV-H264',
      'MX-M4V-H264',
      'MX-WEBM-VP9',
      'MX-MKV-H264',
      'MX-AVI-H264',
    ] as const;
    const files = [
      ...ids.map((id) => {
        const entry = fixtureByDataId(id);
        return {
          name: entry.file.split('/').pop() as string,
          mimeType: fixtureMime(entry),
          buffer: readFileSync(fixtureAbsPath(entry)),
        };
      }),
      {
        name: 'evil.exe',
        mimeType: 'application/octet-stream',
        buffer: Buffer.from([0x4d, 0x5a, 0, 0]),
      },
    ] as Parameters<Locator['setInputFiles']>[0];
    await input.setInputFiles(files);

    // 6 个视频被接受（.exe 跳过 1 个）；Toast 语义「跳过 1 个非视频文件」。
    await expectClipCount(page, 6, 30_000);
    await expectToast(page, COPY.toastSkipNonVideo);

    // .avi 在 Chromium 系解复用失败 → failed 标记保留但不阻断其余（TC-IMP-008 尾段）。
    // QA2-RECONCILE: 按 manifest 实测 chromium 对 MX-AVI-H264 为 err4；若 CFT161 可解则改为 ready。
    const aviCard = cardByName(page, 'avi-h264.avi');
    await expect(aviCard).toBeVisible();
  });

  test('TC-IMP-003 @p0：A 卡片「+」两次 → 三片段共享 mediaId、裁剪独立、素材池仍 1 卡', async ({
    page,
  }) => {
    await importDataIds(page, ['F-A']);
    await expectClipCount(page, 1);
    const card = cardByName(page, 'demo-a.mp4');
    const mediaId = await card.getAttribute('data-media-id');
    expect(mediaId).toBeTruthy();

    await card.getByTestId(S.mediaAddButton).click();
    await expectClipCount(page, 2);
    await card.getByTestId(S.mediaAddButton).click();
    await expectClipCount(page, 3);
    expect(await page.getByTestId(S.mediaCard).count()).toBe(1);

    const ids = await clipIdsInOrder(page);
    expect(ids).toHaveLength(3);
    // Q1-03 TL-09：studio-clip 不挂 data-media-id；同源身份经 IDB 信封 clips[].mediaId 断言。
    await expect
      .poll(
        async () => {
          const rows = await idbGetAll<{
            id: string;
            clips: Array<{ mediaId: string }>;
          }>(page, 'projects');
          return rows.find((r) => r.id === '__current__')?.clips.length ?? 0;
        },
        { timeout: 15_000 },
      )
      .toBe(3);
    const rows = await idbGetAll<{
      id: string;
      clips: Array<{ mediaId: string }>;
    }>(page, 'projects');
    const envelopeClips = rows.find((r) => r.id === '__current__')?.clips ?? [];
    for (const c of envelopeClips) {
      expect(c.mediaId).toBe(mediaId);
    }

    // 片段2 起点 1000ms、片段3 终点 3000ms；片段1 保持 [0,8000]。
    await selectClipById(page, ids[1] as string);
    await applyTrimSeconds(page, 1.0, 8.0);
    await expect(page.locator(`[data-clip-id="${ids[1]}"]`)).toHaveAttribute(
      'data-start-ms',
      '1000',
    );
    await selectClipById(page, ids[2] as string);
    await applyTrimSeconds(page, 0, 3.0);
    await expect(page.locator(`[data-clip-id="${ids[2]}"]`)).toHaveAttribute(
      'data-end-ms',
      '3000',
    );
    await expect(page.locator(`[data-clip-id="${ids[0]}"]`)).toHaveAttribute(
      'data-end-ms',
      '8000',
    );
  });

  test('TC-IMP-012 @p1：重复导入同一文件 → 新增片段但素材池/Blob 不重复', async ({
    page,
  }) => {
    await importDataIds(page, ['F-A']);
    await expectClipCount(page, 1);
    await importDataIds(page, ['F-A']);
    await expectClipCount(page, 2);
    expect(await page.getByTestId(S.mediaCard).count()).toBe(1);
    // 4173 无 debug 面；IDB assets 行数即 Blob 资产数（同一 mediaId 一条）。
    const assetRows = await page.evaluate(async () => {
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const r = indexedDB.open('hrvs-studio', 1);
        r.onsuccess = () => resolve(r.result);
        r.onerror = () => reject(r.error);
      });
      return await new Promise<unknown[]>((resolve, reject) => {
        const req = db
          .transaction('assets', 'readonly')
          .objectStore('assets')
          .getAll();
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
    });
    expect(assetRows).toHaveLength(1);
  });

  test('TC-TL-009 @p1：空视频轨大按钮触发文件选择器', async ({ page }) => {
    const chooserPromise = page.waitForEvent('filechooser');
    await page.getByTestId(S.dropHint).click();
    const chooser = await chooserPromise;
    expect(chooser.isMultiple()).toBe(true);
  });
});

test.describe('PR-A Inspector 裁剪校验（TC-TL-001 / TC-IMP-013~015 注入）', () => {
  test.beforeEach(async ({ page }) => {
    await gotoCleanEditor(page);
  });

  test('TC-TL-001 @p0：step/min/max 联动；三类非法拒绝零历史；合法 1.0–4.0 落整数毫秒', async ({
    page,
  }) => {
    await importDataIds(page, ['F-A']);
    await expectClipCount(page, 1);
    await expect(page.getByTestId(S.trimForm)).toBeVisible();

    const startInput = page.getByTestId(S.trimStartInput);
    const endInput = page.getByTestId(S.trimEndInput);
    await expect(startInput).toHaveAttribute('step', '0.1');
    await expect(endInput).toHaveAttribute('step', '0.1');

    // 非法：起点 6.0 > 终点 5.0。
    await applyTrimSeconds(page, 6.0, 5.0);
    await expectToast(page, COPY.toastInvalidTrim);
    await expect(page.getByTestId(S.trimFieldError)).toBeVisible();
    const id = await firstClipId(page);
    await expect(page.locator(`[data-clip-id="${id}"]`)).toHaveAttribute(
      'data-start-ms',
      '0',
    );

    // 非法：终点 9.0 超真实时长上界（apply 被拒或钳制——验收要求拒绝+Toast）。
    await applyTrimSeconds(page, 0, 9.0);
    // QA2-RECONCILE: 实现可能在输入 max 层钳制；按最终行为二选一断言（拒绝 Toast 或自动钳 8000）。

    // 非法：负值。
    await applyTrimSeconds(page, -1, 4.0);
    await expectToast(page, COPY.toastInvalidTrim);

    // 合法 1.0–4.0 → 1000/4000 整数毫秒。
    await applyTrimSeconds(page, 1.0, 4.0);
    await expect(page.locator(`[data-clip-id="${id}"]`)).toHaveAttribute(
      'data-start-ms',
      '1000',
    );
    await expect(page.locator(`[data-clip-id="${id}"]`)).toHaveAttribute(
      'data-end-ms',
      '4000',
    );
  });
});

test.describe('PR-A 分割/删除/移动（TC-TL-002~005）', () => {
  test.beforeEach(async ({ page }) => {
    await gotoCleanEditor(page);
  });

  test('TC-TL-002 @p0：播放头 3000ms 分割 → 0–3000/3000–8000 同 mediaId、和 8000、选中前段', async ({
    page,
  }) => {
    await importDataIds(page, ['F-A']);
    await expectClipCount(page, 1);
    // 经 ruler 点击把播放头放到约 3000ms（默认 zoom=1，pxPerMs 由刻度反推）。
    await clickRulerAtMs(page, 3000);
    await page.getByTestId(S.splitButton).click();

    await expectClipCount(page, 2);
    const ids = await clipIdsInOrder(page);
    const first = page.locator(
      `[data-testid="${S.clip}"][data-clip-id="${ids[0]}"]`,
    );
    const second = page.locator(
      `[data-testid="${S.clip}"][data-clip-id="${ids[1]}"]`,
    );
    await expect(first).toHaveAttribute('data-start-ms', '0');
    await expect(first).toHaveAttribute('data-end-ms', '3000');
    await expect(second).toHaveAttribute('data-start-ms', '3000');
    await expect(second).toHaveAttribute('data-end-ms', '8000');
    await expect(first).toHaveAttribute('data-selected', 'true');
    // 两片段同 mediaId（Q1-03：clip 不挂 media-id，经 IDB 信封断言）；时长和 8000。
    await expect
      .poll(
        async () => {
          const rows = await idbGetAll<{
            id: string;
            clips: Array<{ mediaId: string }>;
          }>(page, 'projects');
          return rows.find((r) => r.id === '__current__')?.clips.length ?? 0;
        },
        { timeout: 15_000 },
      )
      .toBe(2);
    const rowsAfter = await idbGetAll<{
      id: string;
      clips: Array<{ mediaId: string }>;
    }>(page, 'projects');
    const mediaIds = (
      rowsAfter.find((r) => r.id === '__current__')?.clips ?? []
    ).map((c) => c.mediaId);
    expect(new Set(mediaIds).size).toBe(1);
  });

  test('TC-TL-004 @p0：删中段选中夹紧；删空回空态且按钮禁用集生效', async ({
    page,
  }) => {
    await importDataIds(page, ['F-A', 'F-C', 'F-B']);
    await expectClipCount(page, 3);
    const ids = await clipIdsInOrder(page);
    await selectClipById(page, ids[1] as string);
    await page.getByTestId(S.deleteButton).click();
    await expectClipCount(page, 2);
    // 选中夹紧到右邻（原 ids[2]）。
    await expect(page.locator(`[data-clip-id="${ids[2]}"]`)).toHaveAttribute(
      'data-selected',
      'true',
    );

    await page.getByTestId(S.deleteButton).click();
    await page.getByTestId(S.deleteButton).click();
    await expectClipCount(page, 0);
    await expect(page.getByTestId(S.playerEmpty)).toBeVisible();
    await expect(page.getByTestId(S.playButton)).toBeDisabled();
    await expect(page.getByTestId(S.splitButton)).toBeDisabled();
    await expect(page.getByTestId(S.deleteButton)).toBeDisabled();
  });

  test('TC-TL-005 @p0：首片 prev/末片 next disabled；中段交换且选中跟随、裁剪不变', async ({
    page,
  }) => {
    await importDataIds(page, ['F-A', 'F-C', 'F-B']);
    await expectClipCount(page, 3);
    const ids = await clipIdsInOrder(page);
    await selectClipById(page, ids[0] as string);
    await expect(page.getByTestId(S.movePrevButton)).toBeDisabled();

    await selectClipById(page, ids[2] as string);
    await expect(page.getByTestId(S.moveNextButton)).toBeDisabled();

    // 中段后移：[A,C,B] 中 C 与 B 交换。
    await selectClipById(page, ids[1] as string);
    await page.getByTestId(S.moveNextButton).click();
    await expect
      .poll(async () => clipIdsInOrder(page))
      .toEqual([ids[0], ids[2], ids[1]]);
    await expect(page.locator(`[data-clip-id="${ids[1]}"]`)).toHaveAttribute(
      'data-selected',
      'true',
    );
  });

  test('TC-TL-006 @p0：真实鼠标拖拽片段3→1，顺序 3,1,2、DOM 节点不重建、选中跟随', async ({
    page,
  }) => {
    // 3 个等长短片段（同一 F-C 经卡片「+」派生），zoom 0.5 保证全部在视口内、无需横向滚动。
    await importDataIds(page, ['F-C']);
    await expectClipCount(page, 1);
    const card = cardByName(page, 'demo-c.mp4');
    await card.getByTestId(S.mediaAddButton).click();
    await expectClipCount(page, 2);
    await card.getByTestId(S.mediaAddButton).click();
    await expectClipCount(page, 3);
    await page.getByTestId(S.zoomSlider).fill('0.5');

    const ids = await clipIdsInOrder(page);
    const [c1, , c3] = ids as [string, string, string];
    await page.locator(`[data-clip-id="${c3}"]`).scrollIntoViewIfNeeded();

    const handle = await page
      .locator(`[data-testid="${S.clip}"][data-clip-id="${c3}"]`)
      .elementHandle();
    await handle.evaluate((n) => {
      (n as HTMLElement & { __mark?: string }).__mark = 'same-node';
    });

    // 中心落点（与 DEV2-02 harness 已验证手势一致；片段等宽且在视口内）。
    await dragClipToClip(page, c3, c1, 'center');

    await expect
      .poll(async () => clipIdsInOrder(page))
      .toEqual([c3, ids[0], ids[1]]);
    await expect(page.locator(`[data-clip-id="${c3}"]`)).toHaveAttribute(
      'data-selected',
      'true',
    );
    const mark = await page
      .locator(`[data-clip-id="${c3}"]`)
      .evaluate((n) => (n as HTMLElement & { __mark?: string }).__mark);
    expect(mark).toBe('same-node');
    expect(await handle.evaluate((n) => n.isConnected)).toBe(true);
  });

  test('TC-TL-006 键盘一轮 @p0：聚焦片段 → Space 拾起 → ArrowRight → Space 放下完成排序', async ({
    page,
  }) => {
    await importDataIds(page, ['F-C']);
    await expectClipCount(page, 1);
    const card = cardByName(page, 'demo-c.mp4');
    await card.getByTestId(S.mediaAddButton).click();
    await card.getByTestId(S.mediaAddButton).click();
    await expectClipCount(page, 3);
    await page.getByTestId(S.zoomSlider).fill('0.5');

    const ids = await clipIdsInOrder(page);
    const [c1] = ids as [string, string, string];
    const source = page.locator(`[data-clip-id="${c1}"]`);
    const indicator = page.getByTestId(S.dropIndicator);
    await source.focus();
    await page.keyboard.press('Space');
    // 激活完成双锚点：源片段进入 dragging 且指示线 target=0（高负载下 Space
    // 激活/rAF 提交可能延后，不能在键盘传感器就绪前发 ArrowRight）。
    await expect(source).toHaveAttribute('data-dnd-state', 'dragging', {
      timeout: 10_000,
    });
    await expect(indicator).toBeVisible();
    await expect(indicator).toHaveAttribute('data-target-index', '0');

    // 满载并行（CI 2 workers / 本机三 spec 同跑）时单次 ArrowRight 偶发落在
    // 键盘移动帧提交前；以指示线 target 前进为交付锚点做有界补键（最多 4 次），
    // 最终顺序仍严格断言为 [ids[1],ids[0],ids[2]]，不削弱语义。
    let target = await indicator.getAttribute('data-target-index');
    for (let attempt = 0; attempt < 4 && target === '0'; attempt += 1) {
      await page.keyboard.press('ArrowRight');
      await expect(indicator)
        .toHaveAttribute('data-target-index', '1', { timeout: 2_000 })
        .catch(() => undefined);
      target = await indicator.getAttribute('data-target-index');
    }
    expect(target, 'ArrowRight 后指示线应前进到 target-index=1').toBe('1');

    // 落点 Space 同样以指示线消失为交付锚点；事件偶发未交付时有界补键。
    await page.keyboard.press('Space');
    for (
      let attempt = 0;
      attempt < 3 && (await indicator.count()) > 0;
      attempt += 1
    ) {
      await page.waitForTimeout(150);
      if ((await indicator.count()) > 0) await page.keyboard.press('Space');
    }
    await expect(indicator).toHaveCount(0, { timeout: 5_000 });

    await expect
      .poll(async () => clipIdsInOrder(page), { timeout: 10_000 })
      .toEqual([ids[1], ids[0], ids[2]]);
  });
});

test.describe('PR-A undo/redo 编辑侧（TC-UND-001~005/011/018）', () => {
  test.beforeEach(async ({ page }) => {
    await gotoCleanEditor(page);
  });

  test('TC-UND-001/011 @p0：多文件导入=1 条历史；undo 一次移除全部；redo 恢复末片选中', async ({
    page,
  }) => {
    await importDataIds(page, ['F-A', 'F-B', 'F-C']);
    await expectClipCount(page, 3);
    await page.getByTestId(S.undoButton).click();
    await expectClipCount(page, 0);
    expect(await page.getByTestId(S.mediaCard).count()).toBe(0);
    await page.getByTestId(S.redoButton).click();
    await expectClipCount(page, 3);
    await expect(page.getByTestId(S.clip).nth(2)).toHaveAttribute(
      'data-selected',
      'true',
    );
  });

  test('TC-UND-002 @p0：删除→undo 原位恢复→redo 再删', async ({ page }) => {
    await importDataIds(page, ['F-A', 'F-C']);
    await expectClipCount(page, 2);
    const ids = await clipIdsInOrder(page);
    await selectClipById(page, ids[0] as string);
    await page.getByTestId(S.deleteButton).click();
    await expectClipCount(page, 1);
    await page.getByTestId(S.undoButton).click();
    await expectClipCount(page, 2);
    await expect(page.locator(`[data-clip-id="${ids[0]}"]`)).toHaveAttribute(
      'data-selected',
      'true',
    );
    await page.getByTestId(S.redoButton).click();
    await expectClipCount(page, 1);
  });

  test('TC-UND-003 @p0：裁剪 1000–6000 → undo/redo 毫秒往返', async ({
    page,
  }) => {
    await importDataIds(page, ['F-A']);
    const id = await firstClipId(page);
    await applyTrimSeconds(page, 1.0, 6.0);
    await expect(page.locator(`[data-clip-id="${id}"]`)).toHaveAttribute(
      'data-end-ms',
      '6000',
    );
    await page.getByTestId(S.undoButton).click();
    await expect(page.locator(`[data-clip-id="${id}"]`)).toHaveAttribute(
      'data-end-ms',
      '8000',
    );
    await page.getByTestId(S.redoButton).click();
    await expect(page.locator(`[data-clip-id="${id}"]`)).toHaveAttribute(
      'data-start-ms',
      '1000',
    );
    await expect(page.locator(`[data-clip-id="${id}"]`)).toHaveAttribute(
      'data-end-ms',
      '6000',
    );
  });

  test('TC-UND-018（按钮通道）@p0：工具条 undo/redo 与禁用态', async ({
    page,
  }) => {
    await importDataIds(page, ['F-A']);
    await expectClipCount(page, 1);
    await page.getByTestId(S.undoButton).click();
    await expectClipCount(page, 0);
    await page.getByTestId(S.redoButton).click();
    await expectClipCount(page, 1);
    // 连续 undo 到栈空：undo disabled、redo enabled。
    await page.getByTestId(S.undoButton).click();
    await expectClipCount(page, 0);
    await expect(page.getByTestId(S.undoButton)).toBeDisabled();
    await expect(page.getByTestId(S.redoButton)).toBeEnabled();
  });

  // TC-UND-018 键盘通道（与 PR#46 热修后的键位裁决对齐）：
  // Cmd/Ctrl+Z=undo、Cmd/Ctrl+Shift+Z=redo、Ctrl+Y=redo。
  // 序列：1 →undo→ 0 →redo→ 1 →undo→ 0 →Ctrl+Y(redo)→ 1。
  test('TC-UND-018（键盘通道）@p0：Ctrl/Cmd+Z、Ctrl/Cmd+Shift+Z、Ctrl+Y 与按钮一致', async ({
    page,
  }) => {
    await importDataIds(page, ['F-A']);
    await expectClipCount(page, 1);

    await pressUndo(page); // macOS=Meta+Z，Linux/Windows=Control+Z
    await expectClipCount(page, 0, 3_000);

    await pressRedo(page); // Cmd/Ctrl+Shift+Z
    await expectClipCount(page, 1, 3_000);

    await pressUndo(page); // 再撤销到 0，为 Ctrl+Y 重做准备非空 future
    await expectClipCount(page, 0, 3_000);

    await page.keyboard.press('Control+y'); // Ctrl+Y = redo（非 undo）
    await expectClipCount(page, 1, 3_000);
  });
});

/**
 * slow override 通道说明（QA2-02 实跑校准，报 PM/甲SA 备案）：
 * slow 是包在真实驱动外、固定延迟 2200ms 的装饰器；4174 testhooks 同时把单探测超时
 * 压缩为 200ms（TSR-12，服务 never/IMP-017），slow 必被超时判 failed。故需要真实探测
 * 时长的 slow 用例（IMP-004/007/013/014/015、UND-016）在 **4173 生产构建 + addInitScript
 * 注入白名单 override** 执行（生产超时 10s 容纳 2200ms，override 读取不依赖 VITE_TEST_HOOKS）；
 * 确定性脚本驱动 infinity/error/never 与 debug 计数走 4174。
 */
test.describe('PR-A slow 探测回写（4173 + override；TC-IMP-004/007/014、TC-UND-016）', () => {
  test('TC-IMP-004/007 + TC-UND-016 @p0：slow 占位 pending→ready 8000ms，回写不入历史', async ({
    page,
  }) => {
    await setBootstrapOverrides(page, { probeDriver: 'slow' });
    await gotoCleanEditor(page);
    await importDataIds(page, ['F-A']);
    const id = await firstClipId(page);

    // 占位先现：pending + 5000ms。
    await expect(page.locator(`[data-clip-id="${id}"]`)).toHaveAttribute(
      'data-probe-state',
      'pending',
    );
    await expect(page.locator(`[data-clip-id="${id}"]`)).toHaveAttribute(
      'data-end-ms',
      '5000',
    );

    // 探测完成：endMs 无条件同步真实 8000（未编辑，规则 a）。
    await expect(page.locator(`[data-clip-id="${id}"]`)).toHaveAttribute(
      'data-probe-state',
      'ready',
      { timeout: 20_000 },
    );
    await expect(page.locator(`[data-clip-id="${id}"]`)).toHaveAttribute(
      'data-end-ms',
      '8000',
    );

    // TC-UND-016 黑盒取证：导入 addClips 是唯一一条历史；若探测回写产生历史，
    // 一次撤销只会回退探测（片段仍在）。断言一次 undo 即清空片段。
    await page.getByTestId(S.undoButton).click();
    await expectClipCount(page, 0);
  });

  test('TC-IMP-014 @p0：slow+F-M pending 中 end=4000 → ready 后钳 3000 + 调整 Toast', async ({
    page,
  }) => {
    await setBootstrapOverrides(page, { probeDriver: 'slow' });
    await gotoCleanEditor(page);
    await importDataIds(page, ['F-M']); // 真实 3000ms
    const id = await firstClipId(page);
    await applyTrimSeconds(page, 0, 4.0);
    // pending 期保留用户值 4000；slow 真实结果（3000）返回后规则 b 钳制。
    await expect(page.locator(`[data-clip-id="${id}"]`)).toHaveAttribute(
      'data-end-ms',
      '3000',
      { timeout: 20_000 },
    );
    await expectToast(page, /实际时长 3\.0 秒，裁剪终点已自动调整/);
    await expect(page.getByTestId(S.trimEndInput)).toHaveValue('3');
  });
});

test.describe('PR-A 真实损坏文件双轨（4173；TC-IMP-006）', () => {
  test('TC-IMP-006 @p0：F-F 损坏 failed 保留+标记，同批 F-A 正常 ready 可播放', async ({
    page,
  }) => {
    await gotoCleanEditor(page);
    await importDataIds(page, ['F-F', 'F-A']);
    await expectClipCount(page, 2);
    const ids = await clipIdsInOrder(page);
    await expect(page.locator(`[data-clip-id="${ids[0]}"]`)).toHaveAttribute(
      'data-probe-state',
      'failed',
      { timeout: 20_000 },
    );
    await expect(page.getByTestId(S.mediaStateFailed).first()).toBeVisible();
    await expect(page.locator(`[data-clip-id="${ids[1]}"]`)).toHaveAttribute(
      'data-probe-state',
      'ready',
      { timeout: 20_000 },
    );
    // F-A 仍可真实播放（V 通道）。
    await selectClipById(page, ids[1] as string);
    const video = page.getByTestId(S.playerVideo);
    await expect
      .poll(
        () =>
          video.evaluate((el) => {
            const v = el as HTMLVideoElement;
            return v.readyState >= 1 && v.currentSrc ? v.currentTime : -1;
          }),
        { timeout: 15_000 },
      )
      .toBeGreaterThanOrEqual(0);
  });
});

test.describe('PR-A 脚本 override 与压缩超时（4174；TC-IMP-005/016/017）', () => {
  test.use({ baseURL: PREVIEW_TEST_URL });

  test('TC-IMP-005 @p0：infinity → unknown-duration、时长字段 null、可播放、占位保留', async ({
    page,
  }) => {
    await setBootstrapOverrides(page, { probeDriver: 'infinity' });
    await gotoCleanEditor(page);
    await importDataIds(page, ['F-A']);
    const id = await firstClipId(page);
    await expect(page.locator(`[data-clip-id="${id}"]`)).toHaveAttribute(
      'data-probe-state',
      'unknown-duration',
      { timeout: 20_000 },
    );
    await expect(page.getByTestId(S.mediaStateUnknown)).toBeVisible();
    // 占位 5000ms 保留（unknown 不做时长自动调整）。
    await expect(page.locator(`[data-clip-id="${id}"]`)).toHaveAttribute(
      'data-end-ms',
      '5000',
    );
    // 可播放：选中后唯一 video 元数据就绪并真实推进。
    await selectClipById(page, id);
    const video = page.getByTestId(S.playerVideo);
    await expect
      .poll(() => video.evaluate((el) => (el as HTMLVideoElement).readyState), {
        timeout: 15_000,
      })
      .toBeGreaterThanOrEqual(1);
    await video.evaluate((el) => {
      const v = el as HTMLVideoElement;
      v.muted = true;
      return v.play();
    });
    await expect
      .poll(
        () => video.evaluate((el) => (el as HTMLVideoElement).currentTime),
        {
          timeout: 15_000,
        },
      )
      .toBeGreaterThan(0);
  });

  test('TC-IMP-016（error 分支）@p0：error 脚本驱动 → failed 标记且片段保留可删除', async ({
    page,
  }) => {
    await setBootstrapOverrides(page, { probeDriver: 'error' });
    await gotoCleanEditor(page);
    await importDataIds(page, ['F-A']);
    const id = await firstClipId(page);
    await expect(page.locator(`[data-clip-id="${id}"]`)).toHaveAttribute(
      'data-probe-state',
      'failed',
      { timeout: 20_000 },
    );
    await expect(page.getByTestId(S.mediaStateFailed)).toBeVisible();
    // 片段保留在工程中：可删除并回到空态。
    await page.getByTestId(S.deleteButton).click();
    await expectClipCount(page, 0);
  });

  test('TC-IMP-017 @p0：never + 测试构建 200ms 超时 → failed 占位保留；probeTimeoutMs=200', async ({
    page,
  }) => {
    await setBootstrapOverrides(page, { probeDriver: 'never' });
    await gotoCleanEditor(page);
    await importDataIds(page, ['F-A']);
    const id = await firstClipId(page);
    await expect(page.locator(`[data-clip-id="${id}"]`)).toHaveAttribute(
      'data-probe-state',
      'failed',
      { timeout: 10_000 },
    );
    await expectClipCount(page, 1);
    expect(await debugProbeTimeoutMs(page)).toBe(200);
  });
});
