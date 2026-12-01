import { Logger } from '@nestjs/common';
import { assertScrubbed, errorTrackingOptions, ROUTE_TAG, type ErrorTrackingEnvironment } from '@school-erp/shared/error-tracking';

/*
 * Error tracking for the API (docs/ERROR_TRACKING.md): unhandled errors and 5xx answers, failed
 * scheduled jobs and dead outbox deliveries go to our own GlitchTip through `@sentry/nestjs`.
 *
 * Off without a DSN: the SDK is not even loaded (`require` happens only once a DSN is set), `init`
 * is never called, nothing is patched or sent — every `report…` below returns at once. On, every
 * event passes the shared scrubber (`errorTrackingOptions` → `scrubEvent`) before it leaves.
 */

type SentrySdk = typeof import('@sentry/nestjs');

/** The parts of the SDK this uses (a fake in unit tests). */
export type ErrorTrackingSdk = Pick<SentrySdk, 'init' | 'withScope' | 'captureException'>;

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

/** The longest a report waits for the user's role keys before going without them. */
export const ROLES_LOOKUP_TIMEOUT_MS = 500;

let sdk: ErrorTrackingSdk | null = null;
let rolesOf: ((userId: string) => Promise<string[]>) | null = null;
let warned = false;

/** A failure of error tracking itself is logged once, then swallowed: it never reaches the app. */
function warnOnce(what: string, e: unknown): void {
  if (warned) return;
  warned = true;
  new Logger('ErrorTracking').warn(`${what} failed; error tracking goes on without it: ${e instanceof Error ? e.message : String(e)}`);
}

function loadSdk(): SentrySdk {
  // Loaded only when a DSN is set, so a server without error tracking never loads the SDK.
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  return require('@sentry/nestjs') as SentrySdk;
}

/**
 * Starts error tracking when `config.dsn` is set — once, from `src/instrument.ts`, before Nest
 * loads. Returns whether it is on. The options always come from `errorTrackingOptions` (checked);
 * `extra` (a test's transport) can't replace any of them.
 */
export function initErrorTracking(
  config: ErrorTrackingInit,
  api?: ErrorTrackingSdk,
  extra: Record<string, unknown> = {},
): boolean {
  if (!config.dsn) {
    sdk = null;
    return false;
  }
  const options = { ...extra, ...errorTrackingOptions({ dsn: config.dsn, environment: config.environment, release: config.release }) };
  assertScrubbed(options);
  try {
    const target = api ?? loadSdk();
    target.init(options);
    sdk = target;
    return true;
  } catch (e) {
    // A broken SDK or DSN leaves error tracking off; the API starts as it would without it.
    warnOnce('Starting error tracking', e);
    sdk = null;
    return false;
  }
}

export function errorTrackingEnabled(): boolean {
  return sdk !== null;
}

/** Turns error tracking off again (tests). */
export function resetErrorTracking(): void {
  sdk = null;
  rolesOf = null;
  warned = false;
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
  } catch (e) {
    // Reporting must never break the request or the job that failed.
    warnOnce('Reporting an error', e);
  }
}

/** The role keys, or undefined when the lookup fails or takes longer than the timeout. */
async function rolesWithin(userId: string, timeoutMs: number): Promise<string[] | undefined> {
  const lookup = rolesOf;
  if (!lookup) return undefined;
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<undefined>((resolve) => {
    timer = setTimeout(() => resolve(undefined), timeoutMs);
    timer.unref();
  });
  try {
    return await Promise.race([lookup(userId).catch(() => undefined), timeout]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * `reportError` for a signed-in request: looks up the user's role keys first (only when tracking is
 * on, at most `ROLES_LOOKUP_TIMEOUT_MS`), unless `lookUpRoles` is false — the database is the
 * problem (Prisma can't connect), so asking it again would only wait. Started, never awaited.
 */
export async function reportRequestError(
  error: unknown,
  tags: Record<string, string>,
  userId: string | undefined,
  lookUpRoles = true,
): Promise<void> {
  if (!sdk) return;
  const roles = userId && lookUpRoles ? await rolesWithin(userId, ROLES_LOOKUP_TIMEOUT_MS) : undefined;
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
