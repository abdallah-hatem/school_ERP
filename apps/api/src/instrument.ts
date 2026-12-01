/*
 * Loaded first by main.ts, before Nest and the app's modules (the Sentry SDK must start before what
 * it watches is loaded). Error tracking (docs/ERROR_TRACKING.md) is on only when SENTRY_DSN is set;
 * this also refuses to boot when ERROR_TEST_ROUTES=1 on testing or prod.
 */
import { initErrorTracking } from './common/error-tracking';
import { errorTrackingConfig, loadDotEnv } from './config/error-tracking';

// ConfigModule reads `.env` only later; error tracking needs SENTRY_DSN now (real env vars win).
loadDotEnv();
initErrorTracking(errorTrackingConfig());
