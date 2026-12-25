import { readFileSync } from 'node:fs';

import { expect, test } from './qa2/qa-test';
import { fixtureAbsPath, fixtureByDataId } from './qa2/manifest';

/**
 * DEV5-04 最终装配 · M1 端到端总开关（G1 甲SA 四核查项之 storage 接线 + 花字唯一渲染）。
 *
 * 覆盖 TC-PER-001（编辑后 1s 内自动落 __current__ + Blob store，未点保存）、
 * TC-PER-002（刷新恢复同一工程：文档字段/花字 overlay/配乐音量/视频 Blob URL 重建后可真实播放）、
 * TC-PER-003（localStorage 无工程/媒体数据），并断言：
 * - 全页 studio-caption-overlay 唯一（G1 P1 门①，features/overlay 唯一正式挂载）；
 * - 顶栏「导出编辑方案」产出合法纯参数 JSON（FR-14）。
 *
 * 选用 MX-WEBM-VP9：VP9 在 chromium/chrome/msedge 三 project 均可真实解码
 * （QA2-01 冒烟2 同口径），保证 TC-PER-002 V 通道播放断言不依赖专有编解码。
 */
const FIXTURE_DATA_ID = 'MX-WEBM-VP9';
const CAPTION_TEXT = '夏季大促';
const STYLE_ID = 'fx-neon-outline'; // 冻结 fx3
const MUSIC_ID = 'music-brand-prelude';
const PROJECT_NAME = '演示作品A';
const EXPORT_FILENAME = 'AI视频创作工具_编辑方案.json';

interface CurrentRow {
  readonly id?: string;
  readonly name?: string;
  readonly caption?: string;
  readonly styleId?: string | null;
  readonly musicId?: string | null;
  readonly volume?: number;
  readonly clips?: readonly unknown[];
}

test.describe('DEV5-04 刷新恢复当前工程（TC-PER-001/002/003）', () => {
  test('导入→配乐/花字/改名→自动保存→刷新恢复且视频可播放→导出合法 JSON @p0', async ({
    page,
    qa,
  }) => {
    test.setTimeout(120_000);
    const fixture = fixtureByDataId(FIXTURE_DATA_ID);

    // 同源首启后清双 store/localStorage，保证用例隔离（清后 reload 走干净启动恢复）。
    await page.goto('/');
    await qa.idb.clear();
    await qa.ls.clear();
    await page.reload();
    await expect(page.getByTestId('editor-empty-state')).toBeVisible();

    // 1) 导入真实 fixture（隐藏 input 与 shell 同一 facade）。
    await page
      .locator('[data-testid="studio-file-input"]')
      .setInputFiles(fixtureAbsPath(fixture));
    await expect(page.getByTestId('studio-clip')).toHaveCount(1, {
      timeout: 20_000,
    });
    await expect(page.getByTestId('studio-trim-form')).toBeVisible({
      timeout: 20_000,
    });

    // 2) 改名（InlineProjectName：点名称→输入→Enter 走 blur 提交）。
    await page.getByTestId('studio-project-name').click();
    await page.getByTestId('studio-project-name-input').fill(PROJECT_NAME);
    await page.getByTestId('studio-project-name-input').press('Enter');
    await expect(page.getByTestId('studio-project-name')).toHaveText(
      PROJECT_NAME,
    );

    // 3) 配乐：选第 5 首冻结曲目 + 音量 40。
    await page.locator('[data-studio-tab="music"]').click();
    await page
      .locator(`[data-testid="studio-music-row"][data-music-id="${MUSIC_ID}"]`)
      .click();
    await expect(
      page.locator(
        `[data-testid="studio-music-row"][data-music-id="${MUSIC_ID}"]`,
      ),
    ).toHaveAttribute('data-selected', 'true');
    await page.getByTestId('studio-volume-slider').fill('40');
    await expect(page.getByTestId('studio-volume-value')).toHaveText(
      '音量 40%',
    );

    // 4) 花字：输入文案 + 选 fx3；overlay 在播放器画框内真实出现且全页唯一。
    await page.locator('[data-studio-tab="caption"]').click();
    await page.getByTestId('studio-caption-input').fill(CAPTION_TEXT);
    await page
      .locator(`[data-testid="studio-fx-button"][data-style-id="${STYLE_ID}"]`)
      .click();
    const overlay = page.getByTestId('studio-caption-overlay');
    await expect(overlay).toHaveCount(1);
    await expect(overlay).toHaveText(CAPTION_TEXT);
    await expect(overlay).toHaveAttribute('data-style-id', STYLE_ID);

    // 5) TC-PER-001：未点保存，trailing 1000ms 自动保存把信封写入 __current__。
    await expect
      .poll(
        async (): Promise<CurrentRow | null> => {
          const rows = await qa.idb.getAll<CurrentRow>('projects');
          return rows.find((row) => row.id === '__current__') ?? null;
        },
        { timeout: 15_000, message: '等待 __current__ 自动保存' },
      )
      .toMatchObject({
        name: PROJECT_NAME,
        caption: CAPTION_TEXT,
        styleId: STYLE_ID,
        musicId: MUSIC_ID,
        volume: 40,
      });
    const persistedRows = await qa.idb.getAll<CurrentRow>('projects');
    expect(
      persistedRows.find((row) => row.id === '__current__')?.clips,
    ).toHaveLength(1);

    // Blob store 含该素材的真实 Blob（同一物理文件一条资产）。
    const assetHasBlob = await page.evaluate(() => {
      return new Promise<boolean>((resolve) => {
        const req = indexedDB.open('hrvs-studio', 1);
        req.onsuccess = () => {
          const db = req.result;
          const tx = db.transaction('assets', 'readonly');
          const get = tx.objectStore('assets').getAll();
          get.onsuccess = () => {
            const rows = (get.result ?? []) as Array<{ blob?: unknown }>;
            resolve(
              rows.length >= 1 &&
                rows.every(
                  (row) => row.blob instanceof Blob && row.blob.size > 0,
                ),
            );
            db.close();
          };
          get.onerror = () => resolve(false);
        };
        req.onerror = () => resolve(false);
      });
    });
    expect(assetHasBlob, 'assets store 至少一条带非空 Blob 的资产').toBe(true);

    // TC-PER-003：localStorage 无任何工程/媒体数据。
    await qa.ls.assertNoProjectData();

    // 6) TC-PER-002：刷新后自动恢复同一工程。
    await page.reload();
    await expect(page.getByTestId('studio-editor')).toBeVisible();
    await expect(page.getByTestId('studio-clip')).toHaveCount(1, {
      timeout: 20_000,
    });
    await expect(page.getByTestId('studio-project-name')).toHaveText(
      PROJECT_NAME,
    );

    const restoredOverlay = page.getByTestId('studio-caption-overlay');
    await expect(restoredOverlay).toHaveCount(1);
    await expect(restoredOverlay).toHaveText(CAPTION_TEXT);
    await expect(restoredOverlay).toHaveAttribute('data-style-id', STYLE_ID);

    // 配乐/音量随信封恢复。
    await page.locator('[data-studio-tab="music"]').click();
    await expect(
      page.locator(
        `[data-testid="studio-music-row"][data-music-id="${MUSIC_ID}"]`,
      ),
    ).toHaveAttribute('data-selected', 'true');
    await expect(page.getByTestId('studio-volume-slider')).toHaveValue('40');

    // 7) 视频可播放：选中恢复片段 → Blob URL 重建到唯一 video → 真实播放推进。
    await page.getByTestId('studio-clip').first().click();
    const video = page.getByTestId('studio-player-video');
    await expect(video).toBeAttached();
    await expect
      .poll(
        () =>
          video.evaluate((el) => {
            const v = el as HTMLVideoElement;
            return v.currentSrc.startsWith('blob:') && v.readyState >= 1;
          }),
        { timeout: 15_000, message: '恢复片段重建 blob: URL 并加载元数据' },
      )
      .toBe(true);

    await video.evaluate((el) => {
      const v = el as HTMLVideoElement;
      v.muted = true; // 满足浏览器自动播放策略；不改变产品 muted=false 口径
      return v.play();
    });
    await expect
      .poll(
        () => video.evaluate((el) => (el as HTMLVideoElement).currentTime),
        {
          timeout: 15_000,
          message: '刷新恢复后视频真实播放（currentTime 推进）',
        },
      )
      .toBeGreaterThan(0);

    // 8) 导出编辑方案：下载文件名冻结 + JSON 合法 + 内容为恢复工程。
    const downloadPromise = page.waitForEvent('download');
    await page.getByTestId('studio-export-button').click();
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toBe(EXPORT_FILENAME);
    const downloadPath = await download.path();
    expect(downloadPath).toBeTruthy();
    const dto = JSON.parse(readFileSync(downloadPath as string, 'utf8')) as {
      clips?: readonly unknown[];
      caption?: string;
    };
    expect(Array.isArray(dto.clips)).toBe(true);
    expect(dto.clips).toHaveLength(1);
    expect(dto.caption).toBe(CAPTION_TEXT);

    qa.expectNoConsoleErrors();
  });
});
