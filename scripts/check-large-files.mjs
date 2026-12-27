#!/usr/bin/env node
/**
 * 大文件门禁（零依赖，ADR-0009 §7 / SA-03 §5.3）：
 * git ls-files 列出的 tracked 文件任一 ≥ 50MB（50×1024×1024）即失败。
 * 在 CI install job 最早执行；大文件只能走 scripts/fetch-fixtures.mjs 外置。
 */
import { execFileSync } from 'node:child_process';
import { statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const LIMIT_BYTES = 50 * 1024 * 1024;

let tracked;
try {
  tracked = execFileSync('git', ['ls-files', '-z'], {
    cwd: repoRoot,
    maxBuffer: 128 * 1024 * 1024,
  })
    .toString('utf8')
    .split('\0')
    .filter(Boolean);
} catch (error) {
  console.error(
    'check-large-files：无法执行 git ls-files（不在 git 仓库内？）',
  );
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
}

const offenders = [];
for (const relativePath of tracked) {
  const absolute = join(repoRoot, relativePath);
  const size = statSync(absolute).size;
  if (size >= LIMIT_BYTES) offenders.push({ relativePath, size });
}

const formatMb = (bytes) => `${(bytes / 1024 / 1024).toFixed(2)} MB`;

if (offenders.length > 0) {
  console.error(
    `✕ 发现 ${offenders.length} 个 ≥50MB 的 tracked 文件（红线 §9.1）：`,
  );
  for (const item of offenders) {
    console.error(
      `  ${formatMb(item.size).padStart(10)}  ${item.relativePath}`,
    );
  }
  console.error(
    '\n大 fixture 只能经 scripts/fetch-fixtures.mjs 外置下载到 .fixtures-cache/，不入 git。',
  );
  process.exit(1);
}

console.log(
  `check-large-files 通过：${tracked.length} 个 tracked 文件均 < 50MB。`,
);
