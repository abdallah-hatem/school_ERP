import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseEnv } from 'node:util';
import { errorTestRoutesRefusal, isErrorTrackingEnvironment, type ErrorTrackingEnvironment } from '@school-erp/shared/error-tracking';

/**
 * Error tracking (docs/ERROR_TRACKING.md), read straight from the environment: the SDK is set up in
 * `src/instrument.ts`, before Nest (and its ConfigService) exists. `validateEnv` checks the same
 * variables again, so a bad value fails the boot either way.
 */
export interface ErrorTrackingConfig {
  /** GlitchTip's DSN; null = error tracking off (nothing is initialised, nothing is sent). */
  dsn: string | null;
  environment: ErrorTrackingEnvironment;
  /** The git SHA or version, set when the image is built. */
  release: string | undefined;
  /** `ERROR_TEST_ROUTES=1`: the debug routes that throw on purpose (`/__debug/errors/:kind`). */
  testRoutes: boolean;
}

const blank = (value: string | undefined) => (value === undefined || value.trim() === '' ? undefined : value.trim());

/** Throws only when the debug routes are asked for outside a named local or dev environment. */
export function errorTrackingConfig(env: Record<string, string | undefined> = process.env): ErrorTrackingConfig {
  const named = blank(env.SENTRY_ENVIRONMENT);
  // An unknown name never stops a boot (as in the web app): its events say `local`.
  const environment = isErrorTrackingEnvironment(named) ? named : 'local';
  const flag = blank(env.ERROR_TEST_ROUTES);
  // The environment must be named for the debug routes: an unset one could be prod.
  const refusal = errorTestRoutesRefusal(flag, named);
  if (refusal) throw new Error(`Invalid environment configuration — ${refusal}`);
  return {
    dsn: blank(env.SENTRY_DSN) ?? null,
    environment,
    release: blank(env.SENTRY_RELEASE),
    testRoutes: flag === '1',
  };
}

/**
 * Reads error tracking's keys (`SENTRY_*`, `ERROR_TEST_ROUTES`) from `.env` (the working
 * directory's, as ConfigModule does) into `env` before error tracking starts — `src/instrument.ts` runs before ConfigModule has loaded it, so a DSN set only in `.env`
 * would otherwise be missed. A variable already set (the real environment) is never overridden; no
 * file is fine. Returns the names it set.
 */
export function loadDotEnv(
  path: string = join(process.cwd(), '.env'),
  env: Record<string, string | undefined> = process.env,
): string[] {
  let text: string;
  try {
    text = readFileSync(path, 'utf8');
  } catch {
    // not reported: no .env file (the usual case in a container) — nothing to load.
    return [];
  }
  const set: string[] = [];
  for (const [name, value] of Object.entries(parseEnv(text))) {
    // Only error tracking's own keys: everything else is ConfigModule's to read, as before.
    if (!name.startsWith('SENTRY_') && name !== 'ERROR_TEST_ROUTES') continue;
    if (env[name] !== undefined) continue;
    env[name] = value;
    set.push(name);
  }
  return set;
}
