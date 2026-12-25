/**
 * TSR-9 临时编解码验证（QA2-01）：仅当环境变量 TSR9_VERIFY=1 时执行，
 * 由 m0-baseline PR 上的临时 workflow（.github/workflows/qa2-tsr9-codec-verify.yml，
 * 验证后撤除）在真实 runner 上触发：ubuntu chromium / ubuntu chrome / windows msedge。
 * 结论同步到 docs/qa/qa2-01/tsr9-codec-matrix.md。
 *
 * 探针与 QA1-02 fixtures/tools/probe-decode.mjs 同语义（不信 canPlayType，
 * 以 loadedmetadata+seek+play 后帧前进为可解码判据），经由 e2e/qa2 路由同源出片。
 */
import { expect, test } from './qa2/qa-test';
import { codecFamily, fixtureByDataId, fixtureRouteUrl } from './qa2/manifest';
import type { DecodeProbeResult } from './qa2/media-probe';
import { probeVideoDecode } from './qa2/media-probe';

const PROBE_IDS = [
  'F-A', // demo-a.mp4 h264 1280x720 8s（产品功能集代表）
  'MX-MP4-H264',
  'MX-WEBM-VP9',
  'MX-MP4-AV1',
  'MX-MP4-H265-HVC1',
  'F-F', // broken.mp4：所有通道应 error（探针健全性）
] as const;

test.describe('TSR-9 临时验证：runner × channel 真实编解码矩阵', () => {
  test.beforeEach(async ({ qa }) => {
    test.skip(!process.env.TSR9_VERIFY, '仅 TSR9_VERIFY=1 临时 job 执行');
    await qa.installRoutes();
    await qa.gotoStub();
  });

  test('H.264/H.265/VP9/AV1 真实解码矩阵 @tsr9-verify', async ({
    page,
  }, testInfo) => {
    const project = testInfo.project.name;
    const matrix: Record<string, DecodeProbeResult> = {};
    for (const dataId of PROBE_IDS) {
      const entry = fixtureByDataId(dataId);
      matrix[`${dataId}(${codecFamily(entry)})`] = await probeVideoDecode(
        page,
        fixtureRouteUrl(entry),
      );
    }

    // 结果以附件 + 日志双通道留痕（PR run 页面直接可读）。
    const body = JSON.stringify(
      { runner: process.env.RUNNER_OS ?? '?', project, matrix },
      null,
      2,
    );
    testInfo.attach(`tsr9-matrix-${project}`, {
      body,
      contentType: 'application/json',
    });
    console.log(`TSR9_MATRIX ${project}\n${body}`);

    // 硬断言：VP9 与 AV1 三通道必须出画；broken 必须报错。
    for (const [k, r] of Object.entries(matrix)) {
      if (k.startsWith('F-F')) {
        expect(r.metadata, `${k} 应无 metadata`).toBe(false);
        expect(r.errorCode, `${k} 应有 MediaError`).toBeTruthy();
      } else if (k.includes('vp9') || k.includes('av1')) {
        expect(r.decode, `${k} 应 frame-advances`).toBe('frame-advances');
      }
    }

    // H.264：chrome/msedge stable channel 必须真实出画（Owner 原则：一条不砍）。
    if (project === 'chrome' || project === 'msedge') {
      for (const k of ['F-A(h264)', 'MX-MP4-H264(h264)']) {
        expect(
          matrix[k]?.decode,
          `${k} 在 ${project} 必须 frame-advances`,
        ).toBe('frame-advances');
      }
    }
    // chromium project 的 H.264 结果只留痕不判定——TSR-9 结论本身即此项；
    // 若 err4，按 SA-03 §9.1 建议 chrome 升全量（matrix grepArgs 一行变更）。
  });
});
