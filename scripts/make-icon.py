"""Generate build/icon.png (512x512) with only the stdlib.

Draws a deep-red rounded square, an open white book, and text lines.
Run: python scripts/make-icon.py
"""
import struct
import zlib
from pathlib import Path

SIZE = 512
OUT = Path(__file__).resolve().parent.parent / "build" / "icon.png"


def px(x, y):
    # background: rounded rect
    r = 96
    inside = (r <= x < SIZE - r and 0 <= y < SIZE) or (r <= y < SIZE - r and 0 <= x < SIZE)
    # soften corners with circle test
    cx = min(max(x, r), SIZE - 1 - r)
    cy = min(max(y, r), SIZE - 1 - r)
    if (x - cx) ** 2 + (y - cy) ** 2 > r * r:
        inside = False
    if not inside:
        return (0, 0, 0, 0)
    base = (180, 35, 24, 255)
    # slightly darker bottom gradient
    shade = int(18 * y / SIZE)
    base = (max(base[0] - shade, 0), max(base[1] - shade // 2, 0), max(base[2] - shade // 2, 0), 255)

    # open book: two pages
    spine_x = SIZE // 2
    top, bottom = 120, 392
    spread = 150
    if top <= y <= bottom:
        left_edge = spine_x - spread - int(28 * (1 - abs(y - (top + bottom) / 2) / ((bottom - top) / 2)))
        right_edge = spine_x + spread + int(28 * (1 - abs(y - (top + bottom) / 2) / ((bottom - top) / 2)))
        if left_edge <= x <= right_edge:
            # center fold shadow
            if abs(x - spine_x) < 5:
                return (205, 198, 180, 255)
            return (248, 246, 240, 255)

    # text lines on both pages
    lines = [(168, 196), (188, 216), (208, 236), (228, 256), (248, 276), (268, 296), (288, 316)]
    for i, (y0, y1) in enumerate(lines):
        if y0 <= y <= y1:
            margin = 34
            page_w = spread - margin
            taper = int(10 * (i % 3 == 2))
            if spine_x - page_w - taper <= x <= spine_x - 26:
                return (150, 148, 138, 255)
            if spine_x + 26 <= x <= spine_x + page_w - taper:
                return (150, 148, 138, 255)
    return base


def main():
    OUT.parent.mkdir(parents=True, exist_ok=True)
    raw = bytearray()
    for y in range(SIZE):
        raw.append(0)  # filter: none
        for x in range(SIZE):
            raw.extend(px(x, y))

    def chunk(tag: bytes, data: bytes) -> bytes:
        c = struct.pack(">I", len(data)) + tag + data
        return c + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF)

    png = b"\x89PNG\r\n\x1a\n"
    png += chunk(b"IHDR", struct.pack(">IIBBBBB", SIZE, SIZE, 8, 6, 0, 0, 0))
    png += chunk(b"IDAT", zlib.compress(bytes(raw), 9))
    png += chunk(b"IEND", b"")
    OUT.write_bytes(png)
    print(f"wrote {OUT} ({len(png)} bytes)")


if __name__ == "__main__":
    main()
