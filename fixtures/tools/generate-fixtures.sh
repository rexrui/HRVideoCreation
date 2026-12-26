#!/usr/bin/env bash
# QA1-02 入仓小 fixture 造数脚本（功能集 F-A～F-M + 容器矩阵）。
#
# 依赖：ffmpeg/ffprobe（实测版本 8.1.2，Homebrew）。零网络、零第三方素材
# （testsrc/testsrc2 合成画面 + sine 合成音，无版权问题）。
#
# 用法：bash fixtures/tools/generate-fixtures.sh
# 产物：fixtures/*.mp4|*.txt 与 fixtures/matrix/*（总目标 <5MB，硬线 50MB）。
# 造数后必须跑：
#   node fixtures/tools/probe-decode.mjs --root fixtures   # Chrome/Chromium 实测
#   bash fixtures/tools/verify-manifest.sh                 # ffprobe + SHA-256 对账
#
# 时长工艺（关键，见《P1-媒体质量基线》§3.1）：
#   - 帧率统一 100fps（帧时长 10ms），所有目标时长都是 10ms 整数倍 → mp4 轨道
#     duration 精确到毫秒，Chrome 159 实测逐文件等于 ffprobe 值；
#   - 显式 -frames:v 定帧数 + -video_track_timescale 1000，杜绝容器 ε；
#   - 只有 F-A 带音轨（8000ms = 48kHz 下 375 个 AAC 帧，整数，无 priming 尾巴）；
#   - +faststart（moov 在前），与真实手机导出文件一致。
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
FIX="$ROOT/fixtures"
mkdir -p "$FIX/matrix"
cd "$FIX"

X264=(-c:v libx264 -preset veryfast -crf 32 -pix_fmt yuv420p -video_track_timescale 1000 -movflags +faststart)

echo "▶ 功能集 F-A～F-M"
# F-A 8000ms 1280x720 有音轨（主流程/演示主片段）
ffmpeg -y -loglevel error \
  -f lavfi -i "testsrc=size=1280x720:rate=100:duration=8" \
  -f lavfi -i "sine=frequency=440:duration=8:sample_rate=48000" \
  -map 0:v -map 1:a "${X264[@]}" -frames:v 800 -c:a aac -b:a 64k demo-a.mp4
# F-B 12300ms 竖屏 720x1280 无音轨
ffmpeg -y -loglevel error -f lavfi -i "testsrc=size=720x1280:rate=100:duration=12.3" \
  "${X264[@]}" -frames:v 1230 demo-b.mp4
# F-C 5000ms 无音轨
ffmpeg -y -loglevel error -f lavfi -i "testsrc=size=1280x720:rate=100:duration=5" \
  "${X264[@]}" -frames:v 500 demo-c.mp4
# F-F 损坏 mp4：合法 ftyp 头 + 200KB 随机字节，无 moov（ffprobe 报 moov atom not found）
{ printf '\x00\x00\x00\x18ftypisom\x00\x00\x02\x00isomiso2avc1mp41'; head -c 200000 /dev/urandom; } > broken.mp4
# F-J 精确 10000ms（批量边界通过）
ffmpeg -y -loglevel error -f lavfi -i "testsrc=size=1280x720:rate=100:duration=10" \
  "${X264[@]}" -frames:v 1000 rb-ok.mp4
# F-K 精确 9980ms（批量边界失败，998 帧）
ffmpeg -y -loglevel error -f lavfi -i "testsrc=size=1280x720:rate=100:duration=9.98" \
  "${X264[@]}" -frames:v 998 rb-short.mp4
# F-L 精确 12000ms（先裁剪后探测用例 1）
ffmpeg -y -loglevel error -f lavfi -i "testsrc=size=1280x720:rate=100:duration=12" \
  "${X264[@]}" -frames:v 1200 clip-12s.mp4
# F-M 精确 3000ms（先裁剪后探测用例 2/3）
ffmpeg -y -loglevel error -f lavfi -i "testsrc=size=1280x720:rate=100:duration=3" \
  "${X264[@]}" -frames:v 300 clip-3s.mp4
# F-D 非视频文本
printf 'HRVS P1 测试文件\n这是文本文件（notes.txt），用于 TC-IMP-001/008 类型过滤跳过计数。\n' > notes.txt

echo "▶ 容器×编码矩阵（5s 640x360，小体积）"
M=matrix
v() { echo "testsrc2=size=640x360:rate=30:duration=5"; }
# MP4 容器：H.264(+AAC) / H.265(hvc1) / AV1 / VP9
ffmpeg -y -loglevel error -f lavfi -i "$(v)" -f lavfi -i "sine=frequency=440:duration=5:sample_rate=48000" \
  -map 0:v -map 1:a -c:v libx264 -preset veryfast -crf 35 -pix_fmt yuv420p -c:a aac -b:a 48k -movflags +faststart "$M/mp4-h264.mp4"
ffmpeg -y -loglevel error -f lavfi -i "$(v)" -c:v libx265 -preset ultrafast -crf 38 -pix_fmt yuv420p -tag:v hvc1 -an -movflags +faststart "$M/mp4-h265-hvc1.mp4"
ffmpeg -y -loglevel error -f lavfi -i "$(v)" -c:v libx265 -preset ultrafast -crf 38 -pix_fmt yuv420p -tag:v hev1 -an -movflags +faststart "$M/mp4-h265-hev1.mp4"
ffmpeg -y -loglevel error -f lavfi -i "$(v)" -c:v libsvtav1 -preset 12 -crf 45 -pix_fmt yuv420p -an -movflags +faststart "$M/mp4-av1.mp4"
ffmpeg -y -loglevel error -f lavfi -i "$(v)" -c:v libvpx-vp9 -b:v 0 -crf 42 -an -movflags +faststart "$M/mp4-vp9.mp4"
# MOV：H.264 / H.265
ffmpeg -y -loglevel error -f lavfi -i "$(v)" -c:v libx264 -preset veryfast -crf 35 -pix_fmt yuv420p -an -f mov "$M/mov-h264.mov"
ffmpeg -y -loglevel error -f lavfi -i "$(v)" -c:v libx265 -preset ultrafast -crf 38 -pix_fmt yuv420p -tag:v hvc1 -an -f mov "$M/mov-h265.mov"
# M4V：H.264（ipod 变体）
ffmpeg -y -loglevel error -f lavfi -i "$(v)" -c:v libx264 -preset veryfast -crf 35 -pix_fmt yuv420p -an -f ipod "$M/m4v-h264.m4v"
# WebM：VP9 / VP8 / AV1
ffmpeg -y -loglevel error -f lavfi -i "$(v)" -c:v libvpx-vp9 -b:v 0 -crf 42 -an -f webm "$M/webm-vp9.webm"
ffmpeg -y -loglevel error -f lavfi -i "$(v)" -c:v libvpx -b:v 0 -crf 42 -an -f webm "$M/webm-vp8.webm"
ffmpeg -y -loglevel error -f lavfi -i "$(v)" -c:v libsvtav1 -preset 12 -crf 45 -pix_fmt yuv420p -an -f webm "$M/webm-av1.webm"
# MKV：H.264 / H.265 / VP9
ffmpeg -y -loglevel error -f lavfi -i "$(v)" -c:v libx264 -preset veryfast -crf 35 -pix_fmt yuv420p -an -f matroska "$M/mkv-h264.mkv"
ffmpeg -y -loglevel error -f lavfi -i "$(v)" -c:v libx265 -preset ultrafast -crf 38 -pix_fmt yuv420p -tag:v hvc1 -an -f matroska "$M/mkv-h265.mkv"
ffmpeg -y -loglevel error -f lavfi -i "$(v)" -c:v libvpx-vp9 -b:v 0 -crf 42 -an -f matroska "$M/mkv-vp9.mkv"
ffmpeg -y -loglevel error -f lavfi -i "$(v)" -c:v libsvtav1 -preset 12 -crf 45 -pix_fmt yuv420p -an -f matroska "$M/mkv-av1.mkv"
# AVI：MPEG-4 ASP 与 H.264 各一（实测 Chrome/Edge 均不解复用 AVI，作为"明确不支持"证据）
ffmpeg -y -loglevel error -f lavfi -i "$(v)" -c:v mpeg4 -qscale:v 10 -an -f avi "$M/avi-mpeg4.avi"
ffmpeg -y -loglevel error -f lavfi -i "$(v)" -c:v libx264 -preset veryfast -crf 35 -pix_fmt yuv420p -an -f avi "$M/avi-h264.avi"
# 流式 WebM（管道写出、无 duration 元素）：Chrome 实测 duration=0（NaN 边缘），
# 不是 Infinity；F-E（Infinity）以 bootstrap 'infinity' 桩为准（基线文档 §4.3）。
ffmpeg -y -loglevel error -f lavfi -i "testsrc=size=320x180:rate=30:duration=5" \
  -c:v libvpx-vp9 -b:v 0 -crf 40 -an -f webm pipe:1 > "$M/webm-stream-nodur.webm"

echo "✓ 造数完成：$FIX"
du -sh "$FIX"
