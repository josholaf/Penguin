import type { ExtractedMetadata } from '@shared/types';
import type { ExtractionResult } from './pdf';

// Document formats (DOCX/DOC/PPTX/TXT/HTML) rendered by Penguin's document
// reader in a full-screen frame. EPUB/MOBI/KF8(AZW3)/FB2 are handled by the
// foliate-js ebook reader instead (see ./foliateBook.ts); PDF uses Mozilla's
// official viewer.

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

/** Neutralise scripts, event handlers, and javascript: URLs in document HTML. */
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

// ------------------------------------------------------------------- TXT / HTML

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

// ------------------------------------------------------------------- public API

export async function parseBookToHtml(buffer: ArrayBuffer, format: string): Promise<ParsedBook> {
  switch (format) {
    case 'docx': return parseDocx(buffer);
    case 'doc': return parseLegacyOffice(buffer, format);
    case 'pptx': return parsePptx(buffer);
    case 'txt': return parseTxt(buffer);
    case 'html':
    case 'htm': return parseHtml(buffer);
    default: throw new Error(`Unsupported document format: ${format.toUpperCase()}`);
  }
}

export async function extractNonPdfMetadata(
  buffer: ArrayBuffer,
  format: string,
): Promise<ExtractionResult> {
  const empty: ExtractedMetadata = { title: null, author: null, subject: null, pages: null, creationDate: null };
  try {
    switch (format) {
      case 'docx':
        return { meta: await zipCoreMetadata(buffer), thumbnail: null };
      case 'pptx':
        return { meta: await zipCoreMetadata(buffer), thumbnail: null };
      case 'doc': {
        await parseLegacyOffice(buffer, format);
        return { meta: empty, thumbnail: null };
      }
      case 'html':
      case 'htm': {
        const parsed = parseHtml(buffer);
        return { meta: { ...empty, title: parsed.title }, thumbnail: null };
      }
      case 'txt':
      default:
        return { meta: empty, thumbnail: null };
    }
  } catch (e) {
    throw e instanceof Error ? e : new Error(`Could not read this ${format.toUpperCase()} file.`);
  }
}
