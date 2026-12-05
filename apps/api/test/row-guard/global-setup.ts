import { rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { clientForSchema, e2eDatabaseUrl, e2eRefusal } from '../helpers/setup-db';
import { ensureTestUser } from '../helpers/test-user';
import { runLogPath } from './count-rows';

/**
 * Before any spec file: starts the run's row-guard log afresh (environment.ts appends a line per
 * file) and makes the shared test user, so it's part of the database every file starts from.
 */
export default async function rowGuardGlobalSetup(): Promise<void> {
  // Refused here (no DATABASE_URL, not an _e2e database, CI-only machine): setup-env.ts fails every
  // spec file with the reason, so there's nothing to prepare.
  if (e2eRefusal()) return;
  const url = e2eDatabaseUrl();
  rmSync(runLogPath(url, tmpdir()), { force: true });
  const db = clientForSchema(new URL(url).searchParams.get('schema') ?? 'public');
  try {
    await ensureTestUser(db);
  } finally {
    await db.$disconnect();
  }
}
