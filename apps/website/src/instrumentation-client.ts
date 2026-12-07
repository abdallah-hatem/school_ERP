/*
 * Runs in the browser before the website's code (Next's client instrumentation hook).
 *
 * Error tracking (docs/ERROR_TRACKING.md), only in a build made with NEXT_PUBLIC_SENTRY_DSN: the
 * value is inlined at build time (next.config.ts sets it to '' without one), so without it this
 * whole block is dead code the build removes — nothing is downloaded, the bundle is unchanged.
 */
if (process.env.NEXT_PUBLIC_SENTRY_DSN) {
  import('./lib/error-tracking/error-tracking-client')
    .then((m) => m.startClientErrorTracking())
    .catch(() => undefined); // error tracking failing to load never affects the page
}
