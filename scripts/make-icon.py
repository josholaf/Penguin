"""Generate build/icon.png (512x512) and build/icon.ico with only the stdlib.

Draws a flat-vector penguin (black profile silhouette, belly cutout,
flipper tips, orange feet) on a white rounded tile, based on the
minimalist penguin logo reference (see build/icon.svg). Rendered at
4x and box-downsampled for anti-aliasing; the .ico embeds point-sampled
sizes from the same supersampled buffer.
Run: python scripts/make-icon.py
"""
import math
import struct
import zlib
from pathlib import Path

SIZE = 512
SS = 4  # supersampling factor
W = SIZE * SS
OUT = Path(__file__).resolve().parent.parent / "build" / "icon.png"

BG_TOP = (255, 255, 255)
BG_BOTTOM = (255, 255, 255)
BODY = bytes((12, 12, 12, 255))
ORANGE = bytes((255, 99, 56, 255))


def bg_color(y_device):
    t = y_device / max(W - 1, 1)
    r = int(round(BG_TOP[0] + (BG_BOTTOM[0] - BG_TOP[0]) * t))
    g = int(round(BG_TOP[1] + (BG_BOTTOM[1] - BG_TOP[1]) * t))
    b = int(round(BG_TOP[2] + (BG_BOTTOM[2] - BG_TOP[2]) * t))
    return bytes((r, g, b, 255))


def cubic(p0, p1, p2, p3, n=24):
    pts = []
    for i in range(1, n + 1):
        t = i / n
        u = 1 - t
        x = u**3 * p0[0] + 3 * u * u * t * p1[0] + 3 * u * t * t * p2[0] + t**3 * p3[0]
        y = u**3 * p0[1] + 3 * u * u * t * p1[1] + 3 * u * t * t * p2[1] + t**3 * p3[1]
        pts.append((x * SS, y * SS))
    return pts


def polygon(start, segments):
    pts = [(start[0] * SS, start[1] * SS)]
    cur = start
    for p1, p2, p3 in segments:
        pts.extend(cubic(cur, p1, p2, p3))
        cur = p3
    return pts


def fill_span(buf, y, x0, x1, color):
    x0 = max(0, int(math.floor(x0)))
    x1 = min(W, int(math.ceil(x1)))
    if x1 <= x0:
        return
    off = (y * W + x0) * 4
    buf[off:off + (x1 - x0) * 4] = color * (x1 - x0)


def fill_polygon(buf, poly, color_fn):
    """color_fn(y_device) -> 4-byte RGBA. Scanline fill."""
    edges = list(zip(poly, poly[1:] + poly[:1]))
    ymin = max(0, int(math.floor(min(p[1] for p in poly))))
    ymax = min(W - 1, int(math.ceil(max(p[1] for p in poly))))
    for y in range(ymin, ymax + 1):
        yc = y + 0.5
        xs = []
        for (x1, y1), (x2, y2) in edges:
            if y1 == y2:
                continue
            if (y1 <= yc < y2) or (y2 <= yc < y1):
                xs.append(x1 + (yc - y1) * (x2 - x1) / (y2 - y1))
        if len(xs) < 2:
            continue
        xs.sort()
        color = color_fn(y)
        for i in range(0, len(xs) - 1, 2):
            fill_span(buf, y, xs[i], xs[i + 1], color)


def fill_ellipse(buf, cx, cy, rx, ry, color, upper_half=False):
    cx_d, cy_d, rx_d, ry_d = cx * SS, cy * SS, rx * SS, ry * SS
    y_lo = int(math.floor(cy_d - ry_d))
    y_hi = int(math.ceil(cy_d if upper_half else cy_d + ry_d))
    for y in range(max(0, y_lo), min(W - 1, y_hi) + 1):
        if upper_half and y + 0.5 > cy_d:
            continue
        dy = (y + 0.5 - cy_d) / ry_d
        if abs(dy) > 1:
            continue
        half = rx_d * math.sqrt(1 - dy * dy)
        fill_span(buf, y, cx_d - half, cx_d + half, color)


def main():
    buf = bytearray(W * W * 4)

    # Background: white rounded rect, transparent corners.
    r = 84 * SS
    for y in range(W):
        yc = y + 0.5
        if yc < r:
            dx = r - math.sqrt(max(r * r - (r - yc) ** 2, 0.0))
        elif yc > W - r:
            dy = yc - (W - r)
            dx = r - math.sqrt(max(r * r - dy * dy, 0.0))
        else:
            dx = 0.0
        fill_span(buf, y, dx, W - dx, bg_color(y))

    body_color = lambda y: BODY

    # Penguin body silhouette (profile, beak pointing left).
    body = polygon((124, 182), [
        ((156, 160), (176, 134), (198, 116)),   # beak top -> forehead
        ((230, 92), (292, 86), (326, 114)),     # crown -> back
        ((356, 140), (372, 192), (370, 254)),   # back right side
        ((366, 320), (356, 362), (334, 394)),   # right side -> bottom corner
        ((310, 416), (284, 424), (256, 424)),   # bottom hem right half
        ((228, 424), (202, 416), (178, 394)),   # bottom hem left half
        ((160, 374), (148, 320), (152, 268)),   # left side up
        ((154, 238), (162, 216), (176, 202)),   # cheek / throat
        ((160, 194), (142, 187), (124, 182)),   # beak bottom edge
    ])
    fill_polygon(buf, body, body_color)

    # Belly cutout open at the bottom: extends past the body hem (painted
    # with the tile gradient, so invisible below the body) and widens
    # downward, leaving slim white side pillars tapering to points.
    belly = polygon((256, 274), [
        ((244, 252), (220, 244), (206, 262)),
        ((194, 278), (198, 306), (204, 332)),
        ((198, 362), (196, 392), (200, 420)),
        ((202, 436), (204, 448), (208, 460)),
        ((240, 468), (272, 468), (304, 460)),
        ((308, 448), (310, 436), (312, 420)),
        ((316, 392), (314, 362), (308, 332)),
        ((314, 306), (318, 278), (306, 262)),
        ((292, 244), (268, 252), (256, 274)),
    ])
    fill_polygon(buf, belly, bg_color)

    # Flipper tips: triangles based deep in the body, tips pointing
    # inward at mid-belly (only the part over the belly cutout shows).
    left_flipper = polygon((184, 296), [
        ((202, 308), (220, 320), (234, 332)),
        ((222, 344), (204, 354), (188, 360)),
        ((182, 340), (182, 318), (184, 296)),
    ])
    fill_polygon(buf, left_flipper, body_color)

    right_flipper = polygon((328, 296), [
        ((310, 308), (292, 320), (278, 332)),
        ((290, 344), (308, 354), (324, 360)),
        ((330, 340), (330, 318), (328, 296)),
    ])
    fill_polygon(buf, right_flipper, body_color)

    # Eye cutout.
    fill_ellipse(buf, 288, 168, 9, 9, bg_color(168 * SS))

    # Orange feet: two domes under the body hem.
    fill_ellipse(buf, 222, 440, 24, 16, ORANGE, upper_half=True)
    fill_ellipse(buf, 290, 440, 24, 16, ORANGE, upper_half=True)

    # Box downsample SSxSS -> SIZE.
    out = bytearray(SIZE * SIZE * 4)
    n = SS * SS
    for oy in range(SIZE):
        for ox in range(SIZE):
            sr = sg = sb = sa = 0
            for dy in range(SS):
                row = ((oy * SS + dy) * W + ox * SS) * 4
                for dx in range(SS):
                    p = row + dx * 4
                    sr += buf[p]
                    sg += buf[p + 1]
                    sb += buf[p + 2]
                    sa += buf[p + 3]
            q = (oy * SIZE + ox) * 4
            out[q] = (sr + n // 2) // n
            out[q + 1] = (sg + n // 2) // n
            out[q + 2] = (sb + n // 2) // n
            out[q + 3] = (sa + n // 2) // n

    def encode_png(data, size):
        raw = bytearray()
        stride = size * 4
        for yy in range(size):
            raw.append(0)  # filter: none
            raw.extend(data[yy * stride:(yy + 1) * stride])

        def chunk(tag, payload):
            c = struct.pack(">I", len(payload)) + tag + payload
            return c + struct.pack(">I", zlib.crc32(tag + payload) & 0xFFFFFFFF)

        png = b"\x89PNG\r\n\x1a\n"
        png += chunk(b"IHDR", struct.pack(">IIBBBBB", size, size, 8, 6, 0, 0, 0))
        png += chunk(b"IDAT", zlib.compress(bytes(raw), 9))
        png += chunk(b"IEND", b"")
        return png

    OUT.parent.mkdir(parents=True, exist_ok=True)
    png = encode_png(bytes(out), SIZE)
    OUT.write_bytes(png)
    print(f"wrote {OUT} ({len(png)} bytes)")

    # Multi-size .ico (PNG-compressed entries) sampled from the SS buffer.
    ico_sizes = [16, 24, 32, 48, 64, 128, 256]
    images = []
    for s in ico_sizes:
        px = bytearray(s * s * 4)
        for oy in range(s):
            sy = int((oy + 0.5) * W / s)
            row = sy * W * 4
            for ox in range(s):
                sx = int((ox + 0.5) * W / s)
                src = row + sx * 4
                dst = (oy * s + ox) * 4
                px[dst:dst + 4] = buf[src:src + 4]
        images.append(encode_png(bytes(px), s))
    ico = bytearray(struct.pack("<HHH", 0, 1, len(ico_sizes)))
    offset = 6 + 16 * len(ico_sizes)
    for s, img in zip(ico_sizes, images):
        ico.extend(struct.pack("<BBBBHHII", s % 256, s % 256, 0, 0, 1, 32, len(img), offset))
        offset += len(img)
    for img in images:
        ico.extend(img)
    ico_path = OUT.with_name("icon.ico")
    ico_path.write_bytes(bytes(ico))
    print(f"wrote {ico_path} ({len(ico)} bytes)")


if __name__ == "__main__":
    main()
