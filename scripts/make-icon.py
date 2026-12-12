"""Export build/icon.png from build/icon.ico (stdlib only).

The shipped multi-size Windows icon (build/icon.ico, vector source in
build/icon.svg) is the source of truth for the app icon. This script
extracts its largest PNG-compressed frame as build/icon.png, which the
README and packaging reference.
Run: python scripts/make-icon.py
"""
import struct
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
ICO = ROOT / "build" / "icon.ico"
PNG_OUT = ROOT / "build" / "icon.png"


def main():
    data = ICO.read_bytes()
    _, typ, count = struct.unpack("<HHH", data[:6])
    if typ != 1:
        raise SystemExit(f"{ICO} is not an ICO file (type={typ})")
    best = None
    for i in range(count):
        w, _h, _c, _r, _planes, _bits, size, offset = struct.unpack(
            "<BBBBHHII", data[6 + i * 16:22 + i * 16]
        )
        width = w or 256
        if best is None or width > best[0]:
            best = (width, offset, size)
    frame = data[best[1]:best[1] + best[2]]
    if not frame.startswith(b"\x89PNG\r\n\x1a\n"):
        raise SystemExit("largest ICO frame is not PNG-compressed; cannot export")
    PNG_OUT.write_bytes(frame)
    print(f"wrote {PNG_OUT} ({len(frame)} bytes, {best[0]}x{best[0]})")


if __name__ == "__main__":
    main()
