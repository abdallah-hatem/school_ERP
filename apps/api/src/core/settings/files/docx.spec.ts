import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { deflateRawSync } from 'node:zlib';
import { docxVerdict, DOCX_LIMITS, looksLikeZip } from './docx';
import { checkDocumentUpload, detectDocumentType } from './image-upload';

/*
 * Word (.docx) by content (recruitment spec → Abuse → CV checks, plan T4 / E19), on real files in
 * `apps/api/test/fixtures/cv`: a Word document made by a ZIP writer, the same with macros
 * (a .docm renamed), an 80 MB ZIP bomb (82 KB on disk), 1,001 entries, a Windows program renamed
 * .pdf, an old .doc and a real PDF; and ZIPs built by hand where the directory must say something
 * a ZIP writer wouldn't.
 */

const FIXTURES = join(__dirname, '../../../../test/fixtures/cv');
const fixture = (name: string) => readFileSync(join(FIXTURES, name));
const DOCX_MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

interface HandEntry {
  name: string;
  data: Buffer;
  /** Written as the entry's uncompressed size (defaults to the data's length). */
  declared?: number;
  flags?: number;
  /** 0 stored (default), 8 deflated. */
  method?: number;
}

/** A ZIP built by hand, so its directory can say what a test needs it to. */
function handMadeZip(entries: HandEntry[]): Buffer {
  const heads: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const e of entries) {
    const nameBytes = Buffer.from(e.name, 'utf8');
    const declared = e.declared ?? e.data.length;
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(e.flags ?? 0, 6);
    local.writeUInt16LE(e.method ?? 0, 8);
    local.writeUInt32LE(e.data.length, 18);
    local.writeUInt32LE(declared, 22);
    local.writeUInt16LE(nameBytes.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(e.flags ?? 0, 8);
    central.writeUInt16LE(e.method ?? 0, 10);
    central.writeUInt32LE(e.data.length, 20);
    central.writeUInt32LE(declared, 24);
    central.writeUInt16LE(nameBytes.length, 28);
    central.writeUInt32LE(offset, 42);
    const head = Buffer.concat([local, nameBytes, e.data]);
    heads.push(head);
    centrals.push(Buffer.concat([central, nameBytes]));
    offset += head.length;
  }
  const directory = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...heads, directory, end]);
}

const WORD_TYPES =
  '<Types><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>';
const DOCUMENT = Buffer.from('<w:document/>');
const wordZip = (types: string) =>
  handMadeZip([
    { name: '[Content_Types].xml', data: Buffer.from(types) },
    { name: 'word/document.xml', data: DOCUMENT },
  ]);

describe('docx detection (CV checks by content)', () => {
  it('E19 — a real .docx is a Word document', () => {
    const docx = fixture('cv.docx');
    expect(looksLikeZip(docx)).toBe(true);
    expect(docxVerdict(docx)).toBe('ok');
    expect(detectDocumentType(docx)).toBe('docx');
  });

  it('a hand-made Word ZIP, its content types stored or deflated, is a Word document', () => {
    expect(docxVerdict(wordZip(WORD_TYPES))).toBe('ok');
    const types = Buffer.from(WORD_TYPES);
    const deflated = handMadeZip([
      { name: '[Content_Types].xml', data: deflateRawSync(types), declared: types.length, method: 8 },
      { name: 'word/document.xml', data: DOCUMENT },
    ]);
    expect(docxVerdict(deflated)).toBe('ok');
  });

  it('E19 — a .docm renamed .docx (vbaProject.bin) is refused as macros', () => {
    expect(docxVerdict(fixture('macros.docx'))).toBe('macros');
    expect(detectDocumentType(fixture('macros.docx'))).toBeNull();
  });

  it('E19 — a macro-enabled main part is refused even without vbaProject.bin', () => {
    const macroTypes = WORD_TYPES.replace(
      'vnd.openxmlformats-officedocument.wordprocessingml.document.main',
      'vnd.ms-word.document.macroEnabled.main',
    );
    expect(docxVerdict(wordZip(macroTypes))).toBe('macros');
  });

  it('E19 / S11 (f) — a ZIP bomb is refused from its directory, without unzipping it', () => {
    const bomb = fixture('bomb.docx');
    expect(bomb.length).toBeLessThan(200 * 1024);
    expect(docxVerdict(bomb)).toBe('too_large');
    expect(detectDocumentType(bomb)).toBeNull();
  });

  it('a ZIP whose one entry declares more than 50 MB is refused before anything is read', () => {
    const zip = handMadeZip([
      { name: 'word/document.xml', data: Buffer.from('x'), declared: DOCX_LIMITS.maxUncompressedBytes + 1 },
    ]);
    expect(docxVerdict(zip)).toBe('too_large');
  });

  it('more than 1,000 entries is refused', () => {
    expect(docxVerdict(fixture('many-entries.docx'))).toBe('too_many_entries');
  });

  it('an encrypted entry is refused', () => {
    expect(docxVerdict(handMadeZip([{ name: '[Content_Types].xml', data: Buffer.from('x'), flags: 0x1 }]))).toBe(
      'encrypted',
    );
  });

  it('a ZIP without the Word parts, or with another main part, is not a Word document', () => {
    expect(docxVerdict(handMadeZip([{ name: 'readme.txt', data: Buffer.from('hello') }]))).toBe('not_word');
    expect(docxVerdict(wordZip('<Types/>'))).toBe('not_word');
  });

  it('a [Content_Types].xml that inflates past its cap is never read whole', () => {
    const big = deflateRawSync(Buffer.alloc(DOCX_LIMITS.maxContentTypesBytes * 2, 0x20));
    const zip = handMadeZip([
      // It lies about its size: the inflate's own output cap still stops it.
      { name: '[Content_Types].xml', data: big, declared: DOCX_LIMITS.maxContentTypesBytes, method: 8 },
      { name: 'word/document.xml', data: DOCUMENT },
    ]);
    expect(docxVerdict(zip)).toBe('not_word');
  });

  it('S11 (c) — a Windows program renamed cv.pdf is neither a PDF nor a Word document', () => {
    expect(detectDocumentType(fixture('program.exe.pdf'))).toBeNull();
  });

  it('S11 (e) — an old .doc (OLE) is not accepted', () => {
    expect(detectDocumentType(fixture('old.doc'))).toBeNull();
  });

  it('a truncated ZIP is not a ZIP', () => {
    const docx = fixture('cv.docx');
    expect(docxVerdict(docx.subarray(0, docx.length - 10))).toBe('not_zip');
    expect(docxVerdict(Buffer.from('PK'))).toBe('not_zip');
  });

  it('a real PDF is a PDF', () => {
    expect(detectDocumentType(fixture('cv.pdf'))).toBe('pdf');
  });

  it('a .docx is taken only where the upload rules list its type (a contract page never is)', () => {
    const docx = fixture('cv.docx');
    const file = { mimetype: DOCX_MIME, size: docx.length, buffer: docx };
    expect(checkDocumentUpload(file, { maxBytes: 10_000, mimeTypes: [DOCX_MIME] }).type).toBe('docx');
    expect(() => checkDocumentUpload(file, { maxBytes: 10_000, mimeTypes: ['application/pdf'] })).toThrow();
  });
});
