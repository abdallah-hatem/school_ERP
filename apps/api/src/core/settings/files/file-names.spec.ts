import { randomUUID } from 'node:crypto';
import { isSafeFileName, isSafeFolder } from './file-names';

/*
 * The one check on a stored file's folder and name (file-names.ts): every name we store passes;
 * anything a request could add to reach another file, the disk or a failing query does not.
 */

describe('isSafeFileName', () => {
  it('accepts the names we store: <uuid>.<ext>, <id>-<uuid>.<ext>, the logo and icon names', () => {
    for (const name of [
      `${randomUUID()}.pdf`,
      `${randomUUID()}.docx`,
      `${randomUUID()}-${randomUUID()}.webp`,
      'logo-1700000000000.png',
      'icon-192.png',
      `${'a'.repeat(101)}.jpeg`,
    ]) {
      expect(isSafeFileName(name)).toBe(true);
    }
  });

  it('refuses control characters (NUL included), separators, dot segments, odd characters, no extension, too long', () => {
    const uuid = randomUUID();
    const bad = [
      '',
      '\u0000',
      `${uuid}.pdf\u0000.png`,
      `${uuid}\u0000.pdf`,
      `${uuid}.pdf\n`,
      `${uuid}.pdf\r`,
      `\t${uuid}.pdf`,
      `${uuid}\u001f.pdf`,
      `${uuid}\u007f.pdf`,
      '..',
      '.',
      '.pdf',
      '../a.pdf',
      '..\\a.pdf',
      'a/b.pdf',
      'a\\b.pdf',
      '%2e%2e%2fa.pdf',
      'a b.pdf',
      'a.PDF',
      'a.pdf.',
      'a',
      `${uuid}`,
      'é.pdf',
      `${uuid}.toolong`,
      `${'a'.repeat(102)}.pdf`,
      `${'a'.repeat(5000)}.pdf`,
    ];
    for (const name of bad) expect({ name, safe: isSafeFileName(name) }).toEqual({ name, safe: false });
  });

  it('refuses what isn’t a string', () => {
    for (const v of [undefined, null, 1, {}, ['a.pdf']]) expect(isSafeFileName(v)).toBe(false);
  });
});

describe('isSafeFolder', () => {
  it('accepts lower-case folder names', () => {
    for (const f of ['recruitment-cvs', 'employee-photos', 'contract-signed-copies', 'logo', 'a']) expect(isSafeFolder(f)).toBe(true);
  });

  it('refuses upper case, separators, dots, control characters and over 40 characters', () => {
    for (const f of ['', 'RECRUITMENT-CVS', 'a/b', '..', 'a.b', 'a\u0000', '\u0000', 'a\n', 'a_b', 'a'.repeat(41), 'é']) {
      expect({ f, safe: isSafeFolder(f) }).toEqual({ f, safe: false });
    }
  });
});
