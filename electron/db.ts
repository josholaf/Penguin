import Database from 'better-sqlite3';
import { createHash } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { dirname, basename } from 'node:path';
import type {
  Annotation, AppSettings, Bookmark, Collection, ExtractedMetadata,
  LibraryState, PdfDocumentRecord,
} from '../shared/types.js';
import { DEFAULT_SETTINGS } from '../shared/types.js';

interface DocRow {
  id: string; library_id: number; path: string; filename: string; format: string;
  title: string | null; author: string | null; subject: string | null;
  pages: number | null; file_size: number; mtime_ms: number;
  creation_date: string | null; added_at: number; last_opened_at: number | null;
  last_page: number; progress: number; favorite: number; removed: number;
  missing: number; thumbnail: string | null; metadata_extracted: number; error: string | null;
}

export function stableId(filePath: string): string {
  return createHash('sha1').update(filePath.toLowerCase()).digest('hex').slice(0, 32);
}

export class PdfDatabase {
  private db: Database.Database;

  constructor(dbPath: string) {
    mkdirSync(dirname(dbPath), { recursive: true });
    this.db = new Database(dbPath);
    this.db.pragma('journal_mode = WAL');
    this.db.pragma('foreign_keys = ON');
    this.migrate();
  }

  private migrate(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS libraries (
        id INTEGER PRIMARY KEY AUTOINCREMENT, path TEXT NOT NULL UNIQUE, added_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS documents (
        id TEXT PRIMARY KEY,
        library_id INTEGER NOT NULL REFERENCES libraries(id) ON DELETE CASCADE,
        path TEXT NOT NULL UNIQUE,
        filename TEXT NOT NULL,
        format TEXT NOT NULL DEFAULT 'pdf',
        title TEXT, author TEXT, subject TEXT, pages INTEGER,
        file_size INTEGER NOT NULL DEFAULT 0, mtime_ms INTEGER NOT NULL DEFAULT 0,
        creation_date TEXT, added_at INTEGER NOT NULL, last_opened_at INTEGER,
        last_page INTEGER NOT NULL DEFAULT 1, progress REAL NOT NULL DEFAULT 0,
        favorite INTEGER NOT NULL DEFAULT 0, removed INTEGER NOT NULL DEFAULT 0,
        missing INTEGER NOT NULL DEFAULT 0, thumbnail TEXT,
        metadata_extracted INTEGER NOT NULL DEFAULT 0, error TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_docs_path ON documents(path);
      CREATE INDEX IF NOT EXISTS idx_docs_last_opened ON documents(last_opened_at);
      CREATE TABLE IF NOT EXISTS excluded_paths (path TEXT PRIMARY KEY, excluded_at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS collections (
        id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, color TEXT NOT NULL DEFAULT '#b42318',
        icon TEXT NOT NULL DEFAULT 'folder', created_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS doc_collections (
        document_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
        collection_id INTEGER NOT NULL REFERENCES collections(id) ON DELETE CASCADE,
        PRIMARY KEY (document_id, collection_id)
      );
      CREATE TABLE IF NOT EXISTS bookmarks (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        document_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
        page INTEGER NOT NULL, label TEXT NOT NULL, cfi TEXT, created_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_bookmarks_doc ON bookmarks(document_id, page);
      CREATE TABLE IF NOT EXISTS annotations (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        document_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
        page INTEGER NOT NULL, type TEXT NOT NULL, text TEXT NOT NULL DEFAULT '',
        color TEXT NOT NULL DEFAULT '#facc15', rects TEXT NOT NULL DEFAULT '[]',
        cfi TEXT, note TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_annotations_doc ON annotations(document_id, page);
      CREATE TABLE IF NOT EXISTS native_annotations (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        document_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
        page_index INTEGER NOT NULL DEFAULT -1,
        editor_type INTEGER NOT NULL DEFAULT 0,
        data TEXT NOT NULL,
        sort_order INTEGER NOT NULL DEFAULT 0
      );
      CREATE INDEX IF NOT EXISTS idx_native_annotations_doc ON native_annotations(document_id, page_index);
    `);
    // Migration for databases created before collection icons existed.
    const collectionCols = this.db.prepare("PRAGMA table_info(collections)").all() as { name: string }[];
    if (!collectionCols.some((c) => c.name === 'icon')) {
      this.db.exec("ALTER TABLE collections ADD COLUMN icon TEXT NOT NULL DEFAULT 'folder'");
    }
    const docCols = this.db.prepare("PRAGMA table_info(documents)").all() as { name: string }[];
    if (!docCols.some((c) => c.name === 'format')) {
      this.db.exec("ALTER TABLE documents ADD COLUMN format TEXT NOT NULL DEFAULT 'pdf'");
    }
    const bookmarkCols = this.db.prepare("PRAGMA table_info(bookmarks)").all() as { name: string }[];
    if (!bookmarkCols.some((c) => c.name === 'cfi')) {
      this.db.exec("ALTER TABLE bookmarks ADD COLUMN cfi TEXT");
    }
    const annotationCols = this.db.prepare("PRAGMA table_info(annotations)").all() as { name: string }[];
    if (!annotationCols.some((c) => c.name === 'cfi')) {
      this.db.exec("ALTER TABLE annotations ADD COLUMN cfi TEXT");
    }
  }

  close(): void { this.db.close(); }

  // ---- libraries ----
  listLibraries(): { id: number; path: string }[] {
    return this.db.prepare('SELECT id, path FROM libraries ORDER BY id').all() as { id: number; path: string }[];
  }
  addLibrary(p: string): number {
    const norm = p.replace(/[\\/]+$/, '');
    this.db.prepare('INSERT OR IGNORE INTO libraries (path, added_at) VALUES (?, ?)').run(norm, Date.now());
    const row = this.db.prepare('SELECT id FROM libraries WHERE path = ?').get(norm) as { id: number };
    return row.id;
  }
  removeLibrary(p: string): void {
    const norm = p.replace(/[\\/]+$/, '');
    const lib = this.db.prepare('SELECT id FROM libraries WHERE path = ?').get(norm) as { id: number } | undefined;
    if (lib) this.db.prepare('DELETE FROM documents WHERE library_id = ?').run(lib.id);
    this.db.prepare('DELETE FROM libraries WHERE path = ?').run(norm);
  }
  libraryIdForPath(p: string): number | null {
    const lib = this.listLibraries().find((l) => {
      const root = l.path.toLowerCase();
      const cand = p.toLowerCase();
      return cand === root || cand.startsWith(root + '\\') || cand.startsWith(root + '/');
    });
    return lib ? lib.id : null;
  }
  isInsideLibrary(p: string): boolean { return this.libraryIdForPath(p) !== null; }

  // ---- excluded ----
  isExcluded(p: string): boolean {
    return !!this.db.prepare('SELECT 1 FROM excluded_paths WHERE path = ?').get(p);
  }
  excludePath(p: string): void {
    this.db.prepare('INSERT OR REPLACE INTO excluded_paths (path, excluded_at) VALUES (?, ?)').run(p, Date.now());
  }
  restoreExcluded(): void { this.db.exec('DELETE FROM excluded_paths'); }
  excludedCount(): number {
    return (this.db.prepare('SELECT COUNT(*) AS c FROM excluded_paths').get() as { c: number }).c;
  }

  // ---- documents ----
  getDocument(relativePathOrId: string): DocRow | undefined {
    return this.db.prepare('SELECT * FROM documents WHERE id = ? OR path = ?').get(relativePathOrId, relativePathOrId) as DocRow | undefined;
  }
  listDocuments(includeRemoved = false): DocRow[] {
    const rows = this.db.prepare(
      includeRemoved ? 'SELECT * FROM documents ORDER BY added_at DESC' : 'SELECT * FROM documents WHERE removed = 0 ORDER BY added_at DESC',
    ).all() as DocRow[];
    return rows;
  }
  upsertDiscovered(libraryId: number, filePath: string, fileSize: number, mtimeMs: number, format = 'pdf'): void {
    const existing = this.getDocument(filePath);
    const now = Date.now();
    if (!existing) {
      this.db.prepare(
        `INSERT INTO documents (id, library_id, path, filename, format, file_size, mtime_ms, added_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(stableId(filePath), libraryId, filePath, basename(filePath), format, fileSize, Math.round(mtimeMs), now);
    } else if (existing.file_size !== fileSize || existing.mtime_ms !== Math.round(mtimeMs) || existing.missing) {
      const changed = existing.file_size !== fileSize;
      this.db.prepare(
        `UPDATE documents SET library_id=?, filename=?, format=?, file_size=?, mtime_ms=?, missing=0${changed ? ', metadata_extracted=0, thumbnail=NULL, error=NULL' : ''} WHERE path=?`,
      ).run(libraryId, basename(filePath), format, fileSize, Math.round(mtimeMs), filePath);
    }
  }
  /** Handle a rename: keep the same row (progress, favorites, bookmarks) under a new path. */
  applyRename(oldPath: string, newPath: string, libraryId: number, fileSize: number, mtimeMs: number, format = 'pdf'): boolean {
    const row = this.getDocument(oldPath);
    if (!row) return false;
    this.db.prepare('UPDATE documents SET path=?, filename=?, format=?, library_id=?, file_size=?, mtime_ms=?, missing=0 WHERE id=?')
      .run(newPath, basename(newPath), format, libraryId, fileSize, Math.round(mtimeMs), row.id);
    return true;
  }
  markMissing(id: string): void {
    this.db.prepare('UPDATE documents SET missing=1 WHERE id=?').run(id);
  }
  updateMetadata(id: string, meta: ExtractedMetadata, thumbnail: string | null, error: string | null): void {
    if (error) {
      this.db.prepare('UPDATE documents SET metadata_extracted=1, error=? WHERE id=?').run(error.slice(0, 300), id);
      return;
    }
    this.db.prepare(
      `UPDATE documents SET title=?, author=?, subject=?, pages=?, creation_date=?,
         thumbnail=COALESCE(?, thumbnail), metadata_extracted=1, error=NULL WHERE id=?`,
    ).run(meta.title, meta.author, meta.subject, meta.pages, meta.creationDate, thumbnail, id);
  }
  setProgress(id: string, page: number, progress: number): void {
    const p = Math.max(0, Math.min(1, progress));
    this.db.prepare('UPDATE documents SET last_page=?, progress=? WHERE id=?').run(Math.max(1, Math.round(page)), p, id);
  }
  touchOpened(id: string): void {
    this.db.prepare('UPDATE documents SET last_opened_at=? WHERE id=?').run(Date.now(), id);
  }
  setFavorite(id: string, fav: boolean): void {
    this.db.prepare('UPDATE documents SET favorite=? WHERE id=?').run(fav ? 1 : 0, id);
  }
  updatePath(id: string, newPath: string): void {
    this.db.prepare('UPDATE documents SET path=?, filename=? WHERE id=?').run(newPath, basename(newPath), id);
  }
  removeFromLibrary(id: string): void {
    const row = this.getDocument(id);
    if (row) this.excludePath(row.path);
    this.db.prepare('UPDATE documents SET removed=1 WHERE id=?').run(id);
  }
  restoreRemovedByPath(p: string): void {
    this.db.prepare('UPDATE documents SET removed=0, missing=0 WHERE path=?').run(p);
  }

  // ---- collections ----
  listCollections(): Collection[] {
    const rows = this.db.prepare(
      `SELECT c.id, c.name, c.color, c.icon, c.created_at AS createdAt, COUNT(dc.document_id) AS documentCount
       FROM collections c LEFT JOIN doc_collections dc ON dc.collection_id = c.id
       GROUP BY c.id ORDER BY c.name COLLATE NOCASE`,
    ).all() as (Omit<Collection, 'documentCount'> & { documentCount: number })[];
    return rows.map((r) => ({ ...r, icon: r.icon || 'folder' }));
  }
  createCollection(name: string, color: string, icon = 'folder'): Collection {
    const info = this.db.prepare('INSERT INTO collections (name, color, icon, created_at) VALUES (?, ?, ?, ?)')
      .run(name, color, icon, Date.now());
    const row = this.db.prepare('SELECT * FROM collections WHERE id=?').get(info.lastInsertRowid) as { id: number; name: string; color: string; icon: string; created_at: number };
    return { id: row.id, name: row.name, color: row.color, icon: row.icon || 'folder', createdAt: row.created_at, documentCount: 0 };
  }
  renameCollection(id: number, name: string, color: string, icon?: string): void {
    if (icon) {
      this.db.prepare('UPDATE collections SET name=?, color=?, icon=? WHERE id=?').run(name, color, icon, id);
    } else {
      this.db.prepare('UPDATE collections SET name=?, color=? WHERE id=?').run(name, color, id);
    }
  }
  deleteCollection(id: number): void {
    this.db.prepare('DELETE FROM collections WHERE id=?').run(id);
  }
  setMembership(documentId: string, collectionId: number, assigned: boolean): void {
    if (assigned) {
      this.db.prepare('INSERT OR IGNORE INTO doc_collections (document_id, collection_id) VALUES (?, ?)').run(documentId, collectionId);
    } else {
      this.db.prepare('DELETE FROM doc_collections WHERE document_id=? AND collection_id=?').run(documentId, collectionId);
    }
  }
  collectionIdsFor(docId: string): number[] {
    return (this.db.prepare('SELECT collection_id FROM doc_collections WHERE document_id=?').all(docId) as { collection_id: number }[])
      .map((r) => r.collection_id);
  }

  // ---- bookmarks ----
  listBookmarks(documentId: string): Bookmark[] {
    return (this.db.prepare('SELECT * FROM bookmarks WHERE document_id=? ORDER BY page ASC').all(documentId) as
      { id: number; document_id: string; page: number; label: string; cfi: string | null; created_at: number }[])
      .map((r) => ({ id: r.id, documentId: r.document_id, page: r.page, label: r.label, cfi: r.cfi ?? null, createdAt: r.created_at }));
  }
  addBookmark(documentId: string, page: number, label: string, cfi: string | null = null): Bookmark {
    const createdAt = Date.now();
    const info = this.db.prepare('INSERT INTO bookmarks (document_id, page, label, cfi, created_at) VALUES (?, ?, ?, ?, ?)')
      .run(documentId, page, label, cfi, createdAt);
    return { id: Number(info.lastInsertRowid), documentId, page, label, cfi, createdAt };
  }
  deleteBookmark(id: number): void { this.db.prepare('DELETE FROM bookmarks WHERE id=?').run(id); }

  // ---- annotations ----
  listAnnotations(documentId: string): Annotation[] {
    return (this.db.prepare('SELECT * FROM annotations WHERE document_id=? ORDER BY page ASC, created_at ASC').all(documentId) as
      { id: number; document_id: string; page: number; type: Annotation['type']; text: string; color: string; rects: string; cfi: string | null; note: string; created_at: number }[])
      .map((r) => ({
        id: r.id, documentId: r.document_id, page: r.page, type: r.type, text: r.text, color: r.color,
        rects: JSON.parse(r.rects || '[]') as Annotation['rects'], cfi: r.cfi ?? null, note: r.note, createdAt: r.created_at,
      }));
  }
  addAnnotation(input: { documentId: string; page: number; type: Annotation['type']; text: string; color: string; rects: Annotation['rects']; cfi?: string | null; note: string }): Annotation {
    const createdAt = Date.now();
    const info = this.db.prepare(
      'INSERT INTO annotations (document_id, page, type, text, color, rects, cfi, note, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    ).run(input.documentId, input.page, input.type, input.text, input.color, JSON.stringify(input.rects), input.cfi ?? null, input.note, createdAt);
    return { id: Number(info.lastInsertRowid), ...input, cfi: input.cfi ?? null, createdAt };
  }
  updateAnnotationNote(id: number, note: string): void {
    this.db.prepare('UPDATE annotations SET note=? WHERE id=?').run(note, id);
  }
  deleteAnnotation(id: number): void { this.db.prepare('DELETE FROM annotations WHERE id=?').run(id); }

  // ---- native (Mozilla editor) annotations: serialized editor snapshots ----
  getNativeAnnotations(documentId: string): string[] {
    return (this.db.prepare('SELECT data FROM native_annotations WHERE document_id=? ORDER BY sort_order ASC, id ASC').all(documentId) as { data: string }[])
      .map((r) => r.data);
  }
  saveNativeAnnotations(documentId: string, editors: string[]): void {
    const tx = this.db.transaction((rows: string[]) => {
      this.db.prepare('DELETE FROM native_annotations WHERE document_id=?').run(documentId);
      const insert = this.db.prepare('INSERT INTO native_annotations (document_id, page_index, editor_type, data, sort_order) VALUES (?, ?, ?, ?, ?)');
      rows.forEach((data, i) => {
        let pageIndex = -1;
        let editorType = 0;
        try {
          const parsed = JSON.parse(data) as { pageIndex?: unknown; annotationType?: unknown; annotationEditorType?: unknown };
          if (typeof parsed.pageIndex === 'number') pageIndex = parsed.pageIndex;
          const t = parsed.annotationType ?? parsed.annotationEditorType;
          if (typeof t === 'number') editorType = t;
        } catch { /* keep defaults */ }
        insert.run(documentId, pageIndex, editorType, data, i);
      });
    });
    tx(editors);
  }

  // ---- settings ----
  getSettings(): AppSettings {
    const rows = this.db.prepare('SELECT key, value FROM settings').all() as { key: string; value: string }[];
    const map = new Map(rows.map((r) => [r.key, r.value]));
    const merged: AppSettings = { ...DEFAULT_SETTINGS };
    for (const k of Object.keys(DEFAULT_SETTINGS) as (keyof AppSettings)[]) {
      const v = map.get(k);
      if (v !== undefined) {
        try { (merged as unknown as Record<string, unknown>)[k] = JSON.parse(v); } catch { /* keep default */ }
      }
    }
    return merged;
  }
  updateSettings(patch: Partial<AppSettings>): AppSettings {
    const stmt = this.db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value');
    for (const [k, v] of Object.entries(patch)) stmt.run(k, JSON.stringify(v));
    return this.getSettings();
  }

  // ---- aggregate state ----
  getState(): LibraryState {
    const docs = this.listDocuments(false).filter((d) => !d.missing);
    const memberships = this.db.prepare('SELECT document_id, collection_id FROM doc_collections').all() as { document_id: string; collection_id: number }[];
    const byDoc = new Map<string, number[]>();
    for (const m of memberships) {
      const arr = byDoc.get(m.document_id) ?? [];
      arr.push(m.collection_id);
      byDoc.set(m.document_id, arr);
    }
    const documents: PdfDocumentRecord[] = docs.map((d) => ({
      id: d.id, libraryId: d.library_id, path: d.path, filename: d.filename, format: d.format || 'pdf',
      title: d.title, author: d.author, subject: d.subject, pages: d.pages,
      fileSize: d.file_size, mtimeMs: d.mtime_ms, creationDate: d.creation_date,
      addedAt: d.added_at, lastOpenedAt: d.last_opened_at, lastPage: d.last_page,
      progress: d.progress, favorite: d.favorite === 1, removed: d.removed === 1,
      missing: d.missing === 1, thumbnail: d.thumbnail,
      metadataExtracted: d.metadata_extracted === 1, error: d.error,
      collectionIds: byDoc.get(d.id) ?? [],
    }));
    return {
      libraries: this.listLibraries().map((l) => l.path),
      documents,
      collections: this.listCollections(),
      settings: this.getSettings(),
      excludedCount: this.excludedCount(),
      stats: {
        documentCount: documents.length,
        totalSize: documents.reduce((s, d) => s + d.fileSize, 0),
        readingCount: documents.filter((d) => d.progress > 0 && d.progress < 0.99).length,
        completedCount: documents.filter((d) => d.progress >= 0.99).length,
      },
    };
  }
}
