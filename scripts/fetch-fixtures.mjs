#!/usr/bin/env node
/**
 * 外置大 fixture 下载/校验（零依赖，SA-03 §5.2 契约）。
 *
 * - 仅 https；下载至 .fixtures-cache/<id>.tmp，完成后原子 rename；
 * - 流式 SHA-256（node:crypto）+ 字节数双校验；不符即删除半成品并非 0 退出；
 * - manifest 中 placeholder:true 或主机 *.placeholder.invalid 默认 skip（退出 0），
 *   --require-all 时视为失败（nightly job 用）；
 * - 参数：--manifest <path>（默认 fixtures/manifest.json）、--only <id,...>、
 *   --verify（只校验已下载）、--force（重下）、--require-all、
 *   --generate <id>（TSR-7：执行 manifest 条目的 generate 命令本地合成，
 *   再做最小字节/ffprobe 规格校验并登记 <id>.report.txt）。
 *
 * 来源与 license 由 QA1-02 登记、Owner/甲SA 确认后填入，禁止私自上传分发。
 * 不接受证书错误、不读任何环境密钥。
 */
import { spawn, spawnSync } from 'node:child_process';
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
  writeFileSync,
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
    generate: null,
  };
  for (let i = 2; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === '--verify') args.verify = true;
    else if (token === '--force') args.force = true;
    else if (token === '--require-all') args.requireAll = true;
    else if (token === '--generate') args.generate = String(argv[++i] ?? '');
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

/**
 * TSR-7：执行 manifest 条目的 generate 命令（仓库内可信清单；以 bash -c 运行，
 * 工作目录固定为仓库根，stdio 直接继承以展示 ffmpeg 进度）。
 */
function runGenerateCommand(command) {
  return new Promise((resolve, reject) => {
    const child = spawn('bash', ['-c', command], {
      cwd: repoRoot,
      stdio: 'inherit',
    });
    child.on('error', reject);
    child.on('close', (code) => {
      if (code === 0) resolve();
      else reject(new Error(`generate 命令退出码 ${code}：${command}`));
    });
  });
}

/**
 * TSR-7 生成后 ffprobe 规格校验：文件必须可探测、时长为正且至少含一路视频流。
 * 返回结构化探测摘要；ffprobe 缺失/退出非 0/JSON 异常均视为校验失败。
 */
function probeGenerated(file) {
  const result = spawnSync(
    'ffprobe',
    [
      '-v',
      'error',
      '-show_entries',
      'format=duration,size:stream=codec_type,codec_name,width,height',
      '-of',
      'json',
      file,
    ],
    { encoding: 'utf8' },
  );
  if (result.error) {
    return { ok: false, reason: `ffprobe 不可用：${result.error.message}` };
  }
  if (result.status !== 0) {
    return {
      ok: false,
      reason: `ffprobe 校验失败：${(result.stderr || '').trim().slice(0, 300)}`,
    };
  }
  let probe;
  try {
    probe = JSON.parse(result.stdout);
  } catch (error) {
    return {
      ok: false,
      reason: `ffprobe 输出无法解析：${error instanceof Error ? error.message : String(error)}`,
    };
  }
  const durationMs = Math.round(Number(probe.format?.duration) * 1000);
  const videoStream = (probe.streams ?? []).find(
    (stream) => stream.codec_type === 'video',
  );
  if (!Number.isFinite(durationMs) || durationMs <= 0 || !videoStream) {
    return {
      ok: false,
      reason: 'ffprobe 未取得正时长/视频流（生成文件可能损坏或非视频）',
    };
  }
  return {
    ok: true,
    durationMs,
    width: videoStream.width ?? null,
    height: videoStream.height ?? null,
    codec: videoStream.codec_name ?? null,
  };
}

/**
 * TSR-7 `--generate <id>` 主流程：执行 generate → 存在性/最小字节 →
 * ffprobe 规格 → SHA-256 留痕 → 登记 <id>.report.txt（若生成脚本未自带报告，
 * 由本脚本补写最小报告；已存在（如 generate-large.sh 的完整 ffprobe 报告）
 * 则保留不覆盖）。
 */
async function generateEntry(entry) {
  if (typeof entry.generate !== 'string' || entry.generate.trim() === '') {
    throw new Error(
      `条目 ${entry.id} 没有 generate 命令（manifest generate 字段缺失）`,
    );
  }
  const destination = join(cacheDir, entry.id);
  const reportPath = `${destination}.report.txt`;

  console.log(`[generate] ${entry.id}：${entry.generate}`);
  await runGenerateCommand(entry.generate);

  if (!existsSync(destination)) {
    throw new Error(`generate 完成但产物不存在：${destination}`);
  }
  const actualSize = statSync(destination).size;
  if (typeof entry.minBytes === 'number' && actualSize < entry.minBytes) {
    throw new Error(
      `最小字节校验失败：实际 ${actualSize} < minBytes ${entry.minBytes}`,
    );
  }

  const probe = probeGenerated(destination);
  if (!probe.ok) {
    throw new Error(probe.reason);
  }
  const sha256 = await hashFile(destination);

  if (!existsSync(reportPath)) {
    const lines = [
      `id=${entry.id}`,
      `generated_at=${new Date().toISOString()}`,
      `generator=scripts/fetch-fixtures.mjs --generate (TSR-7)`,
      `bytes=${actualSize}`,
      `sha256=${sha256}`,
      `durationMs=${probe.durationMs}`,
      `video=${probe.codec ?? 'unknown'} ${probe.width ?? '?'}x${probe.height ?? '?'}`,
      `spec=${entry.spec ?? ''}`,
      '',
    ];
    writeFileSync(reportPath, lines.join('\n'), 'utf8');
  }

  console.log(
    `[generated] ${entry.id}（${actualSize} 字节，${probe.durationMs}ms，` +
      `${probe.codec ?? '?'} ${probe.width ?? '?'}x${probe.height ?? '?'}，` +
      `sha256=${sha256.slice(0, 12)}…，报告 ${reportPath}）`,
  );
  return { bytes: actualSize, sha256, probe, reportPath };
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

  // TSR-7：本地生成分支独立于下载/校验循环；占位条目也允许经 generate 合成。
  if (args.generate) {
    const entry = entries.find((item) => item.id === args.generate);
    if (!entry) {
      console.error(`--generate 中的 id 不在 manifest：${args.generate}`);
      process.exit(1);
    }
    mkdirSync(cacheDir, { recursive: true });
    try {
      await generateEntry(entry);
    } catch (error) {
      console.error(
        `✕ 生成失败 ${entry.id}：${error instanceof Error ? error.message : String(error)}`,
      );
      process.exit(1);
    }
    return;
  }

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
