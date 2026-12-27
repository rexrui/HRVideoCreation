#!/usr/bin/env python3
"""烧帧号/时间码 fixture 生成器（M1.5-C1 R1）。

为什么不用 ffmpeg drawtext：本机 Homebrew ffmpeg 8.1.2 未编译 libfreetype
（`No such filter: 'drawtext'`），故用 Pillow 逐帧绘制**全局帧号 + 时间码 +
帧号二进制条码 + 运动标记**，再由 ffmpeg 编码为 H.264（yuv420p，指定 GOP
模拟长 GOP 真实素材）。产物全部落在 .fixtures-cache/export-verify/（gitignore，
不触发 check-large-files），可随时删除由本脚本再生。

用法：
  python3 scripts/export-verify/make_fixtures.py --name frameburn-720x1280-3s \
      --width 720 --height 1280 --fps 30 --seconds 3 --gop 60
  python3 scripts/export-verify/make_fixtures.py --all   # R1/R9 全套（含 2×30s 长 GOP）
  python3 scripts/export-verify/make_fixtures.py --beats # C4 节拍片（3s + 10s，
      # 画面帧号/时间码 + 音轨每 500ms 一个 1kHz 短拍，ADR-0012 §8.1(b) ±80ms）
  python3 scripts/export-verify/make_fixtures.py --name beat-x --with-beats \
      --seconds 10  # 自定义单片并烧节拍音轨

依赖：Python 3 + Pillow（`python3 -m pip install pillow==11.2.1`；CI ubuntu 可装）。
编码：脚本自身调 ffmpeg（需在 PATH；节拍音轨由 ffmpeg lavfi aevalsrc 合成，
精确拍点 t = k×0.5s，50ms 1kHz 正弦门，再编码 AAC 48kHz 立体声）。
"""

from __future__ import annotations

import argparse
import os
import shutil
import subprocess
import sys
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[2]
OUT_DIR = REPO_ROOT / ".fixtures-cache" / "export-verify"

FONT_CANDIDATES = [
    "/System/Library/Fonts/Supplemental/Arial Bold.ttf",
    "/System/Library/Fonts/Supplemental/Arial.ttf",
    "/System/Library/Fonts/Helvetica.ttc",
    "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
    "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
]


def load_font(size: int):
    from PIL import ImageFont

    for candidate in FONT_CANDIDATES:
        if Path(candidate).exists():
            try:
                return ImageFont.truetype(candidate, size)
            except Exception:  # noqa: BLE001 - 尝试下一个候选字体
                continue
    return ImageFont.load_default()


def draw_frame(width: int, height: int, fps: int, index: int, total: int):
    from PIL import Image, ImageDraw

    img = Image.new("RGB", (width, height), (8, 10, 18))
    draw = ImageDraw.Draw(img)

    # 背景：随帧移动的彩条带（保证相邻帧画面显著不同，不只靠数字区域）。
    bar_h = max(8, height // 16)
    colors = [
        (235, 64, 52),
        (245, 184, 64),
        (90, 200, 120),
        (70, 150, 240),
        (170, 90, 230),
        (40, 200, 210),
    ]
    shift = (index * 6) % width
    for k, color in enumerate(colors):
        x0 = ((k * width) // len(colors) + shift) % (width + 200) - 100
        draw.rectangle([x0, height // 3, x0 + width // 6, height // 3 + bar_h], fill=color)

    # 运动对角标记（每帧位置唯一，辅助肉眼/像素判重）。
    marker_x = (index * max(2, width // 120)) % max(1, width - 80)
    marker_y = height // 2 + (index * 3) % max(1, height // 6)
    draw.ellipse(
        [marker_x, marker_y, marker_x + 56, marker_y + 56],
        fill=(255, 255, 255),
        outline=(255, 210, 60),
        width=6,
    )

    # 帧号/时间码（大字号，左上角黑底盒）。
    big = load_font(max(28, width // 12))
    small = load_font(max(18, width // 28))
    tc = index / fps
    lines = [f"FRAME {index:04d} / {total:04d}", f"TC {tc:0.3f}s @ {fps}fps"]
    box_pad = max(8, width // 60)
    line_h = max(34, width // 10)
    box_w = int(width * 0.86)
    box_h = line_h * len(lines) + box_pad * 2
    draw.rectangle([box_pad, box_pad, box_pad + box_w, box_pad + box_h], fill=(0, 0, 0))
    y = box_pad
    for line in lines:
        draw.text((box_pad * 2, y), line, font=big if y == box_pad else small, fill=(255, 255, 255))
        y += line_h if y == box_pad else line_h

    # 帧号二进制条码（底部 24 格，MSB→LSB；机器可读的冗余身份）。
    cells = 24
    cell_w = max(4, (width - 2 * box_pad) // cells)
    cell_h = max(24, height // 40)
    bx = box_pad
    by = height - cell_h - box_pad * 2
    for bit in range(cells):
        on = ((index >> (cells - 1 - bit)) & 1) == 1
        x0 = bx + bit * cell_w
        draw.rectangle(
            [x0, by, x0 + cell_w - 2, by + cell_h],
            fill=(255, 255, 255) if on else (40, 44, 60),
            outline=(120, 130, 160),
        )

    # 居中安全框（与 harness 花字位置无关，仅辅助检查裁切）。
    draw.rectangle(
        [width // 20, height // 20, width - width // 20, height - height // 20],
        outline=(90, 110, 160),
        width=2,
    )
    return img


def mux_beat_audio(video_file: Path, seconds: float) -> None:
    """给无声烧帧号片混入精确节拍音轨（C4 音画同步 fixture）。

    拍点由 ffmpeg lavfi aevalsrc 直接合成，不依赖 numpy：
      0.22·sin(2π·1000·t)·lt(mod(t, 0.5), 0.05)
    即每个 0.5s 周期的前 50ms 为 1kHz 短拍，拍起点严格落在
    t = 0, 0.5, 1.0, …（30fps 下恰为第 0, 15, 30 … 帧时刻）。
    输出 AAC-LC 48kHz 立体声（与产品 C2 混音输出同规格）。
    """
    beat_expr = "0.22*sin(2*PI*1000*t)*lt(mod(t\\,0.5)\\,0.05)"
    tmp_file = video_file.with_name(video_file.stem + ".beattmp.mp4")
    cmd = [
        "ffmpeg", "-y", "-hide_banner", "-loglevel", "error",
        "-i", str(video_file),
        "-f", "lavfi",
        "-i", f"aevalsrc=exprs={beat_expr}:d={seconds}:s=48000",
        "-map", "0:v:0", "-map", "1:a:0",
        "-c:v", "copy",
        "-c:a", "aac", "-b:a", "128k", "-ar", "48000", "-ac", "2",
        "-shortest",
        str(tmp_file),
    ]
    print("  ffmpeg(beat):", " ".join(cmd))
    subprocess.run(cmd, check=True)
    os.replace(tmp_file, video_file)


def generate(
    name: str,
    width: int,
    height: int,
    fps: int,
    seconds: float,
    gop: int,
    with_beats: bool = False,
) -> Path:
    try:
        import PIL  # noqa: F401
    except ImportError:
        print("缺少 Pillow：请先运行 `python3 -m pip install pillow==11.2.1`", file=sys.stderr)
        raise

    if not shutil.which("ffmpeg"):
        raise RuntimeError("PATH 中未找到 ffmpeg")

    total = round(seconds * fps)
    frame_dir = OUT_DIR / f"{name}-frames"
    frame_dir.mkdir(parents=True, exist_ok=True)
    # 清理旧帧，避免帧数变化后 image2 读到残留。
    for old in frame_dir.glob("frame_*.png"):
        old.unlink()

    for index in range(total):
        img = draw_frame(width, height, fps, index, total)
        img.save(frame_dir / f"frame_{index:04d}.png")
        if index % 100 == 0:
            print(f"  [{name}] 绘制 {index}/{total}")

    out_file = OUT_DIR / f"{name}.mp4"
    cmd = [
        "ffmpeg", "-y", "-hide_banner", "-loglevel", "error",
        "-framerate", str(fps),
        "-i", str(frame_dir / "frame_%04d.png"),
        "-c:v", "libx264", "-preset", "medium", "-crf", "18",
        "-pix_fmt", "yuv420p",
        "-g", str(gop), "-keyint_min", str(gop), "-sc_threshold", "0",
        str(out_file),
    ]
    print("  ffmpeg:", " ".join(cmd))
    subprocess.run(cmd, check=True)
    if with_beats:
        mux_beat_audio(out_file, seconds)
    audio_note = ", audio=1kHz-beat/500ms aac-48k-stereo" if with_beats else ", video-only"
    print(f"  ✓ {out_file.relative_to(REPO_ROOT)} ({out_file.stat().st_size} bytes, {total} frames, gop={gop}{audio_note})")
    return out_file


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--name", default="frameburn-720x1280-3s")
    parser.add_argument("--width", type=int, default=720)
    parser.add_argument("--height", type=int, default=1280)
    parser.add_argument("--fps", type=int, default=30)
    parser.add_argument("--seconds", type=float, default=3.0)
    parser.add_argument("--gop", type=int, default=60)
    parser.add_argument("--all", action="store_true", help="生成 R1/R9 全套（含 2×30s 长 GOP）")
    parser.add_argument("--beats", action="store_true", help="生成 C4 节拍片全套（3s + 10s，带 500ms 1kHz 拍点音轨）")
    parser.add_argument("--with-beats", action="store_true", help="单片模式下混入节拍音轨（配合 --name/--seconds）")
    args = parser.parse_args()

    OUT_DIR.mkdir(parents=True, exist_ok=True)
    if args.all:
        jobs = [
            ("frameburn-720x1280-3s", 720, 1280, 30, 3.0, 60, False),
            ("frameburn-longgop-a-720x1280-30s", 720, 1280, 30, 30.0, 300, False),
            ("frameburn-longgop-b-1280x720-30s", 1280, 720, 30, 30.0, 300, False),
        ]
        for job in jobs:
            generate(*job)
    elif args.beats:
        jobs = [
            ("beatburn-720x1280-3s", 720, 1280, 30, 3.0, 60, True),
            ("beatburn-720x1280-10s", 720, 1280, 30, 10.0, 60, True),
        ]
        for job in jobs:
            generate(*job)
    else:
        generate(
            args.name,
            args.width,
            args.height,
            args.fps,
            args.seconds,
            args.gop,
            with_beats=args.with_beats,
        )


if __name__ == "__main__":
    main()
