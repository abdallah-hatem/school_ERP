import * as Sentry from '@sentry/nestjs';
import { assertScrubbed, errorTrackingOptions, ROUTE_TAG, type ErrorTrackingEnvironment } from '@school-erp/shared';

/*
 * Error tracking for the API (docs/ERROR_TRACKING.md): unhandled errors and 5xx answers, failed
 * scheduled jobs and dead outbox deliveries go to our own GlitchTip through `@sentry/nestjs`.
 *
 * Off without a DSN: `init` is never called, so the SDK patches nothing, keeps no hooks and sends
 * nothing — every `report…` below returns at once. On, every event passes the shared scrubber
 * (`errorTrackingOptions` → `scrubEvent`) before it leaves.
 */

/** The parts of the SDK this uses (a fake in unit tests). */
export type ErrorTrackingSdk = Pick<typeof Sentry, 'init' | 'withScope' | 'captureException'>;

export interface ErrorTrackingInit {
  dsn: string | null;
  environment: ErrorTrackingEnvironment;
  release: string | undefined;
}

/** Who was signed in when it failed: their id and role keys, nothing else. */
export interface ReportedUser {
  id: string;
  roles?: string[];
}

export interface ErrorReport {
  /** Searchable tags: `error_code`, `route` (the template), `status_code`, `job`, … */
  tags: Record<string, string>;
  user?: ReportedUser;
}

let sdk: ErrorTrackingSdk | null = null;
let rolesOf: ((userId: string) => Promise<string[]>) | null = null;

/**
 * Starts error tracking when `config.dsn` is set — once, from `src/instrument.ts`, before Nest
 * loads. Returns whether it is on. The options always come from `errorTrackingOptions` (checked).
 */
export function initErrorTracking(config: ErrorTrackingInit, api: ErrorTrackingSdk = Sentry): boolean {
  if (!config.dsn) {
    sdk = null;
    return false;
  }
  const options = errorTrackingOptions({ dsn: config.dsn, environment: config.environment, release: config.release });
  assertScrubbed(options);
  api.init(options);
  sdk = api;
  return true;
}

export function errorTrackingEnabled(): boolean {
  return sdk !== null;
}

/** Turns error tracking off again (tests). */
export function resetErrorTracking(): void {
  sdk = null;
  rolesOf = null;
}

/**
 * How to find a user's role keys for the report. core/permissions registers it on start (common
 * can't import core); without it a report carries the user id alone.
 */
export function registerErrorUserRoles(resolver: (userId: string) => Promise<string[]>): void {
  rolesOf = resolver;
}

/** Sends one error with its tags and user. Never throws; a no-op when tracking is off. */
export function reportError(error: unknown, report: ErrorReport): void {
  const api = sdk;
  if (!api) return;
  try {
    api.withScope((scope) => {
      scope.setTags(report.tags);
      if (report.user) {
        scope.setUser({ id: report.user.id, ...(report.user.roles ? { roles: report.user.roles } : {}) });
        // GlitchTip keeps only a user's id (of what we send): the role keys go in a tag too.
        if (report.user.roles) scope.setTags({ user_roles: report.user.roles.join(',') || '-' });
      }
      api.captureException(error);
    });
  } catch {
    // Reporting must never break the request or the job that failed.
  }
}

/**
 * `reportError` for a signed-in request: looks up the user's role keys first (only when tracking is
 * on). Started, never awaited by the caller.
 */
export async function reportRequestError(
  error: unknown,
  tags: Record<string, string>,
  userId: string | undefined,
): Promise<void> {
  if (!sdk) return;
  let roles: string[] | undefined;
  if (userId && rolesOf) {
    try {
      roles = await rolesOf(userId);
    } catch {
      roles = undefined;
    }
  }
  reportError(error, { tags, ...(userId ? { user: { id: userId, ...(roles ? { roles } : {}) } } : {}) });
}

/** Only server faults are reported: a 4xx is an expected refusal (a `CodedException`), never sent. */
export function isReportedStatus(status: number): boolean {
  return status >= 500;
}

/**
 * The route template a request matched (`/hr/employees/:id`), never the raw URL with its ids and
 * query. Unknown (no route matched) → `unmatched`.
 */
export function routeTemplateOf(req: { baseUrl?: string; route?: { path?: unknown } }): string {
  const path = req.route?.path;
  if (typeof path !== 'string') return 'unmatched';
  return `${req.baseUrl ?? ''}${path}` || '/';
}

export { ROUTE_TAG };
