#!/usr/bin/env node
/**
 * QA1-02 入仓 fixture 校验（零依赖）：
 *   node fixtures/tools/verify-manifest.mjs [--manifest fixtures/inrepo-manifest.json]
 * 逐条核对：文件存在、字节数、SHA-256；ffprobe 可解析样片的容器时长必须与
 * manifest 记录一致（broken.mp4 记录为不可解析）。
 *
 * 不校验 Chrome 探测时长（浏览器相关，证据见 media-baseline/probe-*.json；
 * Chrome 时长漂移以基线文档 §3.1 工艺约束 + 实测证据双轨留痕）。
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';

const manifestPath = process.argv.includes('--manifest')
  ? process.argv[process.argv.indexOf('--manifest') + 1]
  : 'fixtures/inrepo-manifest.json';
const repoRoot = process.cwd();
const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));

let failures = 0;
for (const f of manifest.files) {
  const p = join(repoRoot, 'fixtures', f.file);
  if (!existsSync(p)) {
    console.error(`✕ ${f.file}: 文件不存在`);
    failures += 1;
    continue;
  }
  const buf = readFileSync(p);
  if (buf.length !== f.bytes) {
    console.error(`✕ ${f.file}: 字节数 ${buf.length} ≠ ${f.bytes}`);
    failures += 1;
  }
  const sha = createHash('sha256').update(buf).digest('hex');
  if (sha !== f.sha256) {
    console.error(`✕ ${f.file}: SHA-256 不一致`);
    failures += 1;
  }
  if (f.ffprobe?.ok) {
    try {
      const j = JSON.parse(
        execFileSync(
          'ffprobe',
          ['-v', 'error', '-print_format', 'json', '-show_format', p],
          { encoding: 'utf8' },
        ),
      );
      const d = Number(j.format.duration);
      if (Math.abs(d - f.ffprobe.duration_s) > 1e-6) {
        console.error(
          `✕ ${f.file}: ffprobe 时长 ${d} ≠ ${f.ffprobe.duration_s}`,
        );
        failures += 1;
      }
    } catch (e) {
      console.error(`✕ ${f.file}: ffprobe 失败（${e.message.split('\n')[0]}）`);
      failures += 1;
    }
  } else if (f.ffprobe && f.ffprobe.ok === false) {
    try {
      execFileSync('ffprobe', ['-v', 'error', '-show_format', p], {
        stdio: 'pipe',
      });
      console.error(`✕ ${f.file}: 预期不可解析，但 ffprobe 成功`);
      failures += 1;
    } catch {
      // 预期失败
    }
  }
}
const total = statSync(manifestPath).size;
void total;
if (manifest.totalBytes !== manifest.files.reduce((a, f) => a + f.bytes, 0)) {
  console.error('✕ manifest.totalBytes 与明细不符');
  failures += 1;
}
if (manifest.totalBytes >= 20 * 1024 * 1024) {
  console.error(
    `✕ 入仓 fixture 总量 ${manifest.totalBytes}B ≥ 20MB（建议线，任务书）`,
  );
  failures += 1;
}
if (failures > 0) {
  console.error(
    `\n${failures} 项不一致；如系重新造数，请同步更新 manifest 与探测证据。`,
  );
  process.exit(1);
}
console.log(
  `✓ ${manifest.files.length} 个 fixture 全部一致（总 ${(manifest.totalBytes / 1024 / 1024).toFixed(2)} MB）`,
);
