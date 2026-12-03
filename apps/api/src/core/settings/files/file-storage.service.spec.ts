import { existsSync, mkdtempSync, writeFileSync, mkdirSync, utimesSync } from 'node:fs';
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

/*
 * What recruitment's retention purge (plan T7) needs from the files: a delete that says when it
 * failed (the CV stays marked and is retried the next night), and each file's age (the orphan sweep
 * keeps anything younger than 24 hours).
 */
describe('FileStorageService.discard and listWithTimes', () => {
  const root = mkdtempSync(join(tmpdir(), 'files-discard-spec-'));
  const folder = join(root, 'recruitment-cvs');
  mkdirSync(folder);
  const storage = new FileStorageService(
    { getOrThrow: () => root } as unknown as ConfigService,
    { isKnown: () => true } as unknown as FileFolders,
  );

  it('deletes a stored file; a missing one is already deleted', async () => {
    writeFileSync(join(folder, 'a1.pdf'), '%PDF-');
    await expect(storage.discard('/files/recruitment-cvs/a1.pdf')).resolves.toBe('deleted');
    expect(existsSync(join(folder, 'a1.pdf'))).toBe(false);
    await expect(storage.discard('/files/recruitment-cvs/a1.pdf')).resolves.toBe('deleted');
  });

  it('an address it can’t parse, or an unsafe one, is "not-ours": nothing deleted, never reported as done', async () => {
    writeFileSync(join(folder, 'kept.pdf'), '%PDF-');
    for (const url of ['/files/recruitment-cvs/../../etc/passwd', 'not a url', '/files/recruitment-cvs/', '/files/Bad Folder/kept.pdf', 'recruitment-cvs/kept.pdf']) {
      await expect(storage.discard(url)).resolves.toBe('not-ours');
    }
    expect(existsSync(join(folder, 'kept.pdf'))).toBe(true);
  });

  it('throws when the file is there but cannot be deleted (here: a folder in its place)', async () => {
    mkdirSync(join(folder, 'stuck.pdf'));
    await expect(storage.discard('/files/recruitment-cvs/stuck.pdf')).rejects.toThrow();
    expect(existsSync(join(folder, 'stuck.pdf'))).toBe(true);
  });

  it('lists plain files with their address and last write; a missing folder is empty', async () => {
    writeFileSync(join(folder, 'old.docx'), 'x');
    const at = new Date('2027-08-01T00:00:00Z');
    utimesSync(join(folder, 'old.docx'), at, at);
    const listed = await storage.listWithTimes('recruitment-cvs');
    expect(listed).toContainEqual({ name: 'old.docx', url: '/files/recruitment-cvs/old.docx', modifiedAt: at });
    expect(listed.map((f) => f.name)).not.toContain('stuck.pdf'); // a folder, not a file
    expect(await storage.listWithTimes('no-such-folder')).toEqual([]);
  });
});
