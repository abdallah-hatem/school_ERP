import { Logger } from '@nestjs/common';
import {
  assertScrubbed,
  errorTrackingOptions,
  nodeIntegrations,
  ROUTE_TAG,
  type ErrorTrackingEnvironment,
} from '@school-erp/shared/error-tracking';

/*
 * Error tracking for the API (docs/ERROR_TRACKING.md): unhandled errors and 5xx answers, failed
 * scheduled jobs and dead outbox deliveries go to our own GlitchTip through `@sentry/node`.
 *
 * Off without a DSN: the SDK is not even loaded (`require` happens only once a DSN is set), `init`
 * is never called, nothing is patched or sent — every `report…` below returns at once. On, it is
 * opt-in only (`defaultIntegrations: false` plus NODE_INTEGRATIONS, no OpenTelemetry, no loader
 * hooks): nothing in the process is patched — no `http`, `fetch` or console instrumentation, no
 * trace headers, no process handlers — and every event passes the shared scrubber.
 */

type SentrySdk = typeof import('@sentry/node');

/** The parts of the SDK this uses (a fake in unit tests). */
export type ErrorTrackingSdk = Pick<SentrySdk, 'init' | 'withScope' | 'captureException'> & Partial<SentrySdk>;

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
  // eslint-disable-next-line @typescript-eslint/no-require-imports -- loaded only when a DSN is set, so a server without error tracking never loads the SDK
  return require('@sentry/node') as SentrySdk;
}

/** Node-only options: no OpenTelemetry setup and no ESM loader hooks (nothing is instrumented). */
const NODE_ONLY = { skipOpenTelemetrySetup: true, registerEsmLoaderHooks: false } as const;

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
  try {
    const target = api ?? loadSdk();
    const options = {
      ...extra,
      ...NODE_ONLY,
      ...errorTrackingOptions({ dsn: config.dsn, environment: config.environment, release: config.release }),
      integrations: api ? [] : nodeIntegrations(target),
    };
    assertScrubbed(options);
    target.init(options as Parameters<SentrySdk["init"]>[0]);
    sdk = target;
    watchCrashes(target);
    new Logger('ErrorTracking').log(`Error tracking on (environment ${config.environment})`);
    return true;
  } catch (e) {
    // not reported: error tracking itself failed to start — it stays off and the API starts as it
    // would without it (logged once).
    warnOnce('Starting error tracking', e);
    sdk = null;
    return false;
  }
}

let watchingCrashes = false;

/**
 * Process crashes (an uncaught exception, an unhandled rejection Node turns into one) are reported
 * through `uncaughtExceptionMonitor`: a monitor only looks — Node still prints the error and exits
 * exactly as it would without it (same exit code, same moment). The event is handed to the SDK;
 * whether it leaves before the process ends is best effort, never at the cost of delaying the exit.
 */
function watchCrashes(api: ErrorTrackingSdk): void {
  if (watchingCrashes) return;
  watchingCrashes = true;
  process.on('uncaughtExceptionMonitor', (error, origin) => {
    try {
      api.withScope((scope) => {
        scope.setTags({ error_code: 'PROCESS_CRASH', origin });
        api.captureException(error);
      });
    } catch {
      // not reported: the reporter itself failed; it never affects the crash.
    }
  });
}

export function errorTrackingEnabled(): boolean {
  return sdk !== null;
}

/** Turns error tracking off again (tests). */
export function resetErrorTracking(): void {
  sdk = null;
  rolesOf = null;
  warned = false;
  lookingUp = false;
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
    // not reported: reporting itself failed — it must never break the request or the job that
    // failed (logged once).
    warnOnce('Reporting an error', e);
  }
}

/** A role lookup is running: at most one at a time, so a burst of errors never queues queries. */
let lookingUp = false;

/** The role keys, or undefined when the lookup fails, takes longer than the timeout, or another is running. */
async function rolesWithin(userId: string, timeoutMs: number): Promise<string[] | undefined> {
  const lookup = rolesOf;
  if (!lookup || lookingUp) return undefined;
  lookingUp = true;
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<undefined>((resolve) => {
    // eslint-disable-next-line local/no-stray-timers -- a wait timeout: the report stops waiting for the roles, no work runs
    timer = setTimeout(() => resolve(undefined), timeoutMs);
    timer.unref();
  });
  const pending = lookup(userId)
    // not reported: without the roles the report goes with the user id alone.
    .catch(() => undefined)
    // The slot frees when the lookup itself ends, not when the report stops waiting for it.
    .finally(() => {
      lookingUp = false;
    });
  try {
    return await Promise.race([pending, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * `reportError` for a signed-in request: looks up the user's role keys first (only when tracking is
 * on, at most `ROLES_LOOKUP_TIMEOUT_MS`, one at a time), unless `lookUpRoles` is false — a Prisma
 * error: the database may be the problem (down, its pool exhausted), so asking it again would only
 * add to it. Started, never awaited.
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
