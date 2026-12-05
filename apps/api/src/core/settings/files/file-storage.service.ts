import { createReadStream } from 'node:fs';
import { mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { extname, join, resolve, sep } from 'node:path';
import { Injectable, NotFoundException, StreamableFile } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { FileFolders } from './file-folders';

/** A folder or file name we accept in a `/files/<folder>/<name>` path — no traversal possible. */
const SAFE_FOLDER = /^[a-z0-9-]{1,40}$/;
const SAFE_NAME = /^[A-Za-z0-9][A-Za-z0-9_-]{0,100}\.[a-z0-9]{1,5}$/;

const CONTENT_TYPES: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.pdf': 'application/pdf',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
};

/** Types a browser must never render in a tab: always downloaded (a CV in Word, recruitment spec). */
const DOWNLOAD_ONLY = new Set(['.docx']);

/**
 * A `Content-Disposition` header the browser can't be tricked by: the name keeps only letters,
 * digits, `.`, `_` and `-` (anything else becomes `_`; no quote, no path, no header break), at most
 * 100 characters, always quoted.
 */
export function contentDisposition(kind: 'attachment' | 'inline', fileName: string): string {
  const safe = fileName.replace(/[^A-Za-z0-9._-]/g, '_').replace(/^\.+/, '_').slice(0, 100) || 'file';
  return `${kind}; filename="${safe}"`;
}

/**
 * Files on local disk under `UPLOADS_DIR`, laid out as `<folder>/<name>` and served at
 * `/files/<folder>/<name>`.
 */
@Injectable()
export class FileStorageService {
  private readonly root: string;

  constructor(
    config: ConfigService,
    private readonly folders: FileFolders,
  ) {
    this.root = resolve(config.getOrThrow<string>('uploadsDir'));
  }

  /** Public URL path of a stored file. */
  static urlFor(folder: string, name: string): string {
    return `/files/${folder}/${name}`;
  }

  /**
   * Writes a file. Only into a public folder or one whose owner registered who may open its files
   * (`FileFolders`): a file nobody could open safely is never stored.
   */
  async save(folder: string, name: string, data: Buffer): Promise<string> {
    if (!this.folders.isKnown(folder)) {
      throw new Error(`files: "${folder}" has no registered owner (FileFolders.register) — refusing to store into it`);
    }
    const path = this.pathFor(folder, name);
    await mkdir(join(this.root, folder), { recursive: true });
    await writeFile(path, data);
    return FileStorageService.urlFor(folder, name);
  }

  /**
   * Deletes the file a `urlFor` path points at. Best effort: an unknown, malformed or already
   * missing file is ignored (the record that pointed at it has already moved on).
   */
  async remove(url: string): Promise<void> {
    const match = /^\/files\/([^/]+)\/([^/]+)$/.exec(url);
    if (!match) return;
    try {
      await rm(this.pathFor(match[1], match[2]), { force: true });
    } catch {
      // not reported: a name the safe-path rules refuse was never ours to delete.
    }
  }

  /**
   * Deletes the file a `urlFor` path points at, and **throws when it is there but can't be deleted**
   * (a disk error, a permission) — for a caller that must know, and retries later (recruitment's
   * `cv_pending_delete`). A missing file is already gone: `'deleted'`. An address it can't parse (or
   * an unsafe one) is `'not-ours'` — nothing was deleted, and the caller must not act as if it was
   * (it keeps the record marked and reports it).
   */
  async discard(url: string): Promise<'deleted' | 'not-ours'> {
    const match = /^\/files\/([^/]+)\/([^/]+)$/.exec(url);
    if (!match || !SAFE_FOLDER.test(match[1]) || !SAFE_NAME.test(match[2])) return 'not-ours';
    await rm(this.pathFor(match[1], match[2]), { force: true });
    return 'deleted';
  }

  /**
   * The files in a folder with when each was last written (empty when the folder doesn't exist yet;
   * anything that isn't a plain file with a safe name is left out).
   */
  async listWithTimes(folder: string): Promise<{ name: string; url: string; modifiedAt: Date }[]> {
    const out: { name: string; url: string; modifiedAt: Date }[] = [];
    for (const name of await this.list(folder)) {
      if (!SAFE_NAME.test(name)) continue;
      // not reported: a name gone since the folder was read is left out.
      const info = await stat(this.pathFor(folder, name)).catch(() => null);
      if (info?.isFile()) out.push({ name, url: FileStorageService.urlFor(folder, name), modifiedAt: info.mtime });
    }
    return out;
  }

  /** The bytes of the file a `urlFor` path (or a folder and name) points at; null when it isn't there. */
  async read(folder: string, name: string): Promise<Buffer | null> {
    try {
      return await readFile(this.pathFor(folder, name));
    } catch {
      // not reported: a missing file (or a name the safe-path rules refuse) is null, as documented.
      return null;
    }
  }

  /** The bytes behind a `/files/<folder>/<name>` URL (the logo); null for anything else or a missing file. */
  async readUrl(url: string): Promise<Buffer | null> {
    const match = /^\/files\/([^/]+)\/([^/]+)$/.exec(url);
    return match ? this.read(match[1], match[2]) : null;
  }

  /** The names in a folder (empty when it doesn't exist yet). */
  async list(folder: string): Promise<string[]> {
    if (!SAFE_FOLDER.test(folder)) return [];
    // not reported: a folder nothing was saved in yet is empty.
    return readdir(join(this.root, folder)).catch(() => []);
  }

  /**
   * The stored file as a download, or 404 for a bad or missing name. `downloadName`: the name it is
   * saved as (a CV's `APP-0012.docx`, never its random storage name), set by the folder's owner. A
   * type a browser must not render is always an attachment; any other opens in the tab.
   */
  async open(folder: string, name: string, downloadName?: string | null): Promise<StreamableFile> {
    const path = this.pathFor(folder, name);
    // not reported: a missing file is the 404 below.
    const info = await stat(path).catch(() => null);
    if (!info?.isFile()) throw new NotFoundException();
    const ext = extname(name).toLowerCase();
    const attachment = DOWNLOAD_ONLY.has(ext);
    const disposition =
      attachment || downloadName ? contentDisposition(attachment ? 'attachment' : 'inline', downloadName || name) : undefined;
    return new StreamableFile(createReadStream(path), {
      type: CONTENT_TYPES[ext] ?? 'application/octet-stream',
      length: info.size,
      ...(disposition ? { disposition } : {}),
    });
  }

  private pathFor(folder: string, name: string): string {
    if (!SAFE_FOLDER.test(folder) || !SAFE_NAME.test(name)) throw new NotFoundException();
    const path = resolve(this.root, folder, name);
    // Belt and braces: the regexes already forbid separators and dots-only names.
    if (!path.startsWith(this.root + sep)) throw new NotFoundException();
    return path;
  }
}
