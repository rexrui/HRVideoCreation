/**
 * M1.5-A2 E2E：片段音量/静音（TC-M15-029）、配乐块音量/喇叭（TC-M15-030）、
 * 音频块 Inspector（TC-M15-032）、分离音频全链路（TC-M15-035/036/037/038）、
 * 配乐随连播响起的 TimelineAudioDriver debug 证据。
 *
 * 全部用例跑 4174 testhooks 构建（window.__hrvsDebug.timelineAudio/historyDepth），
 * 标题带 @p0 供 chrome/msedge 三通道 `--grep @p0` 矩阵收录。
 * 选择器只走 qa2/selectors 字典；等待一律显式状态断言，禁 sleep。
 */
import { expect, test } from './qa2/qa-test';
import { PREVIEW_TEST_URL } from './qa2/constants';
import { debugHistoryDepth, debugTimelineAudio } from './qa2/debug';
import { COPY, MUSIC_IDS, S, musicRow } from './qa2/selectors';
import {
  applyTrimSeconds,
  clickRulerAtMs,
  expectClipCount,
  expectClipProbeState,
  firstClipId,
  gotoCleanEditor,
  importDataIds,
  selectClipById,
  switchTab,
} from './qa2/studio-flows';

test.use({ baseURL: PREVIEW_TEST_URL });

function audioBlockLocator(page: import('@playwright/test').Page) {
  return page.locator(`[data-testid="${S.block}"][data-block-kind="audio"]`);
}

function musicBlockLocator(page: import('@playwright/test').Page) {
  return page.locator(`[data-testid="${S.block}"][data-block-kind="music"]`);
}

test.describe('M1.5-A2 音量三件套（TC-M15-029/030/032）', () => {
  test('TC-M15-029 @p0：原声音量/静音即时写唯一 video 通道，默认 100，undo 回滚', async ({
    page,
    qa,
  }) => {
    await gotoCleanEditor(page);
    await importDataIds(page, ['F-A']);
    const clipId = await firstClipId(page);
    await selectClipById(page, clipId);
    await expectClipProbeState(page, clipId, 'ready');

    const slider = page.getByTestId(S.clipVolumeSlider);
    const checkbox = page.getByTestId(S.clipMutedCheckbox);
    await expect(slider).toHaveValue('100');
    await expect(checkbox).not.toBeChecked();
    const video = page.getByTestId(S.playerVideo);
    await expect
      .poll(() => video.evaluate((el) => (el as HTMLVideoElement).volume))
      .toBe(1);

    // 滑杆到 0 → <video>.volume=0（React doc 订阅 → controller.documentChanged）。
    await slider.fill('0');
    await expect
      .poll(() => video.evaluate((el) => (el as HTMLVideoElement).volume), {
        timeout: 10_000,
      })
      .toBe(0);

    // 勾选静音 → video.muted=true。
    await checkbox.check();
    await expect
      .poll(() => video.evaluate((el) => (el as HTMLVideoElement).muted), {
        timeout: 10_000,
      })
      .toBe(true);

    // 工具栏撤销两条命令（焦点在 range/checkbox，全局快捷键让位，走按钮）。
    await page.getByTestId(S.undoButton).click();
    await expect(checkbox).not.toBeChecked();
    await page.getByTestId(S.undoButton).click();
    await expect(slider).toHaveValue('100');
    await expect
      .poll(() => video.evaluate((el) => (el as HTMLVideoElement).volume))
      .toBe(1);

    qa.expectNoConsoleErrors();
  });

  test('TC-M15-030 @p0：配乐块独立音量写块摘要，块喇叭切换 data-muted', async ({
    page,
    qa,
  }) => {
    await gotoCleanEditor(page);
    await importDataIds(page, ['F-A']);
    await switchTab(page, 'music');

    // 点第一行（非试听按钮）在播放头加配乐块并选中，面板滑杆启用。
    await musicRow(page, MUSIC_IDS[0] as never).click();
    const block = musicBlockLocator(page).first();
    await expect(block).toHaveCount(1);
    await expect(page.getByTestId(S.volumeSlider)).toBeEnabled();

    await page.getByTestId(S.volumeSlider).fill('60');
    await expect(block).toContainText('60%');
    await expect(block).toHaveAttribute('data-muted', 'false');

    // 块上喇叭：music 无 muted 字段，静音=volume 0（BlockLayer data-muted 投影）。
    await block.getByTestId(S.blockMuteButton).click();
    await expect(block).toHaveAttribute('data-muted', 'true');
    await block.getByTestId(S.blockMuteButton).click();
    await expect(block).toHaveAttribute('data-muted', 'false');

    qa.expectNoConsoleErrors();
  });

  test('TC-M15-032 @p0：选中分离音频块 → 音频块 Inspector，音量/静音只作用于块', async ({
    page,
    qa,
  }) => {
    await gotoCleanEditor(page);
    await importDataIds(page, ['F-A']);
    const clipId = await firstClipId(page);
    await selectClipById(page, clipId);
    await expectClipProbeState(page, clipId, 'ready');
    await page.getByTestId(S.detachAudioButton).click();
    const audioBlock = audioBlockLocator(page).first();
    await expect(audioBlock).toHaveCount(1);

    // 分离后片段被 composite 静音；先在片段上下文手动取消静音（clipMuted=false），
    // 以便随后证明音频块的音量/静音操作不会回写片段字段。
    await expect(page.getByTestId(S.clipMutedCheckbox)).toBeChecked();
    await page.getByTestId(S.clipMutedCheckbox).uncheck();
    await expect(page.getByTestId(S.clipMutedCheckbox)).not.toBeChecked();

    // 选中音频块（单击块体；BlockLayer 选中+seek）。
    await audioBlock.click();
    await expect(page.getByTestId(S.audioInspectorTitle)).toBeVisible();
    const blockSlider = page.getByTestId(S.audioBlockVolumeSlider);
    const blockCheckbox = page.getByTestId(S.audioBlockMutedCheckbox);
    await expect(blockSlider).toHaveValue('100');

    await blockSlider.fill('55');
    await blockCheckbox.check();
    await expect(audioBlock).toHaveAttribute('data-muted', 'true');

    // 回到片段上下文：clipVolume 仍 100、clipMuted 保持先前的 false，
    // 音频块的 55/静音只作用于块（TC-M15-032 隔离断言）。
    await selectClipById(page, clipId);
    await expect(page.getByTestId(S.clipVolumeSlider)).toHaveValue('100');
    await expect(page.getByTestId(S.clipMutedCheckbox)).not.toBeChecked();

    qa.expectNoConsoleErrors();
  });
});

test.describe('M1.5-A2 分离音频全链路（TC-M15-035/036/037/038）', () => {
  test('TC-M15-035 @p0：分离生成 linked 音频块+角标+片段静音，historyDepth+1，undo 原子回滚', async ({
    page,
    qa,
  }) => {
    test.setTimeout(60_000);
    await gotoCleanEditor(page);
    await importDataIds(page, ['F-A']);
    const clipId = await firstClipId(page);
    await selectClipById(page, clipId);
    await expectClipProbeState(page, clipId, 'ready');

    const before = await debugHistoryDepth(page);
    await page.getByTestId(S.detachAudioButton).click();

    const audioBlock = audioBlockLocator(page).first();
    await expect(audioBlock).toHaveCount(1);
    await expect(audioBlock).toHaveAttribute('data-block-kind', 'audio');
    await expect(audioBlock).toHaveAttribute('data-linked', 'true');

    // 片段轨角标（限定在 clip 节点内，避免与 Inspector 同名 testid 冲突）。
    await expect(
      page
        .locator(
          `[data-testid="${S.clip}"][data-clip-id="${clipId}"] [data-testid="${S.clipDetachedBadge}"]`,
        )
        .first(),
    ).toBeVisible();
    await expect(page.getByTestId(S.clipMutedCheckbox)).toBeChecked();
    await expect(page.getByTestId(S.detachAudioButton)).toBeDisabled();
    await expect(page.getByTestId(S.detachAudioButton)).toHaveAttribute(
      'title',
      '已分离（见音频轨）',
    );

    const after = await debugHistoryDepth(page);
    expect(after.past).toBe(before.past + 1); // composite 一条历史

    // undo 原子回滚：音频块消失、片段取消静音。
    await page.getByTestId(S.undoButton).click();
    await expect(audioBlock).toHaveCount(0);
    await expect(page.getByTestId(S.clipMutedCheckbox)).not.toBeChecked();

    qa.expectNoConsoleErrors();
  });

  test('TC-M15-037 @p0：删除 linked 块 = 恢复原音 composite + Toast，撤销可还原', async ({
    page,
    qa,
  }) => {
    test.setTimeout(60_000);
    await gotoCleanEditor(page);
    await importDataIds(page, ['F-A']);
    const clipId = await firstClipId(page);
    await selectClipById(page, clipId);
    await expectClipProbeState(page, clipId, 'ready');
    await page.getByTestId(S.detachAudioButton).click();
    const audioBlock = audioBlockLocator(page).first();
    await expect(audioBlock).toHaveCount(1);
    await expect(page.getByTestId(S.clipMutedCheckbox)).toBeChecked();

    // 块 × 按钮走 restoreClipAudio composite（无确认弹窗）。
    await audioBlock.getByTestId(S.blockDeleteButton).click();
    await expect(audioBlock).toHaveCount(0);
    await expect(
      page
        .getByTestId(S.toastItem)
        .filter({ hasText: COPY.toastRestoreClipAudio })
        .first(),
    ).toBeVisible({ timeout: 10_000 });
    await expect(page.getByTestId(S.clipMutedCheckbox)).not.toBeChecked();

    // 撤销恢复块与静音态（一条 composite 历史）。
    await page.getByTestId(S.undoButton).click();
    await expect(audioBlockLocator(page).first()).toHaveCount(1);
    await expect(page.getByTestId(S.clipMutedCheckbox)).toBeChecked();

    qa.expectNoConsoleErrors();
  });

  test('TC-M15-036 @p0：linked 块随分割同步两段，删前段级联删对应音频块', async ({
    page,
    qa,
  }) => {
    test.setTimeout(90_000);
    await gotoCleanEditor(page);
    await importDataIds(page, ['F-A']);
    const clipId = await firstClipId(page);
    await selectClipById(page, clipId);
    await expectClipProbeState(page, clipId, 'ready');
    // 先裁成确定的 [0,6000]，分离块区间=0–6000。
    await applyTrimSeconds(page, 0, 6.0);
    await page.getByTestId(S.detachAudioButton).click();
    await expect(audioBlockLocator(page)).toHaveCount(1);

    // 播放头定位 3000ms（左闭右开落在片段内）→ 工具栏分割。
    await clickRulerAtMs(page, 3000);
    await page.getByTestId(S.splitButton).click();

    await expectClipCount(page, 2);
    const audioBlocks = audioBlockLocator(page);
    await expect(audioBlocks).toHaveCount(2);
    for (const node of await audioBlocks.all()) {
      await expect(node).toHaveAttribute('data-linked', 'true');
    }

    // 分割后选中左段（selectionAfter=leftId）；删左段 → composite 级联删其 linked 块，
    // 右段视频与右段音频保留。
    await page.getByTestId(S.deleteButton).click();
    await expectClipCount(page, 1);
    await expect(audioBlockLocator(page)).toHaveCount(1);
    await expect(audioBlockLocator(page).first()).toHaveAttribute(
      'data-linked',
      'true',
    );

    qa.expectNoConsoleErrors();
  });

  test('TC-M15-038 @p0：AI 占位片段分离区灰显禁用并给 title 原因', async ({
    page,
    qa,
  }) => {
    await gotoCleanEditor(page);
    await switchTab(page, 'ai');
    await page.getByTestId(S.aiPromptInput).fill('商品旋转展示');
    await page.getByTestId(S.aiInsertButton).click();

    const aiClip = page.locator(
      `[data-testid="${S.clip}"][data-kind="ai-placeholder"]`,
    );
    await expect(aiClip).toHaveCount(1, { timeout: 10_000 });
    await aiClip.click();

    await expect(page.getByTestId(S.clipAudioSection)).toHaveAttribute(
      'data-disabled',
      'true',
    );
    await expect(page.getByTestId(S.clipVolumeSlider)).toBeDisabled();
    await expect(page.getByTestId(S.clipMutedCheckbox)).toBeDisabled();
    await expect(page.getByTestId(S.detachAudioButton)).toBeDisabled();
    await expect(page.getByTestId(S.detachAudioButton)).toHaveAttribute(
      'title',
      'AI 示例片段无音频',
    );

    qa.expectNoConsoleErrors();
  });
});

test.describe('M1.5-A2 TimelineAudioDriver 随连播调度（B4.5 debug 证据）', () => {
  test('TC-M15-030/配乐连播 @p0：播放后 timelineAudio 出现活跃配乐块与调度音符', async ({
    page,
    qa,
  }) => {
    test.setTimeout(60_000);
    await gotoCleanEditor(page);
    await importDataIds(page, ['F-A']);
    await expectClipCount(page, 1);
    const clipId = await firstClipId(page);
    await expectClipProbeState(page, clipId, 'ready');

    await switchTab(page, 'music');
    await musicRow(page, MUSIC_IDS[0] as never).click();
    await expect(musicBlockLocator(page).first()).toHaveCount(1);

    await selectClipById(page, clipId);
    await page.getByTestId(S.playButton).click();
    await expect(page.getByTestId(S.playButton)).toHaveAttribute(
      'data-play-state',
      'playing',
      { timeout: 10_000 },
    );

    // 播放沿同步建 AudioContext 并完成首轮前瞻调度（不依赖 interval）。
    await expect
      .poll(async () => (await debugTimelineAudio(page)).scheduledNoteCount, {
        timeout: 15_000,
        message: 'TimelineAudioDriver 应已调度配乐音符',
      })
      .toBeGreaterThan(0);
    const status = await debugTimelineAudio(page);
    expect(status.activeMusicBlockIds.length).toBeGreaterThan(0);
    expect(status.degraded).toBe(false);

    await page.getByTestId(S.playButton).click();
    qa.expectNoConsoleErrors();
  });

  test('TC-M15-035/分离连播 @p0：分离块播放时 driver 登记活跃分离音频块', async ({
    page,
    qa,
  }) => {
    test.setTimeout(60_000);
    await gotoCleanEditor(page);
    await importDataIds(page, ['F-A']);
    const clipId = await firstClipId(page);
    await selectClipById(page, clipId);
    await expectClipProbeState(page, clipId, 'ready');
    await page.getByTestId(S.detachAudioButton).click();
    await expect(audioBlockLocator(page)).toHaveCount(1);

    await page.getByTestId(S.playButton).click();
    await expect(page.getByTestId(S.playButton)).toHaveAttribute(
      'data-play-state',
      'playing',
      { timeout: 10_000 },
    );
    await expect
      .poll(
        async () => (await debugTimelineAudio(page)).activeAudioBlockIds.length,
        { timeout: 15_000, message: 'driver 应命中当前分离音频块' },
      )
      .toBeGreaterThan(0);
    const status = await debugTimelineAudio(page);
    expect(status.mediaElementCount).toBeGreaterThan(0);

    await page.getByTestId(S.playButton).click();
    qa.expectNoConsoleErrors();
  });
});
