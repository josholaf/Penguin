/**
 * Minimal MOBI/AZW3 reader for classic PalmDOC-compressed files.
 *
 * Handles compression types 1 (none) and 2 (PalmDOC LZ77), which covers
 * classic .mobi files. Modern KF8/AZW3 files use Huffman/CDIC compression
 * (type 17480) and are reported as unsupported instead of failing silently.
 * Metadata comes from the EXTH record (author) and the MOBI header.
 */

export interface MobiBook {
  html: string;
  title: string | null;
  author: string | null;
}

function u16be(b: Uint8Array, o: number): number {
  return ((b[o] ?? 0) << 8) | (b[o + 1] ?? 0);
}
function u32be(b: Uint8Array, o: number): number {
  return (((b[o] ?? 0) << 24) | ((b[o + 1] ?? 0) << 16) | ((b[o + 2] ?? 0) << 8) | (b[o + 3] ?? 0)) >>> 0;
}

function palmDocDecompress(src: Uint8Array): Uint8Array {
  const out: number[] = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i++] as number;
    if (c >= 1 && c <= 8) {
      const n = c;
      for (let k = 0; k < n && i < src.length; k++) out.push(src[i++] as number);
    } else if (c <= 0x7f) {
      out.push(c);
    } else if (c <= 0xbf) {
      if (i >= src.length) break;
      const word = (c << 8) | (src[i++] as number);
      const distance = (word >> 2) & 0x3fff;
      const length = (word & 3) + 3;
      if (distance === 0) throw new Error('Invalid PalmDOC compressed data.');
      for (let k = 0; k < length; k++) {
        out.push(out[out.length - distance] ?? 0);
      }
    } else {
      out.push(c ^ 0x80);
    }
  }
  return new Uint8Array(out);
}

function decodeText(bytes: Uint8Array, encoding: number): string {
  if (encoding === 65001) return new TextDecoder('utf-8').decode(bytes);
  return new TextDecoder('windows-1252').decode(bytes);
}

function parseExth(record0: Uint8Array, mobiHeaderLen: number): Map<number, string> {
  const map = new Map<number, string>();
  const start = 16 + mobiHeaderLen;
  if (record0.length < start + 12) return map;
  const tag = String.fromCharCode(record0[start] ?? 0, record0[start + 1] ?? 0, record0[start + 2] ?? 0, record0[start + 3] ?? 0);
  if (tag !== 'EXTH') return map;
  const count = u32be(record0, start + 8);
  let pos = start + 12;
  const decoder = new TextDecoder('utf-8');
  for (let i = 0; i < count && pos + 8 <= record0.length; i++) {
    const type = u32be(record0, pos);
    const len = u32be(record0, pos + 4);
    if (len < 8 || pos + len > record0.length) break;
    map.set(type, decoder.decode(record0.slice(pos + 8, pos + len)).replace(/\u0000+$/, '').trim());
    pos += len;
  }
  return map;
}

function mobiMetadata(rec0: Uint8Array, encoding: number): { title: string | null; author: string | null } {
  const mobiHeaderLen = u32be(rec0, 20);
  const exth = parseExth(rec0, mobiHeaderLen);
  let title = exth.get(503) || exth.get(504) || null;
  const author = exth.get(100) || null;
  if (!title) {
    const nameOffset = u32be(rec0, 84);
    const nameLen = u32be(rec0, 88);
    if (nameOffset > 0 && nameLen > 0 && nameOffset + nameLen <= rec0.length) {
      title = decodeText(rec0.slice(nameOffset, nameOffset + nameLen), encoding).trim() || null;
    }
  }
  return { title, author };
}

export function parseMobi(buffer: ArrayBuffer): MobiBook {
  const data = new Uint8Array(buffer);
  if (data.length < 78) throw new Error('File is too small to be a MOBI book.');
  const recordCount = u16be(data, 76);
  if (recordCount < 2) throw new Error('No text records found in this MOBI file.');
  const offsets: number[] = [];
  for (let i = 0; i < recordCount; i++) offsets.push(u32be(data, 78 + i * 8));
  offsets.push(data.length);
  const record = (idx: number): Uint8Array => data.slice(offsets[idx], offsets[idx + 1]);

  const rec0 = record(0);
  if (rec0.length < 36) throw new Error('Corrupt MOBI header.');
  const compression = u16be(rec0, 0);
  const mobiTag = String.fromCharCode(rec0[16] ?? 0, rec0[17] ?? 0, rec0[18] ?? 0, rec0[19] ?? 0);
  if (mobiTag !== 'MOBI') throw new Error('This file does not have a MOBI header.');
  const encoding = u32be(rec0, 28);
  const { title, author } = mobiMetadata(rec0, encoding);

  if (compression === 17480) {
    throw new Error(
      'This is a modern Kindle (KF8/AZW3) file with Huffman compression, which Penguin cannot open yet. ' +
      'Classic .mobi files work fine — try converting this book to EPUB or classic MOBI first.',
    );
  }
  if (compression !== 1 && compression !== 2) {
    throw new Error(`Unsupported MOBI compression type (${compression}).`);
  }

  const chunks: Uint8Array[] = [];
  for (let i = 1; i < recordCount; i++) {
    const raw = record(i);
    chunks.push(compression === 2 ? palmDocDecompress(raw) : raw);
  }
  const totalLen = chunks.reduce((s, c) => s + c.length, 0);
  const all = new Uint8Array(totalLen);
  let at = 0;
  for (const c of chunks) { all.set(c, at); at += c.length; }
  const html = decodeText(all, encoding);
  if (!html.trim()) throw new Error('No readable text found in this MOBI file.');
  return { html, title, author };
}

/** Metadata-only MOBI parse for library indexing (no text decompression). */
export function parseMobiMetadata(buffer: ArrayBuffer): { title: string | null; author: string | null } {
  try {
    const data = new Uint8Array(buffer);
    if (data.length < 78) return { title: null, author: null };
    const recordCount = u16be(data, 76);
    if (recordCount < 1) return { title: null, author: null };
    const start = u32be(data, 78);
    const end = recordCount > 1 ? u32be(data, 78 + 8) : data.length;
    const rec0 = data.slice(start, end);
    if (rec0.length < 36) return { title: null, author: null };
    return mobiMetadata(rec0, u32be(rec0, 28));
  } catch {
    return { title: null, author: null };
  }
}
