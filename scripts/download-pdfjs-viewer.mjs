// Download Mozilla's official PDF.js generic viewer build (the Firefox-style
// viewer.html + viewer.mjs) into public/pdfjs-dist/, matching the pinned
// pdfjs-dist version in package.json. Injects the Penguin bridge script into
// viewer.html. Idempotent: skips when the viewer + bridge are already present.
import { createWriteStream, existsSync, mkdirSync, cpSync, rmSync, readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { pipeline } from 'node:stream/promises';
import { Readable } from 'node:stream';
import { inflateRawSync } from 'node:zlib';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const VERSION = '4.10.38';
const ZIP_URL = `https://github.com/mozilla/pdf.js/releases/download/v${VERSION}/pdfjs-${VERSION}-dist.zip`;
const dest = join(root, 'public', 'pdfjs-dist');
const viewerHtml = join(dest, 'web', 'viewer.html');
const bridgeSrc = join(root, 'scripts', 'penguin-bridge.js');
const bridgeDest = join(dest, 'web', 'penguin-bridge.js');
const force = process.argv.includes('--force');

async function download(url, file) {
  console.log(`[download-pdfjs-viewer] ${url}`);
  const res = await fetch(url, { redirect: 'follow' });
  if (!res.ok || !res.body) throw new Error(`Download failed (${res.status}): ${url}`);
  mkdirSync(dirname(file), { recursive: true });
  await pipeline(Readable.fromWeb(res.body), createWriteStream(file));
}

function ensureBridgeInjected() {
  cpSync(bridgeSrc, bridgeDest);
  let html = readFileSync(viewerHtml, 'utf8');
  const before = html;
  if (!html.includes('penguin-bridge.js')) {
    html = html.replace('</body>', '<script src="penguin-bridge.js"></script>\n</body>');
    console.log('[download-pdfjs-viewer] injected penguin-bridge.js into viewer.html');
  }
  // Tauri serves PDFs via the asset: protocol; let the viewer fetch from it.
  if (!html.includes("connect-src 'self' asset:")) {
    html = html.replace("connect-src 'self' blob:", "connect-src 'self' asset: blob:");
  }
  if (!html.includes("img-src 'self' asset:")) {
    html = html.replace("img-src 'self' blob: data:", "img-src 'self' asset: blob: data:");
  }
  if (html !== before) writeFileSync(viewerHtml, html);
}

if (!force && existsSync(viewerHtml) && existsSync(bridgeDest)) {
  // Always refresh the bridge script itself so bridge fixes ship without a re-download.
  ensureBridgeInjected();
  console.log('[download-pdfjs-viewer] viewer already present, bridge refreshed.');
  process.exit(0);
}

// Minimal ZIP extractor (central directory + raw inflate) so unpacking
// does not depend on a platform shell (PowerShell Expand-Archive differs
// between Windows PowerShell 5.1 and PowerShell 7 on CI runners).
function extractZip(zipPath, destDir) {
  const buf = readFileSync(zipPath);
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error(`Not a ZIP file (no end-of-central-directory): ${zipPath}`);
  const count = buf.readUInt16LE(eocd + 10);
  let pos = buf.readUInt32LE(eocd + 16);
  const root = resolve(destDir);
  for (let n = 0; n < count; n++) {
    if (buf.readUInt32LE(pos) !== 0x02014b50) throw new Error('Corrupt ZIP central directory.');
    const method = buf.readUInt16LE(pos + 10);
    const compressedSize = buf.readUInt32LE(pos + 20);
    const nameLen = buf.readUInt16LE(pos + 28);
    const extraLen = buf.readUInt16LE(pos + 30);
    const commentLen = buf.readUInt16LE(pos + 32);
    const localOffset = buf.readUInt32LE(pos + 42);
    const name = buf.toString('utf8', pos + 46, pos + 46 + nameLen);
    pos += 46 + nameLen + extraLen + commentLen;
    const target = resolve(root, name);
    if (target !== root && !target.startsWith(root + '\\') && !target.startsWith(root + '/')) {
      throw new Error(`Refusing ZIP entry outside destination: ${name}`);
    }
    if (name.endsWith('/')) {
      mkdirSync(target, { recursive: true });
      continue;
    }
    if (buf.readUInt32LE(localOffset) !== 0x04034b50) throw new Error('Corrupt ZIP local header.');
    const dataStart = localOffset + 30 + buf.readUInt16LE(localOffset + 26) + buf.readUInt16LE(localOffset + 28);
    const raw = buf.subarray(dataStart, dataStart + compressedSize);
    const data = method === 8 ? inflateRawSync(raw) : method === 0 ? Buffer.from(raw) : null;
    if (!data) throw new Error(`Unsupported ZIP compression method ${method} for ${name}`);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, data);
  }
}

const work = join(tmpdir(), `pdfjs-dist-${VERSION}`);
mkdirSync(work, { recursive: true });
const zipPath = join(work, `pdfjs-${VERSION}-dist.zip`);
if (force || !existsSync(zipPath)) await download(ZIP_URL, zipPath);

const unpackDir = join(work, 'unzipped');
rmSync(unpackDir, { recursive: true, force: true });
mkdirSync(unpackDir, { recursive: true });
extractZip(zipPath, unpackDir);

rmSync(dest, { recursive: true, force: true });
mkdirSync(dest, { recursive: true });
cpSync(join(unpackDir, 'build'), join(dest, 'build'), { recursive: true });
cpSync(join(unpackDir, 'web'), join(dest, 'web'), { recursive: true });
const license = join(unpackDir, 'LICENSE');
if (existsSync(license)) cpSync(license, join(dest, 'LICENSE'));

// Drop source maps and the sample document to keep the bundle lean.
function prune(dir) {
  for (const name of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, name.name);
    if (name.isDirectory()) prune(p);
    else if (name.name.endsWith('.map') || name.name === 'compressed.tracemonkey-pldi-09.pdf') rmSync(p, { force: true });
  }
}
prune(dest);
ensureBridgeInjected();
console.log('[download-pdfjs-viewer] done — public/pdfjs-dist is ready.');
