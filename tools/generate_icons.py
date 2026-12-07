"""使用 Python 标准库生成插件图标（无需 Pillow）。

运行：python tools/generate_icons.py
生成：icons/icon16.png、icons/icon48.png、icons/icon128.png
"""

import math
import os
import struct
import zlib

OUTPUT_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "icons")


def png_chunk(tag, data):
    return (
        struct.pack(">I", len(data))
        + tag
        + data
        + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF)
    )


def dist_to_segment(px, py, x1, y1, x2, y2):
    dx, dy = x2 - x1, y2 - y1
    if dx == 0 and dy == 0:
        return math.hypot(px - x1, py - y1)
    t = max(0.0, min(1.0, ((px - x1) * dx + (py - y1) * dy) / (dx * dx + dy * dy)))
    return math.hypot(px - (x1 + t * dx), py - (y1 + t * dy))


def make_icon(size, path):
    bg = (43, 108, 246, 255)
    white = (255, 255, 255, 255)
    radius = size * 0.22
    thickness = max(0.9, size * 0.06)

    # 两条方向相反的箭头，表示“互译”
    # 归一化坐标 (0-1)，每条箭头 = 主干 + 两条箭头边
    arrows = [
        [(0.22, 0.36, 0.64, 0.36), (0.50, 0.25, 0.68, 0.36), (0.50, 0.47, 0.68, 0.36)],
        [(0.78, 0.64, 0.36, 0.64), (0.50, 0.53, 0.32, 0.64), (0.50, 0.75, 0.32, 0.64)],
    ]
    segments = []
    for arrow in arrows:
        for x1, y1, x2, y2 in arrow:
            segments.append((x1 * size, y1 * size, x2 * size, y2 * size))

    rows = []
    for y in range(size):
        row = bytearray()
        for x in range(size):
            # 圆角矩形背景
            cx = min(max(x, radius), size - 1 - radius)
            cy = min(max(y, radius), size - 1 - radius)
            inside = ((x - cx) ** 2 + (y - cy) ** 2) <= radius * radius
            if not inside:
                row.extend((0, 0, 0, 0))
                continue

            color = bg
            for x1, y1, x2, y2 in segments:
                if dist_to_segment(x + 0.5, y + 0.5, x1, y1, x2, y2) <= thickness:
                    color = white
                    break
            row.extend(color)
        rows.append(bytes(row))

    raw = b"".join(b"\x00" + row for row in rows)
    ihdr = struct.pack(">IIBBBBB", size, size, 8, 6, 0, 0, 0)
    png = (
        b"\x89PNG\r\n\x1a\n"
        + png_chunk(b"IHDR", ihdr)
        + png_chunk(b"IDAT", zlib.compress(raw, 9))
        + png_chunk(b"IEND", b"")
    )

    with open(path, "wb") as f:
        f.write(png)
    print("生成", path)


def main():
    os.makedirs(OUTPUT_DIR, exist_ok=True)
    for size in (16, 48, 128):
        make_icon(size, os.path.join(OUTPUT_DIR, f"icon{size}.png"))


if __name__ == "__main__":
    main()
