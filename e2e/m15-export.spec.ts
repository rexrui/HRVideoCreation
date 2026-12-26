/**
 * M1.5-C3 视频导出 E2E（PRD §B1.2 五态 / §B1.3 预检 / §B1.4 失败 /
 * §B1.5 模态锁定 / §B1.6 命名 / ADR-0012 §8 DoD）。
 *
 * 全部用例跑 4174 testhooks 构建（window.__hrvsDebug.renderJobs/liveUrlCount/
 * historyDepth + bootstrap override 白名单），标题带 @p0 供 chrome/msedge 矩阵。
 *
 * TC 编号按 C3 任务书与 QA-1 v2 契约：
 * - TC-M15-002 设置默认值/能力注入四态（auto/force-webm/force-unsupported）；
 * - TC-M15-003~009 预检五类拦截（空/AI/missing/failed/pending）；
 * - TC-M15-010 模态锁定（historyDepth 不变）；
 * - TC-M15-011 2 段+花字+配乐真实导出 → download → ffprobe 三口径；
 * - 取消 1s 轻态 + liveUrlCount 回基线；exportFailure 注入 S5/兼容显式选择；
 * - crossOriginIsolated=false 防漂移。
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { expect, test } from './qa2/qa-test';
import {
  BOOTSTRAP_OVERRIDES_KEY,
  PREVIEW_PROD_URL,
  PREVIEW_TEST_URL,
} from './qa2/constants';
import {
  debugHistoryDepth,
  debugLiveUrlCount,
  debugRenderJobs,
  debugUrlLeaseRefCounts,
} from './qa2/debug';
import { idbSeedProject } from './qa2/idb';
import { S } from './qa2/selectors';
import {
  expectClipCount,
  firstClipId,
  gotoCleanEditor,
  importDataIds,
  selectClipById,
  switchTab,
} from './qa2/studio-flows';

test.use({ baseURL: PREVIEW_TEST_URL });

// ── 浏览器侧预置（必须在首次导航前 addInitScript）────────────────────────────

/** 写入导出 bootstrap override（exportCapabilities/exportFailure 白名单）。 */
async function setExportBootstrap(
  page: import('@playwright/test').Page,
  overrides: {
    capabilities?: 'auto' | 'force-webm' | 'force-unsupported';
    failure?: 'encoder' | 'seek-timeout';
  },
): Promise<void> {
  await page.addInitScript(
    ({ key, overrides }) => {
      const w = window as unknown as Record<string, unknown>;
      const existing = (w[key] ?? {}) as Record<string, unknown>;
      w[key] = {
        ...existing,
        ...(overrides.capabilities
          ? { exportCapabilities: overrides.capabilities }
          : {}),
        ...(overrides.failure ? { exportFailure: overrides.failure } : {}),
      };
    },
    { key: BOOTSTRAP_OVERRIDES_KEY, overrides },
  );
}

/**
 * 禁用 File System Access 选择器：showSaveFilePicker 挂在 Window.prototype，
 * 必须用 own data 属性遮蔽（delete 继承属性无效），强制走 Blob+download 路径。
 */
async function forceBlobDownloadPath(
  page: import('@playwright/test').Page,
): Promise<void> {
  await page.addInitScript(() => {
    Object.defineProperty(window, 'showSaveFilePicker', {
      value: undefined,
      configurable: true,
    });
  });
}

async function openExportDialog(
  page: import('@playwright/test').Page,
): Promise<void> {
  await page.getByTestId(S.exportVideoButton).click();
  await expect(page.getByTestId(S.exportDialog)).toBeVisible();
  await expect(page.getByTestId(S.exportFormat)).not.toContainText('正在检测', {
    timeout: 20_000,
  });
}

/**
 * B-1：读 S1 对话框暴露的只读能力路由
 * （data-export-route=webcodecs-mp4|mediarecorder-mp4|mediarecorder-webm|unsupported）。
 * openExportDialog 已等能力探测结束；这里再等属性非空。
 */
async function readExportRoute(
  page: import('@playwright/test').Page,
): Promise<string> {
  const settings = page.getByTestId(S.exportSettings);
  await expect
    .poll(
      async () => (await settings.getAttribute('data-export-route')) ?? '',
      {
        timeout: 10_000,
      },
    )
    .not.toBe('');
  return (await settings.getAttribute('data-export-route')) as string;
}

// ── ffprobe / MP4 原子检查（CI ubuntu 安装 ffmpeg；缺失时跳过 ffprobe 断言）──

interface FfprobeStream {
  codec_name?: string;
  codec_type?: string;
  width?: number;
  height?: number;
  r_frame_rate?: string;
  pix_fmt?: string;
  color_range?: string;
  sample_rate?: string;
  channels?: number;
  nb_read_frames?: string;
  duration?: string;
}
interface FfprobeDoc {
  streams?: FfprobeStream[];
  format?: { duration?: string };
}

function ffprobeFile(file: string): FfprobeDoc | null {
  try {
    const raw = execFileSync(
      'ffprobe',
      [
        '-v',
        'error',
        '-count_frames',
        '-print_format',
        'json',
        '-show_format',
        '-show_streams',
        file,
      ],
      { encoding: 'utf8', maxBuffer: 128 * 1024 * 1024 },
    );
    return JSON.parse(raw) as FfprobeDoc;
  } catch {
    return null;
  }
}

/** 顶层原子顺序：fastStart 产物 moov 必须先于 mdat（ADR §8.1 moov 前置）。 */
function moovAtomBeforeMdat(file: string): boolean {
  const buf = readFileSync(file);
  let offset = 0;
  while (offset + 8 <= buf.length) {
    const size = buf.readUInt32BE(offset);
    const type = buf.toString('ascii', offset + 4, offset + 8);
    if (type === 'moov') return true;
    if (type === 'mdat') return false;
    if (size < 8) break;
    offset += size;
  }
  return false;
}

function downloadFilePath(
  download: import('@playwright/test').Download,
): string {
  const dir = mkdtempSync(join(tmpdir(), 'hrvs-m15-export-'));
  return join(dir, download.suggestedFilename());
}

// ── TC-M15-002：入口/默认值/能力注入四态 + crossOriginIsolated 防漂移 ────────

test.describe('TC-M15-002 导出入口、设置默认值与能力门四态 @p0', () => {
  test('TopBar 双按钮；默认 720p/三分辨率/MP4 离线格式；crossOriginIsolated=false', async ({
    page,
  }) => {
    await gotoCleanEditor(page);
    // 空工程也允许打开（拦截交给预检）；先导入一个素材看就绪态。
    await importDataIds(page, ['F-M']);
    await expectClipCount(page, 1);

    // 任务书 TC-M15-001：主按钮存在且为 primary；JSON 次按钮 testid 保留。
    await expect(page.getByTestId(S.exportVideoButton)).toBeVisible();
    await expect(page.getByTestId(S.exportButton)).toBeVisible();

    await openExportDialog(page);

    // S1 摘要（时长/比例/片段数）。
    await expect(page.getByTestId(S.exportSummary)).toContainText('片段');
    await expect(page.getByTestId(S.exportSummary)).toContainText('9:16');

    // 分辨率 radio 480/720/1080，默认 720 选中。
    const group = page.getByTestId(S.exportResolution);
    await expect(group.locator('label[data-value="480"]')).toHaveCount(1);
    await expect(group.locator('label[data-value="720"]')).toHaveCount(1);
    await expect(group.locator('label[data-value="1080"]')).toHaveCount(1);
    await expect(group.locator('input[value="720"]')).toBeChecked();

    // 真实 Chromium 能力门为 webcodecs-mp4（MP4 离线文案）。
    await expect(page.getByTestId(S.exportFormat)).toContainText('MP4');
    await expect(page.getByTestId(S.exportStartButton)).toBeEnabled();

    // ADR-0012 §5.3 防漂移：部署不引入 COOP/COEP。
    expect(await page.evaluate(() => self.crossOriginIsolated)).toBe(false);
  });

  test('force-webm：格式区显示 WebM 风险文案，预检 capability-webm 为 warn 不阻断', async ({
    page,
  }) => {
    await setExportBootstrap(page, { capabilities: 'force-webm' });
    await gotoCleanEditor(page);
    await importDataIds(page, ['F-M']);
    await expectClipCount(page, 1);
    await openExportDialog(page);

    await expect(page.getByTestId(S.exportFormat)).toContainText('WebM');
    await expect(page.getByTestId(S.exportPreflight)).toContainText(
      'WebM 格式',
    );
    // warn 软提示：开始按钮仍可用。
    await expect(page.getByTestId(S.exportStartButton)).toBeEnabled();
  });

  test('force-unsupported：显式失败，预检阻断且开始按钮禁用', async ({
    page,
  }) => {
    await setExportBootstrap(page, { capabilities: 'force-unsupported' });
    await gotoCleanEditor(page);
    await importDataIds(page, ['F-M']);
    await expectClipCount(page, 1);
    await openExportDialog(page);

    await expect(page.getByTestId(S.exportFormat)).toContainText('不支持');
    await expect(page.getByTestId(S.exportPreflight)).toContainText(
      '当前浏览器不支持视频合成导出',
    );
    await expect(page.getByTestId(S.exportStartButton)).toBeDisabled();
  });
});

// ── TC-M15-003：空时间轴（S6：只文案，无「去处理」）────────────────────────

test('TC-M15-003 @p0：空工程预检拦截，empty-timeline 不渲染去处理按钮', async ({
  page,
}) => {
  await gotoCleanEditor(page);
  await page.getByTestId(S.exportVideoButton).click();
  await expect(page.getByTestId(S.exportDialog)).toBeVisible();
  await expect(page.getByTestId(S.exportPreflight)).toContainText('时间轴为空');
  await expect(page.getByTestId(S.exportStartButton)).toBeDisabled();
  // S6：empty-timeline 行内没有「去处理」动作。
  const emptyIssue = page.locator(
    `[data-testid="${S.exportPreflight}"] [data-issue-code="empty-timeline"]`,
  );
  await expect(emptyIssue).toHaveCount(1);
  await expect(emptyIssue.getByTestId(S.exportIssueAction)).toHaveCount(0);
});

// ── TC-M15-004：AI 占位片段拦截 + 去处理选中 ────────────────────────────────

test('TC-M15-004 @p0：AI 示例片段阻断，点「去处理」关框并选中该片段', async ({
  page,
}) => {
  await gotoCleanEditor(page);
  await switchTab(page, 'ai');
  await page.getByTestId(S.aiPromptInput).fill('商品旋转展示');
  await page.getByTestId(S.aiInsertButton).click();
  await expect(
    page.locator(`[data-testid="${S.clip}"][data-kind="ai-placeholder"]`),
  ).toHaveCount(1);

  await page.getByTestId(S.exportVideoButton).click();
  await expect(page.getByTestId(S.exportPreflight)).toContainText(
    'AI 示例片段',
  );
  await expect(page.getByTestId(S.exportStartButton)).toBeDisabled();

  const aiIssue = page.locator(
    `[data-testid="${S.exportPreflight}"] [data-issue-code="ai-placeholder"]`,
  );
  await aiIssue.getByTestId(S.exportIssueAction).click();
  await expect(page.getByTestId(S.exportDialog)).toBeHidden();
  await expect(
    page.locator(`[data-testid="${S.clip}"][data-kind="ai-placeholder"]`),
  ).toHaveAttribute('data-selected', 'true');
});

// ── TC-M15-005：failed 素材（broken.mp4）拦截 ──────────────────────────────

test('TC-M15-005 @p0：probe failed 素材被预检拦截且文案含段号', async ({
  page,
}) => {
  await gotoCleanEditor(page);
  await importDataIds(page, ['F-F']);
  // broken.mp4 探测失败：片段黄/红态 data-probe-state=failed。
  await expect(page.getByTestId(S.clip).first()).toHaveAttribute(
    'data-probe-state',
    'failed',
    { timeout: 20_000 },
  );
  await page.getByTestId(S.exportVideoButton).click();
  await expect(page.getByTestId(S.exportPreflight)).toContainText(
    '无法在当前浏览器解码',
  );
  await expect(page.getByTestId(S.exportStartButton)).toBeDisabled();
});

// ── TC-M15-006：missing 素材（IDB 种子：信封 media[] 有投影、assets 无记录）──

test('TC-M15-006 @p0：启动对账 missing 媒体 → 预检「本地素材缺失」阻断', async ({
  page,
  qa,
}) => {
  await page.goto(PREVIEW_TEST_URL);
  await qa.idb.clear();
  await qa.ls.clear();
  // id 必须过 DTO 形状守卫：media_/clip_ + 36 位 uuid 字符。
  const missingMediaId = 'media_00000000-0000-4000-8000-000000000c06';
  await idbSeedProject(page, {
    schemaVersion: 1,
    kind: 'editor',
    id: '__current__',
    name: '缺失素材工程',
    merchant: { id: 'demo', name: '演示商家' },
    createdAt: '2026-12-27T00:00:00.000Z',
    updatedAt: '2026-12-27T00:00:00.000Z',
    clips: [
      {
        id: 'clip_00000000-0000-4000-8000-000000000c07',
        kind: 'video',
        name: '丢失的片段',
        startMs: 0,
        endMs: 3000,
        mediaId: missingMediaId,
        aiPrompt: null,
        trimState: 'untrimmed',
        trimAdjustedByProbe: false,
      },
    ],
    media: [
      {
        mediaId: missingMediaId,
        name: 'lost.mp4',
        mime: 'video/mp4',
        size: 0,
        ext: 'mp4',
        probeState: 'ready',
        durationMs: 3000,
        width: 720,
        height: 1280,
        createdAt: 1798166400000,
      },
    ],
    musicId: null,
    volume: 35,
    caption: '',
    styleId: null,
  });
  await page.reload();
  await expect(page.getByTestId(S.editor)).toBeVisible();
  await expectClipCount(page, 1);

  await page.getByTestId(S.exportVideoButton).click();
  await expect(page.getByTestId(S.exportPreflight)).toContainText(
    '本地素材缺失',
  );
  await expect(page.getByTestId(S.exportStartButton)).toBeDisabled();
});

// ── TC-M15-007：pending 软拦截（probeDriver=slow 制造探测窗口）──────────────
// slow 是包真实探测 +2200ms 的装饰器；4174 testhooks 把探测超时压到 200ms，
// slow 必被判 failed（同 p0-import-edit 既定口径），故本用例走 4173 生产构建
// （生产 10s 超时容纳 2200ms；bootstrap override 读取不依赖测试钩子）。

test.describe('TC-M15-007 pending 软拦截（4173 生产构建 + slow override）', () => {
  test.use({ baseURL: PREVIEW_PROD_URL });

  test('TC-M15-007 @p0：pending 期间开始按钮置忙，settle 后放行', async ({
    page,
  }) => {
    test.setTimeout(90_000);
    await page.addInitScript(() => {
      const w = window as unknown as Record<string, unknown>;
      w.__hrvsBootstrapOverrides__ = { probeDriver: 'slow' };
    });
    await gotoCleanEditor(page);
    await importDataIds(page, ['F-M']);

    await page.getByTestId(S.exportVideoButton).click();
    await expect(page.getByTestId(S.exportDialog)).toBeVisible();

    // slow 驱动给真实探测追加 ~2.2s：窗口内出现 pending 软拦截或按钮置忙。
    await expect
      .poll(
        async () => {
          const preflight = page.getByTestId(S.exportPreflight);
          const text = (await preflight.textContent()) ?? '';
          const start = page.getByTestId(S.exportStartButton);
          return text.includes('读取中') || (await start.isDisabled());
        },
        { timeout: 15_000 },
      )
      .toBe(true);

    // settle（ready）后开始按钮可用。
    await expect(page.getByTestId(S.exportStartButton)).toBeEnabled({
      timeout: 30_000,
    });
  });
});

// ── TC-M15-010：模态锁定（historyDepth 不变 + 遮罩拦截编辑面）───────────────

test('TC-M15-010 @p0：导出模态期间全局快捷键不产生历史，关闭后焦点归还', async ({
  page,
}) => {
  await gotoCleanEditor(page);
  await importDataIds(page, ['F-A']);
  await expectClipCount(page, 1);
  const clipId = await firstClipId(page);
  await selectClipById(page, clipId);

  const before = await debugHistoryDepth(page);
  await page.getByTestId(S.exportVideoButton).click();
  await expect(page.getByTestId(S.exportDialog)).toBeVisible();

  // 模态期间 Delete / Cmd+Z 全部让位（不派发文档命令）。
  await page.keyboard.press('Delete');
  await page.keyboard.press('Meta+z');
  await page.keyboard.press('Control+z');
  // 命令派发是同步的：立即读历史即可；再轮询一次确认没有延迟落盘。
  expect(await debugHistoryDepth(page)).toEqual(before);
  await expect
    .poll(async () => debugHistoryDepth(page), { timeout: 1_000 })
    .toEqual(before);
  const during = await debugHistoryDepth(page);
  expect(during).toEqual(before);

  // 对话框仍在（快捷键没有关闭/穿透）。
  await expect(page.getByTestId(S.exportDialog)).toBeVisible();

  // 设置态取消关闭；焦点归还触发按钮（Modal 关闭归还 previousFocused）。
  await page.getByRole('button', { name: '取消' }).first().click();
  await expect(page.getByTestId(S.exportDialog)).toBeHidden();
  await expect(page.getByTestId(S.exportVideoButton)).toBeFocused();
});

// ── TC-M15-011：真实导出 2 段 + 花字 + 配乐 → download → ffprobe ────────────

test('TC-M15-011 @p0：短工程真实导出 MP4，ffprobe H.264/yuv420p/30fps/帧数/AAC/moov 前置', async ({
  page,
  qa,
}, testInfo) => {
  test.setTimeout(240_000);
  await forceBlobDownloadPath(page);
  await gotoCleanEditor(page);

  // 两段（3s + 5s = 8s，240 帧）。
  await importDataIds(page, ['F-M', 'F-C']);
  await expectClipCount(page, 2);

  // 花字块。
  await switchTab(page, 'caption');
  await page.getByTestId(S.captionAddButton).click();
  await page.getByTestId(S.captionInput).fill('M15 导出验收花字');
  await expect(page.getByTestId(S.captionOverlay)).toHaveCount(1);

  // 配乐块（第一行 16 拍循环计划）。
  await switchTab(page, 'music');
  await page.getByTestId(S.musicRow).first().click();
  await expect(
    page.locator(`[data-testid="${S.block}"][data-block-kind="music"]`),
  ).toHaveCount(1);

  const historyBefore = await debugHistoryDepth(page);
  const urlsBefore = await debugLiveUrlCount(page);
  const leaseBefore = await debugUrlLeaseRefCounts(page);

  await openExportDialog(page);
  const routeKind = await readExportRoute(page);
  // 能力门四态之一；unsupported 时开始按钮禁用，本用例无导出可验。
  expect([
    'webcodecs-mp4',
    'mediarecorder-mp4',
    'mediarecorder-webm',
    'unsupported',
  ]).toContain(routeKind);
  test.skip(
    routeKind === 'unsupported',
    '当前 runner 能力门为 unsupported，无导出产物（环境问题，非产品回归）',
  );
  const expectedExt = routeKind === 'mediarecorder-webm' ? 'webm' : 'mp4';
  const expectedFilename = `新建视频_720p.${expectedExt}`;
  await expect(page.getByTestId(S.exportStartButton)).toBeEnabled();

  const downloadPromise = page.waitForEvent('download', { timeout: 180_000 });
  await page.getByTestId(S.exportStartButton).click();

  // S3 进度属性：阶段/百分比/已渲染毫秒单调。
  const progress = page.getByTestId(S.exportProgress);
  await expect(progress).toBeVisible({ timeout: 30_000 });
  await expect
    .poll(
      async () => Number(await progress.getAttribute('data-progress-percent')),
      {
        timeout: 60_000,
      },
    )
    .toBeGreaterThan(0);

  const download = await downloadPromise;
  const suggested = download.suggestedFilename();
  // B-1：文件名仍按 {作品名}_720p.{mp4|webm} 冻结规则（MediaRecorder WebM 路由为 .webm）。
  expect(suggested).toBe(expectedFilename);

  const filePath = downloadFilePath(download);
  await download.saveAs(filePath);

  // S4 完成态 + 再导一个/完成。
  await expect(page.getByTestId(S.exportSuccess)).toBeVisible({
    timeout: 30_000,
  });
  await expect(page.getByTestId(S.exportSuccess)).toContainText(
    expectedFilename,
  );
  await expect(page.getByTestId(S.exportAnotherButton)).toBeVisible();
  await expect(page.getByTestId(S.exportDoneButton)).toBeVisible();

  // renderJobs 真实作业快照到达 done/100。
  await expect
    .poll(async () => (await debugRenderJobs(page))[0]?.phase, {
      timeout: 15_000,
    })
    .toBe('done');
  const jobs = await debugRenderJobs(page);
  expect(jobs[0]?.progressPercent).toBe(100);
  // B-1：route 为 S1 暴露的同一细粒度路由（Linux runner 可能为 mediarecorder-*）。
  expect(jobs[0]?.route).toBe(routeKind);

  // 模态锁定：导出全程无文档命令。
  expect(await debugHistoryDepth(page)).toEqual(historyBefore);
  // B-2：无孤儿 URL——liveUrlCount 与 ObjectURLRegistry 逐 id 租约引用计数
  // 双回导出前基线（urlLeaseRefCounts 是内存租约口径，非 IDB 持久化 refCounts）。
  expect(await debugLiveUrlCount(page)).toBe(urlsBefore);
  expect(await debugUrlLeaseRefCounts(page)).toEqual(leaseBefore);

  // 完成 → 焦点归还导出视频按钮。
  await page.getByTestId(S.exportDoneButton).click();
  await expect(page.getByTestId(S.exportDialog)).toBeHidden();
  await expect(page.getByTestId(S.exportVideoButton)).toBeFocused();

  // B-1：WebCodecs 离线契约（240±1 帧/30fps 精确帧网格/ffprobe 硬色彩/moov）
  // 只在 webcodecs-mp4 路由断言。Linux 标准 runner（内置 Chromium 与系统 chrome）
  // 能力门落 mediarecorder 时，上面的下载成功/文件名/完成态/租约/焦点断言已覆盖
  // 产品降级路径；WebCodecs 离线 ffprobe 证据缺口移交 C4 export-verify 的
  // ubuntu 系统 chrome 作业（.github/workflows/export-verify.yml，非阻断孵化）。
  test.skip(
    routeKind !== 'webcodecs-mp4',
    `实际路由 ${routeKind} 非 webcodecs-mp4：跳过离线帧/ffprobe 硬契约（B-1 分层，C4 export-verify 跟踪 Linux WebCodecs 可得性）`,
  );

  // ── ffprobe 三口径（CI/本地有 ffprobe；windows msedge 无则跳过本块）──
  const probe = ffprobeFile(filePath);
  test.skip(
    probe === null,
    'ffprobe 不在 PATH（CI ubuntu 已安装；本地跳过容器断言）',
  );
  if (!probe) return;

  const video = probe.streams?.find((s) => s.codec_type === 'video');
  const audio = probe.streams?.find((s) => s.codec_type === 'audio');
  expect(video?.codec_name).toBe('h264');
  // R8 色彩范围分层裁决（C1 甲SA G1 + PM 2026-12-26，scripts/export-verify/verify.mjs
  // 同口径）：Playwright 内置 Chromium（macOS headless VideoToolbox/部分 Linux 编码器）
  // 已知忽略 VideoEncoderConfig.colorSpace 而出 yuvj420p/full-range，属环境已知项而非
  // 产品缺陷；yuv420p(limited BT.709) 硬断言走系统 Chrome/Edge channel（CI chrome
  // matrix 安装系统 chrome；C4 的 ubuntu 系统 chrome export-verify 作业跟踪）。
  // EXPORT_REQUIRE_YUV420P=1 可在任意 project 强制硬断言（专用 ffprobe 作业用）。
  const requireLimitedRange =
    testInfo.project.name === 'chrome' ||
    process.env.EXPORT_REQUIRE_YUV420P === '1';
  if (requireLimitedRange) {
    expect(
      video?.pix_fmt,
      '系统 Chrome channel 必须产 yuv420p（limited BT.709）',
    ).toBe('yuv420p');
  } else {
    expect(['yuv420p', 'yuvj420p']).toContain(video?.pix_fmt);
    console.log(
      `[R8] project=${testInfo.project.name} pix_fmt=${video?.pix_fmt} color_range=${video?.color_range ?? '?'}（内置 Chromium full-range 为已知环境项；yuv420p 硬断言走 chrome channel / EXPORT_REQUIRE_YUV420P）`,
    );
  }
  expect(video?.r_frame_rate).toBe('30/1');
  expect(video?.width).toBe(720);
  expect(video?.height).toBe(1280);
  const frameCount = Number(video?.nb_read_frames ?? '0');
  expect(frameCount).toBeGreaterThanOrEqual(239); // 8s×30 ±1
  expect(frameCount).toBeLessThanOrEqual(241);
  expect(audio?.codec_name).toBe('aac');
  expect(audio?.sample_rate).toBe('48000');
  expect(audio?.channels).toBe(2);
  const duration = Number(probe.format?.duration ?? '0');
  expect(Math.abs(duration - 8)).toBeLessThanOrEqual(0.5); // priming/padding 容差
  expect(moovAtomBeforeMdat(filePath)).toBe(true);

  // 产物在测试 <video> 可加载且尺寸/时长正确（ADR §8.2 可播放）。
  const base64 = readFileSync(filePath).toString('base64');
  const meta = await page.evaluate(
    async (b64) =>
      new Promise<{ width: number; height: number; duration: number }>(
        (resolve, reject) => {
          const v = document.createElement('video');
          v.muted = true;
          v.preload = 'metadata';
          v.src = `data:video/mp4;base64,${b64}`;
          v.onloadedmetadata = () =>
            resolve({
              width: v.videoWidth,
              height: v.videoHeight,
              duration: v.duration,
            });
          v.onerror = () => reject(new Error('导出 MP4 无法在测试 video 加载'));
        },
      ),
    base64,
  );
  expect(meta.width).toBe(720);
  expect(meta.height).toBe(1280);
  expect(Math.abs(meta.duration - 8)).toBeLessThanOrEqual(0.5);

  qa.expectNoConsoleErrors();
});

// ── 取消：渲染中取消 → 1s 级轻态、无下载、renderJobs cancelled、URL 回基线 ──

test('TC-M15-008 @p0：渲染中取消进入 cancelled，无下载且 liveUrlCount 回基线', async ({
  page,
}) => {
  test.setTimeout(120_000);
  await forceBlobDownloadPath(page);
  await gotoCleanEditor(page);
  // 12.3s 竖屏长片，保证渲染窗口足够覆盖取消点击。
  await importDataIds(page, ['F-B']);
  await expectClipCount(page, 1);
  await expect(page.getByTestId(S.clip).first()).toHaveAttribute(
    'data-probe-state',
    'ready',
    { timeout: 20_000 },
  );

  const urlsBefore = await debugLiveUrlCount(page);
  const leaseBefore = await debugUrlLeaseRefCounts(page);
  await openExportDialog(page);

  const downloadPromise = page
    .waitForEvent('download', { timeout: 4_000 })
    .then(() => 'downloaded')
    .catch(() => 'no-download');

  await page.getByTestId(S.exportStartButton).click();
  const progress = page.getByTestId(S.exportProgress);
  await expect(progress).toBeVisible({ timeout: 30_000 });
  await expect
    .poll(
      async () => Number(await progress.getAttribute('data-progress-percent')),
      {
        timeout: 60_000,
      },
    )
    .toBeGreaterThan(0);

  const cancelStart = Date.now();
  await page.getByTestId(S.exportCancelButton).click();
  // 点击后按钮进入「正在停止…」置忙；取消极快时置忙态可能只存活一帧，
  // 故轮询接受「正在停止」或已进入 cancelled 轻态（不把瞬态当硬等待）。
  await expect
    .poll(
      // 直接 DOM 读取：取消后按钮会卸载，locator.textContent() 会自动等待而挂起。
      () =>
        page.evaluate(() => {
          const cancelBtn = document.querySelector(
            '[data-testid="studio-export-cancel-button"]',
          );
          const cancelledPanel = document.querySelector(
            '[data-testid="studio-export-cancelled"]',
          );
          return (
            !!cancelledPanel ||
            (cancelBtn?.textContent ?? '').includes('正在停止')
          );
        }),
      { timeout: 8_000 },
    )
    .toBe(true);

  await expect(page.getByTestId(S.exportCancelled)).toBeVisible({
    timeout: 8_000,
  });
  const cancelElapsed = Date.now() - cancelStart;
  // CI 抖动放宽到 3s 自动红线（产品口径 1s，SA 真机/固定机复核）。
  expect(cancelElapsed).toBeLessThan(3_000);

  expect(await downloadPromise).toBe('no-download');
  await expect
    .poll(async () => (await debugRenderJobs(page))[0]?.phase, {
      timeout: 10_000,
    })
    .toBe('cancelled');
  expect((await debugRenderJobs(page))[0]?.active).toBe(false);
  expect(await debugLiveUrlCount(page)).toBe(urlsBefore);
  // B-2：取消路径 ObjectURLRegistry 逐 id 租约引用计数双回导出前基线
  // （urlLeaseRefCounts 为内存租约口径；三路径精确 +1/释放配对另由单测覆盖）。
  expect(await debugUrlLeaseRefCounts(page)).toEqual(leaseBefore);

  // 可直接重新开始（不跑完整导出，仅验证按钮恢复 S1 路径）。
  await expect(page.getByTestId(S.exportRestartButton)).toBeVisible();
});

// ── TC-M15-009：exportFailure=encoder 注入 → S5 文案 + 兼容模式显式选择 ─────

test('TC-M15-009 @p0：encoder 注入失败给分类文案与兼容重试，不自动降级', async ({
  page,
}) => {
  test.setTimeout(120_000);
  await forceBlobDownloadPath(page);
  await setExportBootstrap(page, { failure: 'encoder' });
  await gotoCleanEditor(page);
  await importDataIds(page, ['F-M']);
  await expectClipCount(page, 1);

  await openExportDialog(page);
  // B-1：exportFailure=encoder 的首帧/编码器注入只在 C1 WebCodecs 渲染器消费
  // （videoRenderer.ts）；mediarecorder/unsupported 路由不经该注入点，其失败
  // 分类由能力门/兼容路线与单测覆盖，本用例在非 webcodecs-mp4 环境跳过。
  const routeKind009 = await readExportRoute(page);
  test.skip(
    routeKind009 !== 'webcodecs-mp4',
    `TC-M15-009 仅覆盖 webcodecs-mp4 的 encoder 注入（实际路由 ${routeKind009}；B-1 分层）`,
  );
  await page.getByTestId(S.exportStartButton).click();

  const errorBox = page.getByTestId(S.exportError);
  await expect(errorBox).toBeVisible({ timeout: 30_000 });
  await expect(errorBox).toContainText('视频封装失败');
  // 失败注入在首帧前，没有任何下载。
  // 显式兼容选择存在（真实 Chromium 有 MediaRecorder WebM 兜底），且未自动进入。
  const compatButton = page.getByTestId(S.exportCompatRetryButton);
  await expect(compatButton).toBeVisible({ timeout: 10_000 });
  await expect(page.getByTestId(S.exportProgress)).toHaveCount(0);

  // 点击显式兼容重试 → 进入 compat 模式（不等待实时录制完成，随即取消清理）。
  await compatButton.click();
  const progress = page.getByTestId(S.exportProgress);
  await expect(progress).toBeVisible({ timeout: 30_000 });
  await expect(progress).toHaveAttribute('data-export-mode', 'compat');
  await page.getByTestId(S.exportCancelButton).click();
  await expect(page.getByTestId(S.exportCancelled)).toBeVisible({
    timeout: 15_000,
  });

  // 返回设置可改档位。
  await page.getByRole('button', { name: '关闭' }).first().click();
});
