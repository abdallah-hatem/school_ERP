import {
  assertScrubbed,
  browserIntegrations,
  errorTestRoutesRefusal,
  errorTrackingOptions,
  isErrorTrackingEnvironment,
  nodeIntegrations,
  type ErrorTrackingSettings,
} from '@school-erp/shared/error-tracking';

/*
 * (Imports `@school-erp/shared/error-tracking`, not the barrel, which builds zod schemas.)
 *
 * SDKs: `@sentry/node` on the web server and `@sentry/browser` in the browser — not
 * `@sentry/nextjs`, whose server `init` adds a `Server-Timing` header to every response and whose
 * defaults instrument fetch and add tracing headers. Both are opt-in only (`defaultIntegrations:
 * false` plus the shared lists); source maps are uploaded with sentry-cli (scripts/).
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

/** What the web server passes to `@sentry/node`'s init beyond the shared options: opt-in, nothing instrumented. */
export function nodeInitExtras(sdk: Record<string, unknown>): Record<string, unknown> {
  return { integrations: nodeIntegrations(sdk), skipOpenTelemetrySetup: true, registerEsmLoaderHooks: false };
}

/** What the browser passes to `@sentry/browser`'s init beyond the shared options: opt-in only. */
export function browserInitExtras(sdk: Record<string, unknown>): Record<string, unknown> {
  return { integrations: browserIntegrations(sdk) };
}

/** The scope and capture calls a server error report needs (the real SDK, or a fake in tests). */
interface CaptureSdk {
  withScope(callback: (scope: { setTags(tags: Record<string, string>): unknown }) => void): unknown;
  captureException(error: unknown): unknown;
}

/**
 * Reports an error from `onRequestError` (a server component, a server action, a route handler):
 * tagged with the route template (`/[locale]/employees/[id]`) — never the raw path or its query —
 * and the digest the error screen shows. Sends in the background; never throws.
 */
export function captureServerError(
  api: CaptureSdk,
  err: unknown,
  request: { method: string },
  context: { routePath: string; routeType: string },
): boolean {
  try {
    const digest = typeof err === 'object' && err !== null && 'digest' in err ? String(err.digest) : undefined;
    api.withScope((scope) => {
      scope.setTags({
        route: context.routePath,
        route_type: context.routeType,
        method: request.method,
        ...(digest ? { reference: digest } : {}),
      });
      api.captureException(err);
    });
    return true;
  } catch {
    return false;
  }
}

/** Who is signed in, as error tracking may know it: the id and the role keys, nothing else. */
export interface TrackedUser {
  id: string;
  roles: string[];
}

/** What `/api/error-tracking/user` answers for a session: the id and role keys, or null signed out. */
export function errorTrackingUser(session: { id: string; roles: { key: string }[] } | null): TrackedUser | null {
  return session ? { id: session.id, roles: session.roles.map((r) => r.key) } : null;
}

/** The path the browser asks for the signed-in user when it reports an error (only with a DSN). */
export const ERROR_TRACKING_USER_PATH = '/api/error-tracking/user';

/**
 * A browser event processor: adds who was signed in when the error happened — `user: { id }` and the
 * `user_roles` tag, never a name, email or IP — asked fresh for each event (`fetchUser`), so after
 * sign-out events carry no user. Runs only in a build with a DSN; a failed lookup leaves the event
 * without a user. The scrubber still runs after it (beforeSend).
 */
export function signedInUserProcessor(fetchUser: () => Promise<TrackedUser | null>) {
  return async <E extends { user?: unknown; tags?: Record<string, unknown> }>(event: E): Promise<E> => {
    let user: TrackedUser | null = null;
    try {
      user = await fetchUser();
    } catch {
      user = null;
    }
    const out = { ...event };
    if (user && typeof user.id === 'string') {
      out.user = { id: user.id };
      out.tags = { ...event.tags, user_roles: (Array.isArray(user.roles) ? user.roles : []).join(',') || '-' };
    } else {
      delete out.user;
    }
    return out;
  };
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
