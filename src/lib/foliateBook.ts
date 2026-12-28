// foliate-js integration helpers (vendored engine lives in ./foliate/*).
// Penguin uses foliate-js for EPUB/MOBI/KF8(AZW3)/FB2 rendering; DOCX/DOC/TXT/
// HTML/PPTX keep the document reader (see ./formats.ts).

/** Formats rendered by the foliate-js ebook reader. */
export const FOLIATE_FORMATS = new Set(['epub', 'mobi', 'azw3', 'fb2']);

export function isFoliateFormat(format: string | null | undefined): boolean {
  return FOLIATE_FORMATS.has((format || '').toLowerCase());
}

/** Formats the library indexes and opens (PDF still uses the Mozilla viewer). */
export const EBOOK_FORMATS = new Set([
  'epub', 'mobi', 'azw3', 'fb2', 'docx', 'doc', 'pptx', 'txt', 'html', 'htm',
]);

interface FoliateMetaValue {
  title?: unknown;
  author?: unknown;
  creator?: unknown;
  language?: unknown;
}

function pickText(v: unknown): string | null {
  if (!v) return null;
  if (typeof v === 'string') {
    const t = v.trim();
    return t ? t.slice(0, 500) : null;
  }
  if (Array.isArray(v)) {
    for (const item of v) {
      const t = pickText(item);
      if (t) return t;
    }
    return null;
  }
  if (typeof v === 'object') {
    const o = v as Record<string, unknown>;
    // Language maps ({ en: 'Title' }) and contributor objects ({ name: ... }).
    if (typeof o.name === 'string' && o.name.trim()) return o.name.trim().slice(0, 500);
    for (const val of Object.values(o)) {
      const t = pickText(val);
      if (t) return t;
    }
  }
  return null;
}

/** Extract title/author/cover from a foliate book object (no rendering). */
export async function foliateBookInfo(book: unknown): Promise<{
  title: string | null;
  author: string | null;
  coverUrl: string | null;
}> {
  const b = book as {
    metadata?: FoliateMetaValue;
    getCover?: () => Promise<Blob | null>;
  } | null;
  const meta = b?.metadata ?? {};
  const title = pickText(meta.title);
  const author = pickText(meta.author) ?? pickText(meta.creator);
  let coverUrl: string | null = null;
  try {
    const blob = await b?.getCover?.();
    if (blob && blob.size > 0) coverUrl = URL.createObjectURL(blob);
  } catch { /* cover is optional */ }
  return { title, author, coverUrl };
}

/** Open a file with foliate-js and return its metadata + cover (library indexing). */
export async function extractFoliateMetadata(file: File): Promise<{
  title: string | null;
  author: string | null;
  thumbnail: string | null;
}> {
  const { makeBook } = await import('./foliate/view.js');
  const book = await makeBook(file);
  const info = await foliateBookInfo(book);
  let thumbnail: string | null = null;
  if (info.coverUrl) {
    try {
      const blob = await (await fetch(info.coverUrl)).blob();
      const bytes = new Uint8Array(await blob.arrayBuffer());
      const mime = blob.type || 'image/jpeg';
      thumbnail = await coverBytesToJpegDataUrl(bytes, mime);
    } catch { /* cover is optional */ }
    URL.revokeObjectURL(info.coverUrl);
  }
  return { title: info.title, author: info.author, thumbnail };
}

async function coverBytesToJpegDataUrl(bytes: Uint8Array, mime: string): Promise<string | null> {
  try {
    const url = URL.createObjectURL(new Blob([bytes.buffer as ArrayBuffer], { type: mime }));
    try {
      const img = new Image();
      await new Promise<void>((resolve, reject) => {
        img.onload = () => resolve();
        img.onerror = () => reject(new Error('cover decode failed'));
        img.src = url;
      });
      const scale = Math.min(1, 420 / Math.max(1, img.naturalWidth));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
      canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
      const ctx = canvas.getContext('2d');
      if (!ctx) return null;
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      return canvas.toDataURL('image/jpeg', 0.72);
    } finally {
      URL.revokeObjectURL(url);
    }
  } catch {
    return null;
  }
}
