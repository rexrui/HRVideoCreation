/**
 * QA2-02 PR-B：真实播放语义 + 花字字幕 + 合成音讯。
 *
 * 覆盖：TC-PLY-001~007（兼 008/009）、TC-AUD-001~007/009~013（兼 008/014）。
 * 全部走默认 4173 生产 preview（AudioContext spy 为测试侧 addInitScript，
 * 不依赖 VITE_TEST_HOOKS；TSR-9 已签收三通道 H.264 真实出画）。
 *
 * 音频 spy 口径见 e2e/qa2/audio-spy.ts（TSR-6）；16 拍/triangle[1,11,13]
 * 以 QA2-01 冻结助手为准，合并后按真实调度序列校准（QA2-RECONCILE）。
 */
import { expect, test } from './qa2/qa-test';
import { audioLog, installAudioSpy, oscTypesInOrder } from './qa2/audio-spy';
import {
  COPY,
  FX_IDS,
  MUSIC_IDS,
  S,
  fxButton,
  musicRow,
} from './qa2/selectors';
import {
  applyTrimSeconds,
  clickRulerAtMs,
  expectClipCount,
  gotoCleanEditor,
  importDataIds,
  selectClipById,
  switchTab,
} from './qa2/studio-flows';

test.describe('PR-B 播放语义（TC-PLY-001/002/005/006/007/008）', () => {
  test.beforeEach(async ({ page }) => {
    await gotoCleanEditor(page);
  });

  test('TC-PLY-005/008/009 @p0：空工程控件禁用；video 无 controls；空态 CTA 打开文件选择器', async ({
    page,
  }) => {
    await expect(page.getByTestId(S.playButton)).toBeDisabled();
    await expect(page.getByTestId(S.prevButton)).toBeDisabled();
    await expect(page.getByTestId(S.nextButton)).toBeDisabled();
    await expect(page.getByTestId(S.splitButton)).toBeDisabled();
    await expect(page.getByTestId(S.deleteButton)).toBeDisabled();
    await expect(page.getByTestId(S.movePrevButton)).toBeDisabled();
    await expect(page.getByTestId(S.moveNextButton)).toBeDisabled();

    // PLY-009：空态导入 CTA 等价 file input。
    const chooserPromise = page.waitForEvent('filechooser');
    await page.getByTestId(S.previewImport).click();
    expect(await chooserPromise).toBeTruthy();

    // 导入后唯一 video 挂载且无原生 controls（TC-PLY-008）。
    await importDataIds(page, ['F-A']);
    await expectClipCount(page, 1);
    const video = page.getByTestId(S.playerVideo);
    await expect(video).toBeAttached();
    await expect(video).not.toHaveAttribute('controls');
  });

  test('TC-PLY-001 @p0：整片连播正式变更（M1.5 §C.5 v2）——自动接续片段2、全局时间码连续、到总时长停止', async ({
    page,
  }) => {
    // 顺序 [C(5s), A(8s)]：C 裁 0–3000（dur3000），A 裁 1000–6000（dur5000）；总 8000ms。
    await importDataIds(page, ['F-C', 'F-A']);
    await expectClipCount(page, 2);
    const ids = await page.evaluate(() =>
      Array.from(
        document.querySelectorAll<HTMLElement>('[data-testid="studio-clip"]'),
        (n) => n.dataset.clipId as string,
      ),
    );
    await selectClipById(page, ids[0] as string);
    await applyTrimSeconds(page, 0, 3.0);
    await selectClipById(page, ids[1] as string);
    await applyTrimSeconds(page, 1.0, 6.0);

    // 回到片段1（C）并经主按钮播放（真实用户手势，允许有声播放）。
    await selectClipById(page, ids[0] as string);
    const video = page.getByTestId(S.playerVideo);
    await expect
      .poll(() => video.evaluate((el) => (el as HTMLVideoElement).readyState), {
        timeout: 15_000,
      })
      .toBeGreaterThanOrEqual(1);

    await page.getByTestId(S.playButton).click();
    await expect(page.getByTestId(S.playButton)).toHaveAttribute(
      'data-play-state',
      'playing',
      { timeout: 10_000 },
    );

    // ① 片段1 到 3000ms 自动接续片段2（不暂停、硬切无转场）：
    //    选中回声到片段2（PR#46 防护下不重置播放位置），video 绑定切到片段2。
    await expect(page.locator(`[data-clip-id="${ids[1]}"]`)).toHaveAttribute(
      'data-selected',
      'true',
      { timeout: 20_000 },
    );
    await expect(video).toHaveAttribute(
      'data-active-clip-id',
      ids[1] as string,
      { timeout: 5_000 },
    );
    // 连播跨段播放态不中断（无 paused 抖动到按钮态）。
    await expect(page.getByTestId(S.playButton)).toHaveAttribute(
      'data-play-state',
      'playing',
    );

    // ② 全局时间码连续越过片段1 终点 3000ms（studio-time 整数毫秒投影）。
    await expect
      .poll(
        async () =>
          Number(
            await page.getByTestId(S.time).getAttribute('data-current-ms'),
          ),
        { timeout: 10_000 },
      )
      .toBeGreaterThan(3100);

    // ③ 到全片 total=8000ms（片段2 local 5000=source 6.0s）才停止；不循环回片段1。
    await expect(page.getByTestId(S.playButton)).toHaveAttribute(
      'data-play-state',
      /paused|ended/,
      { timeout: 30_000 },
    );
    await expect(page.getByTestId(S.time)).toHaveAttribute(
      'data-current-ms',
      '8000',
      { timeout: 5_000 },
    );
    await expect(video).toHaveAttribute(
      'data-active-clip-id',
      ids[1] as string,
    );
    await expect(page.locator(`[data-clip-id="${ids[1]}"]`)).toHaveAttribute(
      'data-selected',
      'true',
    );

    // ④ 到点后再按播放：FSM onPlay 把末段 local 复位 0，视频回到片段2 裁剪起点
    //    sourceStart=1000ms（currentTime≈1.0s）重播，而非片段1。
    await page.getByTestId(S.playButton).click();
    await expect(page.getByTestId(S.playButton)).toHaveAttribute(
      'data-play-state',
      'playing',
      { timeout: 10_000 },
    );
    await expect
      .poll(
        () => video.evaluate((el) => (el as HTMLVideoElement).currentTime),
        { timeout: 10_000 },
      )
      .toBeGreaterThanOrEqual(0.9);
    await expect
      .poll(
        () => video.evaluate((el) => (el as HTMLVideoElement).currentTime),
        { timeout: 5_000 },
      )
      .toBeLessThan(2.0);
  });

  test('TC-PLY-002 @p0：ruler 跨片段 seek → 选中切换、画面定位局部时间、播放头全局一致', async ({
    page,
  }) => {
    await importDataIds(page, ['F-A', 'F-C']);
    await expectClipCount(page, 2);
    // 直接点 ruler 约 9000ms：落在片段2（A 8000 + C 5000，C 区间 [8000,13000)）。
    // 9000ms 落在片段2（F-C：[8000,13000)）内局部约 1000ms；px/ms 由刻度几何反推。
    await clickRulerAtMs(page, 9000);

    const ids = await page.evaluate(() =>
      Array.from(
        document.querySelectorAll<HTMLElement>('[data-testid="studio-clip"]'),
        (n) => n.dataset.clipId as string,
      ),
    );
    await expect(page.locator(`[data-clip-id="${ids[1]}"]`)).toHaveAttribute(
      'data-selected',
      'true',
    );
    // 播放头全局时间与点击一致（显式状态锚点）。
    await expect(page.getByTestId(S.playhead)).toHaveAttribute(
      'data-time-ms',
      /^900[0-9]$/,
    );
    const video = page.getByTestId(S.playerVideo);
    await expect
      .poll(
        () =>
          video.evaluate((el) => {
            const v = el as HTMLVideoElement;
            return v.readyState >= 1 ? v.currentTime : -1;
          }),
        {
          timeout: 15_000,
          message: '跨片段 seek 后新片段元数据就绪并定位到 ~1.0s',
        },
      )
      .toBeGreaterThan(0.5); // 片段2 局部约 1000ms（9000-8000）
  });

  test('TC-PLY-006 @p0：播放越过裁剪终点立即暂停并钳制到 3000ms，裁剪点不改写', async ({
    page,
  }) => {
    // 最终架构 PlaybackController 以 rAF 读 currentTime 投影（不订阅合成 timeupdate），
    // 故 E2E 走真实播放到边界；1ms 钳制精度由内核单测保证（测试计划 §2.2 E2E 只留用户可观测证据）。
    await importDataIds(page, ['F-C']); // 5s
    const id = await page.evaluate(
      () =>
        document.querySelector<HTMLElement>('[data-testid="studio-clip"]')!
          .dataset.clipId!,
    );
    await applyTrimSeconds(page, 0, 3.0);
    await expect(page.locator(`[data-clip-id="${id}"]`)).toHaveAttribute(
      'data-end-ms',
      '3000',
    );

    const video = page.getByTestId(S.playerVideo);
    await expect
      .poll(
        () => video.evaluate((el) => (el as HTMLVideoElement).readyState >= 1),
        { timeout: 15_000 },
      )
      .toBe(true);
    await page.getByTestId(S.playButton).click();
    await expect(page.getByTestId(S.playButton)).toHaveAttribute(
      'data-play-state',
      'playing',
    );

    // 到 3000ms 边界自动暂停（不连播；单片段无下一段）。
    await expect(page.getByTestId(S.playButton)).toHaveAttribute(
      'data-play-state',
      /paused|ended/,
      { timeout: 15_000 },
    );
    // 播放头钳到 3000ms（rAF 投影容差 10ms；模型 1ms 口径归 U 通道）。
    await expect(page.getByTestId(S.playhead)).toHaveAttribute(
      'data-time-ms',
      /^(299[0-9]|3000)$/,
      { timeout: 5_000 },
    );
    // 裁剪点不被回写。
    await expect(page.locator(`[data-clip-id="${id}"]`)).toHaveAttribute(
      'data-end-ms',
      '3000',
    );
  });

  test('TC-PLY-007 @p0：上一段/下一段首尾夹紧不循环', async ({ page }) => {
    await importDataIds(page, ['F-A', 'F-C', 'F-B']);
    await expectClipCount(page, 3);
    const ids = await page.evaluate(() =>
      Array.from(
        document.querySelectorAll<HTMLElement>('[data-testid="studio-clip"]'),
        (n) => n.dataset.clipId as string,
      ),
    );
    // 选中中段：prev/next 均可用。
    await selectClipById(page, ids[1] as string);
    await expect(page.getByTestId(S.prevButton)).toBeEnabled();
    await expect(page.getByTestId(S.nextButton)).toBeEnabled();

    // 上一段到首段：选中 ids[0]，首段 prev 按契约 disabled（夹紧不循环）。
    await page.getByTestId(S.prevButton).click();
    await expect(page.locator(`[data-clip-id="${ids[0]}"]`)).toHaveAttribute(
      'data-selected',
      'true',
    );
    await expect(page.getByTestId(S.prevButton)).toBeDisabled();

    // 两次下一段到末段：ids[1]→ids[2]，末段 next disabled。
    await page.getByTestId(S.nextButton).click();
    await expect(page.locator(`[data-clip-id="${ids[1]}"]`)).toHaveAttribute(
      'data-selected',
      'true',
    );
    await page.getByTestId(S.nextButton).click();
    await expect(page.locator(`[data-clip-id="${ids[2]}"]`)).toHaveAttribute(
      'data-selected',
      'true',
    );
    await expect(page.getByTestId(S.nextButton)).toBeDisabled();
  });

  test('TC-PLY-003 @p0：四档比例即时切换并回显，跨片段保持', async ({
    page,
  }) => {
    await importDataIds(page, ['F-B', 'F-A']); // F-B 竖屏 720x1280
    await expectClipCount(page, 2);
    const select = page.getByTestId(S.ratioSelect);
    const frame = page.getByTestId(S.playerFrame);
    for (const ratio of ['16:9', '1:1', '9:16', 'source'] as const) {
      await select.selectOption(ratio);
      await expect(select).toHaveValue(ratio);
      // QA2-RECONCILE: source 时 data-ratio 取值（source 或 effective 9:16）按最终实现核对。
      await expect(frame).toHaveAttribute('data-ratio', ratio);
    }
    // 切到另一片段后用户选择保持（会话态）。
    const ids = await page.evaluate(() =>
      Array.from(
        document.querySelectorAll<HTMLElement>('[data-testid="studio-clip"]'),
        (n) => n.dataset.clipId as string,
      ),
    );
    await selectClipById(page, ids[1] as string);
    await expect(select).toHaveValue('source');
  });

  test('TC-PLY-004 + TC-AUD-013 @p0：全屏下花字定位；overlay computed 定位/穿透/居中', async ({
    page,
  }) => {
    // 测试侧 Fullscreen stub（headless 无真实窗口管理器；T 通道，不改产品代码）。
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
    await gotoCleanEditor(page);
    await importDataIds(page, ['F-A']);
    await switchTab(page, 'caption');
    // M1.5-A1：先显式添加字幕块，再编辑其文本。
    await page.getByTestId(S.captionAddButton).click();
    await page.getByTestId(S.captionInput).fill('夏季大促');
    // M1.5-B1 v2：testid 直接挂块节点（添加后块处于选中态 → 可拖）。
    const overlay = page.getByTestId(S.captionOverlay);
    await expect(overlay).toHaveCount(1);
    await expect(overlay).toBeVisible();
    await expect(overlay).toHaveAttribute('data-block-id', /.+/);
    await expect(overlay).toHaveAttribute('data-pos-x', '0.500');
    await expect(overlay).toHaveAttribute('data-pos-y', '0.780');
    await expect(overlay).toHaveAttribute('data-draggable', 'true');

    // TC-AUD-013 v2（PRD §B3.2 正式变更）：中心锚点 left/top 投影 +
    // translate(-50%,-50%) 居中；默认 (0.5,0.78) 观感≈原 bottom:22%；
    // 选中命中态 pointer-events:auto（未选中穿透由 TC-M15-028 覆盖）。
    const geom = await overlay.evaluate((el) => {
      const node = el as HTMLElement;
      const cs = getComputedStyle(node);
      const frame = node.closest<HTMLElement>(
        '[data-testid="studio-player-frame"]',
      );
      if (frame === null) {
        return {
          position: cs.position,
          pointerEvents: cs.pointerEvents,
          translate: cs.translate,
          centerXRatio: null,
          centerYRatio: null,
        };
      }
      const nr = node.getBoundingClientRect();
      const fr = frame.getBoundingClientRect();
      // 中心用 rect（含独立 translate:-50% 居中；popfx scale 以中心为原点不移中心）。
      return {
        position: cs.position,
        pointerEvents: cs.pointerEvents,
        translate: cs.translate,
        centerXRatio: (nr.left + nr.width / 2 - fr.left) / fr.width,
        centerYRatio: (nr.top + nr.height / 2 - fr.top) / fr.height,
      };
    });
    expect(geom.position).toBe('absolute');
    expect(geom.pointerEvents).toBe('auto');
    // 独立 translate 居中（-50% 解析为负的自身宽高一半，矩阵含负平移）。
    expect(geom.translate).not.toBe('none');
    expect(geom.centerXRatio).toBeCloseTo(0.5, 1);
    expect(geom.centerYRatio).toBeCloseTo(0.78, 1);

    // 全屏：请求全屏 → stage data-fullscreen=true，overlay 仍挂载且归一化坐标不变。
    await page.getByTestId(S.fullscreenButton).click();
    await expect(page.getByTestId(S.playerStage)).toHaveAttribute(
      'data-fullscreen',
      'true',
    );
    await expect(overlay).toBeVisible();
    await expect(overlay).toHaveAttribute('data-pos-x', '0.500');
    await expect(overlay).toHaveAttribute('data-pos-y', '0.780');
    // 无头环境用 stub 模拟浏览器 Esc 的退出动作（Esc 本身是浏览器原生行为）。
    await page.evaluate(() => document.exitFullscreen());
    await expect(page.getByTestId(S.playerStage)).toHaveAttribute(
      'data-fullscreen',
      'false',
    );
  });
});

test.describe('PR-B 花字面板（TC-AUD-010/011/012/014）', () => {
  test.beforeEach(async ({ page }) => {
    await gotoCleanEditor(page);
    await importDataIds(page, ['F-A']);
    await switchTab(page, 'caption');
  });

  test('TC-AUD-010/012 @p0：15 样式冻结序列；空文本点样式自动填默认文案；aria-pressed 唯一', async ({
    page,
  }) => {
    // M1.5-A1：样式作用于当前选中字幕块；先添加空块。
    await page.getByTestId(S.captionAddButton).click();
    const buttons = page.getByTestId(S.fxButton);
    await expect(buttons).toHaveCount(15);
    const ids = await buttons.evaluateAll((nodes) =>
      nodes.map((n) => (n as HTMLElement).dataset.styleId),
    );
    expect(ids).toEqual([...FX_IDS]);

    // 空文本点第 4 个样式 → 默认文案 + overlay 块出现（fx3 字面量类）。
    await fxButton(page, FX_IDS[3] as never).click();
    await expect(page.getByTestId(S.captionInput)).toHaveValue(
      COPY.defaultCaption,
    );
    const overlay = page.getByTestId(S.captionOverlay);
    await expect(overlay).toHaveCount(1);
    // M1.5-B1：testid 即块节点本身。
    const overlayBlock = overlay;
    await expect(overlayBlock).toHaveClass(/fx3/);
    await expect(fxButton(page, FX_IDS[3] as never)).toHaveAttribute(
      'aria-pressed',
      'true',
    );

    // 逐个切换：fxN 字面量类与 aria-pressed 跟随（含 fx10–14 后置五项）。
    for (const [index, id] of FX_IDS.entries()) {
      await fxButton(page, id).click();
      await expect(overlayBlock).toHaveClass(new RegExp(`fx${index}\\b`));
      await expect(fxButton(page, id)).toHaveAttribute('aria-pressed', 'true');
    }
  });

  test('TC-AUD-011 @p0：输入实时呈现；清空后 overlay 从 DOM 移除（非透明）', async ({
    page,
  }) => {
    await page.getByTestId(S.captionAddButton).click();
    await page.getByTestId(S.captionInput).fill('夏季大促');
    const overlay = page.getByTestId(S.captionOverlay);
    await expect(overlay).toHaveCount(1);
    await expect(overlay).toHaveText('夏季大促');
    await page.getByTestId(S.captionInput).fill('');
    await expect(overlay).toHaveCount(0);
  });
});

test.describe('PR-B 音讯面板（TC-AUD-001~007/009）', () => {
  test.beforeEach(async ({ page }) => {
    await installAudioSpy(page);
    await gotoCleanEditor(page);
    await switchTab(page, 'music');
  });

  test('TC-AUD-001/009 @p0：恰 15 曲目冻结 id；无 duck/denoise 控件；说明文案', async ({
    page,
  }) => {
    await expect(page.getByTestId(S.musicRow)).toHaveCount(15);
    const ids = await page
      .getByTestId(S.musicRow)
      .evaluateAll((nodes) =>
        nodes.map((n) => (n as HTMLElement).dataset.musicId),
      );
    expect(ids).toEqual([...MUSIC_IDS]);
    // M1.5-A1 说明文案在旧冻结句基础上追加「添加块」指引（语义子串断言）。
    await expect(page.getByTestId(S.audioDisclaimer)).toContainText(
      COPY.audioDisclaimer,
    );
    await expect(page.locator('#duck')).toHaveCount(0);
    await expect(page.getByText(/降噪|denoise/i)).toHaveCount(0);
  });

  test('TC-AUD-002/003 @p0：试听 toggle；恰 16 音符后自停复位；同曲再点停止', async ({
    page,
  }) => {
    // 第 1 首（idx0，sine）。
    const row = musicRow(page, MUSIC_IDS[0] as never);
    const preview = row.getByTestId(S.musicPreviewButton);
    await preview.click();
    await expect(preview).toHaveAttribute('data-playing', 'true');

    // TC-AUD-003：恰 16 个振荡器（16 拍，每音符一个）。
    await expect
      .poll(
        async () =>
          (await audioLog(page)).filter((e) => e.type === 'osc-create').length,
        { timeout: 20_000 },
      )
      .toBe(16);

    // 16 拍结束自动停止，按钮复位 ▶（调度时长随 BPM，给宽超时）。
    await expect(preview).toHaveAttribute('data-playing', 'false', {
      timeout: 30_000,
    });

    // 同曲再点 = 播放；再点 = 停止复位。
    await preview.click();
    await expect(preview).toHaveAttribute('data-playing', 'true');
    await preview.click();
    await expect(preview).toHaveAttribute('data-playing', 'false');
  });

  test('TC-AUD-004 @p0：第 1/11/13 首 triangle，第 0/2/10 首 sine（整曲振荡器同波形）', async ({
    page,
  }) => {
    // 验收单「1、11、13 号」为曲目 0 基索引（constants music.ts 实测：
    // idx1=music-industrial-beat、idx11=music-global-business、idx13=music-smart-factory 为 triangle）。
    async function playAndGetTypes(musicId: string): Promise<string[]> {
      const before = oscTypesInOrder(await audioLog(page)).length;
      await musicRow(page, musicId as never)
        .getByTestId(S.musicPreviewButton)
        .click();
      await expect
        .poll(async () => oscTypesInOrder(await audioLog(page)).length, {
          timeout: 20_000,
        })
        .toBeGreaterThanOrEqual(before + 16);
      return oscTypesInOrder(await audioLog(page)).slice(before, before + 16);
    }

    for (const idx of [1, 11, 13]) {
      const types = await playAndGetTypes(MUSIC_IDS[idx] as string);
      expect(types).toHaveLength(16);
      expect(types.every((t) => t === 'triangle')).toBe(true);
    }
    for (const idx of [0, 2, 10]) {
      const types = await playAndGetTypes(MUSIC_IDS[idx] as string);
      expect(types).toHaveLength(16);
      expect(types.every((t) => t === 'sine')).toBe(true);
    }
  });

  test('TC-AUD-002 他曲切换 @p0：第3行播放中点第8行，旧停新播', async ({
    page,
  }) => {
    const r3 = musicRow(page, MUSIC_IDS[2] as never);
    const r8 = musicRow(page, MUSIC_IDS[7] as never);
    await r3.getByTestId(S.musicPreviewButton).click();
    await expect(r3.getByTestId(S.musicPreviewButton)).toHaveAttribute(
      'data-playing',
      'true',
    );
    await r8.getByTestId(S.musicPreviewButton).click();
    await expect(r8.getByTestId(S.musicPreviewButton)).toHaveAttribute(
      'data-playing',
      'true',
    );
    await expect(r3.getByTestId(S.musicPreviewButton)).toHaveAttribute(
      'data-playing',
      'false',
    );
  });

  test('TC-AUD-007/TC-M15-017 @p0：未选块滑杆 disabled+35；点行在播放头加块；音量写块与摘要', async ({
    page,
  }) => {
    // M1.5-A1：添加块要求工程非空（旧选曲单例已删除）。
    await importDataIds(page, ['F-A']);
    // 未选配乐块：滑杆 disabled，显示默认 35 与提示。
    await expect(page.getByTestId(S.volumeSlider)).toBeDisabled();
    await expect(page.getByTestId(S.volumeValue)).toHaveText('音量 35%');
    await expect(page.getByTestId(S.musicSelectHint)).toBeVisible();

    // 点行主体（非试听按钮）=播放头添加第 5 首块并选中。
    await musicRow(page, 'music-brand-prelude').click();
    await expect(musicRow(page, 'music-brand-prelude')).toHaveAttribute(
      'data-selected',
      'true',
    );
    const block = page.locator(
      '[data-testid="studio-block"][data-music-id="music-brand-prelude"]',
    );
    await expect(block).toHaveCount(1);
    await expect(block).toContainText('品牌序章');
    await expect(block).toContainText('35%');

    // 滑杆启用；拖到 80 写入选中块。
    await expect(page.getByTestId(S.volumeSlider)).toBeEnabled();
    await page.getByTestId(S.volumeSlider).fill('80');
    await expect(page.getByTestId(S.volumeValue)).toHaveText('音量 80%');
    await expect(block).toContainText('80%');

    // 再选他曲 = 换曲（不新增块）。
    await musicRow(page, MUSIC_IDS[0] as never).click();
    await expect(page.getByTestId('studio-block')).toHaveCount(1);

    // 启动一次试听后调音量，预览增益随之变化（不崩；增益断言走 audio-spy 单测）。
    await musicRow(page, MUSIC_IDS[0] as never)
      .getByTestId(S.musicPreviewButton)
      .click();
    await page.getByTestId(S.volumeSlider).fill('60');
  });

  test('TC-AUD-006 @p0：试听中切 Tab 立即停止并复位', async ({ page }) => {
    const row = musicRow(page, MUSIC_IDS[0] as never);
    await row.getByTestId(S.musicPreviewButton).click();
    await expect(row.getByTestId(S.musicPreviewButton)).toHaveAttribute(
      'data-playing',
      'true',
    );
    await switchTab(page, 'caption');
    // 切走后面板卸载；回到音乐 Tab，按钮状态复位（无残留 playing）。
    await switchTab(page, 'music');
    await expect(
      musicRow(page, MUSIC_IDS[0] as never).getByTestId(S.musicPreviewButton),
    ).toHaveAttribute('data-playing', 'false');
    const log = await audioLog(page);
    expect(log.some((e) => e.type === 'osc-stop' || e.type === 'close')).toBe(
      true,
    );
  });

  test('TC-AUD-005 @p0：resume 发生在点击手势调用栈内（spy 记录 stack）', async ({
    page,
  }) => {
    await musicRow(page, MUSIC_IDS[0] as never)
      .getByTestId(S.musicPreviewButton)
      .click();
    await expect
      .poll(
        async () =>
          (await audioLog(page)).filter((e) => e.type === 'resume').length,
      )
      .toBeGreaterThan(0);
    const resumes = (await audioLog(page)).filter((e) => e.type === 'resume');
    expect(resumes[0]?.stack ?? '').toMatch(/click|pointer|user/i);
  });
});
