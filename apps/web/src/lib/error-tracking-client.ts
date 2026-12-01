'use client';

import { initErrorTracking } from './error-tracking';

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
 */

type BrowserSdk = typeof import('@sentry/nextjs');

let sdk: BrowserSdk | null = null;
/** Set before the SDK finished loading: applied once it has. */
let pendingUser: { id: string; roles: string[] } | null | undefined;

const DSN = process.env.NEXT_PUBLIC_SENTRY_DSN;
const REFERENCE_LINE = /^\[error-ref ([\w-]+)\]$/;

export function startClientErrorTracking(): void {
  if (!DSN) return;
  import('@sentry/nextjs')
    .then((Sentry) => {
      const on = initErrorTracking(
        Sentry,
        {
          dsn: DSN,
          environment: process.env.NEXT_PUBLIC_SENTRY_ENVIRONMENT,
          release: process.env.NEXT_PUBLIC_SENTRY_RELEASE,
        },
        {
          // No session pings: GlitchTip tracks errors, and a session per page view is noise.
          integrations: (defaults: { name: string }[]) => defaults.filter((i) => i.name !== 'BrowserSession'),
        },
      );
      if (!on) return;
      sdk = Sentry;
      if (pendingUser !== undefined) applyUser(Sentry, pendingUser);
      listenToErrorBoundaries();
    })
    .catch(() => undefined); // the SDK failing to load never affects the page
}

export function clientErrorTrackingOn(): boolean {
  return Boolean(DSN);
}

/** The signed-in person on every later event: their id and role keys, nothing else. */
export function setErrorTrackingUser(user: { id: string; roles: string[] } | null): void {
  if (sdk) applyUser(sdk, user);
  else pendingUser = user;
}

function applyUser(api: BrowserSdk, user: { id: string; roles: string[] } | null): void {
  try {
    api.setUser(user);
    // GlitchTip keeps only a user's id (of what we send): the role keys go in a tag too.
    api.setTag('user_roles', user ? user.roles.join(',') || '-' : undefined);
  } catch {
    // never affects the page
  }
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
      const match = typeof args[0] === 'string' ? REFERENCE_LINE.exec(args[0]) : null;
      if (match?.[1] && args[1] instanceof Error) captureBoundaryError(args[1], match[1]);
    } catch {
      // never affects the page
    }
    original(...args);
  };
}
