#!/usr/bin/env node
/**
 * 包体积门禁（零依赖，ADR-0010 §3 / SA-03 §2.8）：
 * - 解析 apps/web/dist/.vite/manifest.json，从 HTML 入口闭包收集首屏 JS/CSS；
 * - Node zlib 实算每个产物的 gzip 大小并按 manualChunks 分组求和；
 * - JS 初包：≤310KB 工程目标（信息）；>640KB CI 预警 annotation；≥800KB 硬失败；
 * - 分 chunk 硬上限：vendor-react 70 / vendor-dnd 50 / vendor-misc 10 / app 380；
 * - ADR-0012 §5.4：vendor-export*（mp4-muxer）必须**只**是异步 chunk——硬断言
 *   不得出现在沿 manifest imports 的入口静态闭包内（dynamicImporters 不计入），
 *   初包对该依赖零增长；异步 chunk 另出报告段，软上限 30KB（超仅警告、exit 0）；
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

/**
 * ADR-0012 §5.4：mp4-muxer 固定分组（vite.config manualChunks）。
 * 该 chunk 只允许经动态 import() 到达，绝不允许进入入口静态闭包（硬失败）；
 * 异步块体积软上限 30KB（实测 muxer 14KB，留编码胶水余量；超仅警告）。
 */
const EXPORT_CHUNK_PREFIX = 'vendor-export';
const ASYNC_CHUNK_WARN_KB = Number(process.env.ASYNC_CHUNK_WARN_KB ?? 30);

/**
 * S5①（C1 首个真实 await import('mp4-muxer') 落地后翻转）：true 时
 * vendor-export* 必须**存在**、必须在入口闭包外、且必须出现在 asyncChunks
 * （有 dynamicImporters 或 isDynamicEntry）。块被静态并包、manualChunks
 * 分组被删/改名、动态引用被 tree-shake 都会让本断言失败，消除 C0 时期
 * 「无块可断、断言空转」的盲区。回退开关仅用于紧急回滚（需 PR 说明）。
 */
const REQUIRE_EXPORT_CHUNK = process.env.REQUIRE_EXPORT_CHUNK !== '0';

function fail(message) {
  console.error(`✕ ${message}`);
  process.exitCode = 1;
}

function classify(file) {
  const base = file.split('/').pop() ?? file;
  if (base.startsWith('vendor-react')) return 'vendor-react';
  if (base.startsWith('vendor-dnd')) return 'vendor-dnd';
  if (base.startsWith('vendor-misc')) return 'vendor-misc';
  // vendor-export（mp4-muxer）不应走到这里：它必须只作异步 chunk 存在，
  // 入口闭包断言（见下方）会先失败。保留分类仅为报告防御。
  if (base.startsWith(EXPORT_CHUNK_PREFIX)) return EXPORT_CHUNK_PREFIX;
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

// 按每个 HTML/entry 分别求静态闭包（N3/甲SA G1：export-harness 是 MPA 工具页，
// 其专属 chunk 不得并入「主入口初包」KPI；硬断言仍用所有入口闭包的并集，
// 保持更保守的 vendor-export 拦截语义）。
function collectEntryClosure(entryKey, chunk) {
  const files = new Set();
  const stack = [];
  if (chunk?.file) stack.push(chunk.file);
  if (entryKey.endsWith('.html') && Array.isArray(chunk?.assets)) {
    for (const asset of chunk.assets) stack.push(asset);
  }
  while (stack.length > 0) {
    const current = stack.pop();
    if (!current || files.has(current)) continue;
    files.add(current);
    const entry = Object.values(manifest).find((item) => item.file === current);
    if (entry) {
      for (const imported of entry.imports ?? []) {
        const importedEntry = manifest[imported];
        if (importedEntry?.file) stack.push(importedEntry.file);
      }
      for (const css of entry.css ?? []) stack.push(css);
    }
  }
  return files;
}

const htmlEntryKeys = Object.keys(manifest).filter(
  (key) => key.endsWith('.html') || manifest[key]?.isEntry === true,
);
const entryClosures = htmlEntryKeys.map((key) => ({
  entry: key,
  isMain: key === 'index.html',
  files: collectEntryClosure(key, manifest[key]),
}));

// 所有 HTML 入口闭包并集（vendor-export 硬断言与分组预算的保守口径）。
const initialFiles = new Set();
for (const report of entryClosures) {
  for (const file of report.files) initialFiles.add(file);
}

// ── ADR-0012 §5.4：vendor-export 不得在入口静态闭包（硬断言防回归）──────
// 闭包遍历只沿 manifest imports（静态），dynamicImporters 不入栈，
// 因此任何 vendor-export* 出现在 initialFiles 都意味着有人静态 import 了它
// （或 ESLint 豁免被滥用），初包对 mp4-muxer 必须零增长。
const exportChunksInClosure = [...initialFiles]
  .filter((file) =>
    (file.split('/').pop() ?? file).startsWith(EXPORT_CHUNK_PREFIX),
  )
  .sort();
for (const file of exportChunksInClosure) {
  fail(
    `${EXPORT_CHUNK_PREFIX} 不得出现在入口静态闭包（mp4-muxer 仅允许 features/export 动态 import，ADR-0012 §5.4）：${file}`,
  );
}

// 清单中全部 vendor-export* chunk（用于异步报告，即使当前没有也显式列出）。
const exportChunkEntries = Object.values(manifest).filter((chunk) =>
  (chunk.file.split('/').pop() ?? chunk.file).startsWith(EXPORT_CHUNK_PREFIX),
);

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
  // vendor-export 进闭包时上方硬断言已记失败；无对应预算桶，不并入初包合计。
  const bucket = groups[group];
  if (bucket) {
    bucket.gzip += gzip;
    bucket.brotli += brotli;
    bucket.raw += buffer.length;
    bucket.files.push(file);
  }
}

const jsGzipTotal =
  groups['vendor-react'].gzip +
  groups['vendor-dnd'].gzip +
  groups['vendor-misc'].gzip +
  groups.app.gzip;
const cssGzipTotal = groups.css.gzip;

// ── N3：按 HTML 入口拆分 KPI（主入口 index.html vs export-harness 工具页）──
const statByFile = new Map(perFile.map((item) => [item.file, item]));
const entryReports = entryClosures.map(({ entry, isMain, files }) => {
  let jsGzipBytes = 0;
  let cssGzipBytes = 0;
  const entryFiles = [];
  for (const file of [...files].sort()) {
    const stat = statByFile.get(file);
    if (!stat) continue;
    entryFiles.push(file);
    if (file.endsWith('.css')) cssGzipBytes += stat.gzip;
    else if (file.endsWith('.js')) jsGzipBytes += stat.gzip;
  }
  return { entry, isMain, jsGzipBytes, cssGzipBytes, files: entryFiles };
});
const mainEntryReport =
  entryReports.find((report) => report.isMain) ?? entryReports[0] ?? null;
const toolEntryReports = entryReports.filter((report) => !report.isMain);

// ── 异步 chunk 报告（ADR-0012 §5.4；软上限警告、不阻断）──────────────────
// 清单中所有未被入口静态闭包到达的 JS 产物（dynamicImporters 非空的动态块，
// 如批量对话框与 vendor-export），逐个实算 gzip 并列出来源。
const asyncChunks = [];
for (const chunk of Object.values(manifest)) {
  const file = chunk.file;
  if (!file || !file.endsWith('.js') || initialFiles.has(file)) continue;
  const absolute = join(distDir, file);
  if (!existsSync(absolute)) continue;
  const buffer = readFileSync(absolute);
  asyncChunks.push({
    file,
    raw: buffer.length,
    gzip: gzipSync(buffer, { level: 9 }).length,
    brotli: brotliCompressSync(buffer).length,
    dynamicImporters: chunk.dynamicImporters ?? [],
    isDynamicEntry: chunk.isDynamicEntry === true,
  });
}
asyncChunks.sort((a, b) => a.file.localeCompare(b.file));

// ── S5①：vendor-export 正向存在性 + 必须是异步 chunk（防分组删除/并包）────
if (REQUIRE_EXPORT_CHUNK && exportChunkEntries.length === 0) {
  fail(
    `REQUIRE_EXPORT_CHUNK=true 但构建未产出 ${EXPORT_CHUNK_PREFIX}* chunk：` +
      'mp4-muxer 的真实动态 import 可能被 tree-shake、manualChunks 分组被删，' +
      '或动态 import 被改成静态（后者会先触发入口闭包断言）。如确需临时关闭，' +
      '设 REQUIRE_EXPORT_CHUNK=0 并在 PR 书面说明。',
  );
}
const asyncChunkByFile = new Map(
  asyncChunks.map((chunk) => [chunk.file, chunk]),
);
for (const entry of exportChunkEntries) {
  const file = entry.file;
  const asyncEntry = asyncChunkByFile.get(file);
  if (!asyncEntry) {
    fail(
      `${file} 未出现在 asyncChunks：${EXPORT_CHUNK_PREFIX} 必须是动态 import() 产生的异步块（可能被并入入口静态闭包或分组配置漂移）。`,
    );
    continue;
  }
  const reachedDynamically =
    asyncEntry.isDynamicEntry === true ||
    (Array.isArray(asyncEntry.dynamicImporters) &&
      asyncEntry.dynamicImporters.length > 0);
  if (!reachedDynamically) {
    fail(
      `${file} 虽在 asyncChunks 但无 dynamicImporters/isDynamicEntry 标记（unreferenced chunk），动态引用链可能已断。`,
    );
  }
}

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
// N3：headline KPI 按主入口 index.html 闭包（与历史单入口口径可比）；
// 全部 HTML 入口并集（含 export-harness 工具页）仅作保守预算/硬失败口径。
const mainJsKb = mainEntryReport ? mainEntryReport.jsGzipBytes / KB : 0;
console.log(
  `\n  JS 主入口初包 ${mainJsKb.toFixed(2)} KB（index.html 闭包，历史 KPI 口径；工程目标 ≤${TOTAL_TARGET_KB}）`,
);
if (toolEntryReports.length > 0) {
  const toolKb = toolEntryReports.reduce(
    (sum, report) => sum + report.jsGzipBytes,
    0,
  );
  console.log(
    `  其他 HTML 入口 ${(toolKb / KB).toFixed(2)} KB（${toolEntryReports
      .map(
        (report) => `${report.entry}=${(report.jsGzipBytes / KB).toFixed(2)}KB`,
      )
      .join('，')}；MPA 工具页，不计入主入口 KPI）`,
  );
}
console.log(
  `  JS 全部入口并集 ${(jsGzipTotal / KB).toFixed(2)} KB（保守预算口径；预警 >${TOTAL_WARN_KB}，硬失败 ≥${TOTAL_FAIL_KB}）`,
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
    `JS 全部入口并集 gzip ${(jsGzipTotal / KB).toFixed(2)}KB ≥ 硬失败线 ${TOTAL_FAIL_KB}KB`,
  );
} else if (jsGzipTotal > TOTAL_WARN_KB * KB) {
  const annotation = `::warning::JS 全部入口并集 gzip ${(
    jsGzipTotal / KB
  ).toFixed(
    2,
  )}KB 超过预警线 ${TOTAL_WARN_KB}KB，PR 必须书面说明（ADR-0010 §3）`;
  console.log(annotation);
} else if (mainJsKb <= TOTAL_TARGET_KB) {
  console.log(`  ✓ 主入口处于 ≤${TOTAL_TARGET_KB}KB 工程目标区间`);
}

// ── 异步 chunk 报告段（不占初包；超软上限仅警告 exit 0）────────────────────
console.log(
  '\n异步 chunk（dynamicImporters，不计入 800KB 初包预算，ADR-0012 §5.4）',
);
if (asyncChunks.length === 0) {
  console.log('  （无）');
}
for (const chunk of asyncChunks) {
  const valueKb = chunk.gzip / KB;
  const overSoft = valueKb > ASYNC_CHUNK_WARN_KB;
  const importers = chunk.dynamicImporters.length;
  const who =
    importers > 0
      ? `dynamicImporters=${importers}`
      : chunk.isDynamicEntry
        ? 'dynamic-entry'
        : 'unreferenced';
  console.log(
    `  ${valueKb.toFixed(2).padStart(8)} KB  ${chunk.file}  [${who}]${
      overSoft
        ? `  ⚠ 超软上限 ${ASYNC_CHUNK_WARN_KB}KB（仅警告，ADR-0010 §3）`
        : ''
    }`,
  );
  if (overSoft) {
    console.log(
      `::warning::异步 chunk ${chunk.file} gzip ${valueKb.toFixed(2)}KB 超过软上限 ${ASYNC_CHUNK_WARN_KB}KB（报告性，不阻断；ADR-0010 §3/ADR-0012 §5.4）`,
    );
  }
}
if (exportChunkEntries.length === 0) {
  if (REQUIRE_EXPORT_CHUNK) {
    console.log(
      `  ✕ REQUIRE_EXPORT_CHUNK=true 但未产出 ${EXPORT_CHUNK_PREFIX}*（见上方硬失败）`,
    );
  } else {
    console.log(
      `  ℹ 当前构建未产出 ${EXPORT_CHUNK_PREFIX}*（REQUIRE_EXPORT_CHUNK=0；mp4-muxer 尚无产品代码动态引用）`,
    );
  }
} else if (exportChunksInClosure.length === 0) {
  console.log(
    `  ✓ ${EXPORT_CHUNK_PREFIX}* 仅作为异步 chunk 存在，不在入口静态闭包（初包零增长；S5 正向断言通过）`,
  );
}

const stats = {
  generatedAt: new Date().toISOString(),
  initialFiles: perFile,
  asyncChunks,
  exportChunkAssertion: {
    prefix: EXPORT_CHUNK_PREFIX,
    required: REQUIRE_EXPORT_CHUNK,
    chunks: exportChunkEntries.map((chunk) => chunk.file),
    inEntryClosure: exportChunksInClosure,
    asyncChunks: exportChunkEntries
      .map((chunk) => chunk.file)
      .filter((file) => asyncChunkByFile.has(file)),
  },
  groups,
  // N3：mainEntry 为 index.html 单一主入口口径；htmlEntries 列全部 MPA 入口。
  mainEntry: mainEntryReport
    ? {
        entry: mainEntryReport.entry,
        jsGzipBytes: mainEntryReport.jsGzipBytes,
        cssGzipBytes: mainEntryReport.cssGzipBytes,
        files: mainEntryReport.files,
      }
    : null,
  htmlEntries: entryReports.map((report) => ({
    entry: report.entry,
    isMain: report.isMain,
    jsGzipBytes: report.jsGzipBytes,
    cssGzipBytes: report.cssGzipBytes,
    files: report.files,
  })),
  totals: {
    // 全部 HTML 入口并集（保守预算/硬失败口径；含 export-harness 工具页）。
    jsInitialGzipBytes: jsGzipTotal,
    // 主入口 index.html 历史 KPI 口径（甲SA G1 N3）。
    jsMainEntryGzipBytes: mainEntryReport?.jsGzipBytes ?? 0,
    cssGzipBytes: cssGzipTotal,
    publicBytes,
  },
  thresholds: {
    targetKb: TOTAL_TARGET_KB,
    warnKb: TOTAL_WARN_KB,
    failKb: TOTAL_FAIL_KB,
    chunkCapsKb: CHUNK_CAPS_KB,
    asyncChunkWarnKb: ASYNC_CHUNK_WARN_KB,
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
