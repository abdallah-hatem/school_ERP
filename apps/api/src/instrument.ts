/*
 * Loaded first by main.ts, before Nest and the app's modules (the Sentry SDK must start before what
 * it watches is loaded). Error tracking (docs/ERROR_TRACKING.md) is on only when SENTRY_DSN is set;
 * this also refuses to boot when ERROR_TEST_ROUTES=1 on testing or prod.
 */
import { initErrorTracking } from './common/error-tracking';
import { errorTrackingConfig } from './config/error-tracking';

initErrorTracking(errorTrackingConfig());
