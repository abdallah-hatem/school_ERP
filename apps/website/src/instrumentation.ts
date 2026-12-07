import type { Instrumentation } from 'next';
import {
  captureServerError,
  initErrorTracking,
  nodeInitExtras,
  serverErrorTrackingEnv,
  setServerMessageCapture,
} from '@/lib/error-tracking/error-tracking';

/**
 * One line per server error, carrying the `digest` the error screen shows as its reference code, so
 * support finds the error from the code a person quotes. The path is logged without its query.
 */
export function errorLogLine(
  err: unknown,
  request: { path: string; method: string },
  context: { routePath: string; routeType: string },
): string {
  const digest = typeof err === 'object' && err !== null && 'digest' in err ? String(err.digest) : undefined;
  return JSON.stringify({
    level: 'error',
    msg: 'website request error',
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
 * Runs once when the server starts: error tracking (docs/ERROR_TRACKING.md) only with a DSN, in the
 * Node runtime, `@sentry/node` opt-in only — otherwise the SDK isn't even loaded.
 */
export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    // A switch with a value it doesn't know stops the website here, not quietly at the first visitor.
    const { trustCloudflare } = await import('@/lib/security/visitor-ip');
    try {
      trustCloudflare(process.env);
    } catch (e) {
      console.error(JSON.stringify({ level: 'error', msg: e instanceof Error ? e.message : String(e) }));
      process.exit(1);
    }
    // The visitor's own socket address for `visitorIp` when no trusted proxy is in front.
    const { installSocketPeerHeader } = await import('@/lib/security/socket-peer');
    installSocketPeerHeader();
  }
  const env = serverErrorTrackingEnv(process.env);
  if (process.env.NEXT_RUNTIME === 'nodejs' && env.dsn) {
    try {
      const Sentry = await import('@sentry/node');
      if (initErrorTracking(Sentry, env, nodeInitExtras(Sentry as unknown as Record<string, unknown>))) {
        sentry = Sentry;
        // Messages the server reports on its own (the ERP unavailable, `lib/erp/erp.ts`), codes only.
        setServerMessageCapture((message, tags) =>
          Sentry.withScope((scope) => {
            scope.setTags(tags);
            Sentry.captureMessage(message, 'error');
          }),
        );
      }
    } catch (e) {
      // A broken SDK or DSN leaves error tracking off; the server starts as it would without it.
      console.warn(`Error tracking not started: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
}

/** Every error in a server component, route handler or the proxy: logged, then reported when on. */
export const onRequestError: Instrumentation.onRequestError = (err, request, context) => {
  console.error(errorLogLine(err, request, context));
  const api = sentry;
  if (!api) return;
  // An unavailable ERP was reported once already, with its reason (`reportErpProblem`).
  if (err instanceof Error && err.name === 'ErpError') return;
  if (!captureServerError(api, err, request, context) && !reportFailed) {
    reportFailed = true;
    console.warn('Error tracking failed to report; going on without it');
  }
};
