import type { ExtractedMetadata } from '@shared/types';
import type { ExtractionResult } from './pdf';

export interface BookTocEntry {
  label: string;
  /** Element id to scroll to (already present in the rendered HTML). */
  targetId: string;
}

export interface ParsedBook {
  html: string;
  title: string | null;
  author: string | null;
  toc: BookTocEntry[];
  /** Object URLs created for embedded images; revoke on reader cleanup. */
  objectUrls: string[];
}

export function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/** Neutralise scripts, event handlers, and javascript: URLs in book HTML. */
export function sanitizeHtml(html: string): string {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  doc.querySelectorAll('script, iframe, object, embed, form, base, frame, frameset').forEach((el) => el.remove());
  doc.querySelectorAll('*').forEach((el) => {
    for (const attr of [...el.attributes]) {
      const name = attr.name.toLowerCase();
      const val = attr.value.trim().toLowerCase();
      if (name.startsWith('on') || ((name === 'href' || name === 'src' || name === 'action') && val.startsWith('javascript:'))) {
        el.removeAttribute(attr.name);
      }
    }
  });
  return doc.body.innerHTML;
}

function resolveZipPath(baseDir: string, rel: string): string {
  const clean = rel.split('#')[0].split('?')[0];
  const joined = clean.startsWith('/') ? clean.slice(1) : baseDir ? `${baseDir}/${clean}` : clean;
  const parts: string[] = [];
  for (const seg of joined.split('/')) {
    if (seg === '' || seg === '.') continue;
    if (seg === '..') parts.pop();
    else parts.push(seg);
  }
  return parts.map((p) => decodeURIComponent(p)).join('/');
}

function zipDir(p: string): string {
  const i = p.lastIndexOf('/');
  return i >= 0 ? p.slice(0, i) : '';
}

async function imageBytesToJpegDataUrl(bytes: Uint8Array, mime: string): Promise<string | null> {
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

// ------------------------------------------------------------------- EPUB

type EpubZip = Awaited<ReturnType<(typeof import('jszip'))['loadAsync']>>;

interface EpubStructure {
  title: string | null;
  author: string | null;
  opfPath: string;
  opfDir: string;
  manifest: Map<string, { href: string; mediaType: string; properties: string }>;
  spine: string[];
  tocId: string | null;
  coverItemId: string | null;
}

async function readEpubStructure(zip: EpubZip): Promise<EpubStructure> {
  const containerFile = zip.file('META-INF/container.xml');
  if (!containerFile) throw new Error('Not a valid EPUB (missing container.xml).');
  const containerText = await containerFile.async('string');
  const containerDoc = new DOMParser().parseFromString(containerText, 'text/xml');
  const rootfile = containerDoc.querySelector('rootfile');
  const opfPath = rootfile?.getAttribute('full-path') ?? '';
  if (!opfPath) throw new Error('EPUB package document not found.');
  const opfFile = zip.file(opfPath);
  if (!opfFile) throw new Error('EPUB package document missing from archive.');
  const opfText = await opfFile.async('string');
  const opf = new DOMParser().parseFromString(opfText, 'text/xml');
  const opfDir = zipDir(opfPath);

  const dc = (tag: string): string | null => {
    const el = opf.querySelector(`metadata ${tag}`) ?? opf.querySelector(tag);
    const t = el?.textContent?.trim();
    return t ? t : null;
  };
  const title = dc('title');
  const author = dc('creator');

  const manifest = new Map<string, { href: string; mediaType: string; properties: string }>();
  let coverItemId: string | null = null;
  opf.querySelectorAll('manifest > item').forEach((item) => {
    const id = item.getAttribute('id') ?? '';
    const href = item.getAttribute('href') ?? '';
    if (!id || !href) return;
    const properties = item.getAttribute('properties') ?? '';
    manifest.set(id, { href, mediaType: item.getAttribute('media-type') ?? '', properties });
    if (properties.split(/\s+/).includes('cover-image')) coverItemId = id;
  });
  if (!coverItemId) {
    const meta = opf.querySelector('metadata > meta[name="cover"]');
    coverItemId = meta?.getAttribute('content') ?? null;
  }

  const spine: string[] = [];
  let tocId: string | null = null;
  const spineEl = opf.querySelector('spine');
  tocId = spineEl?.getAttribute('toc') ?? null;
  spineEl?.querySelectorAll('itemref').forEach((ref) => {
    const idref = ref.getAttribute('idref');
    if (idref) spine.push(idref);
  });
  return { title, author, opfPath, opfDir, manifest, spine, tocId, coverItemId };
}

async function epubCoverDataUrl(zip: EpubZip, structure: EpubStructure): Promise<string | null> {
  if (!structure.coverItemId) return null;
  const item = structure.manifest.get(structure.coverItemId);
  if (!item) return null;
  const file = zip.file(resolveZipPath(structure.opfDir, item.href));
  if (!file) return null;
  const bytes = await file.async('uint8array');
  if (bytes.length > 2_000_000) return null;
  return imageBytesToJpegDataUrl(bytes, item.mediaType || 'application/octet-stream');
}

async function parseEpub(buffer: ArrayBuffer): Promise<ParsedBook> {
  const JSZip = (await import('jszip')).default;
  const zip = await JSZip.loadAsync(buffer);
  const structure = await readEpubStructure(zip);
  const { opfDir, manifest, spine } = structure;
  const objectUrls: string[] = [];
  const toc: BookTocEntry[] = [];
  const sections: string[] = [];
  const cssTexts: string[] = [];
  const seenCss = new Set<string>();

  const fileToChapter = new Map<string, number>();
  spine.forEach((id, i) => {
    const item = manifest.get(id);
    if (item) fileToChapter.set(resolveZipPath(opfDir, item.href), i);
  });

  for (let chapter = 0; chapter < spine.length; chapter++) {
    const item = manifest.get(spine[chapter] as string);
    if (!item) continue;
    const chapterPath = resolveZipPath(opfDir, item.href);
    const file = zip.file(chapterPath);
    if (!file) continue;
    const chapterDir = zipDir(chapterPath);
    const xhtml = await file.async('string');
    const doc = new DOMParser().parseFromString(xhtml, 'text/html');
    doc.querySelectorAll('script').forEach((el) => el.remove());

    for (const link of [...doc.querySelectorAll('link[rel="stylesheet"]')]) {
      const href = link.getAttribute('href') ?? '';
      link.remove();
      if (!href || seenCss.has(href)) continue;
      seenCss.add(href);
      const cssFile = zip.file(resolveZipPath(chapterDir, href));
      if (cssFile) {
        const css = await cssFile.async('string');
        cssTexts.push(css.replace(/url\([^)]*\)/g, 'none'));
      }
    }

    const idMap = new Map<string, string>();
    doc.querySelectorAll('[id]').forEach((el) => {
      const old = el.getAttribute('id') as string;
      const next = `c${chapter}-${old}`;
      el.setAttribute('id', next);
      idMap.set(old, next);
    });

    for (const img of [...doc.querySelectorAll('img')]) {
      const src = img.getAttribute('src') ?? '';
      if (!src || /^(https?:|data:)/i.test(src)) continue;
      const imgFile = zip.file(resolveZipPath(chapterDir, src));
      if (!imgFile) continue;
      const bytes = await imgFile.async('uint8array');
      const mime = item.mediaType.startsWith('image/') ? item.mediaType
        : src.toLowerCase().endsWith('.png') ? 'image/png'
        : src.toLowerCase().endsWith('.gif') ? 'image/gif'
        : src.toLowerCase().endsWith('.svg') ? 'image/svg+xml' : 'image/jpeg';
      const url = URL.createObjectURL(new Blob([bytes.buffer as ArrayBuffer], { type: mime }));
      objectUrls.push(url);
      img.setAttribute('src', url);
    }

    for (const a of [...doc.querySelectorAll('a[href]')]) {
      const href = a.getAttribute('href') ?? '';
      if (!href || href.startsWith('http') || href.startsWith('mailto:')) continue;
      const [filePart, frag] = href.split('#');
      if (filePart) {
        const targetChapter = fileToChapter.get(resolveZipPath(chapterDir, filePart));
        if (targetChapter === undefined) { a.removeAttribute('href'); continue; }
        a.setAttribute('href', frag ? `#c${targetChapter}-${decodeURIComponent(frag)}` : `#chapter-${targetChapter}`);
      } else if (frag) {
        a.setAttribute('href', `#${idMap.get(decodeURIComponent(frag)) ?? `c${chapter}-${frag}`}`);
      }
    }

    sections.push(`<section class="epub-chapter" id="chapter-${chapter}">${doc.body.innerHTML}</section>`);
  }

  const navItem = [...manifest.values()].find((m) => m.properties.split(/\s+/).includes('nav'));
  if (navItem) {
    const navFile = zip.file(resolveZipPath(opfDir, navItem.href));
    if (navFile) {
      const navDoc = new DOMParser().parseFromString(await navFile.async('string'), 'text/html');
      const navDir = zipDir(resolveZipPath(opfDir, navItem.href));
      navDoc.querySelectorAll('a[href]').forEach((a) => {
        const label = a.textContent?.trim() ?? '';
        const href = a.getAttribute('href') ?? '';
        if (!label || !href) return;
        const [filePart, frag] = href.split('#');
        const targetChapter = filePart ? fileToChapter.get(resolveZipPath(navDir, filePart)) : undefined;
        if (frag && targetChapter !== undefined) toc.push({ label, targetId: `c${targetChapter}-${decodeURIComponent(frag)}` });
        else if (targetChapter !== undefined) toc.push({ label, targetId: `chapter-${targetChapter}` });
      });
    }
  }

  const html = sanitizeHtml(`${cssTexts.length ? `<style>${cssTexts.join('\n')}</style>` : ''}${sections.join('\n')}`);
  return { html, title: structure.title, author: structure.author, toc, objectUrls };
}

// ------------------------------------------------------------------- DOCX / PPTX core props

async function zipCoreMetadata(buffer: ArrayBuffer): Promise<ExtractedMetadata> {
  const meta: ExtractedMetadata = { title: null, author: null, subject: null, pages: null, creationDate: null };
  try {
    const JSZip = (await import('jszip')).default;
    const zip = await JSZip.loadAsync(buffer);
    const core = zip.file('docProps/core.xml');
    if (core) {
      const doc = new DOMParser().parseFromString(await core.async('string'), 'text/xml');
      const pick = (sel: string) => {
        const el = doc.querySelector(sel);
        const t = el?.textContent?.trim();
        return t ? t : null;
      };
      meta.title = pick('title');
      meta.author = pick('creator');
      meta.subject = pick('subject');
      const created = pick('created');
      if (created && !Number.isNaN(Date.parse(created))) meta.creationDate = new Date(created).toISOString();
    }
  } catch { /* metadata is optional */ }
  return meta;
}

async function parseDocx(buffer: ArrayBuffer): Promise<ParsedBook> {
  const mammoth = await import('mammoth');
  const result = await mammoth.convertToHtml({ arrayBuffer: buffer });
  const core = await zipCoreMetadata(buffer);
  return {
    html: sanitizeHtml(result.value),
    title: core.title, author: core.author, toc: [], objectUrls: [],
  };
}

// ------------------------------------------------------------------- PPTX (slides are zip XML)

async function parsePptx(buffer: ArrayBuffer): Promise<ParsedBook> {
  const JSZip = (await import('jszip')).default;
  const zip = await JSZip.loadAsync(buffer);
  const slideFiles = Object.keys(zip.files)
    .filter((name) => /^ppt\/slides\/slide\d+\.xml$/i.test(name))
    .sort((a, b) => Number(a.match(/(\d+)\.xml$/i)?.[1] ?? 0) - Number(b.match(/(\d+)\.xml$/i)?.[1] ?? 0));
  if (slideFiles.length === 0) throw new Error('No slides found in this PPTX file.');
  const sections: string[] = [];
  for (let s = 0; s < slideFiles.length; s++) {
    const file = zip.file(slideFiles[s] as string);
    if (!file) continue;
    const xml = await file.async('string');
    const doc = new DOMParser().parseFromString(xml, 'text/xml');
    const paras: string[] = [];
    doc.querySelectorAll('*').forEach((el) => {
      if (el.localName !== 'p') return;
      const text = [...el.querySelectorAll('*')]
        .filter((n) => n.localName === 't')
        .map((n) => n.textContent ?? '')
        .join('')
        .trim();
      if (text) paras.push(text);
    });
    const title = paras[0] ? escapeHtml(paras[0].slice(0, 90)) : `Slide ${s + 1}`;
    const body = paras.map((p) => `<p>${escapeHtml(p)}</p>`).join('\n');
    sections.push(`<section><h2>Slide ${s + 1}: ${title}</h2>${body}</section>`);
  }
  if (sections.length === 0) throw new Error('No readable text found in this PPTX file.');
  return { html: sanitizeHtml(sections.join('\n')), title: null, author: null, toc: [], objectUrls: [] };
}

// ------------------------------------------------------------------- DOC (legacy Office)

async function parseLegacyOffice(buffer: ArrayBuffer, format: string): Promise<ParsedBook> {
  const mod = await import('word-extractor');
  const WordExtractorCtor = mod.default;
  const extractor = new WordExtractorCtor();
  const doc = await extractor.extract(new Uint8Array(buffer)) as {
    getBody?: () => string;
    getText?: () => string;
  };
  const text = (typeof doc.getBody === 'function' ? doc.getBody() : '') || (typeof doc.getText === 'function' ? doc.getText() : '');
  if (!text.trim()) throw new Error(`No readable text found in this ${format.toUpperCase()} file.`);
  const html = text.split(/\r?\n\r?\n|\r\n|\n/).map((para) => para.trim())
    .filter((para) => para.length > 0)
    .map((para) => `<p>${escapeHtml(para)}</p>`)
    .join('\n');
  return { html: sanitizeHtml(html), title: null, author: null, toc: [], objectUrls: [] };
}

// ------------------------------------------------------------------- TXT / HTML / FB2

function parseTxt(buffer: ArrayBuffer): ParsedBook {
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(buffer);
  } catch {
    text = new TextDecoder('windows-1252').decode(buffer);
  }
  const html = text.split(/\r?\n\r?\n/)
    .map((p) => p.trim())
    .filter(Boolean)
    .map((p) => `<p>${escapeHtml(p).replace(/\r?\n/g, '<br>')}</p>`)
    .join('\n');
  return { html: sanitizeHtml(html), title: null, author: null, toc: [], objectUrls: [] };
}

function parseHtml(buffer: ArrayBuffer): ParsedBook {
  const text = new TextDecoder('utf-8').decode(buffer);
  const doc = new DOMParser().parseFromString(text, 'text/html');
  const title = doc.title?.trim() || null;
  return { html: sanitizeHtml(doc.body.innerHTML), title, author: null, toc: [], objectUrls: [] };
}

function fb2NodeToHtml(node: Node): string {
  if (node.nodeType === Node.TEXT_NODE) return escapeHtml(node.textContent ?? '');
  if (node.nodeType !== Node.ELEMENT_NODE) return '';
  const el = node as Element;
  const inner = [...el.childNodes].map(fb2NodeToHtml).join('');
  switch (el.tagName.toLowerCase()) {
    case 'title': return `<h2>${inner}</h2>`;
    case 'subtitle': return `<h3>${inner}</h3>`;
    case 'empty-line': return '<br>';
    case 'emphasis': return `<em>${inner}</em>`;
    case 'strong': return `<strong>${inner}</strong>`;
    case 'stanza': return `<blockquote>${inner}</blockquote>`;
    case 'v': return `<p>${inner}</p>`;
    case 'p': return `<p>${inner}</p>`;
    case 'section': return inner;
    case 'image': return '';
    case 'a': return inner;
    default: return inner;
  }
}

function parseFb2(buffer: ArrayBuffer): ParsedBook {
  const text = new TextDecoder('utf-8').decode(buffer);
  const doc = new DOMParser().parseFromString(text, 'text/xml');
  const bookTitle = doc.querySelector('book-title')?.textContent?.trim() || null;
  const first = doc.querySelector('author first-name')?.textContent?.trim() ?? '';
  const last = doc.querySelector('author last-name')?.textContent?.trim() ?? '';
  const author = `${first} ${last}`.trim() || null;
  const body = doc.querySelector('body');
  const html = body ? [...body.childNodes].map(fb2NodeToHtml).join('\n') : '';
  if (!html.trim()) throw new Error('No readable content found in this FB2 file.');
  return { html: sanitizeHtml(html), title: bookTitle, author, toc: [], objectUrls: [] };
}

// ------------------------------------------------------------------- public API

export async function parseBookToHtml(buffer: ArrayBuffer, format: string): Promise<ParsedBook> {
  switch (format) {
    case 'epub': return parseEpub(buffer);
    case 'docx': return parseDocx(buffer);
    case 'doc': return parseLegacyOffice(buffer, format);
    case 'pptx': return parsePptx(buffer);
    case 'mobi':
    case 'azw3': {
      const { parseMobi } = await import('./mobi');
      const book = parseMobi(buffer);
      return { html: sanitizeHtml(book.html), title: book.title, author: book.author, toc: [], objectUrls: [] };
    }
    case 'txt': return parseTxt(buffer);
    case 'html':
    case 'htm': return parseHtml(buffer);
    case 'fb2': return parseFb2(buffer);
    default: throw new Error(`Unsupported book format: ${format.toUpperCase()}`);
  }
}

export async function extractNonPdfMetadata(
  buffer: ArrayBuffer,
  format: string,
): Promise<ExtractionResult> {
  const empty: ExtractedMetadata = { title: null, author: null, subject: null, pages: null, creationDate: null };
  try {
    switch (format) {
      case 'epub': {
        const JSZip = (await import('jszip')).default;
        const zip = await JSZip.loadAsync(buffer);
        const structure = await readEpubStructure(zip);
        const thumbnail = await epubCoverDataUrl(zip, structure);
        return { meta: { ...empty, title: structure.title, author: structure.author }, thumbnail };
      }
      case 'docx':
        return { meta: await zipCoreMetadata(buffer), thumbnail: null };
      case 'pptx':
        return { meta: await zipCoreMetadata(buffer), thumbnail: null };
      case 'doc': {
        await parseLegacyOffice(buffer, format);
        return { meta: empty, thumbnail: null };
      }
      case 'mobi':
      case 'azw3': {
        const { parseMobiMetadata } = await import('./mobi');
        const m = parseMobiMetadata(buffer);
        return { meta: { ...empty, title: m.title, author: m.author }, thumbnail: null };
      }
      case 'html':
      case 'htm': {
        const parsed = parseHtml(buffer);
        return { meta: { ...empty, title: parsed.title }, thumbnail: null };
      }
      case 'fb2': {
        const parsed = parseFb2(buffer);
        return { meta: { ...empty, title: parsed.title, author: parsed.author }, thumbnail: null };
      }
      case 'txt':
      default:
        return { meta: empty, thumbnail: null };
    }
  } catch (e) {
    throw e instanceof Error ? e : new Error(`Could not read this ${format.toUpperCase()} file.`);
  }
}
