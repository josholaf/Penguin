import * as pdfjsLib from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import type { ExtractedMetadata } from '@shared/types';

let workerConfigured = false;
export function configurePdfWorker(): void {
  if (workerConfigured) return;
  workerConfigured = true;
  pdfjsLib.GlobalWorkerOptions.workerSrc = workerUrl;
}

/**
 * Build the privileged-protocol URL the main process uses to stream a local PDF.
 * The whole absolute path is percent-encoded into a single path segment:
 * a `pdffile:///C:/...` form gets its drive letter swallowed as the URL host
 * by Chromium's URL parser, which breaks Windows paths.
 */
export function isTauriRuntime(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

export function pdfUrlForPath(filePath: string): string {
  if (isTauriRuntime()) return `http://app.localhost/pdf/${encodeURIComponent(filePath)}`;
  return `pdffile://doc/${encodeURIComponent(filePath)}`;
}

/** Same-origin URL for the embedded Mozilla viewer to load (Electron: app:// route; Tauri: http://app.localhost custom protocol). */
export function viewerPdfUrl(filePath: string): string {
  if (isTauriRuntime()) return `http://app.localhost/pdf/${encodeURIComponent(filePath)}`;
  return `app://-/pdf/${encodeURIComponent(filePath)}`;
}

export function viewerBaseUrl(): string {
  return isTauriRuntime() ? 'http://app.localhost/pdfjs-dist/web/viewer.html' : 'app://-/pdfjs-dist/web/viewer.html';
}

/** Audio element URL for a synthesized sentence (bare cache file name -> runtime scheme). */
export function audioCacheUrl(fileNameOrUrl: string): string {
  if (fileNameOrUrl.includes('://')) return fileNameOrUrl;
  return isTauriRuntime()
    ? `http://app.localhost/audio/${fileNameOrUrl}`
    : `audiofile://cache/${fileNameOrUrl}`;
}

export function loadPdf(url: string): Promise<PDFDocumentProxy> {
  configurePdfWorker();
  const base = import.meta.env.BASE_URL || './';
  return pdfjsLib.getDocument({
    url,
    disableStream: false,
    disableRange: false,
    rangeChunkSize: 1 << 20,
    standardFontDataUrl: `${base}standard_fonts/`,
    cMapUrl: `${base}cmaps/`,
    cMapPacked: true,
  }).promise;
}

function parsePdfDate(raw: unknown): string | null {
  if (typeof raw !== 'string' || !raw) return null;
  const m = raw.match(/^D:(\d{4})(\d{2})?(\d{2})?(\d{2})?(\d{2})?(\d{2})?/);
  if (!m) {
    const t = Date.parse(raw);
    return Number.isNaN(t) ? null : new Date(t).toISOString();
  }
  const [, y, mo = '01', d = '01', h = '00', mi = '00', s = '00'] = m;
  const date = new Date(Date.UTC(+y, +mo - 1, +d, +h, +mi, +s));
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function cleanString(v: unknown): string | null {
  if (typeof v === 'string') {
    const t = v.replace(/\u0000/g, '').trim();
    return t ? t.slice(0, 500) : null;
  }
  if (Array.isArray(v)) {
    const joined = v.filter((x) => typeof x === 'string').join(', ').trim();
    return joined ? joined.slice(0, 500) : null;
  }
  return null;
}

export interface ExtractionResult {
  meta: ExtractedMetadata;
  thumbnail: string | null;
}

/**
 * Open a PDF just long enough to read its metadata and render page 1 as a
 * small JPEG cover. The document is destroyed immediately afterwards, so
 * library indexing never holds whole books in memory.
 */
export async function extractMetadataAndThumbnail(url: string, wantThumbnail: boolean): Promise<ExtractionResult> {
  const pdf = await loadPdf(url);
  try {
    let meta: ExtractedMetadata = {
      title: null, author: null, subject: null, pages: pdf.numPages, creationDate: null,
    };
    try {
      const metadata = await pdf.getMetadata();
      const info = (metadata?.info ?? {}) as Record<string, unknown>;
      meta = {
        title: cleanString(info.Title),
        author: cleanString(info.Author),
        subject: cleanString(info.Subject) ?? cleanString(info.Keywords),
        pages: pdf.numPages,
        creationDate: parsePdfDate(info.CreationDate),
      };
    } catch {
      /* metadata is optional; filename/title fallbacks are applied in the UI */
    }

    let thumbnail: string | null = null;
    if (wantThumbnail) {
      try {
        thumbnail = await renderThumbnail(pdf, 420);
      } catch {
        thumbnail = null;
      }
    }
    return { meta, thumbnail };
  } finally {
    void pdf.destroy();
  }
}

async function renderThumbnail(pdf: PDFDocumentProxy, width: number): Promise<string> {
  const page = await pdf.getPage(1);
  const base = page.getViewport({ scale: 1 });
  const scale = width / base.width;
  const viewport = page.getViewport({ scale });
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(viewport.width));
  canvas.height = Math.max(1, Math.round(viewport.height));
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  await page.render({ canvasContext: ctx, viewport }).promise;
  page.cleanup();
  return canvas.toDataURL('image/jpeg', 0.72);
}

export interface SearchHit {
  page: number;
  snippet: string;
}

export async function searchInPdf(
  pdf: PDFDocumentProxy,
  queryRaw: string,
  pageTexts: Map<number, string>,
  onProgress?: (done: number, total: number) => void,
): Promise<SearchHit[]> {
  const query = queryRaw.trim().toLowerCase();
  if (!query) return [];
  const hits: SearchHit[] = [];
  for (let p = 1; p <= pdf.numPages; p++) {
    let text = pageTexts.get(p);
    if (text === undefined) {
      const page = await pdf.getPage(p);
      const tc = await page.getTextContent();
      text = tc.items.map((it) => ('str' in it ? it.str : '')).join(' ');
      pageTexts.set(p, text);
      page.cleanup();
    }
    const lower = text.toLowerCase();
    let idx = lower.indexOf(query);
    let count = 0;
    while (idx >= 0 && hits.length < 300 && count < 5) {
      const start = Math.max(0, idx - 60);
      const end = Math.min(text.length, idx + query.length + 60);
      const snippet = `${start > 0 ? '…' : ''}${text.slice(start, end).trim()}${end < text.length ? '…' : ''}`;
      hits.push({ page: p, snippet });
      count++;
      idx = lower.indexOf(query, idx + query.length);
    }
    if (p % 10 === 0) onProgress?.(p, pdf.numPages);
    // Yield to keep the UI responsive on large documents.
    if (p % 25 === 0) await new Promise((r) => setTimeout(r, 0));
  }
  onProgress?.(pdf.numPages, pdf.numPages);
  return hits;
}

export function formatFileSize(bytes: number): string {
  if (!bytes) return '—';
  const units = ['B', 'KB', 'MB', 'GB'];
  let v = bytes;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) { v /= 1024; i++; }
  return `${v >= 100 ? Math.round(v) : v.toFixed(1)} ${units[i]}`;
}

export function formatRelativeTime(ts: number | null): string {
  if (!ts) return '';
  const diff = Date.now() - ts;
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `${days}d ago`;
  return new Date(ts).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

export function displayTitle(doc: { title: string | null; filename: string }): string {
  if (doc.title && doc.title.trim()) return doc.title.trim();
  return doc.filename.replace(/\.pdf$/i, '');
}
