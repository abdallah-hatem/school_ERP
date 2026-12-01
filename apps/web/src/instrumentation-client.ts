/*
 * Runs in the browser before the app's code (Next's client instrumentation hook). The imports run in
 * this order — keep `zod-jitless` first: it must configure zod before any schema is built.
 */
import '@/lib/zod-jitless';
import { startClientErrorTracking } from '@/lib/error-tracking-client';

// Error tracking (docs/ERROR_TRACKING.md): only with NEXT_PUBLIC_SENTRY_DSN set at build.
startClientErrorTracking();
