'use client';

import { boundaryErrorFromConsole } from '@school-erp/shared/error-tracking';
import {
  browserInitExtras,
  ERROR_TRACKING_USER_PATH,
  initErrorTracking,
  signedInUserProcessor,
  type TrackedUser,
} from './error-tracking';

/*
 * The browser's error tracking (docs/ERROR_TRACKING.md). Loaded only by `src/instrumentation-client.ts`
 * in a build made with NEXT_PUBLIC_SENTRY_DSN (a dynamic import behind the inlined value), and by the
 * debug page. Without a DSN no route's bundle contains it.
 *
 * Captured: uncaught errors and unhandled promise rejections (the SDK's global handlers), and render
 * crashes the error boundaries catch. Those never reach a global handler; every boundary logs them
 * as `console.error('[error-ref <code>]', error)` (`useErrorReference`), so this listens to that line
 * rather than adding anything to the boundaries — they stay exactly as they are. Tracing and replay
 * stay off. Nothing here can throw into the page: every call is guarded.
 *
 * Who hit the error: each event asks the web server who is signed in (`/api/error-tracking/user`,
 * the session cookie travels with it) and carries `user: { id }` plus the `user_roles` tag — no
 * component, prop or layout change, and after sign-out the answer is "nobody".
 */

type BrowserSdk = typeof import('@sentry/browser');

let sdk: BrowserSdk | null = null;

const DSN = process.env.NEXT_PUBLIC_SENTRY_DSN;

/** The signed-in user from the web server (null signed out); gives up after 2 s. */
export function fetchSignedInUser(): Promise<TrackedUser | null> {
  return fetch(ERROR_TRACKING_USER_PATH, { cache: 'no-store', signal: AbortSignal.timeout(2000) })
    .then((res) => (res.ok ? (res.json() as Promise<TrackedUser | null>) : null))
    .catch(() => null);
}

export function startClientErrorTracking(): void {
  if (!DSN) return;
  import('@sentry/browser')
    .then((Sentry) => {
      const on = initErrorTracking(
        Sentry,
        {
          dsn: DSN,
          environment: process.env.NEXT_PUBLIC_SENTRY_ENVIRONMENT,
          release: process.env.NEXT_PUBLIC_SENTRY_RELEASE,
        },
        // Opt-in only: uncaught errors and rejections, linked causes, the page URL — no tracing,
        // breadcrumbs, sessions or wrapped timers / listeners.
        browserInitExtras(Sentry as unknown as Record<string, unknown>),
      );
      if (!on) return;
      sdk = Sentry;
      Sentry.addEventProcessor(signedInUserProcessor(fetchSignedInUser) as Parameters<BrowserSdk['addEventProcessor']>[0]);
      listenToErrorBoundaries();
    })
    .catch(() => undefined); // the SDK failing to load never affects the page
}

export function clientErrorTrackingOn(): boolean {
  return Boolean(DSN);
}

/**
 * A crash an error boundary caught, with the reference code the screen shows. An error carrying a
 * `digest` came from the server, which reported it already (`onRequestError`): not sent twice.
 */
export function captureBoundaryError(error: Error & { digest?: string }, reference: string): void {
  const api = sdk;
  if (!api || error.digest) return;
  try {
    api.withScope((scope) => {
      scope.setTags({ reference, boundary: 'error-boundary' });
      api.captureException(error);
    });
  } catch {
    // never affects the page
  }
}

/** Wraps `console.error` once: the `[error-ref …]` line of a boundary is captured, then logged as before. */
function listenToErrorBoundaries(): void {
  const original = console.error.bind(console);
  console.error = (...args: unknown[]) => {
    try {
      const found = boundaryErrorFromConsole(args);
      if (found) captureBoundaryError(found.error, found.reference);
    } catch {
      // never affects the page
    }
    original(...args);
  };
}
