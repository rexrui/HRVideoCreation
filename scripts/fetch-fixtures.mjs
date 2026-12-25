#!/usr/bin/env node
/**
 * 外置大 fixture 下载/校验（零依赖，SA-03 §5.2 契约）。
 *
 * - 仅 https；下载至 .fixtures-cache/<id>.tmp，完成后原子 rename；
 * - 流式 SHA-256（node:crypto）+ 字节数双校验；不符即删除半成品并非 0 退出；
 * - manifest 中 placeholder:true 或主机 *.placeholder.invalid 默认 skip（退出 0），
 *   --require-all 时视为失败（nightly job 用）；
 * - 参数：--manifest <path>（默认 fixtures/manifest.json）、--only <id,...>、
 *   --verify（只校验已下载）、--force（重下）、--require-all。
 *
 * 来源与 license 由 QA1-02 登记、Owner/甲SA 确认后填入，禁止私自上传分发。
 * 不接受证书错误、不读任何环境密钥。
 */
import { createHash } from 'node:crypto';
import {
  createReadStream,
  createWriteStream,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  statSync,
  unlinkSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Readable } from 'node:stream';

const repoRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const cacheDir = join(repoRoot, '.fixtures-cache');

function parseArgs(argv) {
  const args = {
    manifest: 'fixtures/manifest.json',
    only: [],
    verify: false,
    force: false,
    requireAll: false,
  };
  for (let i = 2; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === '--verify') args.verify = true;
    else if (token === '--force') args.force = true;
    else if (token === '--require-all') args.requireAll = true;
    else if (token === '--manifest') args.manifest = argv[++i];
    else if (token === '--only') {
      args.only = String(argv[++i] ?? '')
        .split(',')
        .map((value) => value.trim())
        .filter(Boolean);
    }
  }
  return args;
}

function isPlaceholder(entry) {
  if (entry.placeholder === true) return true;
  try {
    return new URL(entry.url).hostname.endsWith('.placeholder.invalid');
  } catch {
    return false;
  }
}

function hashFile(file) {
  return new Promise((resolve, reject) => {
    const hash = createHash('sha256');
    createReadStream(file)
      .on('data', (chunk) => hash.update(chunk))
      .on('error', reject)
      .on('end', () => resolve(hash.digest('hex')));
  });
}

async function verifyEntry(entry, destination) {
  if (!existsSync(destination)) return { ok: false, reason: '文件缺失' };
  const actualSize = statSync(destination).size;
  if (typeof entry.bytes === 'number' && actualSize !== entry.bytes) {
    return {
      ok: false,
      reason: `字节数不符：期望 ${entry.bytes}，实际 ${actualSize}`,
      actualSize,
    };
  }
  if (entry.sha256) {
    const actualHash = await hashFile(destination);
    if (actualHash !== entry.sha256) {
      return { ok: false, reason: 'SHA-256 不符', actualHash };
    }
  }
  return { ok: true, actualSize };
}

async function download(entry, destination) {
  const url = new URL(entry.url);
  if (url.protocol !== 'https:') {
    throw new Error(`仅允许 https 来源，收到 ${url.protocol}`);
  }
  mkdirSync(dirname(destination), { recursive: true });
  const temp = `${destination}.tmp`;
  try {
    // Node 22 fetch 默认严格校验证书，不提供绕过开关。
    const response = await fetch(entry.url, { redirect: 'follow' });
    if (!response.ok || !response.body) {
      throw new Error(`HTTP ${response.status} ${response.statusText}`);
    }
    const hash = createHash('sha256');
    let bytes = 0;
    const sink = createWriteStream(temp);
    for await (const chunk of Readable.fromWeb(response.body)) {
      bytes += chunk.length;
      hash.update(chunk);
      sink.write(chunk);
    }
    await new Promise((resolve, reject) => {
      sink.once('finish', resolve);
      sink.once('error', reject);
      sink.end();
    });
    const actualHash = hash.digest('hex');
    if (entry.sha256 && actualHash !== entry.sha256) {
      throw new Error(`SHA-256 不符：期望 ${entry.sha256}，实际 ${actualHash}`);
    }
    if (typeof entry.bytes === 'number' && bytes !== entry.bytes) {
      throw new Error(`字节数不符：期望 ${entry.bytes}，实际 ${bytes}`);
    }
    renameSync(temp, destination); // 原子落位
    return { bytes, sha256: actualHash };
  } catch (error) {
    if (existsSync(temp)) unlinkSync(temp);
    throw error;
  }
}

async function main() {
  const args = parseArgs(process.argv);
  const manifestPath = join(repoRoot, args.manifest);
  if (!existsSync(manifestPath)) {
    console.error(`manifest 不存在：${args.manifest}`);
    process.exit(1);
  }
  const parsed = JSON.parse(readFileSync(manifestPath, 'utf8'));
  const entries = Array.isArray(parsed) ? parsed : parsed.fixtures;
  let selected = entries;
  if (args.only.length > 0) {
    selected = entries.filter((entry) => args.only.includes(entry.id));
    const foundIds = new Set(selected.map((entry) => entry.id));
    const missingIds = args.only.filter((id) => !foundIds.has(id));
    if (missingIds.length > 0) {
      console.error(`--only 中的 id 不在 manifest：${missingIds.join(', ')}`);
      process.exit(1);
    }
  }

  mkdirSync(cacheDir, { recursive: true });
  let placeholderCount = 0;
  const failures = [];

  for (const entry of selected) {
    const destination = join(cacheDir, entry.id);
    const rerun = `pnpm fetch-fixtures -- --only ${entry.id}`;

    if (isPlaceholder(entry)) {
      placeholderCount += 1;
      console.log(
        `[skip] ${entry.id}：来源待 QA1-02 登记、许可经 Owner/甲SA 确认后填入，禁止私自上传分发。`,
      );
      continue;
    }
    if (!entry.license) {
      failures.push(`${entry.id}：license 字段必填（Owner 确认后才可分发）`);
      continue;
    }

    if (args.verify) {
      const result = await verifyEntry(entry, destination);
      if (!result.ok) {
        failures.push(`${entry.id}：${result.reason}；重跑：${rerun}`);
      } else {
        console.log(
          `[ok] ${entry.id}（${result.actualSize} 字节，SHA-256 校验通过）`,
        );
      }
      continue;
    }

    if (existsSync(destination) && !args.force) {
      const result = await verifyEntry(entry, destination);
      if (result.ok) {
        console.log(
          `[cached] ${entry.id}（${result.actualSize} 字节，幂等跳过）`,
        );
        continue;
      }
      console.log(`[stale] ${entry.id}：${result.reason}，重新下载`);
    }

    try {
      const result = await download(entry, destination);
      console.log(
        `[done] ${entry.id}（${result.bytes} 字节，sha256=${result.sha256.slice(0, 12)}…）`,
      );
    } catch (error) {
      failures.push(
        `${entry.id}：下载/校验失败（${
          error instanceof Error ? error.message : String(error)
        }）；重跑：${rerun}`,
      );
    }
  }

  if (args.requireAll && placeholderCount > 0) {
    console.error(
      `✕ --require-all：仍有 ${placeholderCount} 条占位 fixture 未登记来源`,
    );
    process.exit(1);
  }
  if (failures.length > 0) {
    console.error(`\n✕ ${failures.length} 条 fixture 失败：`);
    for (const failure of failures) console.error(`  - ${failure}`);
    process.exit(1);
  }
  console.log('\nfetch-fixtures 完成。');
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});
