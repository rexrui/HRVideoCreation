import { statSync } from 'node:fs';

import { expect, test } from './qa2/qa-test';
import { fixtureByDataId, fixtureMime, fixtureRouteUrl } from './qa2/manifest';
import { expectDecodable, probeVideoDecode } from './qa2/media-probe';
import { dataIdAbsPath, dropDataIdsOs, uploadDataIds } from './qa2/upload';

/**
 * QA2-01 冒烟2（@p0）：导入链路最小闭环（M0 产品导入 UI 未落地，先用测试桩页驱动两条通道）。
 * - setInputFiles：F-A(demo-a.mp4) 经 input 被页面接收，name/size/type 正确（不断言解码）；
 * - OS 级拖拽（CDP dispatchDragEvent）：F-C 经真实 File DataTransfer 落到放置区；
 * - 真实解码探测：MX-MP4-VP9 在全部三 project 断言 frame-advances；
 *   H.264(F-A) 的真实解码仅在 chrome/msedge 通道断言——TSR-9 ubuntu chromium 结论未在
 *   真实 Actions 闭环前，chromium project 不挂任何 H.264 解码断言（纪律：覆盖不砍、不抢跑）。
 */
test.describe('QA2-01 冒烟2：fixture 导入链路', () => {
  test.beforeEach(async ({ qa }) => {
    await qa.installRoutes();
    await qa.gotoStub();
  });

  test('setInputFiles + OS 拖拽可把 fixture 送进页面 @p0 @qa2-smoke', async ({
    page,
    qa,
  }, testInfo) => {
    const fa = fixtureByDataId('F-A');
    await uploadDataIds(page.locator('#file-input'), ['F-A']);
    await expect
      .poll(async () => page.evaluate(() => window.__qaInputResult ?? null), {
        message: 'input change 收到 F-A',
      })
      .toEqual([
        {
          name: fa.file.split('/').pop(),
          size: statSync(dataIdAbsPath('F-A')).size,
          type: fixtureMime(fa),
        },
      ]);

    await dropDataIdsOs(page, page.getByTestId('qa-dropzone'), ['F-C']);
    const drop = await page.evaluate(() => window.__qaDropResult ?? null);
    expect(drop, 'OS drop 携带真实 File').toBeTruthy();
    expect(drop?.files).toHaveLength(1);
    expect(drop?.files[0]?.name).toBe(
      fixtureByDataId('F-C').file.split('/').pop(),
    );
    expect(drop?.files[0]?.size).toBe(statSync(dataIdAbsPath('F-C')).size);

    // VP9：三 project 全绿（内置 chromium 与两 stable channel 均支持）。
    const vp9 = fixtureByDataId('MX-MP4-VP9');
    const rVp9 = await probeVideoDecode(page, fixtureRouteUrl(vp9));
    expectDecodable(rVp9, { duration: 5, width: 640, height: 360 });

    // H.264：chrome/msedge 为带专有编解码的 stable channel，直接断言真实出画；
    // chromium project 仅留探测附件，TSR-9 CI 实证后由 QA2-02 全量挂断言。
    const h264 = fixtureByDataId('F-A');
    const rH264 = await probeVideoDecode(page, fixtureRouteUrl(h264));
    if (
      testInfo.project.name === 'chrome' ||
      testInfo.project.name === 'msedge'
    ) {
      expectDecodable(rH264, { duration: 8, width: 1280, height: 720 });
    } else {
      testInfo.attach('chromium-h264-probe', {
        body: JSON.stringify(
          { project: testInfo.project.name, result: rH264 },
          null,
          2,
        ),
        contentType: 'application/json',
      });
    }

    qa.expectNoConsoleErrors();
  });
});
