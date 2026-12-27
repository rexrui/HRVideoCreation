#!/usr/bin/env node
/**
 * QA1-02 入仓 fixture 清单构建器（零依赖；需 ffprobe 在 PATH）。
 *
 * 重新造数后运行：
 *   bash fixtures/tools/generate-fixtures.sh
 *   node fixtures/tools/probe-decode.mjs --root fixtures \
 *     --out docs/qa/media-baseline/probe-chrome-chromium-<date>.json --machine "..."
 *   node fixtures/tools/build-inrepo-manifest.mjs --evidence <上一步 JSON>
 *   node fixtures/tools/verify-manifest.mjs
 *
 * 产物 fixtures/inrepo-manifest.json：人工归属（dataId/purpose/tcs）在本文件 SPEC 中
 * 维护；ffprobe/SHA/字节数/浏览器探测值机器生成，禁止手填。
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join, extname } from 'node:path';

function parseArgs(argv) {
  const args = {
    root: 'fixtures',
    evidence: 'docs/qa/media-baseline/probe-chrome-chromium-20261225.json',
    out: 'fixtures/inrepo-manifest.json',
  };
  for (let i = 2; i < argv.length; i += 1) {
    if (argv[i] === '--root') args.root = argv[++i];
    else if (argv[i] === '--evidence') args.evidence = argv[++i];
    else if (argv[i] === '--out') args.out = argv[++i];
  }
  return args;
}

const args = parseArgs(process.argv);

/** 人工归属表（新增样片必须在此登记用途与 TC，否则构建失败）。 */
const SPEC = {
  'demo-a.mp4': {
    dataId: 'F-A',
    purpose: '主流程片段；8000ms/720p/有音轨，演示主片',
    tcs: [
      'TC-IMP-001',
      'TC-IMP-002',
      'TC-IMP-003',
      'TC-IMP-006',
      'TC-IMP-007',
      'TC-IMP-009',
      'TC-IMP-012',
      'TC-PLY-001',
      'TC-PER-001',
      'TC-PER-002',
      'TC-PER-017',
      'TC-UND-001',
      'TC-UND-011',
      'TC-UND-013',
    ],
  },
  'demo-b.mp4': {
    dataId: 'F-B',
    purpose: '竖屏跨片段/比例；12300ms/720x1280/无音轨',
    tcs: ['TC-IMP-001', 'TC-IMP-002', 'TC-PLY-003', 'TC-UND-011', 'TC-BAT-002'],
  },
  'demo-c.mp4': {
    dataId: 'F-C',
    purpose: '短片段/重复引用；5000ms/无音轨',
    tcs: ['TC-IMP-001', 'TC-PLY-001', 'TC-UND-011'],
  },
  'notes.txt': {
    dataId: 'F-D',
    purpose: '非视频文本，类型过滤跳过计数',
    tcs: ['TC-IMP-001', 'TC-IMP-008'],
  },
  'broken.mp4': {
    dataId: 'F-F',
    purpose: '扩展名 mp4 内容损坏（无 moov），触发 error/无法预览',
    tcs: ['TC-IMP-006', 'TC-IMP-016'],
  },
  'rb-ok.mp4': {
    dataId: 'F-J',
    purpose: '批量边界通过样例，精确 10000ms',
    tcs: ['TC-BAT-005'],
  },
  'rb-short.mp4': {
    dataId: 'F-K',
    purpose: '批量边界失败样例，精确 9980ms（+10ms 余量边界）',
    tcs: ['TC-BAT-005'],
  },
  'clip-12s.mp4': {
    dataId: 'F-L',
    purpose: '先裁剪后探测：真实 12000ms（用户裁到 4000 不钳制）',
    tcs: ['TC-IMP-013'],
  },
  'clip-3s.mp4': {
    dataId: 'F-M',
    purpose: '先裁剪后探测：真实 3000ms（钳制/整段回退）',
    tcs: ['TC-IMP-014', 'TC-IMP-015'],
  },
  'matrix/mp4-h264.mp4': {
    dataId: 'MX-MP4-H264',
    purpose: '矩阵基线：MP4/H.264+AAC，Chrome/Edge 承诺组合',
    tcs: ['TC-IMP-008', 'TC-NFR-006', 'TC-NFR-009'],
  },
  'matrix/mp4-h265-hvc1.mp4': {
    dataId: 'MX-MP4-H265-HVC1',
    purpose:
      '矩阵：MP4/HEVC(hvc1)，平台硬解依赖（macOS VideoToolbox 实测可播；Windows 依赖 HEVC 扩展）',
    tcs: ['TC-NFR-006', 'TC-NFR-009'],
  },
  'matrix/mp4-h265-hev1.mp4': {
    dataId: 'MX-MP4-H265-HEV1',
    purpose:
      '矩阵：MP4/HEVC(hev1 标签)，Chrome 159 实测可播；内置 Chromium NO_SUPPORTED_STREAMS；不承诺',
    tcs: ['TC-NFR-009'],
  },
  'matrix/mp4-av1.mp4': {
    dataId: 'MX-MP4-AV1',
    purpose: '矩阵：MP4/AV1（软件解码，免许可）',
    tcs: ['TC-NFR-006', 'TC-NFR-009'],
  },
  'matrix/mp4-vp9.mp4': {
    dataId: 'MX-MP4-VP9',
    purpose: '矩阵：MP4/VP9',
    tcs: ['TC-NFR-009'],
  },
  'matrix/mov-h264.mov': {
    dataId: 'MX-MOV-H264',
    purpose: '矩阵：MOV/H.264',
    tcs: ['TC-IMP-008', 'TC-NFR-006', 'TC-NFR-009'],
  },
  'matrix/mov-h265.mov': {
    dataId: 'MX-MOV-H265',
    purpose: '矩阵：MOV/HEVC',
    tcs: ['TC-NFR-009'],
  },
  'matrix/m4v-h264.m4v': {
    dataId: 'MX-M4V-H264',
    purpose: '矩阵：M4V/H.264',
    tcs: ['TC-IMP-008', 'TC-NFR-009'],
  },
  'matrix/webm-vp9.webm': {
    dataId: 'MX-WEBM-VP9',
    purpose: '矩阵：WebM/VP9',
    tcs: ['TC-IMP-008', 'TC-NFR-006', 'TC-NFR-009'],
  },
  'matrix/webm-vp8.webm': {
    dataId: 'MX-WEBM-VP8',
    purpose: '矩阵：WebM/VP8',
    tcs: ['TC-NFR-009'],
  },
  'matrix/webm-av1.webm': {
    dataId: 'MX-WEBM-AV1',
    purpose: '矩阵：WebM/AV1',
    tcs: ['TC-NFR-009'],
  },
  'matrix/mkv-h264.mkv': {
    dataId: 'MX-MKV-H264',
    purpose: '矩阵：MKV/H.264（Chrome 159 实测可播，canPlayType 仅 maybe）',
    tcs: ['TC-IMP-008', 'TC-NFR-006', 'TC-NFR-009'],
  },
  'matrix/mkv-h265.mkv': {
    dataId: 'MX-MKV-H265',
    purpose: '矩阵：MKV/HEVC',
    tcs: ['TC-NFR-009'],
  },
  'matrix/mkv-vp9.mkv': {
    dataId: 'MX-MKV-VP9',
    purpose: '矩阵：MKV/VP9',
    tcs: ['TC-NFR-009'],
  },
  'matrix/mkv-av1.mkv': {
    dataId: 'MX-MKV-AV1',
    purpose: '矩阵：MKV/AV1（Chrome/内置 Chromium 实测均可播）',
    tcs: ['TC-NFR-009'],
  },
  'matrix/avi-mpeg4.avi': {
    dataId: 'MX-AVI-MPEG4',
    purpose:
      '矩阵反例：AVI/MPEG-4 ASP，Chrome/Chromium 实测 err4（FFmpegDemuxer open failed）不解复用',
    tcs: ['TC-IMP-008', 'TC-NFR-006'],
  },
  'matrix/avi-h264.avi': {
    dataId: 'MX-AVI-H264',
    purpose: '矩阵反例：AVI/H.264（容器不支持，与编码无关证据）',
    tcs: ['TC-IMP-008', 'TC-NFR-006'],
  },
  'matrix/webm-stream-nodur.webm': {
    dataId: 'MX-WEBM-NODUR',
    purpose:
      '特征化样本：流式 WebM 无 duration 元素，Chrome 实测 duration=0（非 Infinity）；Infinity 语义以 infinity 桩为准',
    tcs: ['TC-IMP-005'],
  },
};

const VIDEO_EXT = new Set(['.mp4', '.mov', '.m4v', '.webm', '.mkv', '.avi']);
const seen = [];
const walk = (dir, prefix = '') => {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    const rel = prefix ? `${prefix}/${name}` : name;
    if (statSync(p).isDirectory()) {
      if (name === 'tools') return;
      walk(p, rel);
    } else if (SPEC[rel]) seen.push(rel);
  }
};
walk(args.root);
seen.sort();

const mediaOnDisk = [];
{
  const collect = (dir, prefix = '') => {
    for (const name of readdirSync(dir)) {
      const p = join(dir, name);
      const rel = prefix ? `${prefix}/${name}` : name;
      if (statSync(p).isDirectory()) {
        if (name === 'tools') return;
        collect(p, rel);
      } else if (VIDEO_EXT.has(extname(name)) || name.endsWith('.txt'))
        mediaOnDisk.push(rel);
    }
  };
  collect(args.root);
}
const unregistered = mediaOnDisk.filter((f) => !SPEC[f]);
if (unregistered.length > 0) {
  console.error(`✕ 存在未登记 SPEC 的媒体文件：${unregistered.join(', ')}`);
  process.exit(1);
}

const evidence = JSON.parse(readFileSync(args.evidence, 'utf8'));

const files = seen.map((rel) => {
  const p = join(args.root, rel);
  const buf = readFileSync(p);
  const s = SPEC[rel];
  let ffprobe;
  if (rel.endsWith('.txt')) {
    ffprobe = { ok: null, note: '非视频文件，不探测' };
  } else if (rel === 'broken.mp4') {
    ffprobe = {
      ok: false,
      error: 'moov atom not found / Invalid data found when processing input',
    };
  } else if (VIDEO_EXT.has(extname(rel))) {
    const j = JSON.parse(
      execFileSync(
        'ffprobe',
        [
          '-v',
          'error',
          '-print_format',
          'json',
          '-show_format',
          '-show_streams',
          p,
        ],
        { encoding: 'utf8' },
      ),
    );
    const vs = j.streams.find((x) => x.codec_type === 'video');
    const as = j.streams.find((x) => x.codec_type === 'audio');
    ffprobe = {
      ok: true,
      format: j.format.format_name,
      duration_s: Number(j.format.duration),
      video: vs
        ? {
            codec: vs.codec_name,
            width: vs.width,
            height: vs.height,
            r_frame_rate: vs.r_frame_rate,
            duration_s: Number(vs.duration),
          }
        : null,
      audio: as
        ? {
            codec: as.codec_name,
            sample_rate: Number(as.sample_rate),
            duration_s: Number(as.duration),
          }
        : null,
    };
  }
  const pick = (v) =>
    v
      ? {
          metadata: v.metadata,
          duration: v.metadata ? v.duration : null,
          decode: v.decode,
          errorCode: v.errorCode ?? null,
          errorName: v.errorName ?? null,
        }
      : null;
  const ev = evidence.files[rel] ?? {};
  return {
    file: rel,
    dataId: s.dataId,
    bytes: buf.length,
    sha256: createHash('sha256').update(buf).digest('hex'),
    purpose: s.purpose,
    tcs: s.tcs,
    ffprobe,
    chrome159Probe: pick(ev['chrome-headless']),
    chromium134Probe: pick(ev['chromium-headless']),
  };
});

const manifest = {
  schema: 'hrvs-fixtures-inrepo/v1',
  version: 'v1.0',
  owner: 'QA-1',
  date: '2026-12-25',
  probeEvidence: args.evidence,
  generator: 'fixtures/tools/generate-fixtures.sh (ffmpeg 8.1.2)',
  verifier: 'fixtures/tools/verify-manifest.mjs',
  totalBytes: files.reduce((a, f) => a + f.bytes, 0),
  note: 'F-E(Infinity)/F-G(慢 metadata)/F-H(≥1GB)/F-I(30min) 不在本清单：前两者为测试桩（bootstrap override infinity/slow/never），后两者见 manifest.json 外置清单。',
  files,
};
writeFileSync(args.out, `${JSON.stringify(manifest, null, 2)}\n`);
console.log(
  `written ${files.length} files, total ${manifest.totalBytes} bytes → ${args.out}`,
);
