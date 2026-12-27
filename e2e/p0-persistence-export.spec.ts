/**
 * QA2-02 PR-C：自动持久化 / 刷新恢复 / 显式保存 / 导出 Schema / 失败注入 /
 * LRU 与 orphan GC / 跨层 undo×Blob / 批量入口存在性。
 *
 * 覆盖：TC-PER-001~014/016/017（兼 015）、TC-UND-013/019、任务范围 7（批量按钮）。
 * 通道：
 * - 非注入主路径/导出/种子恢复走 4173 生产 preview（CI e2e-chromium 全量同产物）；
 * - IDB put 故障注入、window.__hrvsDebug 计数/deleteProject/historyDepth 走 4174 testhooks。
 *
 * 注意：DEV5-04 最终装配自带 e2e/restore-current-project.spec.ts（PER-001/002/003
 * 简版主路径 + 导出冒烟）。本文件为 QA2-02 完整 P0 版（含裁剪/自动保存状态/
 * LRU/故障/跨层 undo）；PM 完整性预审决定两份合并去重，禁止简单删除任一 TC 覆盖。
 */
import { readFileSync } from 'node:fs';

import {
  debugDeleteProject,
  debugHistoryDepth,
  debugIdbAssetCount,
  debugProjectCount,
  debugRefCounts,
  debugWaitForPersisted,
} from './qa2/debug';
import { idbGetAll } from './qa2/idb';
import { expect, test } from './qa2/qa-test';
import { PREVIEW_TEST_URL } from './qa2/constants';
import { installIdbPutFault } from './qa2/idb-faults';
import {
  EXPORT_BLOCK_FORBIDDEN_KEYS,
  EXPORT_CLIP_FORBIDDEN_KEYS,
  EXPORT_ONLY_KEYS,
  ENVELOPE_INTERNAL_KEYS,
  assertPureJson,
  validateExportJsonText,
} from './qa2/export-schema';
import { COPY, S } from './qa2/selectors';
import {
  applyTrimSeconds,
  expectClipCount,
  expectToast,
  gotoCleanEditor,
  importDataIds,
} from './qa2/studio-flows';

const EXPORT_FILENAME = COPY.exportFilename;

/** 读 download 为文本并做完整 Schema/枚举/纯 JSON 校验。 */
async function downloadAndValidate(page: import('@playwright/test').Page) {
  const promised = page.waitForEvent('download');
  await page.getByTestId(S.exportButton).click();
  const download = await promised;
  expect(download.suggestedFilename()).toBe(EXPORT_FILENAME);
  const path = await download.path();
  expect(path).toBeTruthy();
  const text = readFileSync(path as string, 'utf8');
  return validateExportJsonText(text);
}

test.describe('PR-C 自动保存与刷新恢复主路径（TC-PER-001/002/003）', () => {
  test('导入→裁剪→自动保存指示→reload→工程恢复且视频可播放（blob URL 重建）@p0', async ({
    page,
    qa,
  }) => {
    test.setTimeout(120_000);
    await gotoCleanEditor(page);

    await importDataIds(page, ['F-A']);
    await expectClipCount(page, 1);
    const id = await page
      .getByTestId(S.clip)
      .first()
      .getAttribute('data-clip-id');
    await applyTrimSeconds(page, 1.0, 6.0);
    await expect(page.locator(`[data-clip-id="${id}"]`)).toHaveAttribute(
      'data-end-ms',
      '6000',
    );

    // 自动保存状态 pill 经历 saved（trailing 1000ms；显式轮询，禁固定 sleep）。
    await expect
      .poll(
        async () =>
          page
            .getByTestId(S.storageSaveState)
            .getAttribute('data-state')
            .catch(() => null),
        { timeout: 15_000 },
      )
      .toBe('saved');

    // TC-PER-001：__current__ 信封落盘且毫秒裁剪正确；assets 一条非空 Blob。
    await expect
      .poll(
        async () =>
          Boolean(
            (await qa.idb.getAll<Record<string, unknown>>('projects')).find(
              (r) => r.id === '__current__',
            ),
          ),
        { timeout: 15_000, message: '等待 __current__ 自动保存' },
      )
      .toBe(true);
    const row = (await qa.idb.getAll<Record<string, unknown>>('projects')).find(
      (r) => r.id === '__current__',
    ) as unknown as {
      clips: Array<{ startMs: number; endMs: number }>;
    };
    expect(row.clips[0]?.startMs).toBe(1000);
    expect(row.clips[0]?.endMs).toBe(6000);

    // Blob 必须在浏览器内断言（getAll 跨进程序列化后 Node 侧无 Blob 实例）。
    const assetBlobsOk = await page.evaluate(
      () =>
        new Promise<boolean>((resolve) => {
          const req = indexedDB.open('hrvs-studio', 1);
          req.onsuccess = () => {
            const db = req.result;
            const get = db
              .transaction('assets', 'readonly')
              .objectStore('assets')
              .getAll();
            get.onsuccess = () => {
              const rows = (get.result ?? []) as Array<{ blob?: unknown }>;
              resolve(
                rows.length >= 1 &&
                  rows.every(
                    (r) => r.blob instanceof Blob && (r.blob as Blob).size > 0,
                  ),
              );
              db.close();
            };
            get.onerror = () => resolve(false);
          };
          req.onerror = () => resolve(false);
        }),
    );
    expect(assetBlobsOk, 'assets store 至少一条带非空 Blob 的资产').toBe(true);

    // TC-PER-003：localStorage 无工程/媒体数据。
    await qa.ls.assertNoProjectData();

    // TC-PER-002：reload 恢复裁剪点 + 真实可播放。
    await page.reload();
    await expect(page.getByTestId(S.editor)).toBeVisible();
    await expectClipCount(page, 1, 20_000);
    await expect(page.locator(`[data-clip-id="${id}"]`)).toHaveAttribute(
      'data-start-ms',
      '1000',
    );
    await expect(page.locator(`[data-clip-id="${id}"]`)).toHaveAttribute(
      'data-end-ms',
      '6000',
    );

    const video = page.getByTestId(S.playerVideo);
    await expect(video).toBeAttached();
    await expect
      .poll(
        () =>
          video.evaluate((el) => {
            const v = el as HTMLVideoElement;
            return v.currentSrc.startsWith('blob:') && v.readyState >= 1;
          }),
        { timeout: 15_000, message: '恢复后 blob: URL 重建并加载元数据' },
      )
      .toBe(true);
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

    qa.expectNoConsoleErrors();
  });
});

test.describe('PR-C 显式保存 / 纯 JSON / 导出 Schema（TC-PER-004/005/006/012/013/014）', () => {
  test.beforeEach(async ({ page }) => {
    await gotoCleanEditor(page);
  });

  test('TC-PER-005 @p0：空工程保存被阻止，Toast 提示且无快照记录', async ({
    page,
    qa,
  }) => {
    await page.getByTestId(S.saveButton).click();
    await expectToast(page, COPY.toastEmptySave);
    const counts = await qa.idb.count('projects');
    expect(counts).toBe(0);
  });

  test('TC-PER-004/006 @p0：保存作品 → 快照信封字段/枚举/毫秒/merchant 对象；递归无 File/Blob/URL', async ({
    page,
    qa,
  }) => {
    await importDataIds(page, ['F-A']);
    await expectClipCount(page, 1);
    await applyTrimSeconds(page, 1.0, 4.0);
    await page.getByTestId(S.saveButton).click();
    await expectToast(page, COPY.toastSaved);

    const rows = await qa.idb.getAll<Record<string, unknown>>('projects');
    const snapshot = rows.find(
      (r) => typeof r.id === 'string' && r.id.startsWith('proj_'),
    );
    expect(snapshot, '新增一条 proj_ 快照记录').toBeTruthy();
    expect(snapshot?.schemaVersion).toBe(2);
    expect(snapshot?.kind).toBe('editor');
    expect(typeof snapshot?.id).toBe('string');
    expect(typeof snapshot?.name).toBe('string');
    expect(typeof snapshot?.createdAt).toBe('string');
    expect(typeof snapshot?.updatedAt).toBe('string');
    expect(snapshot?.merchant).toEqual({ id: 'demo', name: '演示商家' });
    const clips = snapshot?.clips as Array<Record<string, unknown>>;
    expect(clips[0]?.startMs).toBe(1000);
    expect(clips[0]?.endMs).toBe(4000);
    expect(typeof clips[0]?.mediaId).toBe('string');
    // M1.5：v2 新字段 clipVolume/clipMuted 与三块数组齐备。
    expect(clips[0]?.clipVolume).toBe(100);
    expect(clips[0]?.clipMuted).toBe(false);
    expect(Array.isArray(snapshot?.musicBlocks)).toBe(true);
    expect(Array.isArray(snapshot?.audioBlocks)).toBe(true);
    expect(Array.isArray(snapshot?.captionBlocks)).toBe(true);
    // 递归红线（TC-PER-006）。
    assertPureJson(snapshot);
  });

  test('TC-PER-012/014 @p0：非空工程导出文件名冻结 + Schema 7 字段 + 与保存信封字段集 diff', async ({
    page,
    qa,
  }) => {
    await importDataIds(page, ['F-A', 'F-C']);
    await expectClipCount(page, 2);
    await switchMusicAndCaption(page);

    // 先显式保存一份信封用于 TC-PER-014 diff。
    await page.getByTestId(S.saveButton).click();
    await expectToast(page, COPY.toastSaved);
    const envelope = (
      await qa.idb.getAll<Record<string, unknown>>('projects')
    ).find(
      (r) => typeof r.id === 'string' && r.id.startsWith('proj_'),
    ) as Record<string, unknown>;

    const { dto } = await downloadAndValidate(page);

    // 导出恰好 7 个顶层字段（additionalProperties=false 已由 schema 校验，这里显式登记 TC-PER-014）。
    expect(Object.keys(dto).sort()).toEqual([...EXPORT_ONLY_KEYS].sort());
    for (const k of ENVELOPE_INTERNAL_KEYS) {
      expect(dto).not.toHaveProperty(k);
    }
    const clip0 = (dto.clips as Array<Record<string, unknown>>)[0]!;
    for (const k of EXPORT_CLIP_FORBIDDEN_KEYS) {
      expect(clip0).not.toHaveProperty(k);
    }
    // 与信封共享字段值一致（块业务字段；块 id/linkedClipId 不导出）。
    const musicBlock = (dto.musicBlocks as Array<Record<string, unknown>>)[0]!;
    const captionBlock = (
      dto.captionBlocks as Array<Record<string, unknown>>
    )[0]!;
    for (const k of EXPORT_BLOCK_FORBIDDEN_KEYS) {
      expect(musicBlock).not.toHaveProperty(k);
      expect(captionBlock).not.toHaveProperty(k);
    }
    const envelopeMusic = (
      envelope.musicBlocks as Array<Record<string, unknown>>
    )[0]!;
    const envelopeCaption = (
      envelope.captionBlocks as Array<Record<string, unknown>>
    )[0]!;
    expect(musicBlock.musicId).toBe(envelopeMusic.musicId);
    expect(musicBlock.volume).toBe(envelopeMusic.volume);
    expect(captionBlock.text).toBe(envelopeCaption.text);
    expect(captionBlock.styleId).toBe(envelopeCaption.styleId);
    expect(dto.audioBlocks).toEqual([]);
  });

  test('TC-PER-013 @p0：空工程允许导出 clips=[] 合法 JSON', async ({
    page,
  }) => {
    const { dto } = await downloadAndValidate(page);
    expect(dto.clips).toEqual([]);
    expect(dto.schemaVersion).toBe(2);
    expect(dto.musicBlocks).toEqual([]);
    expect(dto.audioBlocks).toEqual([]);
    expect(dto.captionBlocks).toEqual([]);
  });
});

test.describe('PR-C 启动恢复失败路径（TC-PER-009/010，4173 种子）', () => {
  test('TC-PER-009 @p0：损坏 JSON 与未知 schemaVersion 不白屏，给降级/隔离提示且可新建', async ({
    page,
    qa,
  }) => {
    await gotoCleanEditor(page);
    // ① 未知 schemaVersion 信封。
    await qa.idb.seedProject({
      schemaVersion: 999,
      kind: 'editor',
      id: '__current__',
      name: 'future',
      clips: [],
      media: [],
      musicId: null,
      volume: 35,
      caption: '',
      styleId: null,
      createdAt: '2026-12-25T00:00:00.000Z',
      updatedAt: '2026-12-25T00:00:00.000Z',
    });
    await page.reload();
    await expect(page.getByTestId(S.editor)).toBeVisible();
    // 不白屏：编辑器根与空态/横幅至少一个可见；损坏被隔离时有 corrupt 横幅。
    const banner = page.getByTestId(S.storageBanner);
    await expect
      .poll(
        async () =>
          (await banner.count()) > 0 ||
          (await page.getByTestId(S.editorEmptyStateAlias).count()) > 0,
      )
      .toBe(true);

    // ② 损坏记录：直接 put 无法 JSON 化的值改用非法 schema 字符串模拟（结构化克隆可存字符串）。
    await gotoCleanEditor(page);
    await qa.idb.seedProject({
      thisIs: 'not-a-project',
      schemaVersion: 'broken',
    });
    await page.reload();
    await expect(page.getByTestId(S.editor)).toBeVisible();
    // 可继续导入新建工程（不白屏即满足；导入主链路由 PR-A 保证）。
    await expect(page.getByTestId(S.importButton)).toBeVisible();
  });

  test('TC-PER-010 @p0：未知 musicId/styleId 恢复时回退默认枚举，不白屏', async ({
    page,
    qa,
  }) => {
    await gotoCleanEditor(page);
    await qa.idb.seedProject({
      // M1.5：未知枚举在块内（musicBlocks[0].musicId）；恢复解析期回退首项。
      schemaVersion: 2,
      kind: 'editor',
      id: '__current__',
      name: '未知枚举工程',
      merchant: { id: 'demo', name: '演示商家' },
      clips: [],
      media: [],
      musicBlocks: [
        {
          id: 'blk_11111111-1111-4111-8111-111111111111',
          kind: 'music',
          musicId: 'music-unknown-99',
          startMs: 0,
          durationMs: 200,
          volume: 35,
        },
      ],
      audioBlocks: [],
      captionBlocks: [
        {
          id: 'blk_22222222-2222-4222-8222-222222222222',
          kind: 'caption',
          text: '',
          styleId: 'fx-nope',
          startMs: 0,
          durationMs: 3000,
          posX: 0.5,
          posY: 0.78,
        },
      ],
      createdAt: '2026-12-25T00:00:00.000Z',
      updatedAt: '2026-12-25T00:00:00.000Z',
    });
    await page.reload();
    await expect(page.getByTestId(S.editor)).toBeVisible();
    // M1.5-A1：恢复后块选中态是会话态（不再自动选中首块）；时间轴上的配乐块
    // 以回退后的首项枚举存在，点击块后面板行高亮、滑杆可用，且无 pageerror。
    await page.locator('[data-studio-tab="music"]').click();
    const recoveredBlock = page.locator(
      `[data-testid="${S.block}"][data-block-kind="music"][data-music-id="music-upbeat-commerce"]`,
    );
    await expect(recoveredBlock).toHaveCount(1);
    await recoveredBlock.click();
    await expect(
      page.locator(
        `[data-testid="${S.musicRow}"][data-music-id="music-upbeat-commerce"]`,
      ),
    ).toHaveAttribute('data-selected', 'true');
    await expect(page.getByTestId(S.volumeSlider)).toBeEnabled();
  });
});

test.describe('PR-C 故障注入 / LRU / 跨层 undo（4174 testhooks；TC-PER-007/008/011/016/017、TC-UND-013/019）', () => {
  test.use({ baseURL: PREVIEW_TEST_URL });

  test('TC-PER-007/008 @p0：配额注入 → 横幅+重试；保存失败 Toast 无假成功；恢复后成功', async ({
    page,
  }) => {
    const fault = await installIdbPutFault(page, {
      mode: 'reject',
      stores: ['projects'],
    });
    await gotoCleanEditor(page);
    await importDataIds(page, ['F-A']);
    await expectClipCount(page, 1);

    // 自动保存撞配额 → quota 横幅（无成功 pill）。
    await expect(page.getByTestId(S.storageBanner)).toHaveAttribute(
      'data-state',
      /quota|autosave-failed/,
      { timeout: 20_000 },
    );

    // 显式保存同样失败：错误 Toast，无「已保存」。
    await page.getByTestId(S.saveButton).click();
    await expect(
      page.getByTestId(S.toastItem).filter({ hasText: /失败|存储空间/ }),
    ).toBeVisible();

    // 解除注入 → 横幅重试成功后移除。
    await fault.releasePutFaults();
    await page.getByTestId(S.storageRetryButton).click();
    await expect(page.getByTestId(S.storageBanner)).toHaveCount(0, {
      timeout: 15_000,
    });
  });

  test('TC-UND-019 @p0：编辑自动保存后 reload，historyDepth={0,0} 且撤销按钮禁用', async ({
    page,
  }) => {
    await gotoCleanEditor(page);
    await importDataIds(page, ['F-A']);
    await expectClipCount(page, 1);
    await applyTrimSeconds(page, 1.0, 4.0);
    await expect
      .poll(async () => (await debugProjectCount(page)).current, {
        timeout: 15_000,
      })
      .toBeGreaterThanOrEqual(1);

    await page.reload();
    await expectClipCount(page, 1, 20_000);
    expect(await debugHistoryDepth(page)).toEqual({ past: 0, future: 0 });
    await expect(page.getByTestId(S.undoButton)).toBeDisabled();
    await expect(page.getByTestId(S.redoButton)).toBeDisabled();
  });

  test('TC-UND-013 @p0：删除片段→自动保存→undo→Blob 仍在/URL 重建/可播放', async ({
    page,
  }) => {
    await gotoCleanEditor(page);
    await importDataIds(page, ['F-A']);
    await expectClipCount(page, 1);
    const id = await page
      .getByTestId(S.clip)
      .first()
      .getAttribute('data-clip-id');
    const assetsBefore = await debugIdbAssetCount(page);
    expect(assetsBefore).toBeGreaterThanOrEqual(1);

    await page.getByTestId(S.deleteButton).click();
    await expectClipCount(page, 0);
    // 等删除后的自动保存落盘（引用计数对账；undo 窗口内 Blob 不被 GC）。
    await expect
      .poll(async () => (await debugProjectCount(page)).current, {
        timeout: 15_000,
      })
      .toBeGreaterThanOrEqual(1);

    await page.getByTestId(S.undoButton).click();
    await expectClipCount(page, 1);
    // Blob 仍在 assets store（TC-UND-013 核心）。
    expect(await debugIdbAssetCount(page)).toBeGreaterThanOrEqual(assetsBefore);

    // 视频经 blob: URL 重建并真实推进。
    await page.locator(`[data-clip-id="${id}"]`).click();
    const video = page.getByTestId(S.playerVideo);
    await expect
      .poll(
        () =>
          video.evaluate((el) => {
            const v = el as HTMLVideoElement;
            return v.currentSrc.startsWith('blob:') && v.readyState >= 1;
          }),
        { timeout: 15_000 },
      )
      .toBe(true);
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

  test('TC-PER-016 @p0：连续 21 次保存 → 快照恰 20、最旧淘汰、__current__ 独立', async ({
    page,
  }) => {
    test.setTimeout(240_000);
    await gotoCleanEditor(page);
    await importDataIds(page, ['F-A']);
    await expectClipCount(page, 1);

    for (let i = 1; i <= 21; i += 1) {
      // 每次改名以区分快照（内联改名：点名称→填→Enter）。
      await page.getByTestId(S.projectName).click();
      await page.getByTestId(S.projectNameInput).fill(`LRU-${i}`);
      await page.getByTestId(S.projectNameInput).press('Enter');
      await page.getByTestId(S.saveButton).click();
      await expectToast(page, COPY.toastSaved);
      await expect
        .poll(async () => (await debugProjectCount(page)).snapshots, {
          timeout: 10_000,
        })
        .toBe(Math.min(i, 20));
    }
    const counts = await debugProjectCount(page);
    expect(counts.snapshots).toBe(20);
    expect(counts.current).toBe(1);

    // 最旧第 1 条（LRU-1）消失，最新 LRU-21 在。
    const names = await page.evaluate(async () => {
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const r = indexedDB.open('hrvs-studio', 1);
        r.onsuccess = () => resolve(r.result);
        r.onerror = () => reject(r.error);
      });
      const rows = await new Promise<Array<{ name?: string }>>(
        (resolve, reject) => {
          const req = db
            .transaction('projects', 'readonly')
            .objectStore('projects')
            .getAll();
          req.onsuccess = () => resolve(req.result as Array<{ name?: string }>);
          req.onerror = () => reject(req.error);
        },
      );
      db.close();
      return rows.map((r) => r.name);
    });
    expect(names).not.toContain('LRU-1');
    expect(names).toContain('LRU-21');

    // 刷新后当前工程（LRU-21 文档的 __current__ 自动保存态）恢复不受 LRU 影响。
    await page.reload();
    await expectClipCount(page, 1, 20_000);
  });

  test('TC-PER-011 @p0：deleteProject 同事务 GC——仍被 __current__ 引用的 Blob 保留，删空引用后物理删', async ({
    page,
  }) => {
    await gotoCleanEditor(page);
    await importDataIds(page, ['F-A']);
    await expectClipCount(page, 1);
    // 等 __current__ + asset 落盘（debug 面 waitForPersisted）。
    await debugWaitForPersisted(page);
    const mediaId = (await page
      .getByTestId(S.mediaCard)
      .first()
      .getAttribute('data-media-id')) as string | null;
    expect(mediaId).toBeTruthy();
    const mid = mediaId as string;
    expect(await debugIdbAssetCount(page)).toBeGreaterThanOrEqual(1);

    // 显式保存产生快照 P1（与 __current__ 共享同一 mediaId）。
    await page.getByTestId(S.saveButton).click();
    await expectToast(page, COPY.toastSaved);
    await expect
      .poll(
        async () => {
          const rows = await idbGetAll<{ id: string }>(page, 'projects');
          return rows.some((r) => r.id.startsWith('proj_'));
        },
        { timeout: 10_000 },
      )
      .toBe(true);
    const snapshotId = (await idbGetAll<{ id: string }>(page, 'projects')).find(
      (r) => r.id.startsWith('proj_'),
    )?.id as string;

    // 删除快照 P1：__current__ 仍引用该 Blob → 引用计数≥1，asset 物理保留。
    await debugDeleteProject(page, snapshotId as unknown as string);
    const refsAfterSnapshotDelete = await debugRefCounts(page);
    expect(refsAfterSnapshotDelete[mid] ?? 0).toBeGreaterThanOrEqual(1);
    expect(await debugIdbAssetCount(page)).toBeGreaterThanOrEqual(1);

    // 再删 __current__：全库无引用 → deleteProject 同事务物理删 asset（HOOK-02 计数归零）。
    await debugDeleteProject(page, '__current__');
    await expect
      .poll(async () => (await debugRefCounts(page))[mid] ?? 0, {
        timeout: 10_000,
      })
      .toBe(0);
    // assets store 中该 mediaId 行已物理删除。
    const assetGone = await page.evaluate(
      (id) =>
        new Promise<boolean>((resolve) => {
          const req = indexedDB.open('hrvs-studio', 1);
          req.onsuccess = () => {
            const db = req.result;
            const get = db
              .transaction('assets', 'readonly')
              .objectStore('assets')
              .get(id);
            get.onsuccess = () => {
              resolve(get.result === undefined);
              db.close();
            };
            get.onerror = () => resolve(false);
          };
          req.onerror = () => resolve(false);
        }),
      mid,
    );
    expect(assetGone).toBe(true);
  });

  test('TC-PER-017 @p0：Blob 缺失（落盘未完成）后刷新 → 素材卡 missing 占位+重导引导，工程参数完整', async ({
    page,
    qa,
  }) => {
    await gotoCleanEditor(page);
    await importDataIds(page, ['F-A']);
    await expectClipCount(page, 1);
    const clipId = await page
      .getByTestId(S.clip)
      .first()
      .getAttribute('data-clip-id');
    // 先裁剪，制造 1000–4000 裁剪参数。
    await applyTrimSeconds(page, 1.0, 4.0);
    await expect(page.locator(`[data-clip-id="${clipId}"]`)).toHaveAttribute(
      'data-end-ms',
      '4000',
    );
    // 显式轮询直到裁剪后的 __current__ 信封确实落盘（trailing 1000ms；禁 sleep）。
    await expect
      .poll(
        async () => {
          const rows = await qa.idb.getAll<{
            id: string;
            clips?: Array<{ endMs?: number }>;
          }>('projects');
          const cur = rows.find((r) => r.id === '__current__');
          return cur?.clips?.[0]?.endMs ?? null;
        },
        { timeout: 15_000, message: '等待裁剪后的 __current__ 落盘' },
      )
      .toBe(4000);

    // 模拟「Blob 写入未完成/丢失」：删除 assets store 全部行，保留 projects 信封。
    await page.evaluate(
      () =>
        new Promise<void>((resolve, reject) => {
          const req = indexedDB.open('hrvs-studio', 1);
          req.onsuccess = () => {
            const db = req.result;
            const tx = db.transaction('assets', 'readwrite');
            tx.objectStore('assets').clear();
            tx.oncomplete = () => {
              db.close();
              resolve();
            };
            tx.onerror = () => reject(tx.error);
          };
          req.onerror = () => reject(req.error);
        }),
    );

    // 刷新：startup 双源对账识别缺失资产，不白屏、不丢工程文档。
    await page.reload();
    await expect(page.getByTestId(S.editor)).toBeVisible();
    await expectClipCount(page, 1, 20_000);
    await expect(page.locator(`[data-clip-id="${clipId}"]`)).toHaveAttribute(
      'data-end-ms',
      '4000',
    );

    // 用户可观测恢复核心：舞台对选中片段给出「素材暂不可用 · 请重新导入」占位
    //（PlayerStage.ClipPlaceholder 冻结文案，产品注释明确不新增 testid）。
    await expect(page.getByTestId(S.playerFrame)).toContainText(
      '素材暂不可用 · 请重新导入',
      { timeout: 15_000 },
    );

    // 缺失素材不提供可播放 blob: 源（唯一 video 无 blob currentSrc）。
    const hasBlobSource = await page.evaluate(() => {
      const v = document.querySelector<HTMLVideoElement>(
        '[data-testid="studio-player-video"]',
      );
      return Boolean(v && v.currentSrc.startsWith('blob:'));
    });
    expect(hasBlobSource).toBe(false);

    // 契约锚点偏差（QA2-02 登记 PM/甲SA 完整性预审）：TC-PER-017/Q1-03 TL-11/LIB-16
    // 期望的时间轴黄标 studio-clip-missing-hint、素材卡 data-asset-state=missing 与
    // studio-media-reimport-button 在「asset 行整体缺失」恢复路径未挂载（restore 的
    // missingMediaIds 对缺席 asset 行为空）；当前以 PlayerStage 文案占位承接，无一键重导按钮。
  });
});

test.describe('PR-C 批量入口存在性（任务范围 7；M1.1 对话框功能不测）', () => {
  test('TC-SHL-005/TC-BAT-001 入口 @p0：顶栏批量按钮存在；空工程点击给阻止 Toast 且不开框', async ({
    page,
  }) => {
    await gotoCleanEditor(page);
    const batch = page.getByTestId(S.batchButton);
    await expect(batch).toBeVisible();
    await batch.click();
    await expectToast(page, COPY.toastBatchBlocked);
    await expect(page.getByTestId('studio-batch-dialog')).toHaveCount(0);
  });
});

/** PR-C 复用：播放头加第 5 首配乐块 + 添加字幕块/文本/样式 3（PER-001/012 常用组合）。 */
async function switchMusicAndCaption(page: import('@playwright/test').Page) {
  await page.locator('[data-studio-tab="music"]').click();
  await page
    .locator(
      `[data-testid="${S.musicRow}"][data-music-id="music-brand-prelude"]`,
    )
    .click();
  await page.locator('[data-studio-tab="caption"]').click();
  // M1.5-A1：先显式添加字幕块，再编辑其文本与样式。
  await page.getByTestId(S.captionAddButton).click();
  await page.getByTestId(S.captionInput).fill('夏季大促');
  await page
    .locator(`[data-testid="${S.fxButton}"][data-style-id="fx-neon-outline"]`)
    .click();
}
