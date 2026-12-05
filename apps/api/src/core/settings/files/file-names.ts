/*
 * The one check on a `/files/<folder>/<name>` path taken from a request, a stored record or a
 * directory listing. Everything that turns such a path into a database lookup or a disk path runs it
 * first (`FileFolders.assertCanOpen`, `FileStorageService.pathFor`, the logo route): a name that
 * fails it is 404 before anything is looked up. Our own names are `<uuid>.<ext>` or
 * `<id>-<uuid>.<ext>`, so the rules can be tight: no separator, no dot segment, no control or
 * non-ASCII character (a NUL reaching Postgres was a 500), and a bounded length.
 */

const SAFE_FOLDER = /^[a-z0-9-]{1,40}$/;
const SAFE_NAME = /^[A-Za-z0-9][A-Za-z0-9_-]{0,100}\.[a-z0-9]{1,5}$/;

/** A folder name we store into or serve from: lower-case letters, digits and `-`, at most 40. */
export function isSafeFolder(folder: unknown): folder is string {
  return typeof folder === 'string' && SAFE_FOLDER.test(folder);
}

/** A stored file's name: `<letters, digits, _ or ->.<ext>`, at most 101 + 1 + 5 characters. */
export function isSafeFileName(name: unknown): name is string {
  return typeof name === 'string' && SAFE_NAME.test(name);
}
