import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { e2eDatabaseUrl } from '../helpers/setup-db';
import { ALLOW_LIST } from './allow-list';
import { runLogPath, type RunLogLine } from './count-rows';
import { deadEntries } from './guard';

const TEST_DIR = join(__dirname, '..');

/** Every API e2e spec file (the e2e config's testRegex), relative to apps/api. */
function allSpecFiles(): string[] {
  return readdirSync(TEST_DIR, { recursive: true, encoding: 'utf8' })
    .filter((f) => f.endsWith('.e2e-spec.ts'))
    .map((f) => join('test', f));
}

/**
 * After a full run (every spec file reported to the log), an allow-list entry whose table no file
 * changed is dead: the run fails until it's removed. A partial run (the "Changed tests" job, a path
 * filter) can't tell, so it checks nothing.
 */
export default function rowGuardGlobalTeardown(): void {
  let url: string;
  try {
    url = e2eDatabaseUrl();
  } catch {
    return; // no DATABASE_URL: setup-env.ts already failed every spec file
  }
  const log = runLogPath(url, tmpdir());
  if (!existsSync(log)) return;
  const lines = readFileSync(log, 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((l) => JSON.parse(l) as RunLogLine);
  const reported = new Set(lines.map((l) => l.file));
  if (!allSpecFiles().every((f) => reported.has(f))) return;
  const dead = deadEntries(
    ALLOW_LIST,
    lines.flatMap((l) => l.allowedChanged),
  );
  if (dead.length) {
    throw new Error(
      `Row guard: no spec file changed ${dead.map((e) => `"${e.table}"`).join(', ')} in this full run — ` +
        'remove the dead entries from test/row-guard/allow-list.ts.',
    );
  }
}
