import { readdir, stat } from 'node:fs/promises';
import { extname, join } from 'node:path';
import type { PdfDatabase } from './db.js';

export interface DiscoveredPdf {
  path: string;
  fileSize: number;
  mtimeMs: number;
  format: string;
}

/** Book/document formats the library indexes (extension without the dot). */
export const SUPPORTED_FORMATS = new Set([
  'pdf', 'epub', 'docx', 'doc', 'pptx', 'mobi', 'azw3', 'txt', 'html', 'htm', 'fb2',
]);

export function formatForPath(p: string): string {
  const ext = extname(p).slice(1).toLowerCase();
  return SUPPORTED_FORMATS.has(ext) ? ext : 'pdf';
}

const SKIP_DIRS = new Set(['node_modules', '.git', '$RECYCLE.BIN', 'System Volume Information']);

export async function walkPdfFiles(root: string): Promise<DiscoveredPdf[]> {
  const out: DiscoveredPdf[] = [];
  const stack: string[] = [root];
  while (stack.length) {
    const dir = stack.pop() as string;
    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      continue; // inaccessible folder: skip gracefully
    }
    for (const entry of entries) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        if (!SKIP_DIRS.has(entry.name) && !entry.name.startsWith('.')) stack.push(full);
      } else if (entry.isFile() && SUPPORTED_FORMATS.has(extname(entry.name).slice(1).toLowerCase())) {
        try {
          const s = await stat(full);
          out.push({ path: full, fileSize: s.size, mtimeMs: s.mtimeMs, format: formatForPath(full) });
        } catch {
          /* file vanished mid-scan */
        }
      }
    }
  }
  return out;
}

/**
 * Incremental sync of one library folder into SQLite.
 * - New files are inserted, changed files (size/mtime) refresh metadata flags.
 * - Renames are detected by matching a missing row with a new file of the
 *   same size + mtime, preserving progress/favorites/bookmarks under the same id.
 * - Files that disappeared are marked missing (hidden, not deleted).
 */
export async function scanLibrary(db: PdfDatabase, libraryPath: string): Promise<number> {
  const libraryId = db.addLibrary(libraryPath);
  const discovered = await walkPdfFiles(libraryPath);

  const seen = new Set<string>();
  const fresh: DiscoveredPdf[] = [];

  for (const f of discovered) {
    if (db.isExcluded(f.path)) continue;
    seen.add(f.path);
    const existing = db.getDocument(f.path);
    if (!existing) {
      fresh.push(f);
    } else {
      if (existing.removed) db.restoreRemovedByPath(f.path);
      db.upsertDiscovered(libraryId, f.path, f.fileSize, f.mtimeMs, f.format);
    }
  }

  // Rename detection: pair unmatched missing docs with fresh files by size+mtime.
  const missingDocs = db.listDocuments(true).filter(
    (d) => d.library_id === libraryId && !d.removed && !seen.has(d.path),
  );
  const freshByKey = new Map<string, DiscoveredPdf[]>();
  for (const f of fresh) {
    const key = `${f.fileSize}:${Math.round(f.mtimeMs)}`;
    const arr = freshByKey.get(key) ?? [];
    arr.push(f);
    freshByKey.set(key, arr);
  }
  const consumed = new Set<string>();
  for (const doc of missingDocs) {
    const key = `${doc.file_size}:${doc.mtime_ms}`;
    const candidates = (freshByKey.get(key) ?? []).filter((f) => !consumed.has(f.path));
    if (candidates.length === 1) {
      const f = candidates[0];
      consumed.add(f.path);
      seen.add(f.path);
      db.applyRename(doc.path, f.path, libraryId, f.fileSize, f.mtimeMs, f.format);
    }
  }

  for (const f of fresh) {
    if (!consumed.has(f.path)) db.upsertDiscovered(libraryId, f.path, f.fileSize, f.mtimeMs, f.format);
  }

  // Anything in this library that was not seen is now missing.
  const all = db.listDocuments(true).filter((d) => d.library_id === libraryId);
  for (const d of all) {
    if (!seen.has(d.path) && !d.missing && !d.removed) {
      db.markMissing(d.id);
    }
  }
  return seen.size;
}
