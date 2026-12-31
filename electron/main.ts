import {
  app, BrowserWindow, dialog, ipcMain, net, protocol, session, shell,
  type DownloadItem,
} from 'electron';
import { copyFileSync, existsSync, mkdirSync, watch, type FSWatcher } from 'node:fs';
import { copyFile, mkdir, rename } from 'node:fs/promises';
import { basename, dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { PdfDatabase } from './db.js';
import { scanLibrary } from './scanner.js';
import { deleteTtsVoice, downloadTtsVoice, listTtsVoices, synthesizeSpeech, ttsCacheDir } from './tts.js';
import type { AppSettings, DownloadRecord, ExtractedMetadata, LibraryState } from '../shared/types.js';

app.setName('Penguin');

const here = dirname(fileURLToPath(import.meta.url));
const rendererRoot = resolve(here, '..', '..', 'dist');
const preloadPath = join(here, 'preload.js');

protocol.registerSchemesAsPrivileged([
  { scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } },
  { scheme: 'pdffile', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, corsEnabled: true } },
  { scheme: 'audiofile', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, corsEnabled: true } },
]);

let mainWindow: BrowserWindow | null = null;
let db: PdfDatabase;

/**
 * One-time carry-over for the rename to Penguin: if the new profile has no
 * database yet but an old-profile database exists, copy it across so the
 * user's library, progress, and collections survive the rename.
 */
function migrateProfileIfNeeded(): void {
  try {
    const userData = app.getPath('userData');
    const newDb = join(userData, 'pdf-library.sqlite');
    if (existsSync(newDb)) return;
    const appData = app.getPath('appData');
    for (const oldName of ['pdf-library', 'PDF Library']) {
      const oldDb = join(appData, oldName, 'pdf-library.sqlite');
      if (!existsSync(oldDb)) continue;
      mkdirSync(userData, { recursive: true });
      for (const suffix of ['', '-wal', '-shm']) {
        const src = `${oldDb}${suffix}`;
        if (existsSync(src)) copyFileSync(src, `${newDb}${suffix}`);
      }
      break;
    }
  } catch {
    /* best-effort migration only */
  }
}
const watchers = new Map<string, FSWatcher>();
const scanTimers = new Map<string, ReturnType<typeof setTimeout>>();

function isPathInside(child: string, parent: string): boolean {
  const c = resolve(child).toLowerCase();
  const p = resolve(parent).toLowerCase();
  return c === p || c.startsWith(p + sep);
}

function assertInsideLibrary(p: string): string {
  const abs = resolve(p);
  for (const lib of db.listLibraries()) {
    if (isPathInside(abs, lib.path)) return abs;
  }
  throw new Error('Path is outside the configured library folders.');
}

function assertString(value: unknown, field: string, max = 500): string {
  if (typeof value !== 'string') throw new Error(`Invalid ${field}.`);
  const s = value.trim();
  if (s.length > max) throw new Error(`${field} is too long.`);
  return s;
}

function docPathOrThrow(id: unknown): { id: string; path: string; format: string } {
  const docId = assertString(id, 'document id', 100);
  const row = db.getDocument(docId);
  if (!row) throw new Error('Document not found.');
  return { id: row.id, path: assertInsideLibrary(row.path), format: row.format || 'pdf' };
}

async function scanAllLibraries(): Promise<LibraryState> {
  for (const lib of db.listLibraries()) {
    try { await scanLibrary(db, lib.path); } catch { /* per-library failures are non-fatal */ }
  }
  return db.getState();
}

function broadcastState(state?: LibraryState): void {
  const payload = state ?? db.getState();
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) win.webContents.send('library:changed', payload);
  }
}

// ---- Discover downloads tracking ----
interface TrackedDownload { record: DownloadRecord; item: DownloadItem; lastSent: number }
const downloads = new Map<string, TrackedDownload>();
let downloadSeq = 0;

function listDownloads(): DownloadRecord[] {
  return [...downloads.values()]
    .map((t) => ({ ...t.record }))
    .sort((a, b) => b.startedAt - a.startedAt);
}

function broadcastDownloads(): void {
  const payload = listDownloads();
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) win.webContents.send('downloads:changed', payload);
  }
}

/** Folder Discover downloads save into: the current library folder, else the first. */
function downloadTargetDir(): string | null {
  const libs = db.listLibraries();
  if (!libs.length) return null;
  const current = db.getSettings().currentLibraryPath;
  return libs.find((l) => l.path === current)?.path ?? (libs[0]?.path as string);
}

function scheduleScan(libraryPath: string): void {
  const existing = scanTimers.get(libraryPath);
  if (existing) clearTimeout(existing);
  const timer = setTimeout(() => {
    scanTimers.delete(libraryPath);
    void scanLibrary(db, libraryPath)
      .then(() => broadcastState())
      .catch(() => { /* watcher errors are non-fatal */ });
  }, 800);
  scanTimers.set(libraryPath, timer);
}

function startWatching(libraryPath: string): void {
  if (watchers.has(libraryPath)) return;
  try {
    const w = watch(libraryPath, { recursive: true }, () => scheduleScan(libraryPath));
    w.on('error', () => { /* folder may be removed; manual rescan remains available */ });
    watchers.set(libraryPath, w);
  } catch {
    /* recursive watch unsupported here; manual rescan still works */
  }
}

function stopWatching(libraryPath: string): void {
  watchers.get(libraryPath)?.close();
  watchers.delete(libraryPath);
  const t = scanTimers.get(libraryPath);
  if (t) clearTimeout(t);
  scanTimers.delete(libraryPath);
}

async function serveLocalPdf(request: Request, abs: string): Promise<Response> {
  try {
    const headers: Record<string, string> = {};
    const range = request.headers.get('range');
    if (range) headers.range = range;
    const upstream = await net.fetch(pathToFileURL(abs).toString(), { headers });
    const respHeaders = new Headers(upstream.headers);
    respHeaders.set('Access-Control-Allow-Origin', '*');
    respHeaders.set('Access-Control-Allow-Headers', 'Range, Content-Type');
    respHeaders.set('Access-Control-Expose-Headers', 'Content-Length, Content-Range, Accept-Ranges');
    return new Response(upstream.body, { status: upstream.status, headers: respHeaders });
  } catch {
    return new Response('Not found', { status: 404 });
  }
}

function registerProtocols(): void {
  protocol.handle('app', async (request) => {
    const url = new URL(request.url);
    const rel = decodeURIComponent(url.pathname).replace(/^\/+/, '');
    // Same-origin PDF route for the embedded Mozilla viewer:
    // app://-/pdf/<percent-encoded absolute path>
    if (rel.startsWith('pdf/')) {
      try {
        return await serveLocalPdf(request, assertInsideLibrary(decodeURIComponent(rel.slice(4))));
      } catch {
        return new Response('Forbidden', { status: 403 });
      }
    }
    let target = resolve(rendererRoot, rel === '' ? 'index.html' : rel);
    if (!isPathInside(target, rendererRoot)) target = join(rendererRoot, 'index.html');
    try {
      return await net.fetch(pathToFileURL(target).toString());
    } catch {
      // Dev fallback: stream Mozilla viewer assets from the Vite server.
      const devUrl = process.env.VITE_DEV_SERVER_URL;
      if (devUrl && rel.startsWith('pdfjs-dist/')) {
        try {
          return await net.fetch(`${devUrl.replace(/\/$/, '')}/${rel}`);
        } catch { /* fall through to index */ }
      }
      return net.fetch(pathToFileURL(join(rendererRoot, 'index.html')).toString());
    }
  });

  protocol.handle('pdffile', async (request) => {
    let abs: string;
    try {
      // URL form: pdffile://doc/<percent-encoded absolute path>
      const pathname = new URL(request.url).pathname.replace(/^\//, '');
      abs = assertInsideLibrary(decodeURIComponent(pathname));
    } catch {
      return new Response('Forbidden', { status: 403 });
    }
    return serveLocalPdf(request, abs);
  });

  // Piper narration cache: audiofile://cache/<sha1>.wav (hash names only).
  protocol.handle('audiofile', async (request) => {
    try {
      const pathname = decodeURIComponent(new URL(request.url).pathname.replace(/^\//, ''));
      const fileName = pathname.split('/').pop() ?? '';
      if (!/^[a-f0-9]{40}\.wav$/.test(fileName)) return new Response('Forbidden', { status: 403 });
      const target = join(ttsCacheDir(), fileName);
      if (!isPathInside(target, ttsCacheDir())) return new Response('Forbidden', { status: 403 });
      const upstream = await net.fetch(pathToFileURL(target).toString());
      const respHeaders = new Headers(upstream.headers);
      respHeaders.set('Access-Control-Allow-Origin', '*');
      return new Response(upstream.body, { status: upstream.status, headers: respHeaders });
    } catch {
      return new Response('Not found', { status: 404 });
    }
  });
}

function registerIpc(): void {
  ipcMain.handle('library:getState', async () => db.getState());

  ipcMain.handle('tts:listVoices', async () => listTtsVoices());

  ipcMain.handle('tts:synthesize', async (_e, text: unknown, voiceId: unknown) => {
    const cleanText = assertString(text, 'text', 1500);
    const vid = assertString(voiceId, 'voice', 64);
    if (!/^[A-Za-z0-9_-]+$/.test(vid)) throw new Error('Invalid voice.');
    return synthesizeSpeech(cleanText, vid);
  });

  ipcMain.handle('tts:downloadVoice', async (event, voiceId: unknown) => {
    const vid = assertString(voiceId, 'voice', 64);
    return downloadTtsVoice(vid, (p) => {
      if (!event.sender.isDestroyed()) event.sender.send('tts:download-progress', p);
    });
  });

  ipcMain.handle('tts:deleteVoice', async (_e, voiceId: unknown) => {
    const vid = assertString(voiceId, 'voice', 64);
    return deleteTtsVoice(vid);
  });

  ipcMain.handle('library:selectFolder', async () => {
    const result = await dialog.showOpenDialog({
      title: 'Select a folder containing PDF documents',
      properties: ['openDirectory', 'createDirectory'],
    });
    if (result.canceled || result.filePaths.length === 0) return null;
    const folder = result.filePaths[0];
    db.addLibrary(folder);
    await scanLibrary(db, folder);
    startWatching(folder);
    const state = db.getState();
    broadcastState(state);
    return state;
  });

  ipcMain.handle('library:rescan', async () => {
    const state = await scanAllLibraries();
    broadcastState(state);
    return state;
  });

  ipcMain.handle('library:remove', async (_e, p: unknown) => {
    const folder = assertString(p, 'folder', 1000);
    stopWatching(folder);
    db.removeLibrary(folder);
    const state = db.getState();
    broadcastState(state);
    return state;
  });

  ipcMain.handle('shell:openExternal', async (_e, u: unknown) => {
    const url = assertString(u, 'url', 2000);
    const parsed = new URL(url);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      throw new Error('Only http(s) links can be opened externally.');
    }
    await shell.openExternal(url);
  });

  ipcMain.handle('library:revealFolder', async (_e, p: unknown) => {
    const folder = assertInsideLibrary(assertString(p, 'folder', 1000));
    await shell.openPath(folder);
  });

  ipcMain.handle('library:restoreExcluded', async () => {
    db.restoreExcluded();
    const state = await scanAllLibraries();
    broadcastState(state);
    return state;
  });

  ipcMain.handle('docs:updateMetadata', async (_e, id: unknown, meta: unknown, thumbnail: unknown, error: unknown) => {
    const docId = assertString(id, 'document id', 100);
    const m = (meta ?? {}) as Partial<ExtractedMetadata>;
    const clean = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim().slice(0, 500) : null);
    const pages = typeof m.pages === 'number' && Number.isFinite(m.pages) && m.pages > 0 ? Math.round(m.pages) : null;
    const thumb = typeof thumbnail === 'string' && thumbnail.startsWith('data:image/jpeg')
      && thumbnail.length < 600_000 ? thumbnail : null;
    const err = typeof error === 'string' && error ? error.slice(0, 300) : null;
    db.updateMetadata(docId, {
      title: clean(m.title), author: clean(m.author), subject: clean(m.subject),
      pages, creationDate: clean(m.creationDate) && !Number.isNaN(Date.parse(clean(m.creationDate) as string)) ? clean(m.creationDate) : null,
    }, thumb, err);
  });

  ipcMain.handle('docs:setProgress', async (_e, id: unknown, page: unknown, progress: unknown) => {
    const docId = assertString(id, 'document id', 100);
    const pg = typeof page === 'number' && Number.isFinite(page) ? page : 1;
    const pr = typeof progress === 'number' && Number.isFinite(progress) ? progress : 0;
    db.setProgress(docId, pg, pr);
  });

  ipcMain.handle('docs:touchOpened', async (_e, id: unknown) => {
    const docId = assertString(id, 'document id', 100);
    db.touchOpened(docId);
    return db.getState().documents.find((d) => d.id === docId) ?? null;
  });

  ipcMain.handle('docs:setFavorite', async (_e, id: unknown, fav: unknown) => {
    db.setFavorite(assertString(id, 'document id', 100), fav === true);
  });

  ipcMain.handle('docs:renameFile', async (_e, id: unknown, newFilenameRaw: unknown) => {
    const { id: docId, path: oldPath, format } = docPathOrThrow(id);
    const newFilename = assertString(newFilenameRaw, 'filename', 255)
      .replace(/[<>:"/\\|?*]/g, '')
      .trim();
    if (!newFilename) throw new Error('Filename cannot be empty.');
    const hasKnownExt = /\.(pdf|epub|docx|doc|pptx|mobi|azw3|txt|html?|fb2)$/i.test(newFilename);
    const withExt = hasKnownExt ? newFilename : `${newFilename}.${format}`;
    const dest = join(dirname(oldPath), withExt);
    if (resolve(dest).toLowerCase() !== resolve(oldPath).toLowerCase()) {
      await rename(oldPath, dest);
    }
    db.updatePath(docId, dest);
    scheduleScan(dirname(dest));
    const state = db.getState();
    broadcastState(state);
    return state;
  });

  ipcMain.handle('docs:removeFromLibrary', async (_e, id: unknown) => {
    const { id: docId } = docPathOrThrow(id);
    db.removeFromLibrary(docId);
    const state = db.getState();
    broadcastState(state);
    return state;
  });

  ipcMain.handle('docs:deleteFile', async (_e, id: unknown) => {
    const { id: docId, path: filePath } = docPathOrThrow(id);
    await shell.trashItem(filePath);
    db.markMissing(docId);
    scheduleScan(dirname(filePath));
    const state = db.getState();
    broadcastState(state);
    return state;
  });

  ipcMain.handle('docs:reveal', async (_e, id: unknown) => {
    const { path: filePath } = docPathOrThrow(id);
    shell.showItemInFolder(filePath);
  });

  ipcMain.handle('docs:exportCopy', async (_e, id: unknown) => {
    const { path: filePath } = docPathOrThrow(id);
    const result = await dialog.showSaveDialog({
      title: 'Export a copy',
      defaultPath: basename(filePath),
      filters: [{ name: 'PDF', extensions: ['pdf'] }],
    });
    if (result.canceled || !result.filePath) return false;
    await copyFile(filePath, result.filePath);
    return true;
  });

  const cleanIconKey = (v: unknown): string =>
    typeof v === 'string' && /^[A-Za-z0-9-]+$/.test(v) && v.length <= 48 ? v : 'folder';

  ipcMain.handle('collections:create', async (_e, name: unknown, color: unknown, icon: unknown) => {
    const n = assertString(name, 'name', 80);
    if (!n) throw new Error('Collection name cannot be empty.');
    const c = typeof color === 'string' && /^#[0-9a-fA-F]{6}$/.test(color) ? color : '#b42318';
    const created = db.createCollection(n, c, cleanIconKey(icon));
    broadcastState();
    return created;
  });

  ipcMain.handle('collections:rename', async (_e, id: unknown, name: unknown, color: unknown, icon: unknown) => {
    const cid = typeof id === 'number' ? id : NaN;
    if (!Number.isInteger(cid)) throw new Error('Invalid collection.');
    const c = typeof color === 'string' && /^#[0-9a-fA-F]{6}$/.test(color) ? color : '#b42318';
    db.renameCollection(cid, assertString(name, 'name', 80), c, typeof icon === 'string' ? cleanIconKey(icon) : undefined);
    broadcastState();
  });

  ipcMain.handle('collections:delete', async (_e, id: unknown) => {
    const cid = typeof id === 'number' ? id : NaN;
    if (!Number.isInteger(cid)) throw new Error('Invalid collection.');
    db.deleteCollection(cid);
    const state = db.getState();
    broadcastState(state);
    return state;
  });

  ipcMain.handle('collections:setMembership', async (_e, documentId: unknown, collectionId: unknown, assigned: unknown) => {
    const docId = assertString(documentId, 'document id', 100);
    const cid = typeof collectionId === 'number' ? collectionId : NaN;
    if (!Number.isInteger(cid)) throw new Error('Invalid collection.');
    db.setMembership(docId, cid, assigned === true);
    broadcastState();
  });

  ipcMain.handle('bookmarks:list', async (_e, documentId: unknown) => db.listBookmarks(assertString(documentId, 'document id', 100)));
  ipcMain.handle('bookmarks:add', async (_e, documentId: unknown, page: unknown, label: unknown, cfi?: unknown) => {
    const docId = assertString(documentId, 'document id', 100);
    const pg = typeof page === 'number' && page > 0 ? Math.round(page) : 1;
    const lbl = assertString(label, 'label', 200) || `Page ${pg}`;
    const cfiVal = typeof cfi === 'string' && cfi.length <= 5000 ? cfi : null;
    return db.addBookmark(docId, pg, lbl, cfiVal);
  });
  ipcMain.handle('bookmarks:delete', async (_e, id: unknown) => {
    if (typeof id === 'number') db.deleteBookmark(id);
  });

  ipcMain.handle('annotations:list', async (_e, documentId: unknown) => db.listAnnotations(assertString(documentId, 'document id', 100)));
  ipcMain.handle('annotations:add', async (_e, input: unknown) => {
    const a = (input ?? {}) as { documentId?: unknown; page?: unknown; type?: unknown; text?: unknown; color?: unknown; rects?: unknown; cfi?: unknown; note?: unknown };
    const docId = assertString(a.documentId, 'document id', 100);
    const page = typeof a.page === 'number' && a.page > 0 ? Math.round(a.page) : 1;
    const type = a.type === 'underline' || a.type === 'note' ? a.type : 'highlight';
    const text = assertString(a.text ?? '', 'text', 5000);
    const color = typeof a.color === 'string' && /^#[0-9a-fA-F]{6}$/.test(a.color) ? a.color : '#facc15';
    const rects = Array.isArray(a.rects)
      ? a.rects.slice(0, 200).map((r) => {
          const rr = r as { x?: unknown; y?: unknown; w?: unknown; h?: unknown };
          const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? Math.max(0, Math.min(2, v)) : 0);
          return { x: num(rr.x), y: num(rr.y), w: num(rr.w), h: num(rr.h) };
        })
      : [];
    const note = assertString(a.note ?? '', 'note', 5000);
    const cfi = typeof a.cfi === 'string' && a.cfi.length <= 5000 ? a.cfi : null;
    return db.addAnnotation({ documentId: docId, page, type, text, color, rects, cfi, note });
  });
  ipcMain.handle('annotations:updateNote', async (_e, id: unknown, note: unknown) => {
    if (typeof id === 'number') db.updateAnnotationNote(id, assertString(note ?? '', 'note', 5000));
  });
  ipcMain.handle('annotations:delete', async (_e, id: unknown) => {
    if (typeof id === 'number') db.deleteAnnotation(id);
  });
  ipcMain.handle('annotations:getNative', async (_e, documentId: unknown) =>
    db.getNativeAnnotations(assertString(documentId, 'document id', 100)));
  ipcMain.handle('annotations:saveNative', async (_e, documentId: unknown, editors: unknown) => {
    const docId = assertString(documentId, 'document id', 100);
    if (!Array.isArray(editors)) throw new Error('Invalid editor data.');
    const clean = editors
      .slice(0, 5000)
      .filter((e): e is string => typeof e === 'string' && e.length <= 200_000)
      .map((e) => { JSON.parse(e); return e; });
    db.saveNativeAnnotations(docId, clean);
  });

  ipcMain.handle('settings:update', async (_e, patch: unknown) => {
    const p = (patch ?? {}) as Partial<AppSettings>;
    const allowed: Partial<AppSettings> = {};
    if (p.theme === 'light' || p.theme === 'dark' || p.theme === 'system') allowed.theme = p.theme;
    if (p.accent === 'red' || p.accent === 'blue' || p.accent === 'green' || p.accent === 'violet') allowed.accent = p.accent;
    if (p.ttsEngine === 'piper' || p.ttsEngine === 'system') allowed.ttsEngine = p.ttsEngine;
    if (typeof p.ttsPiperVoice === 'string' && /^[A-Za-z0-9_-]+$/.test(p.ttsPiperVoice) && p.ttsPiperVoice.length <= 64) {
      allowed.ttsPiperVoice = p.ttsPiperVoice;
    }
    if (p.defaultLayout === 'single' || p.defaultLayout === 'continuous' || p.defaultLayout === 'two-page') allowed.defaultLayout = p.defaultLayout;
    if (p.defaultZoomMode === 'fit-width' || p.defaultZoomMode === 'fit-page' || p.defaultZoomMode === 'custom') allowed.defaultZoomMode = p.defaultZoomMode;
    if (typeof p.defaultZoomScale === 'number' && Number.isFinite(p.defaultZoomScale)) {
      allowed.defaultZoomScale = Math.max(0.25, Math.min(4, p.defaultZoomScale));
    }
    if (typeof p.showThumbnails === 'boolean') allowed.showThumbnails = p.showThumbnails;
    if (typeof p.currentLibraryPath === 'string' && p.currentLibraryPath.length <= 1000) {
      const libs = db.listLibraries().map((l) => l.path);
      if (p.currentLibraryPath === '' || libs.includes(p.currentLibraryPath)) {
        allowed.currentLibraryPath = p.currentLibraryPath;
      }
    }
    if (p.searchEngine === 'google' || p.searchEngine === 'duckduckgo' || p.searchEngine === 'bing' || p.searchEngine === 'brave') {
      allowed.searchEngine = p.searchEngine;
    }
    if (p.searchOpenTarget === 'internal' || p.searchOpenTarget === 'external') {
      allowed.searchOpenTarget = p.searchOpenTarget;
    }
    const settings = db.updateSettings(allowed);
    broadcastState();
    return settings;
  });

  ipcMain.handle('downloads:list', async () => listDownloads());
  ipcMain.handle('downloads:cancel', async (_e, id: unknown) => {
    const tracked = downloads.get(assertString(id, 'download id', 100));
    try { tracked?.item.cancel(); } catch { /* already finished */ }
  });
  ipcMain.handle('downloads:reveal', async (_e, id: unknown) => {
    const tracked = downloads.get(assertString(id, 'download id', 100));
    if (tracked) shell.showItemInFolder(tracked.record.path);
  });
  ipcMain.handle('downloads:open', async (_e, id: unknown) => {
    const tracked = downloads.get(assertString(id, 'download id', 100));
    if (tracked) await shell.openPath(tracked.record.path);
  });
  ipcMain.handle('downloads:clearFinished', async () => {
    for (const [id, tracked] of downloads) {
      if (tracked.record.state !== 'progressing') downloads.delete(id);
    }
    broadcastDownloads();
    return listDownloads();
  });
}

async function runSmokeTest(): Promise<boolean> {
  const folder = process.env.PDFLIB_SMOKE_FOLDER;
  const out = process.env.PDFLIB_SMOKE_OUT;
  if (!folder || !out) return false;
  db.addLibrary(folder);
  await scanLibrary(db, folder);
  await mkdir(dirname(out), { recursive: true });
  const { writeFile } = await import('node:fs/promises');
  await writeFile(out, JSON.stringify(db.getState().documents.map((d) => ({
    path: d.path, filename: d.filename, pages: d.pages, title: d.title,
  })), null, 2));
  return true;
}

async function createWindow(): Promise<void> {
  mainWindow = new BrowserWindow({
    width: 1480,
    height: 920,
    minWidth: 980,
    minHeight: 640,
    show: false,
    autoHideMenuBar: true,
    backgroundColor: '#f4f2ec',
    title: 'Penguin',
    webPreferences: {
      preload: preloadPath,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
      webviewTag: true,
    },
  });

  // Harden Discover webview guests: never inherit the app preload/privileges.
  mainWindow.webContents.on('will-attach-webview', (_event, webPreferences) => {
    delete webPreferences.preload;
    webPreferences.nodeIntegration = false;
    webPreferences.contextIsolation = true;
    webPreferences.sandbox = true;
  });

  mainWindow.once('ready-to-show', () => mainWindow?.show());

  const devUrl = process.env.VITE_DEV_SERVER_URL;
  if (devUrl) {
    await mainWindow.loadURL(devUrl);
  } else {
    await mainWindow.loadURL('app://-/index.html');
  }
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  void app.whenReady().then(async () => {
    migrateProfileIfNeeded();
    db = new PdfDatabase(join(app.getPath('userData'), 'pdf-library.sqlite'));
    registerProtocols();
    registerIpc();

    // Discover webview: downloads go to the current library folder, tracked for the Downloads view, then rescan.
    session.fromPartition('persist:discover').on('will-download', (_event, item) => {
      const dir = downloadTargetDir();
      const safe = item.getFilename().replace(/[<>:"/\\|?*]/g, '_').trim() || 'book.pdf';
      if (dir) item.setSavePath(join(dir, safe));
      const record: DownloadRecord = {
        id: `${Date.now()}-${++downloadSeq}`,
        filename: safe,
        path: item.getSavePath(),
        url: item.getURL(),
        state: 'progressing',
        receivedBytes: 0,
        totalBytes: item.getTotalBytes(),
        startedAt: Date.now(),
      };
      const tracked: TrackedDownload = { record, item, lastSent: 0 };
      downloads.set(record.id, tracked);
      broadcastDownloads();
      item.on('updated', (_e, state) => {
        record.receivedBytes = item.getReceivedBytes();
        record.totalBytes = item.getTotalBytes();
        if (state === 'progressing') {
          const now = Date.now();
          if (now - tracked.lastSent > 200) {
            tracked.lastSent = now;
            broadcastDownloads();
          }
        }
      });
      item.on('done', (_e, state) => {
        record.state = state === 'completed' ? 'completed' : state === 'cancelled' ? 'cancelled' : 'interrupted';
        record.receivedBytes = item.getReceivedBytes();
        record.totalBytes = item.getTotalBytes();
        record.path = item.getSavePath();
        broadcastDownloads();
        if (state === 'completed' && dir) {
          void scanLibrary(db, dir).then(() => broadcastState()).catch(() => undefined);
        }
      });
    });
    app.on('web-contents-created', (_e, contents) => {
      if (contents.getType() === 'webview') {
        contents.setWindowOpenHandler(({ url }) => {
          // Popups stay inside the guest tab (http/https); OS protocols go to
          // the system handler; everything else (javascript:, data:, file:)
          // is denied outright.
          if (/^https?:\/\//i.test(url)) {
            void contents.loadURL(url).catch(() => undefined);
          } else if (/^(mailto|tel):/i.test(url)) {
            void shell.openExternal(url).catch(() => undefined);
          }
          return { action: 'deny' };
        });
      }
    });

    if (await runSmokeTest()) {
      app.quit();
      return;
    }

    for (const lib of db.listLibraries()) startWatching(lib.path);
    // Refresh the index in the background on every launch (incremental).
    void scanAllLibraries().then((s) => broadcastState(s)).catch(() => undefined);
    await createWindow();
  }).catch((err) => {
    console.error('Failed to start Penguin:', err);
    app.quit();
  });

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) void createWindow();
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });

  app.on('quit', () => {
    for (const w of watchers.values()) w.close();
    for (const t of scanTimers.values()) clearTimeout(t);
    db?.close();
  });
}
