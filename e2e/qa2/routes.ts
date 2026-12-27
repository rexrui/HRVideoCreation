/**
 * QA2-01 桩路由：
 * - 把 fixtures/ 经同源 HTTP 暴露给页面（不用 file://，与 QA1-02 probe-decode.mjs 同口径）；
 * - 提供 /__qa2_stub__ 最小页面，供框架自检（解码、IDB、音频 spy、OS 拖拽）。
 * 桩页只验证 QA2 测试基建本身，不替代产品 E2E（产品导入 UI 由 DEV2/4 M1 落地）。
 */
import { readFileSync } from 'node:fs';

import type { Page, Route } from '@playwright/test';

import {
  FIXTURE_ROUTE_PREFIX,
  FIXTURES_ROOT,
  STUB_PAGE_PATH,
} from './constants';

const STUB_HTML = `<!doctype html>
<html lang="zh-CN">
<head><meta charset="utf-8"><title>qa2-stub</title></head>
<body>
  <h1>qa2 stub</h1>
  <input id="file-input" type="file" multiple accept="video/*,.mkv,.avi,.mov,.m4v" />
  <div id="dropzone" data-testid="qa-dropzone"
       style="width:320px;height:120px;border:2px dashed #888;">拖入文件</div>
  <pre id="drop-result" data-testid="qa-drop-result"></pre>
<script>
(function () {
  var zone = document.getElementById('dropzone');
  var out = document.getElementById('drop-result');
  function report(payload) {
    out.textContent = JSON.stringify(payload);
    window.__qaDropResult = payload;
  }
  ['dragenter', 'dragover'].forEach(function (t) {
    zone.addEventListener(t, function (e) { e.preventDefault(); });
  });
  zone.addEventListener('drop', function (e) {
    e.preventDefault();
    var files = Array.prototype.slice.call(e.dataTransfer.files || []);
    report({
      types: Array.prototype.slice.call(e.dataTransfer.types || []),
      files: files.map(function (f) { return { name: f.name, size: f.size, type: f.type }; })
    });
  });
  document.getElementById('file-input').addEventListener('change', function (e) {
    var files = Array.prototype.slice.call(e.target.files || []);
    window.__qaInputResult = files.map(function (f) { return { name: f.name, size: f.size, type: f.type }; });
  });
})();
</script>
</body></html>`;

function serveFixture(route: Route): void {
  const url = new URL(route.request().url());
  const rel = decodeURIComponent(
    url.pathname.slice(FIXTURE_ROUTE_PREFIX.length),
  );
  const body = readFileSync(`${FIXTURES_ROOT}/${rel}`);
  const ext = rel.slice(rel.lastIndexOf('.')).toLowerCase();
  const mime: Record<string, string> = {
    '.mp4': 'video/mp4',
    '.mov': 'video/quicktime',
    '.m4v': 'video/x-m4v',
    '.webm': 'video/webm',
    '.mkv': 'video/x-matroska',
    '.avi': 'video/x-msvideo',
    '.txt': 'text/plain',
  };
  route.fulfill({ body, contentType: mime[ext] ?? 'application/octet-stream' });
}

export async function installQa2Routes(page: Page): Promise<void> {
  await page.route(`${FIXTURE_ROUTE_PREFIX}**`, serveFixture);
  await page.route(`**${STUB_PAGE_PATH}`, (route) =>
    route.fulfill({ body: STUB_HTML, contentType: 'text/html' }),
  );
}

export async function gotoStubPage(page: Page, baseURL: string): Promise<void> {
  await page.goto(`${baseURL}${STUB_PAGE_PATH}`);
  await page.getByTestId('qa-dropzone').waitFor({ state: 'visible' });
}
