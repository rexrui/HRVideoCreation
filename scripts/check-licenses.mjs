#!/usr/bin/env node
/**
 * license 检查（零依赖，脚本位；ADR-0010 §2：devDependencies 许可证必须为
 * MIT/ISC/BSD/Apache-2.0 之一，SA-04 走查登记）。
 *
 * M0 不接入 ci:check 门禁（只做清单与 copyleft 拦截）：
 *   node scripts/check-licenses.mjs            # 控制台报告
 *   node scripts/check-licenses.mjs --json out # 同时输出 JSON 快照
 *
 * 数据来自 pnpm licenses list --json（pnpm 9 内建）。
 */
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';

const ALLOWED = new Set([
  'MIT',
  'ISC',
  'BSD-2-Clause',
  'BSD-3-Clause',
  'Apache-2.0',
  '0BSD',
  'BlueOak-1.0.0',
  'CC0-1.0',
  'Python-2.0',
  'Unicode-3.0',
  'Unicode-DFS-2016',
]);

const FORBIDDEN_PATTERNS = [
  /GPL/,
  /AGPL/,
  /LGPL/,
  /SSPL/,
  /BUSL/,
  /Commons Clause/,
];

const jsonFlagIndex = process.argv.indexOf('--json');
const jsonOut =
  jsonFlagIndex >= 0 ? process.argv[jsonFlagIndex + 1] : undefined;

let raw;
try {
  raw = execFileSync('pnpm', ['licenses', 'list', '--json'], {
    encoding: 'utf8',
    maxBuffer: 128 * 1024 * 1024,
  });
} catch (error) {
  console.error(
    'check-licenses：pnpm licenses list 执行失败（先 pnpm install）',
  );
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
}

const grouped =
  /** @type {Record<string, Array<{name: string; versions: string[]; license?: string}>>} */ (
    JSON.parse(raw)
  );

const forbidden = [];
const unknown = [];
const allowed = [];
for (const [license, packages] of Object.entries(grouped)) {
  for (const pkg of packages) {
    const row = { name: pkg.name, versions: pkg.versions, license };
    if (FORBIDDEN_PATTERNS.some((pattern) => pattern.test(license))) {
      forbidden.push(row);
    } else if (ALLOWED.has(license)) {
      allowed.push(row);
    } else {
      unknown.push(row);
    }
  }
}

console.log(
  `check-licenses：允许 ${allowed.length}，待登记 ${unknown.length}，违禁 ${forbidden.length}`,
);
if (unknown.length > 0) {
  console.log(
    '\n以下许可证不在白名单内，需 SA-04 走查登记（devDependencies 限 MIT/ISC/BSD/Apache-2.0）：',
  );
  for (const row of unknown) {
    console.log(`  ${row.name}@${row.versions.join(',')}  [${row.license}]`);
  }
}
if (forbidden.length > 0) {
  console.error('\n✕ 发现 copyleft/商业源许可证依赖：');
  for (const row of forbidden) {
    console.error(`  ${row.name}@${row.versions.join(',')}  [${row.license}]`);
  }
  process.exit(1);
}

if (jsonOut) {
  writeFileSync(
    jsonOut,
    JSON.stringify(
      { generatedAt: new Date().toISOString(), allowed, unknown, forbidden },
      null,
      2,
    ),
  );
  console.log(`\n快照已写入 ${jsonOut}`);
}
