"""Generate small, real sample PDFs (with/without metadata + outline) for testing.

Run: python scripts/make-sample-pdfs.py
Output: test-library/*.pdf  (gitignored)
"""
from pathlib import Path

OUT = Path(__file__).resolve().parent.parent / "test-library"


def esc(s: str) -> str:
    return s.replace("\\", r"\\").replace("(", r"\(").replace(")", r"\)")


def build_pdf(path: Path, title: str | None, author: str | None, pages: list[list[str]], outline: bool = False):
    objects: list[bytes] = []

    def add(data: bytes) -> int:
        objects.append(data)
        return len(objects)  # 1-based object number

    # Reserve: 1 catalog, 2 pages, 3 font, then per-page/content, outline, info.
    catalog_id, pages_id, font_id = 1, 2, 3
    objects.extend([b"", b"", b""])
    objects[catalog_id - 1] = b"<< /Type /Catalog /Pages 2 0 R >>"
    objects[font_id - 1] = b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"

    page_ids = []
    if outline:
        # outline dict + items are added after pages; placeholders patched later
        pass

    for lines in pages:
        content_lines = ["BT", "/F1 20 Tf", "56 760 Td", "22 TL"]
        for i, line in enumerate(lines):
            if i:
                content_lines.append("T*")
            content_lines.append(f"({esc(line)}) Tj")
            if i == 0:
                content_lines.append("/F1 12 Tf")
        content_lines.append("ET")
        stream = "\n".join(content_lines).encode("latin-1")
        content_id = len(objects) + 1
        objects.append(b"<< /Length " + str(len(stream)).encode() + b" >>\nstream\n" + stream + b"\nendstream")
        page_id = len(objects) + 1
        objects.append(
            f"<< /Type /Page /Parent {pages_id} 0 R /MediaBox [0 0 612 792] "
            f"/Contents {content_id} 0 R /Resources << /Font << /F1 {font_id} 0 R >> >> >>".encode()
        )
        page_ids.append(page_id)

    objects[pages_id - 1] = (
        f"<< /Type /Pages /Kids [{' '.join(f'{p} 0 R' for p in page_ids)}] /Count {len(page_ids)} >>"
    ).encode()

    if outline:
        outline_id = len(objects) + 1
        objects.append(b"<< /Type /Outlines /First 0 0 R /Last 0 0 R /Count 0 >>")  # patched below
        item_ids = []
        for idx in range(len(pages)):
            item_id = len(objects) + 1
            nxt = f"/Next {item_id + 1} 0 R " if idx < len(pages) - 1 else ""
            prv = f"/Prev {item_id - 1} 0 R " if idx > 0 else ""
            objects.append(
                f"<< /Title (Chapter {idx + 1}) /Parent {outline_id} 0 R /Dest [{page_ids[idx]} 0 R /XYZ 0 792 0] {nxt}{prv}>>".encode()
            )
            item_ids.append(item_id)
        objects[outline_id - 1] = (
            f"<< /Type /Outlines /First {item_ids[0]} 0 R /Last {item_ids[-1]} 0 R /Count {len(item_ids)} >>"
        ).encode()
        objects[catalog_id - 1] = f"<< /Type /Catalog /Pages {pages_id} 0 R /Outlines {outline_id} 0 R /PageMode /UseOutlines >>".encode()

    info_id = None
    if title or author:
        info_id = len(objects) + 1
        parts = ["<<"]
        if title:
            parts.append(f"/Title ({esc(title)})")
        if author:
            parts.append(f"/Author ({esc(author)})")
        parts.append("/Creator (PDF Library sample generator)")
        parts.append("/Producer (PDF Library sample generator)")
        parts.append(">>")
        objects.append(" ".join(parts).encode("latin-1"))

    out = bytearray(b"%PDF-1.4\n%\xe2\xe3\xcf\xd3\n")
    offsets = []
    for i, body in enumerate(objects, start=1):
        offsets.append(len(out))
        out += f"{i} 0 obj\n".encode() + body + b"\nendobj\n"
    xref = len(out)
    out += f"xref\n0 {len(objects) + 1}\n0000000000 65535 f \n".encode()
    for off in offsets:
        out += f"{off:010d} 00000 n \n".encode()
    trailer = f"<< /Size {len(objects) + 1} /Root {catalog_id} 0 R"
    if info_id:
        trailer += f" /Info {info_id} 0 R"
    trailer += " >>"
    out += f"trailer\n{trailer}\nstartxref\n{xref}\n%%EOF\n".encode()
    path.write_bytes(bytes(out))
    print(f"wrote {path} ({len(out)} bytes, {len(pages)} pages)")


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    build_pdf(
        OUT / "Anatomy and Physiology.pdf",
        "Anatomy and Physiology: A Foundation Text", "Elena Marsh",
        [
            ["Anatomy and Physiology", "Chapter one opens the body systems tour.", "The heart pumps blood through every tissue."],
            ["Circulation", "Arteries, veins and capillaries compared.", "Pressure falls as vessels narrow."],
            ["Revision questions", "Name the four chambers of the heart."],
        ],
        outline=True,
    )
    build_pdf(
        OUT / "Principles of Anaesthesia.pdf",
        "Principles of Anaesthesia", "James Okafor",
        [
            ["Principles of Anaesthesia", "Airway, breathing and circulation come first."],
            ["Monitoring", "Pulse oximetry and capnography explained."],
        ],
    )
    build_pdf(
        OUT / "Untitled lecture notes.pdf",
        None, None,
        [["Lecture notes without embedded metadata.", "The library should fall back to the filename."]],
    )


if __name__ == "__main__":
    main()
