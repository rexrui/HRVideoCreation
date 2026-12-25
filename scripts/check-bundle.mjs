#!/usr/bin/env node
/**
 * 包体积门禁（零依赖，ADR-0010 §3 / SA-03 §2.8）：
 * - 解析 apps/web/dist/.vite/manifest.json，从 HTML 入口闭包收集首屏 JS/CSS；
 * - Node zlib 实算每个产物的 gzip 大小并按 manualChunks 分组求和；
 * - JS 初包：≤310KB 工程目标（信息）；>640KB CI 预警 annotation；≥800KB 硬失败；
 * - 分 chunk 硬上限：vendor-react 70 / vendor-dnd 50 / vendor-misc 10 / app 380；
 * - CSS 全部 gzip 硬上限 60KB；public/ 静态资产总计 <100KB；
 * - brotli 仅报告不门禁；产物 apps/web/dist/bundle-stats.json。
 *
 * 测试开关（仅 SA-03 §2.11 第 9 条故意失败举证用）：
 *   BUDGET_FAIL_KB=1 node scripts/check-bundle.mjs
 */
import { gzipSync, brotliCompressSync } from 'node:zlib';
import {
  readFileSync,
  writeFileSync,
  readdirSync,
  statSync,
  existsSync,
} from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const webDir = join(repoRoot, 'apps/web');
const distDir = join(webDir, 'dist');
const manifestPath = join(distDir, '.vite', 'manifest.json');

const KB = 1024;

const TOTAL_TARGET_KB = 310;
const TOTAL_WARN_KB = Number(process.env.BUDGET_WARN_KB ?? 640);
const TOTAL_FAIL_KB = Number(process.env.BUDGET_FAIL_KB ?? 800);

const CHUNK_CAPS_KB = {
  'vendor-react': 70,
  'vendor-dnd': 50,
  'vendor-misc': 10,
  app: 380,
  css: 60,
};

function fail(message) {
  console.error(`✕ ${message}`);
  process.exitCode = 1;
}

function classify(file) {
  const base = file.split('/').pop() ?? file;
  if (base.startsWith('vendor-react')) return 'vendor-react';
  if (base.startsWith('vendor-dnd')) return 'vendor-dnd';
  if (base.startsWith('vendor-misc')) return 'vendor-misc';
  if (file.endsWith('.css')) return 'css';
  return 'app';
}

function walkPublic(dir, prefix = '') {
  const out = [];
  if (!existsSync(dir)) return out;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory())
      out.push(...walkPublic(full, `${prefix}${entry.name}/`));
    else if (entry.isFile())
      out.push({
        file: `public/${prefix}${entry.name}`,
        bytes: statSync(full).size,
      });
  }
  return out;
}

if (!existsSync(manifestPath)) {
  fail(
    `找不到构建清单 ${relative(repoRoot, manifestPath)}，请先执行 pnpm build`,
  );
  process.exit(process.exitCode ?? 1);
}

const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));

// 从所有 HTML 入口（index.html）闭包收集首屏产物
const initialFiles = new Set();
const stack = [];
for (const [key, chunk] of Object.entries(manifest)) {
  if (chunk.isEntry || key.endsWith('.html')) {
    if (chunk.file) stack.push(chunk.file);
  }
  if (key.endsWith('.html') && Array.isArray(chunk.assets)) {
    for (const asset of chunk.assets) stack.push(asset);
  }
}
while (stack.length > 0) {
  const current = stack.pop();
  if (!current || initialFiles.has(current)) continue;
  initialFiles.add(current);
  const entry = Object.values(manifest).find((item) => item.file === current);
  if (entry) {
    for (const imported of entry.imports ?? []) {
      const importedEntry = manifest[imported];
      if (importedEntry?.file) stack.push(importedEntry.file);
    }
    for (const css of entry.css ?? []) stack.push(css);
  }
}

const perFile = [];
const groups = Object.fromEntries(
  Object.keys(CHUNK_CAPS_KB).map((key) => [
    key,
    { gzip: 0, brotli: 0, raw: 0, files: [] },
  ]),
);

for (const file of [...initialFiles].sort()) {
  if (!file.endsWith('.js') && !file.endsWith('.css')) continue;
  const absolute = join(distDir, file);
  if (!existsSync(absolute)) continue;
  const buffer = readFileSync(absolute);
  const gzip = gzipSync(buffer, { level: 9 }).length;
  const brotli = brotliCompressSync(buffer).length;
  const group = classify(file);
  perFile.push({ file, raw: buffer.length, gzip, brotli, group });
  groups[group].gzip += gzip;
  groups[group].brotli += brotli;
  groups[group].raw += buffer.length;
  groups[group].files.push(file);
}

const jsGzipTotal =
  groups['vendor-react'].gzip +
  groups['vendor-dnd'].gzip +
  groups['vendor-misc'].gzip +
  groups.app.gzip;
const cssGzipTotal = groups.css.gzip;

// public/ 静态资产
const publicAssets = walkPublic(join(webDir, 'public'));
const publicBytes = publicAssets.reduce((sum, item) => sum + item.bytes, 0);
const PUBLIC_LIMIT_KB = 100;

// ── 结论输出 ──────────────────────────────────────────────────
console.log('包体积门禁（gzip，ADR-0010 §3）');
for (const file of perFile) {
  console.log(
    `  ${file.group.padEnd(13)} ${(file.gzip / KB).toFixed(2).padStart(8)} KB  ${file.file}`,
  );
}
console.log('');
for (const [group, stats] of Object.entries(groups)) {
  if (stats.files.length === 0) continue;
  const cap = CHUNK_CAPS_KB[group];
  const valueKb = stats.gzip / KB;
  const mark = valueKb > cap ? ' ✕ 超硬上限' : ' ✓';
  console.log(
    `  ${group.padEnd(13)} ${valueKb.toFixed(2).padStart(8)} KB / 硬上限 ${cap} KB${mark}`,
  );
  if (valueKb > cap) {
    fail(`${group} gzip ${valueKb.toFixed(2)}KB 超过硬上限 ${cap}KB`);
  }
}
console.log(
  `\n  JS 初包合计  ${(jsGzipTotal / KB).toFixed(2)} KB（工程目标 ≤${TOTAL_TARGET_KB}，预警 >${TOTAL_WARN_KB}，硬失败 ≥${TOTAL_FAIL_KB}）`,
);
console.log(`  CSS 合计     ${(cssGzipTotal / KB).toFixed(2)} KB（硬上限 60）`);
console.log(
  `  public/ 资产 ${(publicBytes / KB).toFixed(2)} KB（硬上限 ${PUBLIC_LIMIT_KB}）`,
);
if (publicAssets.length > 0) {
  console.log(`    ${publicAssets.map((item) => item.file).join(', ')}`);
}

if (publicBytes >= PUBLIC_LIMIT_KB * KB) {
  fail(
    `public/ 静态资产 ${(publicBytes / KB).toFixed(2)}KB ≥ ${PUBLIC_LIMIT_KB}KB`,
  );
}
if (jsGzipTotal >= TOTAL_FAIL_KB * KB) {
  fail(
    `JS 初包 gzip ${(jsGzipTotal / KB).toFixed(2)}KB ≥ 硬失败线 ${TOTAL_FAIL_KB}KB`,
  );
} else if (jsGzipTotal > TOTAL_WARN_KB * KB) {
  const annotation = `::warning::JS 初包 gzip ${(jsGzipTotal / KB).toFixed(
    2,
  )}KB 超过预警线 ${TOTAL_WARN_KB}KB，PR 必须书面说明（ADR-0010 §3）`;
  console.log(annotation);
} else if (jsGzipTotal <= TOTAL_TARGET_KB * KB) {
  console.log(`  ✓ 处于 ≤${TOTAL_TARGET_KB}KB 工程目标区间`);
}

const stats = {
  generatedAt: new Date().toISOString(),
  initialFiles: perFile,
  groups,
  totals: {
    jsInitialGzipBytes: jsGzipTotal,
    cssGzipBytes: cssGzipTotal,
    publicBytes,
  },
  thresholds: {
    targetKb: TOTAL_TARGET_KB,
    warnKb: TOTAL_WARN_KB,
    failKb: TOTAL_FAIL_KB,
    chunkCapsKb: CHUNK_CAPS_KB,
  },
};
writeFileSync(
  join(distDir, 'bundle-stats.json'),
  JSON.stringify(stats, null, 2),
);
console.log(
  `\n报告：${relative(repoRoot, join(distDir, 'bundle-stats.json'))}`,
);

if (process.exitCode === 1) process.exit(1);
