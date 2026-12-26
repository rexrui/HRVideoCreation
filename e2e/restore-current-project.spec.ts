/**
 * DEV5-04 最终装配 · M1.5 A0：刷新恢复当前工程
 *
 * 两个用例（任务书要求 v1 历史信封与 v2 新写都覆盖）：
 * 1. v1 历史信封（单例 musicId/volume/caption/styleId）：先导入真实 fixture 落
 *    assets Blob，再用该 mediaId 种子 v1 __current__，reload 后验证自动迁移
 *    （配乐/音量/花字命中块、视频 blob: 可播）；
 * 2. v2 原生信封：UI 会话自动保存出的 v2 块数组，reload 直接恢复、块 id 不丢。
 *
 * 选用 MX-WEBM-VP9（VP9 在 chromium 真实解码；三通道回归另走 CI）。
 */
import { readFileSync } from 'node:fs';

import { expect, test } from './qa2/qa-test';
import { fixtureAbsPath, fixtureByDataId } from './qa2/manifest';
import { PREVIEW_TEST_URL } from './qa2/constants';
import { S } from './qa2/selectors';

const FIXTURE_DATA_ID = 'MX-WEBM-VP9';
const CAPTION_TEXT = '夏季大促';
const MUSIC_ID = 'music-brand-prelude';
const STYLE_ID = 'fx-neon-outline';

const ISO = '2026-12-25T08:00:00.000Z';

/** 导入真实 fixture，返回 assets store 中该资产的 mediaId（种子信封引用它）。 */
async function importFixtureAndReadMediaId(
  page: import('@playwright/test').Page,
): Promise<string> {
  const fixture = fixtureByDataId(FIXTURE_DATA_ID);
  if (fixture === undefined) {
    throw new Error(`测试夹具缺失：${FIXTURE_DATA_ID}`);
  }
  await page
    .locator('[data-testid="studio-file-input"]')
    .setInputFiles(fixtureAbsPath(fixture));
  await expect(page.getByTestId(S.clip)).toHaveCount(1, { timeout: 20_000 });

  return page.evaluate(() => {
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
}

function v1Envelope(mediaId: string, clipId: string): Record<string, unknown> {
  return {
    schemaVersion: 1,
    kind: 'editor',
    id: '__current__',
    name: '演示作品A',
    merchant: { id: 'demo', name: '演示商家' },
    createdAt: ISO,
    updatedAt: ISO,
    clips: [
      {
        id: clipId,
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
    musicId: MUSIC_ID,
    volume: 40,
    caption: CAPTION_TEXT,
    styleId: STYLE_ID,
  };
}

async function assertRestoredProject(page: import('@playwright/test').Page) {
  const video = page.getByTestId(S.playerVideo);
  await expect(video).toBeAttached();
  await expect
    .poll(
      () =>
        video.evaluate((el) =>
          (el as HTMLVideoElement).currentSrc.startsWith('blob:'),
        ),
      { timeout: 15_000 },
    )
    .toBe(true);

  await page.locator('[data-studio-tab="music"]').click();
  // M1.5-A1：迁移产生真实配乐块（行选中态改为块会话选中，恢复后未选中块）。
  const musicBlock = page.locator(
    `[data-testid="${S.block}"][data-block-kind="music"][data-music-id="${MUSIC_ID}"]`,
  );
  await expect(musicBlock).toHaveCount(1);
  await expect(musicBlock).toContainText('40%');
  await expect(page.getByTestId(S.volumeSlider)).toBeDisabled();

  const overlay = page.getByTestId(S.captionOverlay);
  await expect(overlay).toHaveCount(1);
  await expect(overlay).toHaveText(CAPTION_TEXT);
  // 样式落在块节点（fx-neon-outline = 冻结 fx3 字面量类）。
  await expect(overlay.locator('[data-block-id]')).toHaveClass(/fx3/);
}

test.describe('DEV5-04 刷新恢复（M1.5：v1 自动迁移 + v2 原生恢复）', () => {
  test.beforeEach(async ({ page, qa }) => {
    await page.goto(PREVIEW_TEST_URL);
    await qa.idb.clear();
    await qa.ls.clear();
    await page.reload();
    await expect(page.getByTestId('editor-empty-state')).toBeVisible();
  });

  test('v1 历史信封：迁移为块后配乐/音量/花字/视频全部恢复，导出为 v2 形状', async ({
    page,
    qa,
  }) => {
    test.setTimeout(120_000);
    const mediaId = await importFixtureAndReadMediaId(page);
    const clipId = `clip_${mediaId.slice('media_'.length)}`;

    // 直接种子 v1 历史信封（物理 id __current__，读边界归一化 + 迁移）。
    await qa.idb.seedProject(v1Envelope(mediaId, clipId));
    await page.reload();

    await assertRestoredProject(page);

    // 导出为 v2 块数组，块 id/linkedClipId 不出现，音乐块继承旧 volume=40。
    const downloadPromise = page.waitForEvent('download');
    await page.getByTestId(S.exportButton).click();
    const download = await downloadPromise;
    const path = await download.path();
    expect(path).toBeTruthy();
    const text = readFileSync(path as string, 'utf8');
    const dto = JSON.parse(text) as Record<string, unknown>;
    expect(dto.schemaVersion).toBe(2);
    expect(dto).not.toHaveProperty('musicId');
    const musicBlock = (dto.musicBlocks as Array<Record<string, unknown>>)[0];
    expect(musicBlock).toMatchObject({
      musicId: MUSIC_ID,
      volume: 40,
      startMs: 0,
    });
    expect(musicBlock).not.toHaveProperty('id');
    const captionBlock = (
      dto.captionBlocks as Array<Record<string, unknown>>
    )[0];
    expect(captionBlock).toMatchObject({
      text: CAPTION_TEXT,
      styleId: STYLE_ID,
      posX: 0.5,
      posY: 0.78,
    });
    expect(captionBlock).not.toHaveProperty('id');

    await expect(page.getByTestId(S.editor)).toBeVisible();
  });

  test('v2 原生信封：UI 会话自动保存的块数组刷新直接恢复', async ({
    page,
    qa,
  }) => {
    test.setTimeout(120_000);
    await importFixtureAndReadMediaId(page);
    await expect(page.getByTestId(S.clip)).toHaveCount(1);

    // 播放头加配乐块（音量 40）+ 添加字幕块/文本/样式：M1.5-A1 块命令写出 v2 数组。
    await page.locator('[data-studio-tab="music"]').click();
    await page
      .locator(`[data-testid="${S.musicRow}"][data-music-id="${MUSIC_ID}"]`)
      .click();
    await page.getByTestId(S.volumeSlider).fill('40');
    await page.locator('[data-studio-tab="caption"]').click();
    await page.getByTestId(S.captionAddButton).click();
    await page.getByTestId(S.captionInput).fill(CAPTION_TEXT);
    await page
      .locator(`[data-testid="${S.fxButton}"][data-style-id="${STYLE_ID}"]`)
      .click();
    await expect(page.getByTestId(S.captionOverlay)).toHaveText(CAPTION_TEXT);

    // 自动保存的 __current__ 为 v2，记录块 id（刷新后不丢）。
    let before: Record<string, unknown> = {};
    await expect
      .poll(
        async () => {
          const rows = await qa.idb.getAll<Record<string, unknown>>('projects');
          before = rows.find((r) => r.id === '__current__') ?? {};
          return before.schemaVersion;
        },
        { timeout: 15_000 },
      )
      .toBe(2);
    const musicBlockId = (
      before.musicBlocks as Array<Record<string, unknown>>
    )[0]?.id;
    const captionBlockId = (
      before.captionBlocks as Array<Record<string, unknown>>
    )[0]?.id;
    expect(typeof musicBlockId).toBe('string');
    expect(typeof captionBlockId).toBe('string');

    await page.reload();
    await assertRestoredProject(page);

    const after = await qa.idb.getAll<Record<string, unknown>>('projects');
    const current = after.find((r) => r.id === '__current__');
    expect(current?.schemaVersion).toBe(2);
    expect(
      (current?.musicBlocks as Array<Record<string, unknown>>)[0]?.id,
    ).toBe(musicBlockId);
    expect(
      (current?.captionBlocks as Array<Record<string, unknown>>)[0]?.id,
    ).toBe(captionBlockId);
    expect(current).not.toHaveProperty('caption');
  });
});
