import { inflateRawSync } from 'node:zlib';

/*
 * Word (.docx) by its content (docs/CONVENTIONS.md → Security → a new upload type; recruitment spec →
 * Abuse → CV checks). A .docx is a ZIP; it is told apart by its **central directory** — the list of
 * names and declared sizes at the end of the file — so a ZIP bomb is refused from what it declares,
 * without unzipping it. The only parts ever inflated are the small XML ones that say what the
 * document holds and points at: `[Content_Types].xml` and every `*.rels`, each with a hard output
 * cap and a cap on all of them together.
 *
 * Refused (each a `DocxVerdict`):
 * - not a ZIP, or a damaged one; split or encrypted archives; a part whose local header names
 *   another part than the directory does; the same part name twice (case ignored, as OPC does);
 * - more than `maxEntries` entries, or more than `maxUncompressedBytes` declared in all;
 * - no `[Content_Types].xml` or `word/document.xml`, or a main part that isn't the Word document type;
 * - macros: a `vbaProject.bin`, a macro-enabled main part, or the VBA / ActiveX content types
 *   (`vnd.ms-office.vbaProject`, `vbaData`, `activeX`) anywhere — a macro part under another name;
 * - embedded objects and controls: any part under `word/embeddings/` or `word/activeX/`;
 * - a relationship that reaches outside the file — `TargetMode="External"` (a remote template, a
 *   Follina-style `oleObject`, an external image or frame, a `\\host` UNC path) or an internal one
 *   whose target is a URL or a UNC path — except a **hyperlink** (a CV's LinkedIn or email link).
 *
 * Accepted, because real tools write them: ZIP64 records (some generators write them for any
 * size), data descriptors, a part name's case (`[content_types].xml`).
 */

export const DOCX_LIMITS = {
  /** Entries in the archive's directory. A real CV has a few dozen. */
  maxEntries: 1000,
  /** Every entry's declared uncompressed size, added up: 50 MB. */
  maxUncompressedBytes: 50 * 1024 * 1024,
  /** One XML part read (`[Content_Types].xml`, a `.rels`), inflated: never more than this is produced. */
  maxPartBytes: 256 * 1024,
  /** Every part read, together. */
  maxReadBytes: 4 * 1024 * 1024,
} as const;

/** Why a file isn't accepted as a .docx (`ok` when it is). */
export type DocxVerdict =
  | 'ok'
  | 'not_zip'
  | 'unsupported_zip'
  | 'encrypted'
  | 'inconsistent_names'
  | 'duplicate_entry'
  | 'too_many_entries'
  | 'too_large'
  | 'not_word'
  | 'macros'
  | 'embedded_object'
  | 'external_relationship';

type Refusal = Exclude<DocxVerdict, 'ok'>;

const EOCD = 0x06054b50;
const ZIP64_EOCD = 0x06064b50;
const ZIP64_LOCATOR = 0x07064b50;
const CENTRAL = 0x02014b50;
const LOCAL = 0x04034b50;
const EOCD_SIZE = 22;
const LOCATOR_SIZE = 20;
const CENTRAL_SIZE = 46;
const LOCAL_SIZE = 30;
const MAX_COMMENT = 0xffff;
const U16_MAX = 0xffff;
const U32_MAX = 0xffffffff;

/** The main part of a Word document, as `[Content_Types].xml` names it. */
const WORD_MAIN = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml';
/** Content types of macros and controls, wherever they are declared. */
const ACTIVE_CONTENT_TYPES = /macroEnabled|vnd\.ms-office\.vbaProject|vbaData|activeX/i;
/** The one relationship type allowed to point outside the file. */
const HYPERLINK = /\/hyperlink$/;

interface Entry {
  name: string;
  nameBytes: Buffer;
  flags: number;
  method: number;
  compressedSize: number;
  uncompressedSize: number;
  localOffset: number;
}

class Refused extends Error {
  constructor(readonly verdict: Refusal) {
    super(verdict);
  }
}
const refuse = (verdict: Refusal): never => {
  throw new Refused(verdict);
};

/** Whether the bytes start like a ZIP (a local file header): the cheap first look. */
export function looksLikeZip(buffer: Buffer): boolean {
  return buffer.length >= 4 && buffer.readUInt32LE(0) === LOCAL;
}

/** A 64-bit little-endian number, refused past what a CV could ever need. */
function u64(buffer: Buffer, at: number): number {
  const value = buffer.readBigUInt64LE(at);
  return value > BigInt(Number.MAX_SAFE_INTEGER) ? refuse('too_large') : Number(value);
}

/** The end-of-central-directory record's offset, searched from the end (it may carry a comment). */
function findEndOfDirectory(buffer: Buffer): number {
  const last = buffer.length - EOCD_SIZE;
  const first = Math.max(0, last - MAX_COMMENT);
  for (let i = last; i >= first; i--) {
    if (buffer.readUInt32LE(i) === EOCD && i + EOCD_SIZE + buffer.readUInt16LE(i + 20) === buffer.length) return i;
  }
  return -1;
}

/** Where the directory is and how many entries it lists — from the ZIP64 record when the classic one is saturated. */
function directoryBounds(buffer: Buffer, end: number): { total: number; size: number; offset: number } {
  const disk = buffer.readUInt16LE(end + 4);
  const directoryDisk = buffer.readUInt16LE(end + 6);
  const onThisDisk = buffer.readUInt16LE(end + 8);
  let total = buffer.readUInt16LE(end + 10);
  let size = buffer.readUInt32LE(end + 12);
  let offset = buffer.readUInt32LE(end + 16);
  if (disk !== 0 || directoryDisk !== 0 || onThisDisk !== total) refuse('unsupported_zip');
  if (total === U16_MAX || size === U32_MAX || offset === U32_MAX) {
    const locator = end - LOCATOR_SIZE;
    if (locator < 0 || buffer.readUInt32LE(locator) !== ZIP64_LOCATOR) refuse('not_zip');
    if (buffer.readUInt32LE(locator + 4) !== 0 || buffer.readUInt32LE(locator + 16) !== 1) refuse('unsupported_zip');
    const record = u64(buffer, locator + 8);
    if (record + 56 > locator || buffer.readUInt32LE(record) !== ZIP64_EOCD) refuse('not_zip');
    if (buffer.readUInt32LE(record + 16) !== 0 || buffer.readUInt32LE(record + 20) !== 0) refuse('unsupported_zip');
    total = u64(buffer, record + 32);
    size = u64(buffer, record + 40);
    offset = u64(buffer, record + 48);
    if (offset + size > record) refuse('not_zip');
  } else if (offset + size > end) {
    refuse('not_zip');
  }
  if (total > DOCX_LIMITS.maxEntries) refuse('too_many_entries');
  return { total, size, offset };
}

/** The ZIP64 extra field's values, for the fields the directory saturated (in their fixed order). */
function zip64Values(buffer: Buffer, extraStart: number, extraLength: number, want: number): number[] {
  let at = extraStart;
  const stop = extraStart + extraLength;
  while (at + 4 <= stop) {
    const id = buffer.readUInt16LE(at);
    const length = buffer.readUInt16LE(at + 2);
    if (at + 4 + length > stop) break;
    if (id === 0x0001) {
      if (length < want * 8) refuse('not_zip');
      return Array.from({ length: want }, (_, i) => u64(buffer, at + 4 + i * 8));
    }
    at += 4 + length;
  }
  return refuse('not_zip');
}

/** The archive's directory, read and bounded. */
function readDirectory(buffer: Buffer): Entry[] {
  if (buffer.length < EOCD_SIZE || !looksLikeZip(buffer)) refuse('not_zip');
  const end = findEndOfDirectory(buffer);
  if (end < 0) refuse('not_zip');
  const { total, size, offset } = directoryBounds(buffer, end);

  const entries: Entry[] = [];
  const seen = new Set<string>();
  let at = offset;
  let declared = 0;
  for (let n = 0; n < total; n++) {
    if (at + CENTRAL_SIZE > offset + size || buffer.readUInt32LE(at) !== CENTRAL) refuse('not_zip');
    const flags = buffer.readUInt16LE(at + 8);
    const method = buffer.readUInt16LE(at + 10);
    let compressedSize = buffer.readUInt32LE(at + 20);
    let uncompressedSize = buffer.readUInt32LE(at + 24);
    const nameLength = buffer.readUInt16LE(at + 28);
    const extraLength = buffer.readUInt16LE(at + 30);
    const commentLength = buffer.readUInt16LE(at + 32);
    const startDisk = buffer.readUInt16LE(at + 34);
    let localOffset = buffer.readUInt32LE(at + 42);
    const next = at + CENTRAL_SIZE + nameLength + extraLength + commentLength;
    if (next > offset + size) refuse('not_zip');
    if (startDisk !== 0 && startDisk !== U16_MAX) refuse('unsupported_zip');
    // Bit 0: the entry is encrypted.
    if (flags & 0x1) refuse('encrypted');
    const saturated = [uncompressedSize, compressedSize, localOffset].filter((v) => v === U32_MAX).length;
    if (saturated > 0) {
      const values = zip64Values(buffer, at + CENTRAL_SIZE + nameLength, extraLength, saturated);
      if (uncompressedSize === U32_MAX) uncompressedSize = values.shift()!;
      if (compressedSize === U32_MAX) compressedSize = values.shift()!;
      if (localOffset === U32_MAX) localOffset = values.shift()!;
    }
    declared += uncompressedSize;
    if (declared > DOCX_LIMITS.maxUncompressedBytes) refuse('too_large');
    const nameBytes = buffer.subarray(at + CENTRAL_SIZE, at + CENTRAL_SIZE + nameLength);
    const name = nameBytes.toString('utf8');
    // Part names are compared without case (OPC): two that differ only by case are one name twice.
    const key = name.toLowerCase();
    if (seen.has(key)) refuse('duplicate_entry');
    seen.add(key);
    entries.push({ name, nameBytes, flags, method, compressedSize, uncompressedSize, localOffset });
    at = next;
  }
  return entries;
}

/** Reads small XML parts, each and all together under their caps. */
class PartReader {
  private used = 0;

  constructor(private readonly buffer: Buffer) {}

  /** One part's text. Its local header must name the same part as the directory does. */
  read(entry: Entry): string {
    if (entry.uncompressedSize > DOCX_LIMITS.maxPartBytes) refuse('too_large');
    const at = entry.localOffset;
    const buffer = this.buffer;
    if (at + LOCAL_SIZE > buffer.length || buffer.readUInt32LE(at) !== LOCAL) refuse('not_zip');
    const nameLength = buffer.readUInt16LE(at + 26);
    const localName = buffer.subarray(at + LOCAL_SIZE, at + LOCAL_SIZE + nameLength);
    if (!localName.equals(entry.nameBytes)) refuse('inconsistent_names');
    const start = at + LOCAL_SIZE + nameLength + buffer.readUInt16LE(at + 28);
    const data = buffer.subarray(start, start + entry.compressedSize);
    if (data.length !== entry.compressedSize) refuse('not_zip');
    let out: Buffer;
    if (entry.method === 0) {
      out = data;
    } else if (entry.method === 8) {
      try {
        out = inflateRawSync(data, { maxOutputLength: DOCX_LIMITS.maxPartBytes });
      } catch {
        // not reported: damaged, or more than it declared — past the cap; the upload is refused.
        return refuse('too_large');
      }
    } else {
      return refuse('unsupported_zip');
    }
    this.used += out.length;
    if (this.used > DOCX_LIMITS.maxReadBytes) refuse('too_large');
    return out.toString('utf8');
  }
}

/** `&amp;`, `&quot;`, `&#69;`, `&#x45;` … as their characters (so an encoded value can't hide). */
function decodeXml(value: string): string {
  return value.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (_, ref: string) => {
    const lower = ref.toLowerCase();
    if (lower.startsWith('#x')) return String.fromCodePoint(parseInt(lower.slice(2), 16));
    if (lower.startsWith('#')) return String.fromCodePoint(parseInt(lower.slice(1), 10));
    return { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }[lower] ?? '';
  });
}

/** Each `<Relationship …>` element's attributes (any prefix, either quote, any order). */
export function relationshipsOf(xml: string): Record<string, string>[] {
  return [...xml.matchAll(/<(?:[\w.-]+:)?Relationship\b([^>]*)>/g)].map((m) => {
    const attrs: Record<string, string> = {};
    for (const a of (m[1] ?? '').matchAll(/([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) {
      attrs[(a[1] ?? '').replace(/^[\w.-]+:/, '')] = decodeXml(a[2] ?? a[3] ?? '');
    }
    return attrs;
  });
}

/** A target that leaves the file: a URL (`https:`, `file:`, `mhtml:` …) or a UNC / network path. */
const OUTSIDE_TARGET = /^\s*(?:[a-z][a-z0-9+.-]*:|\\\\|\/\/)/i;

/** Whether a relationship reaches outside the document (a hyperlink may). */
export function reachesOutside(rel: Record<string, string>): boolean {
  if (HYPERLINK.test(rel.Type ?? '')) return false;
  return (rel.TargetMode ?? '').trim().toLowerCase() === 'external' || OUTSIDE_TARGET.test(rel.Target ?? '');
}

function verdictOf(buffer: Buffer): DocxVerdict {
  const entries = readDirectory(buffer);
  const byName = new Map(entries.map((e) => [e.name.toLowerCase(), e]));
  for (const e of entries) {
    const name = e.name.toLowerCase();
    if (/(^|\/)vbaproject\.bin$/.test(name) || /(^|\/)vbadata\.xml$/.test(name)) return 'macros';
    if (name.startsWith('word/embeddings/') || name.startsWith('word/activex/')) return 'embedded_object';
  }
  const contentTypes = byName.get('[content_types].xml');
  if (!contentTypes || !byName.has('word/document.xml')) return 'not_word';

  const reader = new PartReader(buffer);
  const types = reader.read(contentTypes);
  if (ACTIVE_CONTENT_TYPES.test(types)) return 'macros';
  if (!types.includes(WORD_MAIN)) return 'not_word';
  for (const e of entries) {
    if (!e.name.toLowerCase().endsWith('.rels')) continue;
    if (relationshipsOf(reader.read(e)).some(reachesOutside)) return 'external_relationship';
  }
  return 'ok';
}

/** Whether `buffer` is a Word (.docx) document we accept, or why not (see the file's header). */
export function docxVerdict(buffer: Buffer): DocxVerdict {
  try {
    return verdictOf(buffer);
  } catch (e) {
    // not reported: a refused or damaged file is the verdict, not a bug; anything else is re-thrown.
    if (e instanceof Refused) return e.verdict;
    // A read past the buffer's end: a damaged archive.
    if (e instanceof RangeError) return 'not_zip';
    throw e;
  }
}
