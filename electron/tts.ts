import { app } from 'electron';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { existsSync, mkdirSync } from 'node:fs';
import { pipeline } from 'node:stream/promises';
import { Readable } from 'node:stream';
import { dirname, join } from 'node:path';
import type { TtsVoiceInfo } from '../shared/types.js';

interface VoiceCatalogEntry {
  id: string;
  name: string;
  language: string;
  quality: string;
  sizeLabel: string;
  urlBase: string;
}

const VOICE_BASE = 'https://huggingface.co/rhasspy/piper-voices/resolve/main';
export const VOICE_CATALOG: VoiceCatalogEntry[] = [
  { id: 'en_US-lessac-medium', name: 'Lessac — US English', language: 'English (US)', quality: 'Balanced', sizeLabel: '≈63 MB', urlBase: 'en/en_US/lessac/medium' },
  { id: 'en_US-lessac-high', name: 'Lessac — US English (high detail)', language: 'English (US)', quality: 'High detail', sizeLabel: '≈110 MB', urlBase: 'en/en_US/lessac/high' },
  { id: 'en_US-amy-medium', name: 'Amy — US English', language: 'English (US)', quality: 'Balanced', sizeLabel: '≈63 MB', urlBase: 'en/en_US/amy/medium' },
  { id: 'en_GB-alan-medium', name: 'Alan — British English', language: 'English (GB)', quality: 'Balanced', sizeLabel: '≈63 MB', urlBase: 'en/en_GB/alan/medium' },
  { id: 'en_GB-southern_english_female-medium', name: 'Southern English — Female', language: 'English (GB)', quality: 'Balanced', sizeLabel: '≈63 MB', urlBase: 'en/en_GB/southern_english_female/medium' },
];

export function bundledPiperDir(): string {
  return app.isPackaged
    ? join(process.resourcesPath, 'piper')
    : join(app.getAppPath(), 'resources', 'piper');
}

function piperExePath(): string {
  return join(bundledPiperDir(), process.platform === 'win32' ? 'piper.exe' : 'piper');
}

export function ttsCacheDir(): string {
  return join(app.getPath('userData'), 'tts-cache');
}

function userVoicesDir(): string {
  return join(app.getPath('userData'), 'voices');
}

interface VoiceFiles { onnx: string; config: string; bundled: boolean; downloaded: boolean }

function voiceFiles(id: string): VoiceFiles | null {
  const userOnnx = join(userVoicesDir(), id, `${id}.onnx`);
  if (existsSync(userOnnx) && existsSync(`${userOnnx}.json`)) {
    return { onnx: userOnnx, config: `${userOnnx}.json`, bundled: false, downloaded: true };
  }
  const bundledCandidates = [
    join(bundledPiperDir(), 'voices', `${id}.onnx`),
    join(bundledPiperDir(), `${id}.onnx`),
  ];
  for (const onnx of bundledCandidates) {
    if (existsSync(onnx) && existsSync(`${onnx}.json`)) {
      return { onnx, config: `${onnx}.json`, bundled: true, downloaded: false };
    }
  }
  return null;
}

export function listTtsVoices(): TtsVoiceInfo[] {
  return VOICE_CATALOG.map((v) => {
    const files = voiceFiles(v.id);
    return {
      id: v.id, name: v.name, language: v.language, quality: v.quality,
      sizeLabel: v.sizeLabel, installed: files !== null, bundled: files?.bundled ?? false,
    };
  });
}

let synthChain: Promise<unknown> = Promise.resolve();

/**
 * Synthesize one sentence with Piper and return the cached WAV file name.
 * Requests run through a single queue (Piper is CPU-bound); results are
 * cached by voice+text hash under userData/tts-cache.
 */
export function synthesizeSpeech(textRaw: string, voiceId: string): Promise<string> {
  const run = async (): Promise<string> => {
    const text = textRaw.replace(/\s+/g, ' ').trim().slice(0, 1200);
    if (text.length < 2) throw new Error('Nothing to narrate.');
    const exe = piperExePath();
    if (!existsSync(exe)) {
      throw new Error('The Piper narration engine is not installed with this build. Use the system voice instead.');
    }
    const files = voiceFiles(voiceId);
    if (!files) {
      throw new Error(`Voice “${voiceId}” is not downloaded. Open Settings → Narration voice to download it.`);
    }
    mkdirSync(ttsCacheDir(), { recursive: true });
    const key = createHash('sha1').update(`${voiceId}\n${text}`).digest('hex');
    const fileName = `${key}.wav`;
    const finalPath = join(ttsCacheDir(), fileName);
    if (existsSync(finalPath)) return fileName;

    const tmpPath = join(ttsCacheDir(), `${key}.${process.pid}.tmp.wav`);
    await new Promise<void>((resolve, reject) => {
      const child = spawn(exe, [
        '--model', files.onnx,
        '--config', files.config,
        '--output_file', tmpPath,
      ], { cwd: dirname(exe), windowsHide: true });
      let stderr = '';
      const timer = setTimeout(() => {
        child.kill();
        reject(new Error('Narration timed out generating a sentence.'));
      }, 60_000);
      child.stderr.on('data', (d: Buffer) => { stderr = `${stderr}${d.toString()}`.slice(-2000); });
      child.on('error', (err) => { clearTimeout(timer); reject(err); });
      child.on('close', (code) => {
        clearTimeout(timer);
        if (code === 0) resolve();
        else reject(new Error(`Piper failed (${code}). ${stderr.trim().split('\n').pop() ?? ''}`.trim()));
      });
      child.stdin.on('error', () => undefined);
      child.stdin.end(text);
    });
    const { rename, stat } = await import('node:fs/promises');
    const st = await stat(tmpPath).catch(() => null);
    if (!st || st.size <= 44) throw new Error('Piper produced no audio for that sentence.');
    await rename(tmpPath, finalPath);
    return fileName;
  };
  const result = synthChain.then(run, run);
  synthChain = result.catch(() => undefined);
  return result;
}

export type DownloadProgress = { voiceId: string; received: number; total: number };

async function downloadFile(url: string, dest: string, onProgress?: (received: number, total: number) => void): Promise<void> {
  const response = await fetch(url, { redirect: 'follow' });
  if (!response.ok || !response.body) throw new Error(`Download failed (HTTP ${response.status}).`);
  const total = Number(response.headers.get('content-length') ?? 0);
  mkdirSync(dirname(dest), { recursive: true });
  const tmp = `${dest}.part`;
  const reader = response.body.getReader();
  const ws = createWriteStream(tmp);
  let received = 0;
  const pump = Readable.from((async function* () {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        received += value.length;
        onProgress?.(received, total);
        yield Buffer.from(value);
      }
    }
  })());
  await pipeline(pump, ws);
  const { rename } = await import('node:fs/promises');
  await rename(tmp, dest);
}

export async function downloadTtsVoice(
  voiceId: string,
  onProgress?: (p: DownloadProgress) => void,
): Promise<TtsVoiceInfo[]> {
  const entry = VOICE_CATALOG.find((v) => v.id === voiceId);
  if (!entry) throw new Error('Unknown voice.');
  const dir = join(userVoicesDir(), voiceId);
  mkdirSync(dir, { recursive: true });
  await downloadFile(`${VOICE_BASE}/${entry.urlBase}/${voiceId}.onnx`, join(dir, `${voiceId}.onnx`), (received, total) => {
    onProgress?.({ voiceId, received, total });
  });
  await downloadFile(`${VOICE_BASE}/${entry.urlBase}/${voiceId}.onnx.json`, join(dir, `${voiceId}.onnx.json`));
  return listTtsVoices();
}

export async function deleteTtsVoice(voiceId: string): Promise<TtsVoiceInfo[]> {
  const { rm } = await import('node:fs/promises');
  await rm(join(userVoicesDir(), voiceId), { recursive: true, force: true });
  return listTtsVoices();
}
