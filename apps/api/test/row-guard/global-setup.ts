import { rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { e2eDatabaseUrl } from '../helpers/setup-db';
import { runLogPath } from './count-rows';

/** Starts the run's row-guard log afresh (environment.ts appends a line per spec file). */
export default function rowGuardGlobalSetup(): void {
  let url: string;
  try {
    url = e2eDatabaseUrl();
  } catch {
    return; // no DATABASE_URL: setup-env.ts fails every spec file with the reason
  }
  rmSync(runLogPath(url, tmpdir()), { force: true });
}
