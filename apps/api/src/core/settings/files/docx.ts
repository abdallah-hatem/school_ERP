import { inflateRawSync } from 'node:zlib';

/*
 * Word (.docx) by its content (docs/CONVENTIONS.md → Security → a new upload type; recruitment spec →
 * Abuse → CV checks). A .docx is a ZIP; it is told apart by its **central directory only** — the
 * list of names and declared sizes at the end of the file — so a ZIP bomb is refused from what it
 * declares, without unzipping it. The one part read is `[Content_Types].xml` (a few KB), inflated
 * with a hard output cap, to see that the main part is a Word document and not a macro-enabled one.
 *
 * Refused: not a ZIP; ZIP64, split or encrypted archives (no real CV needs them); more than
 * `DOCX_LIMITS.maxEntries` entries or more than `DOCX_LIMITS.maxUncompressedBytes` declared in all;
 * no `[Content_Types].xml` or `word/document.xml`; any `vbaProject.bin` (macros, a `.docm` renamed);
 * a main part that isn't the Word document type.
 */

export const DOCX_LIMITS = {
  /** Entries in the archive's directory. A real CV has a few dozen. */
  maxEntries: 1000,
  /** Every entry's declared uncompressed size, added up: 50 MB. */
  maxUncompressedBytes: 50 * 1024 * 1024,
  /** `[Content_Types].xml`, inflated: never more than this is produced. */
  maxContentTypesBytes: 256 * 1024,
} as const;

/** Why a file isn't accepted as a .docx (`ok` when it is). */
export type DocxVerdict =
  | 'ok'
  | 'not_zip'
  | 'unsupported_zip'
  | 'encrypted'
  | 'too_many_entries'
  | 'too_large'
  | 'not_word'
  | 'macros';

const EOCD = 0x06054b50;
const CENTRAL = 0x02014b50;
const LOCAL = 0x04034b50;
const EOCD_SIZE = 22;
const CENTRAL_SIZE = 46;
const LOCAL_SIZE = 30;
const MAX_COMMENT = 0xffff;

/** The main part of a Word document, as `[Content_Types].xml` names it. */
const WORD_MAIN = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml';

interface Entry {
  name: string;
  flags: number;
  method: number;
  compressedSize: number;
  uncompressedSize: number;
  localOffset: number;
}

/** Whether the bytes start like a ZIP (a local file header): the cheap first look. */
export function looksLikeZip(buffer: Buffer): boolean {
  return buffer.length >= 4 && buffer.readUInt32LE(0) === LOCAL;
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

type Directory = { verdict: Exclude<DocxVerdict, 'ok'> } | { entries: Entry[] };

/** The archive's directory, read and bounded, or why it can't be. */
function readDirectory(buffer: Buffer): Directory {
  if (buffer.length < EOCD_SIZE || !looksLikeZip(buffer)) return { verdict: 'not_zip' };
  const end = findEndOfDirectory(buffer);
  if (end < 0) return { verdict: 'not_zip' };
  const disk = buffer.readUInt16LE(end + 4);
  const directoryDisk = buffer.readUInt16LE(end + 6);
  const onThisDisk = buffer.readUInt16LE(end + 8);
  const total = buffer.readUInt16LE(end + 10);
  const size = buffer.readUInt32LE(end + 12);
  const offset = buffer.readUInt32LE(end + 16);
  // ZIP64 marks its real values elsewhere with 0xFFFF / 0xFFFFFFFF; split archives span disks.
  if (total === 0xffff || size === 0xffffffff || offset === 0xffffffff) return { verdict: 'unsupported_zip' };
  if (disk !== 0 || directoryDisk !== 0 || onThisDisk !== total) return { verdict: 'unsupported_zip' };
  if (total > DOCX_LIMITS.maxEntries) return { verdict: 'too_many_entries' };
  if (offset + size > end) return { verdict: 'not_zip' };

  const entries: Entry[] = [];
  let at = offset;
  let declared = 0;
  for (let n = 0; n < total; n++) {
    if (at + CENTRAL_SIZE > offset + size || buffer.readUInt32LE(at) !== CENTRAL) return { verdict: 'not_zip' };
    const flags = buffer.readUInt16LE(at + 8);
    const method = buffer.readUInt16LE(at + 10);
    const compressedSize = buffer.readUInt32LE(at + 20);
    const uncompressedSize = buffer.readUInt32LE(at + 24);
    const nameLength = buffer.readUInt16LE(at + 28);
    const extraLength = buffer.readUInt16LE(at + 30);
    const commentLength = buffer.readUInt16LE(at + 32);
    const localOffset = buffer.readUInt32LE(at + 42);
    const next = at + CENTRAL_SIZE + nameLength + extraLength + commentLength;
    if (next > offset + size) return { verdict: 'not_zip' };
    if (compressedSize === 0xffffffff || uncompressedSize === 0xffffffff || localOffset === 0xffffffff) {
      return { verdict: 'unsupported_zip' };
    }
    // Bit 0: the entry is encrypted.
    if (flags & 0x1) return { verdict: 'encrypted' };
    declared += uncompressedSize;
    if (declared > DOCX_LIMITS.maxUncompressedBytes) return { verdict: 'too_large' };
    const name = buffer.toString('utf8', at + CENTRAL_SIZE, at + CENTRAL_SIZE + nameLength);
    entries.push({ name, flags, method, compressedSize, uncompressedSize, localOffset });
    at = next;
  }
  return { entries };
}

/** One small entry's bytes (stored or deflated), never more than `cap`; null when it can't be read. */
function readEntry(buffer: Buffer, entry: Entry, cap: number): Buffer | null {
  if (entry.uncompressedSize > cap) return null;
  const at = entry.localOffset;
  if (at + LOCAL_SIZE > buffer.length || buffer.readUInt32LE(at) !== LOCAL) return null;
  const start = at + LOCAL_SIZE + buffer.readUInt16LE(at + 26) + buffer.readUInt16LE(at + 28);
  const data = buffer.subarray(start, start + entry.compressedSize);
  if (data.length !== entry.compressedSize) return null;
  try {
    if (entry.method === 0) return data;
    if (entry.method === 8) return inflateRawSync(data, { maxOutputLength: cap });
  } catch {
    // A damaged or oversized part: not a document we accept.
  }
  return null;
}

/** Whether `buffer` is a Word (.docx) document we accept, or why not (see the file's header). */
export function docxVerdict(buffer: Buffer): DocxVerdict {
  const directory = readDirectory(buffer);
  if ('verdict' in directory) return directory.verdict;
  const names = new Map(directory.entries.map((e) => [e.name, e]));
  if (directory.entries.some((e) => /(^|\/)vbaProject\.bin$/i.test(e.name))) return 'macros';
  const contentTypes = names.get('[Content_Types].xml');
  if (!contentTypes || !names.has('word/document.xml')) return 'not_word';
  const xml = readEntry(buffer, contentTypes, DOCX_LIMITS.maxContentTypesBytes)?.toString('utf8');
  if (!xml) return 'not_word';
  if (/macroEnabled/i.test(xml)) return 'macros';
  return xml.includes(WORD_MAIN) ? 'ok' : 'not_word';
}
