import { mkdtempSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ConfigService } from '@nestjs/config';
import { contentDisposition, FileStorageService } from './file-storage.service';
import type { FileFolders } from './file-folders';

/*
 * How a stored file is handed to the browser (recruitment T4 review): a .docx is always an
 * attachment, saved under the name its record gives (`APP-0012.docx`), never its random storage name;
 * a PDF opens in the tab; a name can't break or spoof the header.
 */

describe('FileStorageService.open — the name and disposition', () => {
  const root = mkdtempSync(join(tmpdir(), 'files-spec-'));
  mkdirSync(join(root, 'recruitment-cvs'));
  writeFileSync(join(root, 'recruitment-cvs', '0b6f1a7e-4c1d-4a8e-9d1b-2f6a1c3e5d7f.docx'), 'x');
  writeFileSync(join(root, 'recruitment-cvs', '0b6f1a7e-4c1d-4a8e-9d1b-2f6a1c3e5d7f.pdf'), '%PDF-');
  const storage = new FileStorageService(
    { getOrThrow: () => root } as unknown as ConfigService,
    { isKnown: () => true } as unknown as FileFolders,
  );
  const headers = async (name: string, downloadName?: string | null) =>
    (await storage.open('recruitment-cvs', name, downloadName)).getHeaders();

  it('a .docx is an attachment named after its record', async () => {
    expect((await headers('0b6f1a7e-4c1d-4a8e-9d1b-2f6a1c3e5d7f.docx', 'APP-0012.docx')).disposition).toBe(
      'attachment; filename="APP-0012.docx"',
    );
  });

  it('a .docx without a record name is still an attachment (its storage name)', async () => {
    expect((await headers('0b6f1a7e-4c1d-4a8e-9d1b-2f6a1c3e5d7f.docx')).disposition).toBe(
      'attachment; filename="0b6f1a7e-4c1d-4a8e-9d1b-2f6a1c3e5d7f.docx"',
    );
  });

  it('a PDF opens in the tab: inline with its record name, or no header at all', async () => {
    expect((await headers('0b6f1a7e-4c1d-4a8e-9d1b-2f6a1c3e5d7f.pdf', 'APP-0012.pdf')).disposition).toBe(
      'inline; filename="APP-0012.pdf"',
    );
    expect((await headers('0b6f1a7e-4c1d-4a8e-9d1b-2f6a1c3e5d7f.pdf')).disposition).toBeUndefined();
  });

  it.each([
    ['APP-0012.docx', 'attachment; filename="APP-0012.docx"'],
    ['a"b.docx', 'attachment; filename="a_b.docx"'],
    ['x\r\nSet-Cookie: y.docx', 'attachment; filename="x__Set-Cookie__y.docx"'],
    ['../../etc/passwd', 'attachment; filename="__.._etc_passwd"'],
    ['سيرة.docx', 'attachment; filename="____.docx"'],
    ['', 'attachment; filename="file"'],
  ])('contentDisposition(%j) is %s', (name, header) => {
    expect(contentDisposition('attachment', name)).toBe(header);
  });
});
