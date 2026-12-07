import { readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/*
 * Guard (docs/CONVENTIONS.md → Frontend rules and their guards): `src/lib/` holds folders only, one
 * per concern (`erp/`, `security/`, `error-tracking/`), so it doesn't grow back into one flat folder
 * of unrelated files. Code only one module uses lives in that module (`src/modules/<name>/`); a
 * shared helper that isn't server plumbing goes in `src/shared/lib/`.
 */

const LIB = fileURLToPath(new URL('../lib', import.meta.url));

describe('guard: src/lib is concern folders only', () => {
  const entries = readdirSync(LIB, { withFileTypes: true });

  it('finds the folders (the guard is looking somewhere)', () => {
    expect(entries.filter((e) => e.isDirectory()).map((e) => e.name)).toEqual(expect.arrayContaining(['erp', 'security', 'error-tracking']));
  });

  it('has no files at its top level', () => {
    // Hidden files (a Finder .DS_Store) aren't source.
    const files = entries.filter((e) => !e.isDirectory() && !e.name.startsWith('.')).map((e) => `src/lib/${e.name}`);
    expect(
      files,
      'Files directly in src/lib/. Move each into its module (src/modules/<name>/) when only that module uses it, ' +
        'into the concern folder it belongs to (src/lib/erp/, src/lib/security/, src/lib/error-tracking/ — or a new one), ' +
        'or into src/shared/lib/ when it is a shared helper rather than server plumbing:',
    ).toEqual([]);
  });
});
