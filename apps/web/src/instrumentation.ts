import type { Instrumentation } from 'next';
import { captureServerError, debugRoutesEnabled, initErrorTracking, nodeInitExtras, serverErrorTrackingEnv } from '@/lib/error-tracking/error-tracking';

/**
 * One line per server error, carrying the `digest` the error screen shows as its reference code, so
 * support finds the error from the code a person quotes: `docker logs <web> | grep <code>`
 * (docs/ARCHITECTURE.md → Error pages). Next prints the error itself (message, stack) with the same
 * `digest`, so this line doesn't repeat the message. The path is logged without its query (it can
 * hold search terms).
 */
export function errorLogLine(
  err: unknown,
  request: { path: string; method: string },
  context: { routePath: string; routeType: string },
): string {
  const digest = typeof err === 'object' && err !== null && 'digest' in err ? String(err.digest) : undefined;
  return JSON.stringify({
    level: 'error',
    msg: 'web request error',
    digest,
    method: request.method,
    path: request.path.split('?')[0],
    route: context.routePath,
    type: context.routeType,
  });
}

type ServerSdk = typeof import('@sentry/node');

/** Set by `register` when error tracking is on (a DSN is set). */
let sentry: ServerSdk | null = null;
/** A failure of error tracking itself is logged once. */
let reportFailed = false;

/**
 * Runs once when the web server starts. Refuses to start with ERROR_TEST_ROUTES=1 outside local or
 * dev; starts error tracking (docs/ERROR_TRACKING.md) only with a DSN, in the Node runtime, with
 * `@sentry/node` opt-in only — otherwise the SDK isn't even loaded. (Not `@sentry/nextjs`: its
 * server init adds a `Server-Timing` header to every response.)
 */
export async function register(): Promise<void> {
  try {
    debugRoutesEnabled(process.env);
  } catch (refusal) {
    console.error(String(refusal));
    // Stop the server (Node runtime); Next alone would keep running and answer every page with 500.
    if (process.env.NEXT_RUNTIME === 'nodejs') (globalThis as { process?: { exit?: (code: number) => void } }).process?.exit?.(1);
    throw refusal;
  }
  const env = serverErrorTrackingEnv(process.env);
  // The Node runtime only (Next's documented pattern: the edge build drops this block).
  if (process.env.NEXT_RUNTIME === 'nodejs' && env.dsn) {
    try {
      const Sentry = await import('@sentry/node');
      if (initErrorTracking(Sentry, env, nodeInitExtras(Sentry as unknown as Record<string, unknown>))) sentry = Sentry;
    } catch (e) {
      // A broken SDK or DSN leaves error tracking off; the server starts as it would without it.
      console.warn(`Error tracking not started: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
}

/**
 * Every error in a server component, a server action, a route handler or the proxy: logged as
 * before, then — when tracking is on — reported (`captureServerError`: the route template, never the
 * raw path; queued, sent in the background, never awaited here).
 */
export const onRequestError: Instrumentation.onRequestError = (err, request, context) => {
  console.error(errorLogLine(err, request, context));
  const api = sentry;
  if (!api) return;
  if (!captureServerError(api, err, request, context) && !reportFailed) {
    reportFailed = true;
    console.warn('Error tracking failed to report; going on without it');
  }
};
