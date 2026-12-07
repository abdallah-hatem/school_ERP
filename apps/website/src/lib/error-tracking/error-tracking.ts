import {
  assertScrubbed,
  browserIntegrations,
  errorTrackingOptions,
  isErrorTrackingEnvironment,
  nodeIntegrations,
  type ErrorTrackingSettings,
} from '@school-erp/shared/error-tracking';

/*
 * Error tracking for the website (docs/ERROR_TRACKING.md), started the same way as `apps/web`:
 * `@sentry/node` on the server (`src/instrumentation.ts`) and `@sentry/browser` in the browser
 * (`src/instrumentation-client.ts`), opt-in integrations only, every event through the shared
 * scrubber. Its own GlitchTip project and DSN.
 *
 * Off without a DSN: the SDK isn't even loaded (the callers import it only when a DSN is set),
 * nothing is initialised and nothing is sent. The website has no signed-in users, so events carry
 * no user at all. (Imports `@school-erp/shared/error-tracking`, not the barrel, which builds zod
 * schemas.)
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

/** What the server passes to `@sentry/node`'s init beyond the shared options: nothing instrumented. */
export function nodeInitExtras(sdk: Record<string, unknown>): Record<string, unknown> {
  return { integrations: nodeIntegrations(sdk), skipOpenTelemetrySetup: true, registerEsmLoaderHooks: false };
}

/**
 * Where the browser posts its error reports: the website's own origin (`app/error-reports/route.ts`),
 * which forwards them to GlitchTip from the server (`lib/error-tracking/error-tunnel.ts`). So the pages' CSP stays
 * `connect-src 'self'` and no browser ever talks to GlitchTip.
 */
export const ERROR_TUNNEL_PATH = '/error-reports';

/** What the browser passes to `@sentry/browser`'s init beyond the shared options: opt-in only, the tunnel. */
export function browserInitExtras(sdk: Record<string, unknown>): Record<string, unknown> {
  return { integrations: browserIntegrations(sdk), tunnel: ERROR_TUNNEL_PATH };
}

/** The scope and capture calls a server error report needs (the real SDK, or a fake in tests). */
interface CaptureSdk {
  withScope(callback: (scope: { setTags(tags: Record<string, string>): unknown }) => void): unknown;
  captureException(error: unknown): unknown;
}

/**
 * Reports an error from `onRequestError`: tagged with the route template (`/[locale]/careers`) —
 * never the raw path or its query — and the digest the error screen shows. Never throws.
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

/** The server's own settings: its runtime env first, the build-time public ones as fallback. */
export function serverErrorTrackingEnv(env: Record<string, string | undefined>): ErrorTrackingEnv {
  return {
    dsn: env.SENTRY_DSN ?? env.NEXT_PUBLIC_SENTRY_DSN,
    environment: env.SENTRY_ENVIRONMENT ?? env.NEXT_PUBLIC_SENTRY_ENVIRONMENT,
    release: env.SENTRY_RELEASE ?? env.NEXT_PUBLIC_SENTRY_RELEASE,
  };
}

/** A message the server reports (the ERP unavailable): the tags carry codes only. */
type MessageCapture = (message: string, tags: Record<string, string>) => void;

// On `globalThis`: `src/instrumentation.ts` and the route bundles are built apart, and both must see it.
const CAPTURE = Symbol.for('school-erp.website.capture-message');

/** Set by `src/instrumentation.ts` once the server's SDK is initialised (through `initErrorTracking`). */
export function setServerMessageCapture(capture: MessageCapture | null): void {
  (globalThis as Record<symbol, unknown>)[CAPTURE] = capture;
}

/** Reports a message when server error tracking is on; false when off or failing. Never throws. */
export function captureServerMessage(message: string, tags: Record<string, string>): boolean {
  const capture = (globalThis as Record<symbol, unknown>)[CAPTURE] as MessageCapture | null | undefined;
  if (!capture) return false;
  try {
    capture(message, tags);
    return true;
  } catch {
    return false;
  }
}
