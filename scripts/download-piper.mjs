// Download the Piper TTS engine (Windows) + the bundled default voice into
// resources/piper/ so electron-builder can ship them via extraResources.
// Idempotent: skips when piper.exe and the voice are already present.
// Fresh clones get this automatically via the prebuild:win / prepack:dir hooks.
import { createWriteStream, existsSync, mkdirSync, cpSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { pipeline } from 'node:stream/promises';
import { Readable } from 'node:stream';
import { inflateRawSync } from 'node:zlib';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dest = join(root, 'resources', 'piper');
const exeName = process.platform === 'win32' ? 'piper.exe' : 'piper';
const voiceId = 'en_US-lessac-medium';
const voiceOnnx = join(dest, 'voices', `${voiceId}.onnx`);
const PIPER_ZIP_URL = 'https://github.com/rhasspy/piper/releases/download/2023.11.14-2/piper_windows_amd64.zip';
const VOICE_BASE = `https://huggingface.co/rhasspy/piper-voices/resolve/main/en/en_US/lessac/medium/${voiceId}`;

const force = process.argv.includes('--force');
if (!force && existsSync(join(dest, exeName)) && existsSync(voiceOnnx) && existsSync(`${voiceOnnx}.json`)) {
  console.log('[download-piper] Piper engine + bundled voice already present, skipping.');
  process.exit(0);
}

async function download(url, file) {
  console.log(`[download-piper] ${url}`);
  const res = await fetch(url, { redirect: 'follow' });
  if (!res.ok || !res.body) throw new Error(`Download failed (${res.status}): ${url}`);
  mkdirSync(dirname(file), { recursive: true });
  await pipeline(Readable.fromWeb(res.body), createWriteStream(file));
  console.log(`[download-piper] saved ${file}`);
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

const work = join(tmpdir(), 'pdf-library-piper');
mkdirSync(work, { recursive: true });
const zipPath = join(work, 'piper.zip');
if (force || !existsSync(zipPath)) await download(PIPER_ZIP_URL, zipPath);

const unpackDir = join(work, 'unzipped');
rmSync(unpackDir, { recursive: true, force: true });
mkdirSync(unpackDir, { recursive: true });
extractZip(zipPath, unpackDir);

mkdirSync(dest, { recursive: true });
cpSync(join(unpackDir, 'piper'), dest, { recursive: true });
mkdirSync(join(dest, 'voices'), { recursive: true });
await download(`${VOICE_BASE}.onnx`, voiceOnnx);
await download(`${VOICE_BASE}.onnx.json`, `${voiceOnnx}.json`);
console.log('[download-piper] done — resources/piper is ready for packaging.');
