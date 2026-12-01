/*
 * Error tracking (docs/ERROR_TRACKING.md): the API and the web app report errors to our own
 * GlitchTip, which speaks the Sentry SDK protocol. Nothing personal or about the school may leave
 * in an event, so both SDKs build their options with `errorTrackingOptions()`, whose `beforeSend` is
 * `scrubEvent` below — one pure function, unit-tested rule by rule (test/error-tracking.spec.ts).
 *
 * No SDK import here: the shapes below are the parts of a Sentry event the scrubber touches, so the
 * same function serves `@sentry/nestjs` and `@sentry/nextjs`.
 */

/** Where an event comes from. `local` is a developer's machine. */
export const ERROR_TRACKING_ENVIRONMENTS = ['local', 'dev', 'testing', 'prod'] as const;
export type ErrorTrackingEnvironment = (typeof ERROR_TRACKING_ENVIRONMENTS)[number];

export function isErrorTrackingEnvironment(value: unknown): value is ErrorTrackingEnvironment {
  return typeof value === 'string' && (ERROR_TRACKING_ENVIRONMENTS as readonly string[]).includes(value);
}

/**
 * The debug routes that throw on purpose (`/__debug/errors/:kind`, docs/ERROR_TRACKING.md) exist
 * only when `ERROR_TEST_ROUTES=1`, and never on testing or prod: the API and the web app refuse to
 * start with the flag there. Returns the reason to refuse, or null.
 */
export function errorTestRoutesRefusal(flag: string | undefined, environment: string | undefined): string | null {
  if (flag !== '1') return null;
  if (environment === 'local' || environment === 'dev') return null;
  return `ERROR_TEST_ROUTES=1 is allowed only on local or dev, not on "${environment ?? '(unset)'}": the debug routes throw on purpose`;
}

/** The kinds of error the debug routes throw (`GET /__debug/errors/:kind`). */
export const DEBUG_ERROR_KINDS = ['server-error', 'db-error', 'job-error', 'coded-4xx', 'masked-message'] as const;
export type DebugErrorKind = (typeof DEBUG_ERROR_KINDS)[number];

// ── The event shapes the scrubber reads (a subset of Sentry's `Event`) ─────────────────────────────

type QueryParams = string | Record<string, string> | Array<[string, string]>;

export interface ScrubbableBreadcrumb {
  type?: string;
  level?: string;
  timestamp?: number;
  category?: string;
  message?: string;
  data?: Record<string, unknown>;
}

interface Frame {
  filename?: string;
  function?: string;
  lineno?: number;
  colno?: number;
  vars?: Record<string, unknown>;
}

interface StackHolder {
  type?: string;
  value?: string;
  stacktrace?: { frames?: Frame[] };
}

export interface ScrubbableEvent {
  message?: string;
  logentry?: { message?: string; params?: unknown[] };
  exception?: { values?: StackHolder[] };
  threads?: { values?: StackHolder[] };
  request?: {
    url?: string;
    method?: string;
    data?: unknown;
    cookies?: unknown;
    headers?: Record<string, string>;
    query_string?: QueryParams;
    env?: unknown;
  };
  user?: Record<string, unknown>;
  breadcrumbs?: ScrubbableBreadcrumb[];
  tags?: Record<string, unknown>;
  extra?: Record<string, unknown>;
  contexts?: Record<string, Record<string, unknown> | undefined>;
  transaction?: string;
}

// ── The rules ─────────────────────────────────────────────────────────────────────────────────────

/** Tag carrying the route template (`/hr/employees/:id`); the request URL becomes it. */
export const ROUTE_TAG = 'route';

/** The only request header kept. */
const KEPT_HEADERS = new Set(['user-agent']);

/*
 * What looks personal in free text. The order matters: an IBAN holds digits a phone rule would
 * take; a national ID (14 digits) is longer than a phone number.
 */
const IBAN = /\b[A-Z]{2}\d{2}(?:[ -]?[A-Z0-9]){11,30}\b/g;
const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g;
const NATIONAL_ID = /(?<!\d)\d{14}(?!\d)/g;
const PHONE = [
  // International: +20 10 1234 5678, 0020-…
  /(?<![\w-])(?:\+|00)\d(?:[ -]?\d){7,14}(?![\w-])/g,
  // Local, starting with 0: 010 1234 5678, 02-2345-6789 (but not a date: those don't start with 0).
  /(?<![\w-])0\d(?:[ -]?\d){7,10}(?![\w-])/g,
  // A bare run of 10–13 digits (a number typed without its leading 0 or +).
  /(?<![\w-])\d{10,13}(?![\w-])/g,
];

/**
 * Masks a 14-digit number (national ID), IBAN-looking strings, emails and phone numbers in free
 * text (error messages, breadcrumb messages, tag values).
 */
export function maskPersonalText(text: string): string {
  let out = text.replace(IBAN, '[iban]').replace(EMAIL, '[email]').replace(NATIONAL_ID, '[national-id]');
  for (const phone of PHONE) out = out.replace(phone, '[phone]');
  return out;
}

/**
 * A breadcrumb message may stay only when it holds no field values: plain words and the
 * punctuation of a category or a path. Digits, quotes, `=`, `:`, `@`, non-Latin letters (typed
 * text)… → it goes.
 */
export function breadcrumbMessageIsSafe(message: string): boolean {
  return /^[A-Za-z _./>#-]*$/.test(message);
}

/** Drops a query string's values, keeping its keys: `q=Ahmed&page=2` → `q=&page=`. */
export function dropQueryValues(query: QueryParams): QueryParams {
  if (typeof query === 'string') {
    return query
      .replace(/^\?/, '')
      .split('&')
      .filter(Boolean)
      .map((pair) => `${pair.split('=')[0]}=`)
      .join('&');
  }
  if (Array.isArray(query)) return query.map(([key]) => [key, ''] as [string, string]);
  return Object.fromEntries(Object.keys(query).map((key) => [key, '']));
}

/** A URL without its fragment and with its query values dropped. */
export function scrubUrl(url: string): string {
  const [withoutHash] = url.split('#');
  const [base, query] = (withoutHash ?? '').split('?');
  return query === undefined ? (base ?? '') : `${base}?${dropQueryValues(query) as string}`;
}

/** Keeps only `{ id, roles }` of the user: no name, no email, no IP. */
export function scrubUser(user: Record<string, unknown> | undefined): { id?: string; roles?: string[] } | undefined {
  if (!user) return undefined;
  const out: { id?: string; roles?: string[] } = {};
  if (typeof user.id === 'string' || typeof user.id === 'number') out.id = String(user.id);
  if (Array.isArray(user.roles)) out.roles = user.roles.filter((r): r is string => typeof r === 'string');
  return out.id === undefined && out.roles === undefined ? undefined : out;
}

/** A breadcrumb with its data dropped, its message kept only when it holds no values. */
export function scrubBreadcrumb<B extends ScrubbableBreadcrumb>(breadcrumb: B): B {
  const out: ScrubbableBreadcrumb = { ...breadcrumb };
  delete out.data;
  if (typeof out.message === 'string' && !breadcrumbMessageIsSafe(out.message)) delete out.message;
  return out as B;
}

function scrubRequest(request: NonNullable<ScrubbableEvent['request']>, route: unknown): ScrubbableEvent['request'] {
  const out = { ...request };
  delete out.data;
  delete out.cookies;
  delete out.env;
  if (out.headers) {
    out.headers = Object.fromEntries(
      Object.entries(out.headers).filter(([name]) => KEPT_HEADERS.has(name.toLowerCase())),
    );
  }
  if (out.query_string !== undefined) out.query_string = dropQueryValues(out.query_string);
  if (typeof out.url === 'string') {
    // The route template replaces the raw path (ids) when the app tagged one.
    out.url = typeof route === 'string' && route ? routeUrl(out.url, route) : scrubUrl(out.url);
  }
  return out;
}

/** `https://api.x/hr/employees/7f3…?tab=1` + `/hr/employees/:id` → `https://api.x/hr/employees/:id`. */
function routeUrl(url: string, route: string): string {
  try {
    return `${new URL(url).origin}${route}`;
  } catch {
    return route;
  }
}

function scrubStack(holder: StackHolder): StackHolder {
  const out: StackHolder = { ...holder };
  if (typeof out.value === 'string') out.value = maskPersonalText(out.value);
  if (out.stacktrace?.frames) {
    out.stacktrace = {
      ...out.stacktrace,
      frames: out.stacktrace.frames.map((frame) => {
        const copy = { ...frame };
        delete copy.vars;
        return copy;
      }),
    };
  }
  return out;
}

/**
 * `beforeSend` of both SDKs: what leaves for GlitchTip. Pure (returns a new event).
 * - request: no body, no cookies, no headers but `user-agent`, query values dropped (keys kept), the
 *   route template instead of the raw path when tagged;
 * - no local variables in stack frames; no `extra`;
 * - breadcrumbs without their data, their message only when it holds no values;
 * - the user is `{ id, roles }` only;
 * - national IDs, IBANs, emails and phone numbers masked in messages and tag values.
 */
export function scrubEvent<E extends ScrubbableEvent>(event: E): E {
  const out: ScrubbableEvent = { ...event };
  if (typeof out.message === 'string') out.message = maskPersonalText(out.message);
  if (out.logentry) {
    out.logentry = { ...out.logentry };
    if (typeof out.logentry.message === 'string') out.logentry.message = maskPersonalText(out.logentry.message);
    delete out.logentry.params;
  }
  if (out.exception?.values) out.exception = { ...out.exception, values: out.exception.values.map(scrubStack) };
  if (out.threads?.values) out.threads = { ...out.threads, values: out.threads.values.map(scrubStack) };
  if (out.request) out.request = scrubRequest(out.request, out.tags?.[ROUTE_TAG]);
  if ('user' in out) {
    const user = scrubUser(out.user);
    if (user) out.user = user;
    else delete out.user;
  }
  if (out.breadcrumbs) out.breadcrumbs = out.breadcrumbs.map(scrubBreadcrumb);
  if (out.tags) {
    out.tags = Object.fromEntries(
      Object.entries(out.tags).map(([k, v]) => [k, typeof v === 'string' ? maskPersonalText(v) : v]),
    );
  }
  delete out.extra;
  if (out.contexts?.response) {
    const { status_code } = out.contexts.response;
    out.contexts = { ...out.contexts, response: status_code === undefined ? {} : { status_code } };
  }
  if (typeof out.transaction === 'string') out.transaction = maskPersonalText(scrubUrl(out.transaction));
  return out as E;
}

// ── The options every SDK init uses ──────────────────────────────────────────────────────────────

export interface ErrorTrackingSettings {
  dsn: string;
  environment: ErrorTrackingEnvironment;
  /** The git SHA or app version, set at build. */
  release: string | undefined;
}

/**
 * The options both SDKs are initialised with — the only way they are (a guard test in each app
 * fails on an `init(` that doesn't use this). The scrubber runs on every event and breadcrumb; no
 * default PII (no IP, no cookies); no local variables. Tracing and replay stay off: no
 * `tracesSampleRate` (even 0 would turn the span machinery on) and no replay integration.
 */
export function errorTrackingOptions(settings: ErrorTrackingSettings) {
  return {
    dsn: settings.dsn,
    environment: settings.environment,
    ...(settings.release ? { release: settings.release } : {}),
    sendDefaultPii: false,
    includeLocalVariables: false,
    maxBreadcrumbs: 30,
    beforeSend: scrubEvent,
    beforeBreadcrumb: scrubBreadcrumb,
  } as const;
}

/** Throws unless `options` carry the scrubber: called by each app right before the SDK's `init`. */
export function assertScrubbed(options: { beforeSend?: unknown; beforeBreadcrumb?: unknown; sendDefaultPii?: unknown }): void {
  if (options.beforeSend !== scrubEvent || options.beforeBreadcrumb !== scrubBreadcrumb || options.sendDefaultPii !== false) {
    throw new Error('Error tracking must be initialised with errorTrackingOptions() (the scrubber)');
  }
}
