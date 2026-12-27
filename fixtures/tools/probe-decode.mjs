#!/usr/bin/env node
/**
 * QA1-02 容器×编码可解码性探针（零运行时依赖；playwright 为仓库 devDependency）。
 *
 * 用法：
 *   node fixtures/tools/probe-decode.mjs --root fixtures --out /tmp/matrix.json
 *   可选：--mode chrome-headless|chrome-headed|chromium-headless|chromium-headed
 *         （缺省=chrome-headless+chromium-headless）
 *
 * 对每个样片在内置 HTTP 静态服务下真实探测（不走 file://，避免 about:blank 拦截）：
 *   1) loadedmetadata 是否触发、video.duration、videoWidth/Height（容器/编码可探测性）；
 *   2) seek 到中段后 play 500ms，currentTime 是否前进（真实出画=可解码，不能只信 canPlayType）；
 *   3) error 事件时的 MediaError.code（1 ABORTED / 2 NETWORK / 3 DECODE / 4 SRC_NOT_SUPPORTED）；
 *   4) canPlayType 表（弱信号，仅参考；红线 §3.2：扩展名/canPlayType 不代替可解码性）。
 *
 * 注意：结果受运行机器（OS、GPU、硬件解码许可）影响；记录 --machine 信息与日期。
 */
import { createServer } from 'node:http';
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, extname } from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(join(process.cwd(), 'package.json'));
const { chromium } = require('playwright');

function parseArgs(argv) {
  const args = { root: 'fixtures', out: '', mode: 'default', machine: '' };
  for (let i = 2; i < argv.length; i += 1) {
    const t = argv[i];
    if (t === '--root') args.root = argv[++i];
    else if (t === '--out') args.out = argv[++i];
    else if (t === '--mode') args.mode = argv[++i];
    else if (t === '--machine') args.machine = argv[++i];
  }
  return args;
}

const args = parseArgs(process.argv);
const MIME = {
  '.mp4': 'video/mp4',
  '.mov': 'video/quicktime',
  '.m4v': 'video/x-m4v',
  '.webm': 'video/webm',
  '.mkv': 'video/x-matroska',
  '.avi': 'video/x-msvideo',
};

const files = [];
const walk = (dir, prefix = '') => {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    const rel = prefix ? `${prefix}/${name}` : name;
    if (statSync(p).isDirectory()) walk(p, rel);
    else if (Object.hasOwn(MIME, extname(name).toLowerCase())) files.push(rel);
  }
};
walk(args.root);
files.sort();

const server = createServer((req, res) => {
  if (req.url === '/') {
    res.writeHead(200, { 'content-type': 'text/html' });
    res.end('<!doctype html><title>probe</title>');
    return;
  }
  try {
    const p = join(args.root, decodeURIComponent(req.url ?? '/'));
    const body = readFileSync(p);
    res.writeHead(200, {
      'content-type':
        MIME[extname(p).toLowerCase()] ?? 'application/octet-stream',
    });
    res.end(body);
  } catch {
    res.writeHead(404);
    res.end();
  }
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const port = server.address().port;
const base = `http://127.0.0.1:${port}/`;

const CANPLAY = [
  'video/mp4; codecs="avc1.42E01E, mp4a.40.2"',
  'video/mp4; codecs="avc1.4D4028"',
  'video/mp4; codecs="hvc1.1.6.L93.B0"',
  'video/mp4; codecs="hev1.1.6.L93.B0"',
  'video/mp4; codecs="av01.0.04M.08"',
  'video/mp4; codecs="vp09.00.10.08"',
  'video/webm; codecs="vp09.00.10.08"',
  'video/webm; codecs="vp8"',
  'video/webm; codecs="av01.0.04M.08"',
  'video/x-matroska',
  'video/x-matroska; codecs="avc1.42E01E"',
  'video/quicktime; codecs="avc1.42E01E"',
  'video/x-m4v',
  'video/avi',
  'video/x-msvideo',
];

async function pageProbe(u) {
  return new Promise((resolve) => {
    const v = globalThis.document.createElement('video');
    v.preload = 'metadata';
    v.muted = true;
    let done = false;
    const finish = (o) => {
      if (!done) {
        done = true;
        resolve(o);
      }
    };
    v.addEventListener('loadedmetadata', () => {
      try {
        v.currentTime =
          Number.isFinite(v.duration) && v.duration > 0.5
            ? v.duration / 2
            : 0.5;
      } catch {
        /* noop */
      }
      setTimeout(
        () =>
          finish({
            metadata: true,
            seeked: false,
            duration: v.duration,
            width: v.videoWidth,
            height: v.videoHeight,
            decode: 'seek-timeout',
          }),
        9000,
      );
    });
    v.addEventListener('seeked', async () => {
      const t0 = v.currentTime;
      try {
        await v.play();
        await new Promise((r) => setTimeout(r, 500));
        finish({
          metadata: true,
          seeked: true,
          duration: v.duration,
          width: v.videoWidth,
          height: v.videoHeight,
          paused: v.paused,
          currentTime: v.currentTime,
          decode: v.currentTime > t0 + 0.05 ? 'frame-advances' : 'no-frame',
        });
        v.pause();
      } catch (e) {
        finish({
          metadata: true,
          seeked: true,
          duration: v.duration,
          width: v.videoWidth,
          height: v.videoHeight,
          decode: 'play-rejected:' + e.name,
        });
      }
    });
    v.addEventListener('error', () =>
      finish({
        metadata: false,
        errorCode: v.error ? v.error.code : null,
        errorName: v.error ? v.error.message : 'event-only',
      }),
    );
    setTimeout(() => finish({ metadata: false, timeout: true }), 10000);
    v.src = u;
  });
}

const MODES = {
  'chrome-headless': { channel: 'chrome', headless: true },
  'chrome-headed': { channel: 'chrome', headless: false },
  'chromium-headless': { headless: true },
  'chromium-headed': { headless: false },
};
const selected =
  args.mode === 'default'
    ? ['chrome-headless', 'chromium-headless']
    : [args.mode];

const report = {
  date: new Date().toISOString(),
  machine: args.machine || '',
  ua: {},
  canPlayType: {},
  files: Object.fromEntries(files.map((f) => [f, {}])),
};

for (const mode of selected) {
  const browser = await chromium.launch(MODES[mode]);
  const page = await browser.newPage();
  // 同源普通页面；探测全部在页面内创建 video 元素完成
  await page.goto(base);
  report.ua[mode] = await page.evaluate(() => globalThis.navigator.userAgent);
  report.canPlayType[mode] = await page.evaluate(
    (mimes) =>
      Object.fromEntries(
        mimes.map((m) => [
          m,
          globalThis.document.createElement('video').canPlayType(m),
        ]),
      ),
    CANPLAY,
  );
  for (const f of files) {
    process.stderr.write(`[${mode}] ${f}\n`);
    const u = base + f.split('/').map(encodeURIComponent).join('/');
    const r = await page.evaluate(pageProbe, u);
    report.files[f][mode] = r;
  }
  await browser.close();
}

const json = JSON.stringify(report, null, 2);
if (args.out) writeFileSync(args.out, json + '\n');
else process.stdout.write(json + '\n');
server.close();
