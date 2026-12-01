'use client';

import { initErrorTracking } from './error-tracking';

/*
 * The browser's error tracking (docs/ERROR_TRACKING.md). `src/instrumentation-client.ts` calls
 * `startClientErrorTracking` before the app runs. Without NEXT_PUBLIC_SENTRY_DSN (inlined at build)
 * the SDK is never downloaded and every function here does nothing.
 *
 * Captured: render crashes caught by the error boundaries (`captureBoundaryError`, from
 * `useErrorReference`), and — by the SDK's global handlers — uncaught errors and unhandled promise
 * rejections. Tracing and replay stay off (no sample rate, no replay integration).
 */

type BrowserSdk = typeof import('@sentry/nextjs');

let sdk: BrowserSdk | null = null;
/** Set before the SDK finished loading: applied once it has. */
let pendingUser: { id: string; roles: string[] } | null | undefined;

const DSN = process.env.NEXT_PUBLIC_SENTRY_DSN;

export function startClientErrorTracking(): void {
  if (!DSN) return;
  void import('@sentry/nextjs').then((Sentry) => {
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
  });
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
  api.setUser(user);
  // GlitchTip keeps only a user's id (of what we send): the role keys go in a tag too.
  api.setTag('user_roles', user ? user.roles.join(',') || '-' : undefined);
}

/**
 * A crash an error boundary caught, with the reference code the screen shows. An error carrying a
 * `digest` came from the server, which reported it already (`onRequestError`): not sent twice.
 */
export function captureBoundaryError(error: Error & { digest?: string }, reference: string): void {
  if (!sdk || error.digest) return;
  const api = sdk;
  api.withScope((scope) => {
    scope.setTags({ reference, boundary: 'error-boundary' });
    api.captureException(error);
  });
}
