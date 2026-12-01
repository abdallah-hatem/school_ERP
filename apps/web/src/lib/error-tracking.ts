import {
  assertScrubbed,
  errorTestRoutesRefusal,
  errorTrackingOptions,
  isErrorTrackingEnvironment,
  type ErrorTrackingSettings,
} from '@school-erp/shared/error-tracking';

/*
 * (Imports `@school-erp/shared/error-tracking`, not the barrel: the browser loads this before the
 * app, and the barrel builds zod schemas — see `src/lib/zod-jitless.ts`.)
 *
 * Error tracking for the web app (docs/ERROR_TRACKING.md), shared by the browser
 * (`src/instrumentation-client.ts`) and the server (`src/instrumentation.ts`). Pure apart from the
 * SDK passed in, so it is tested alone.
 *
 * Off without a DSN: the SDK isn't even loaded (the callers import it only when a DSN is set),
 * nothing is initialised and nothing is sent. On, every event passes the shared scrubber.
 */

export interface ErrorTrackingEnv {
  dsn?: string;
  environment?: string;
  release?: string;
}

const blank = (value: string | undefined) => (value === undefined || value.trim() === '' ? undefined : value.trim());

/** The settings, or null when there is no DSN (tracking off). An unknown environment name → `local`. */
export function errorTrackingSettings(env: ErrorTrackingEnv): ErrorTrackingSettings | null {
  const dsn = blank(env.dsn);
  if (!dsn) return null;
  const environment = blank(env.environment);
  return {
    dsn,
    environment: isErrorTrackingEnvironment(environment) ? environment : 'local',
    release: blank(env.release),
  };
}

/** What the SDK must offer to be initialised (a fake in unit tests). */
export interface InitSdk {
  init(options: never): unknown;
}

/**
 * Initialises the SDK with the shared options (the scrubber) plus `extra` — which can't replace the
 * scrubber: `assertScrubbed` checks the merged options. Returns whether tracking is on.
 */
export function initErrorTracking(sdk: InitSdk, env: ErrorTrackingEnv, extra: Record<string, unknown> = {}): boolean {
  const settings = errorTrackingSettings(env);
  if (!settings) return false;
  const options = { ...extra, ...errorTrackingOptions(settings) };
  assertScrubbed(options);
  sdk.init(options as never);
  return true;
}

/** The web server's own settings: its runtime env first, the build-time public ones as fallback. */
export function serverErrorTrackingEnv(env: Record<string, string | undefined>): ErrorTrackingEnv {
  return {
    dsn: env.SENTRY_DSN ?? env.NEXT_PUBLIC_SENTRY_DSN,
    environment: env.SENTRY_ENVIRONMENT ?? env.NEXT_PUBLIC_SENTRY_ENVIRONMENT,
    release: env.SENTRY_RELEASE ?? env.NEXT_PUBLIC_SENTRY_RELEASE,
  };
}

/**
 * `ERROR_TEST_ROUTES=1` turns on the page that breaks things on purpose (`/__debug/errors`), only on
 * local or dev (named — an unset environment could be prod). Throws at start-up anywhere else.
 */
export function debugRoutesEnabled(env: Record<string, string | undefined>): boolean {
  const flag = blank(env.ERROR_TEST_ROUTES);
  const refusal = errorTestRoutesRefusal(flag, blank(serverErrorTrackingEnv(env).environment));
  if (refusal) throw new Error(refusal);
  return flag === '1';
}

/** The DSN's origin, for the pages' CSP `connect-src` (the browser posts its events there). */
export function errorTrackingOrigin(dsn: string | undefined): string | null {
  const value = blank(dsn);
  if (!value) return null;
  try {
    return new URL(value).origin;
  } catch {
    return null;
  }
}
