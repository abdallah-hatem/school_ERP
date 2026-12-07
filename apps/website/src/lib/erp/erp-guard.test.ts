import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

/*
 * Guards (docs/ARCHITECTURE.md → The service key): only `src/lib/erp/erp.ts` reads the service key or
 * the ERP's address, or calls the ERP's internal API; it is `server-only`; and no browser code
 * imports anything that reaches it. The built bundle is checked as well
 * (`scripts/check-client-bundle.mjs`, run after every website build in the smoke job).
 */

const SRC = join(__dirname, '..', '..');
const ERP_FILE = 'lib/erp/erp.ts';

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sourceFiles(path);
    return /\.(ts|tsx|mts|js|jsx)$/.test(name) && !/\.test\.(ts|tsx)$/.test(name) ? [path] : [];
  });
}

const files = sourceFiles(SRC).map((path) => ({ path: relative(SRC, path), text: readFileSync(path, 'utf8') }));

describe('guard: the service key and the ERP stay in lib/erp/erp.ts', () => {
  it('finds the sources (the guard is looking somewhere)', () => {
    expect(files.some((f) => f.path === ERP_FILE)).toBe(true);
    expect(files.length).toBeGreaterThan(20);
  });

  it('no other file names the key or the ERP’s address', () => {
    const offenders = files.filter((f) => f.path !== ERP_FILE && /ERP_SERVICE_KEY|ERP_INTERNAL_URL/.test(f.text)).map((f) => f.path);
    expect(offenders).toEqual([]);
  });

  it('no other file calls the ERP’s internal API (its base path, the contract’s transport names)', () => {
    const offenders = files
      .filter((f) => f.path !== ERP_FILE && /\/internal\/website|WEBSITE_API_BASE|APPLICANT_IP_HEADER|Authorization:\s*`?Service/.test(f.text))
      .map((f) => f.path);
    expect(offenders).toEqual([]);
  });

  it('lib/erp/erp.ts is server-only (its first import)', () => {
    const erp = files.find((f) => f.path === ERP_FILE)!.text;
    expect(erp.trimStart().startsWith("import 'server-only';")).toBe(true);
  });

  it('no browser file imports a module that reaches the ERP', () => {
    const serverOnly = files.filter((f) => /^import 'server-only';/m.test(f.text)).map((f) => f.path.replace(/\.tsx?$/, ''));
    expect(serverOnly).toContain('lib/erp/erp');
    const clientFiles = files.filter((f) => /^['"]use client['"];?/m.test(f.text.trimStart()) || f.path === 'instrumentation-client.ts');
    expect(clientFiles.length).toBeGreaterThan(0);
    const offenders = clientFiles.flatMap((f) =>
      serverOnly
        .filter((mod) => f.text.includes(`'@/${mod}'`) || f.text.includes(`'./${mod.split('/').pop()}'`))
        .map((mod) => `${f.path} → ${mod}`),
    );
    expect(offenders).toEqual([]);
  });

  it('the key is never a NEXT_PUBLIC_ value (the build would put it in the bundle)', () => {
    const offenders = files.filter((f) => /NEXT_PUBLIC_[A-Z_]*(KEY|SECRET|ERP)/.test(f.text)).map((f) => f.path);
    expect(offenders).toEqual([]);
  });
});
