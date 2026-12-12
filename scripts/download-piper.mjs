// Download the Piper TTS engine (Windows) + the bundled default voice into
// resources/piper/ so electron-builder can ship them via extraResources.
// Idempotent: skips when piper.exe and the voice are already present.
// Fresh clones get this automatically via the prebuild:win / prepack:dir hooks.
import { spawnSync } from 'node:child_process';
import { createWriteStream, existsSync, mkdirSync, cpSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { pipeline } from 'node:stream/promises';
import { Readable } from 'node:stream';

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

const work = join(tmpdir(), 'pdf-library-piper');
mkdirSync(work, { recursive: true });
const zipPath = join(work, 'piper.zip');
if (force || !existsSync(zipPath)) await download(PIPER_ZIP_URL, zipPath);

const unpackDir = join(work, 'unzipped');
rmSync(unpackDir, { recursive: true, force: true });
// Windows-only helper (the packaged app targets Windows).
const ps = spawnSync('powershell', [
  '-NoProfile', '-NonInteractive', '-Command',
  `Expand-Archive -LiteralPath '${zipPath.replace(/'/g, "''")}' -DestinationPath '${unpackDir.replace(/'/g, "''")}' -Force`,
], { stdio: 'inherit' });
if (ps.status !== 0) throw new Error('Failed to expand piper.zip.');

mkdirSync(dest, { recursive: true });
cpSync(join(unpackDir, 'piper'), dest, { recursive: true });
mkdirSync(join(dest, 'voices'), { recursive: true });
await download(`${VOICE_BASE}.onnx`, voiceOnnx);
await download(`${VOICE_BASE}.onnx.json`, `${voiceOnnx}.json`);
console.log('[download-piper] done — resources/piper is ready for packaging.');
