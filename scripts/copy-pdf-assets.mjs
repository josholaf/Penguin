// Copy PDF.js standard fonts + CMaps into public/ so Vite serves/copies them.
// These are required to render PDFs that use the 14 standard fonts or
// non-embedded CMaps correctly.
import { cpSync, existsSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
for (const dir of ['standard_fonts', 'cmaps']) {
  const src = join(root, 'node_modules', 'pdfjs-dist', dir);
  const dest = join(root, 'public', dir);
  if (!existsSync(src)) {
    console.warn(`[copy-pdf-assets] ${src} not found — run npm install first.`);
    continue;
  }
  mkdirSync(dest, { recursive: true });
  cpSync(src, dest, { recursive: true });
  console.log(`[copy-pdf-assets] ${dir} -> public/${dir}`);
}
