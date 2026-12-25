#!/usr/bin/env bash
# QA1-02 外置大 fixture 本地生成脚本（F-H ≥1GB / F-I 30 分钟长视频）。
#
# 大文件禁止入库（红线 §9.1，check-large-files.mjs 50MB 硬线）；统一生成到
# 仓库外 .fixtures-cache/<id>（与 scripts/fetch-fixtures.mjs 缓存布局一致，已 gitignore）。
#
# 用法：
#   bash fixtures/tools/generate-large.sh large-h264-1080p-1gb   # F-H
#   bash fixtures/tools/generate-large.sh long-h264-720p-30min   # F-I
#   bash fixtures/tools/generate-large.sh all
#
# 设计原则（与 P1-媒体质量基线 §4.2 一致）：
#   - 可复现生成优先于下载源：合成画面/合成音、零版权；ID 与 manifest.json 对齐；
#   - 编码参数固定，同机同版 ffmpeg 产物字节级一致（SHA-256 可对账）；跨机器/跨
#     ffmpeg 版本不保证字节一致，以 ffprobe 规格 + 重新登记 SHA-256 为准；
#   - 生成后自动 ffprobe 出规格并计算 SHA-256，结果写 <id>.report.txt；
#   - 性能/内存测试以 ffprobe 规格（时长/分辨率/编码）为准入，不以哈希为准入，
#     哈希只用于"同一台固定测试机上文件未被替换"的留痕。
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
CACHE="$ROOT/.fixtures-cache"
mkdir -p "$CACHE"

FFMPEG=${FFMPEG:-ffmpeg}
command -v "$FFMPEG" >/dev/null || { echo "需要 ffmpeg（建议 8.x，含 libx264）"; exit 1; }
if command -v shasum >/dev/null; then SHA256() { shasum -a 256 "$1" | awk '{print $1}'; };
elif command -v sha256sum >/dev/null; then SHA256() { sha256sum "$1" | awk '{print $1}'; };
else echo "需要 shasum 或 sha256sum"; exit 1; fi

gen_large_1gb() {  # F-H：NFR-PERF-1 单文件导入 ≤300ms（≥1GB，短时长高码率）
  local out="$CACHE/large-h264-1080p-1gb"
  echo "▶ 生成 F-H：1080p / ~90s / H.264 高码率（目标 ≥1GB，含音轨），约需数分钟"
  # testsrc2 叠噪声提高画面复杂度，避免 VBR 欠码达不到体积；ultrafast 换取生成速度
  "$FFMPEG" -y -loglevel warning \
    -f lavfi -i "testsrc2=size=1920x1080:rate=30:duration=90" \
    -f lavfi -i "sine=frequency=440:duration=90:sample_rate=48000" \
    -f lavfi -i "color=c=black:size=1920x1080:rate=30:duration=90" \
    -filter_complex "[0:v][2:v]blend=all_mode=overlay[bg];[bg]noise=alls=14:allf=t[v]" \
    -map "[v]" -map 1:a \
    -c:v libx264 -preset ultrafast -b:v 110M -minrate 110M -maxrate 110M -bufsize 220M \
    -pix_fmt yuv420p -c:a aac -b:a 128k -movflags +faststart -t 90 -f mp4 "$out"
  local bytes; bytes=$(wc -c <"$out" | tr -d ' ')
  if (( bytes < 1073741824 )); then
    echo "✕ 体积 $bytes < 1GB，提高 -b:v 后重生成"; exit 1
  fi
}

gen_long_30min() {  # F-I：NFR-PERF-2/4 30 分钟工程与长会话内存（1800s，体积适中）
  local out="$CACHE/long-h264-720p-30min"
  echo "▶ 生成 F-I：720p / 1800s（30 分钟）/ H.264 2.5Mbps（约 560MB），约需 5–15 分钟"
  "$FFMPEG" -y -loglevel warning \
    -f lavfi -i "testsrc2=size=1280x720:rate=30:duration=1800" \
    -f lavfi -i "sine=frequency=440:duration=1800:sample_rate=48000" \
    -map 0:v -map 1:a \
    -c:v libx264 -preset ultrafast -b:v 2500k -maxrate 2500k -bufsize 5000k \
    -pix_fmt yuv420p -c:a aac -b:a 96k -movflags +faststart -t 1800 -f mp4 "$out"
}

finish_report() {
  local id="$1"; local out="$CACHE/$id"
  [[ -f "$out" ]] || { echo "✕ $out 不存在"; exit 1; }
  {
    echo "id=$id"
    echo "generated_at=$(date -u +%Y-%m-%dT%H:%M:%SZ)"
    echo "ffmpeg=$($FFMPEG -version | head -1)"
    echo "bytes=$(wc -c <"$out" | tr -d " ")"
    echo "sha256=$(SHA256 "$out")"
    echo "--- ffprobe ---"
    ffprobe -v error -show_entries format=duration,format_name,size:stream=index,codec_type,codec_name,width,height,r_frame_rate,duration -of default=noprint_wrappers=1 "$out"
  } | tee "$out.report.txt"
  echo "✓ $id 完成：$out（SHA/规格见 $out.report.txt）"
}

case "${1:-}" in
  large-h264-1080p-1gb) gen_large_1gb; finish_report large-h264-1080p-1gb ;;
  long-h264-720p-30min) gen_long_30min; finish_report long-h264-720p-30min ;;
  all) gen_large_1gb; finish_report large-h264-1080p-1gb
       gen_long_30min; finish_report long-h264-720p-30min ;;
  *) echo "用法：$0 {large-h264-1080p-1gb|long-h264-720p-30min|all}"; exit 2 ;;
esac
