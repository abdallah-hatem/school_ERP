import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import type { ConfigService } from '@nestjs/config';
import { DatabaseService } from '../../src/database/database.service';

/** The e2e database URL (checked by setup-env.ts to be an `_e2e` database). */
export function e2eDatabaseUrl(): string {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('e2e: DATABASE_URL is required');
  return url;
}

/**
 * Why e2e code must not touch the database here, or null when it may — the same two rules as
 * setup-env.ts (which fails every spec file with them), for code that runs before it: the global
 * setup. The owner's machine runs API e2e on CI only, and only an `_e2e` database is ever written.
 */
export function e2eRefusal(): string | null {
  if (process.env.GITHUB_ACTIONS !== 'true' && existsSync(join(homedir(), '.config/school-erp/e2e-ci-only'))) {
    return 'API e2e runs on GitHub CI only on this machine';
  }
  const url = process.env.DATABASE_URL;
  if (!url) return 'DATABASE_URL is required';
  const dbName = new URL(url).pathname.replace(/^\//, '');
  return /_e2e(_\w+)?$/.test(dbName) ? null : `"${dbName}" is not an _e2e database`;
}

/**
 * A database client whose search_path is `schema` of the e2e database — for tests that build a
 * throwaway schema (e.g. replaying migrations). Disconnect it when done.
 */
export function clientForSchema(schema: string): DatabaseService {
  const url = new URL(e2eDatabaseUrl());
  url.searchParams.set('schema', schema);
  const config = { getOrThrow: () => url.toString() } as unknown as ConfigService;
  return new DatabaseService(config);
}
