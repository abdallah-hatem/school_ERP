'use client';

import { boundaryErrorFromConsole } from '@school-erp/shared/error-tracking';
import { browserInitExtras, initErrorTracking } from './error-tracking';

/*
 * The browser's error tracking (docs/ERROR_TRACKING.md). Loaded only by `src/instrumentation-client.ts`
 * in a build made with NEXT_PUBLIC_SENTRY_DSN (a dynamic import behind the inlined value): without a
 * DSN no route's bundle contains it.
 *
 * Captured: uncaught errors and unhandled rejections (the SDK's global handlers), and render crashes
 * the error boundaries catch — every boundary logs `console.error('[error-ref <code>]', error)`
 * (`shared/lib/error-reference.ts`), so this listens to that line. Nothing here can throw into the
 * page: every call is guarded.
 */

type BrowserSdk = typeof import('@sentry/browser');

let sdk: BrowserSdk | null = null;

const DSN = process.env.NEXT_PUBLIC_SENTRY_DSN;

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
        browserInitExtras(Sentry as unknown as Record<string, unknown>),
      );
      if (!on) return;
      sdk = Sentry;
      listenToErrorBoundaries();
    })
    .catch(() => undefined); // the SDK failing to load never affects the page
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
