import { readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/*
 * Guard (docs/CONVENTIONS.md → Frontend rules and their guards): `src/lib/` keeps the API layer at
 * its top (the files below, which most of the app imports and CLAUDE.md names) and everything else in
 * folders, one per concern (`error-tracking/`, `security/`), so it doesn't grow back into one flat
 * folder of unrelated files. Code only one module uses lives in that module (`src/modules/<name>/`); a
 * shared helper that isn't server plumbing goes in `src/shared/lib/`.
 */

const LIB = fileURLToPath(new URL('../lib', import.meta.url));

/** The API layer: the only files allowed directly in `src/lib/`. */
const API_LAYER = [
  'api.ts',
  'callApi.ts',
  'fallback-text.ts',
  'fetch-cache.test.ts',
  'fetch-cache.ts',
  'handleResponse.test.ts',
  'handleResponse.ts',
  'middlewareFunctions.ts',
  'revalidate.test.ts',
  'revalidate.ts',
  'types.ts',
  'upload-proxy.ts',
  'upload.ts',
];

describe('guard: src/lib is the API layer plus concern folders', () => {
  const entries = readdirSync(LIB, { withFileTypes: true });

  it('finds the API layer and the folders (the guard is looking somewhere)', () => {
    expect(entries.filter((e) => e.isDirectory()).map((e) => e.name)).toEqual(expect.arrayContaining(['error-tracking', 'security']));
    expect(entries.map((e) => e.name)).toEqual(expect.arrayContaining(['api.ts', 'callApi.ts']));
  });

  it('has no file at its top level other than the API layer', () => {
    // Hidden files (a Finder .DS_Store) aren't source.
    const files = entries
      .filter((e) => !e.isDirectory() && !e.name.startsWith('.') && !API_LAYER.includes(e.name))
      .map((e) => `src/lib/${e.name}`);
    expect(
      files,
      'Files directly in src/lib/ that are not the API layer. Move each into the concern folder it belongs to ' +
        '(src/lib/error-tracking/, src/lib/security/ — or a new one), into its module (src/modules/<name>/) when only ' +
        'that module uses it, or into src/shared/lib/ when it is a shared helper rather than server plumbing:',
    ).toEqual([]);
  });
});
