# Third-party notices

Penguin bundles the following open-source libraries. Full license texts are in
this folder or in the vendored source trees.

## foliate-js (MIT)

Used for EPUB / MOBI / KF8 (AZW3) / FB2 rendering (`src/lib/foliate/`).

- Project: https://github.com/johnfactotum/foliate-js
- Vendored at commit `78914aef4466eb960965702401634c2cb348e9b1`
- License: MIT — see `src/lib/foliate/LICENSE` (Copyright (c) 2022 John Factotum)
- Vendored libraries inside foliate-js: zip.js (BSD-3-Clause), fflate (MIT)

Penguin patches applied to the vendored foliate-js copy are marked with
`Penguin patch` comments (paginator teardown guards). The foliate PDF adapter
(`pdf.js`), comic-book support (`comic-book.js`), and TTS (`tts.js`) ship as
stubs — Penguin uses Mozilla's PDF viewer for PDFs and its own narration.

## Other bundled libraries (npm)

- pdfjs-dist — Apache-2.0 (Mozilla PDF.js viewer)
- mammoth — MIT (DOCX → HTML)
- word-extractor — MIT (legacy .doc text extraction)
- jszip — MIT/GPLv3 dual (ZIP parsing for DOCX/PPTX)
- lucide-react — ISC (icons)
- zustand — MIT (state)
