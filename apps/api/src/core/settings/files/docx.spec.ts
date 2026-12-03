import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { deflateRawSync } from 'node:zlib';
import { docxVerdict, DOCX_LIMITS, looksLikeZip, reachesOutside, relationshipsOf, type DocxVerdict } from './docx';
import { checkDocumentUpload, detectDocumentType } from './image-upload';

/*
 * Word (.docx) by content (recruitment spec → Abuse → CV checks, plan T4 / E19), on files in
 * `apps/api/test/fixtures/cv`:
 * - real documents: one made by the `docx` npm package (9.16.2), one by python-docx (1.2.0), one by
 *   Python's ZIP writer, and one written with ZIP64 records and a lower-case `[content_types].xml`;
 * - attacks, each named after what refuses it (`refuse-*.docx`, made by
 *   a small script with Python's ZIP writer): a .docm renamed, an 80 MB ZIP bomb (82 KB on disk),
 *   1,001 entries, a remote template, a Follina-style `oleObject`, an external image on a UNC path,
 *   a frame pointing at a URL, an embedded object, an ActiveX control, a macro part under another
 *   name, a duplicate name (and one differing only by case), a local header naming another part;
 * - and not Word at all: a Windows program renamed .pdf, an old .doc, a real PDF.
 * ZIPs built by hand cover what a ZIP writer wouldn't write (lying sizes, ZIP64 directories).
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

/**
 * A ZIP built by hand, so its directory can say what a test needs it to. `zip64`: every size and
 * offset in the directory saturated (0xFFFFFFFF) with its real value in a ZIP64 extra field, and the
 * end records saturated with a ZIP64 end record and locator — the most a ZIP64 writer can do.
 */
function handMadeZip(entries: HandEntry[], zip64 = false): Buffer {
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
    central.writeUInt16LE(nameBytes.length, 28);
    let extra = Buffer.alloc(0);
    if (zip64) {
      central.writeUInt32LE(0xffffffff, 20);
      central.writeUInt32LE(0xffffffff, 24);
      central.writeUInt32LE(0xffffffff, 42);
      extra = Buffer.alloc(4 + 24);
      extra.writeUInt16LE(0x0001, 0);
      extra.writeUInt16LE(24, 2);
      extra.writeBigUInt64LE(BigInt(declared), 4);
      extra.writeBigUInt64LE(BigInt(e.data.length), 12);
      extra.writeBigUInt64LE(BigInt(offset), 20);
      central.writeUInt16LE(extra.length, 30);
    } else {
      central.writeUInt32LE(e.data.length, 20);
      central.writeUInt32LE(declared, 24);
      central.writeUInt32LE(offset, 42);
    }
    const head = Buffer.concat([local, nameBytes, e.data]);
    heads.push(head);
    centrals.push(Buffer.concat([central, nameBytes, extra]));
    offset += head.length;
  }
  const directory = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  if (!zip64) {
    end.writeUInt16LE(entries.length, 8);
    end.writeUInt16LE(entries.length, 10);
    end.writeUInt32LE(directory.length, 12);
    end.writeUInt32LE(offset, 16);
    return Buffer.concat([...heads, directory, end]);
  }
  end.writeUInt16LE(0xffff, 8);
  end.writeUInt16LE(0xffff, 10);
  end.writeUInt32LE(0xffffffff, 12);
  end.writeUInt32LE(0xffffffff, 16);
  const record = Buffer.alloc(56);
  record.writeUInt32LE(0x06064b50, 0);
  record.writeBigUInt64LE(44n, 4);
  record.writeBigUInt64LE(BigInt(entries.length), 24);
  record.writeBigUInt64LE(BigInt(entries.length), 32);
  record.writeBigUInt64LE(BigInt(directory.length), 40);
  record.writeBigUInt64LE(BigInt(offset), 48);
  const locator = Buffer.alloc(20);
  locator.writeUInt32LE(0x07064b50, 0);
  locator.writeBigUInt64LE(BigInt(offset + directory.length), 8);
  locator.writeUInt32LE(1, 16);
  return Buffer.concat([...heads, directory, record, locator, end]);
}

const WORD_TYPES =
  '<Types><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>';
const DOCUMENT = Buffer.from('<w:document/>');
const wordZip = (types: string, more: HandEntry[] = [], zip64 = false) =>
  handMadeZip(
    [{ name: '[Content_Types].xml', data: Buffer.from(types) }, { name: 'word/document.xml', data: DOCUMENT }, ...more],
    zip64,
  );
const R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/';

describe('docx detection (CV checks by content)', () => {
  describe('real documents are accepted', () => {
    it.each([
      ['cv.docx', 'Python’s ZIP writer'],
      ['real-docx-npm.docx', 'the docx npm package (headings, a table, a LinkedIn link)'],
      ['real-python-docx.docx', 'python-docx (headings, bullets, a table)'],
      ['ok-external-hyperlinks.docx', 'external LinkedIn and mailto hyperlinks'],
      ['ok-zip64-lowercase-names.docx', 'ZIP64 extra fields and a lower-case [content_types].xml'],
    ])('%s (%s) is a Word document', (name) => {
      const docx = fixture(name);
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

    it('a fully ZIP64 directory (end records and every size saturated) is read through its ZIP64 records', () => {
      expect(docxVerdict(wordZip(WORD_TYPES, [], true))).toBe('ok');
      expect(docxVerdict(wordZip(WORD_TYPES, [{ name: 'word/vbaProject.bin', data: Buffer.from('x') }], true))).toBe('macros');
    });
  });

  describe('attacks are refused, each by its rule', () => {
    it.each<[string, DocxVerdict]>([
      ['macros.docx', 'macros'],
      ['refuse-renamed-macro-part.docx', 'macros'],
      ['bomb.docx', 'too_large'],
      ['many-entries.docx', 'too_many_entries'],
      ['refuse-remote-template.docx', 'external_relationship'],
      ['refuse-external-oleobject.docx', 'external_relationship'],
      ['refuse-external-image-unc.docx', 'external_relationship'],
      ['refuse-internal-url-frame.docx', 'external_relationship'],
      ['refuse-embedded-object.docx', 'embedded_object'],
      ['refuse-activex.docx', 'embedded_object'],
      ['refuse-duplicate-entry.docx', 'duplicate_entry'],
      ['refuse-duplicate-entry-case.docx', 'duplicate_entry'],
      ['refuse-inconsistent-names.docx', 'inconsistent_names'],
    ])('E19 — %s → %s', (name, verdict) => {
      const file = fixture(name);
      expect(docxVerdict(file)).toBe(verdict);
      expect(detectDocumentType(file)).toBeNull();
    });

    it('the ZIP bomb is small on disk: refused from its directory, without unzipping it', () => {
      expect(fixture('bomb.docx').length).toBeLessThan(200 * 1024);
    });

    it('a macro-enabled main part is refused even without vbaProject.bin', () => {
      const macroTypes = WORD_TYPES.replace(
        'vnd.openxmlformats-officedocument.wordprocessingml.document.main',
        'vnd.ms-word.document.macroEnabled.main',
      );
      expect(docxVerdict(wordZip(macroTypes))).toBe('macros');
    });

    it.each(['application/vnd.ms-office.vbaProject', 'application/vnd.ms-word.vbaData+xml', 'application/vnd.ms-office.activeX+xml'])(
      'the content type %s anywhere is refused',
      (type) => {
        const types = WORD_TYPES.replace('</Types>', `<Default Extension="dat" ContentType="${type}"/></Types>`);
        expect(docxVerdict(wordZip(types))).toBe('macros');
      },
    );

    it('a ZIP whose one entry declares more than 50 MB is refused before anything is read', () => {
      const zip = handMadeZip([
        { name: 'word/document.xml', data: Buffer.from('x'), declared: DOCX_LIMITS.maxUncompressedBytes + 1 },
      ]);
      expect(docxVerdict(zip)).toBe('too_large');
    });

    it('an encrypted entry is refused', () => {
      expect(docxVerdict(handMadeZip([{ name: '[Content_Types].xml', data: Buffer.from('x'), flags: 0x1 }]))).toBe(
        'encrypted',
      );
    });

    it('a part that inflates past its cap is never read whole (it lies about its size)', () => {
      const big = deflateRawSync(Buffer.alloc(DOCX_LIMITS.maxPartBytes * 2, 0x20));
      const zip = handMadeZip([
        { name: '[Content_Types].xml', data: big, declared: DOCX_LIMITS.maxPartBytes, method: 8 },
        { name: 'word/document.xml', data: DOCUMENT },
      ]);
      expect(docxVerdict(zip)).toBe('too_large');
    });

    it('a .rels part that inflates past its cap is refused too', () => {
      const big = deflateRawSync(Buffer.alloc(DOCX_LIMITS.maxPartBytes * 2, 0x20));
      expect(docxVerdict(wordZip(WORD_TYPES, [{ name: '_rels/.rels', data: big, declared: 100, method: 8 }]))).toBe('too_large');
    });
  });

  describe('relationships', () => {
    it('reads attributes in any order, either quote, any prefix, entities decoded', () => {
      const xml = `<Relationships><pr:Relationship Target='x' TargetMode="&#x45;xternal" Type="${R}image"/><Relationship Id="a" Type="${R}hyperlink" Target="https://linkedin.com" TargetMode="External"/></Relationships>`;
      expect(relationshipsOf(xml)).toEqual([
        { Target: 'x', TargetMode: 'External', Type: `${R}image` },
        { Id: 'a', Type: `${R}hyperlink`, Target: 'https://linkedin.com', TargetMode: 'External' },
      ]);
    });

    it.each([
      [{ Type: `${R}hyperlink`, Target: 'https://www.linkedin.com/in/x', TargetMode: 'External' }, false],
      [{ Type: `${R}hyperlink`, Target: 'mailto:x@example.com', TargetMode: 'External' }, false],
      [{ Type: `${R}image`, Target: 'media/image1.png' }, false],
      [{ Type: `${R}styles`, Target: '/word/styles.xml' }, false],
      [{ Type: `${R}attachedTemplate`, Target: 'http://x/t.dotm', TargetMode: 'External' }, true],
      [{ Type: `${R}oleObject`, Target: 'mhtml:http://x!y', TargetMode: 'external' }, true],
      [{ Type: `${R}image`, Target: '\\\\host\\share\\a.png' }, true],
      [{ Type: `${R}frame`, Target: '//host/frame.html' }, true],
      [{ Type: `${R}image`, Target: 'file:///c:/a.png' }, true],
    ])('%j reaches outside: %s', (rel, outside) => {
      expect(reachesOutside(rel)).toBe(outside);
    });
  });

  describe('not Word at all', () => {
    it('S11 (c) — a Windows program renamed cv.pdf is neither a PDF nor a Word document', () => {
      expect(detectDocumentType(fixture('program.exe.pdf'))).toBeNull();
    });

    it('S11 (e) — an old .doc (OLE) is not accepted', () => {
      expect(detectDocumentType(fixture('old.doc'))).toBeNull();
    });

    it('a ZIP without the Word parts, or with another main part, is not a Word document', () => {
      expect(docxVerdict(handMadeZip([{ name: 'readme.txt', data: Buffer.from('hello') }]))).toBe('not_word');
      expect(docxVerdict(wordZip('<Types/>'))).toBe('not_word');
    });

    it('a truncated ZIP is not a ZIP', () => {
      const docx = fixture('cv.docx');
      expect(docxVerdict(docx.subarray(0, docx.length - 10))).toBe('not_zip');
      expect(docxVerdict(Buffer.from('PK'))).toBe('not_zip');
    });

    it('a real PDF is a PDF', () => {
      expect(detectDocumentType(fixture('cv.pdf'))).toBe('pdf');
    });
  });

  it('a .docx is taken only where the upload rules list its type (a contract page never is)', () => {
    const docx = fixture('cv.docx');
    const file = { mimetype: DOCX_MIME, size: docx.length, buffer: docx };
    expect(checkDocumentUpload(file, { maxBytes: 10_000, mimeTypes: [DOCX_MIME] }).type).toBe('docx');
    expect(() => checkDocumentUpload(file, { maxBytes: 10_000, mimeTypes: ['application/pdf'] })).toThrow();
  });
});
