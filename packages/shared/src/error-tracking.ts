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

/**
 * The kinds of error the debug routes throw: `GET /__debug/errors/:kind`, and `POST` for the two
 * that run a failing job (each adds a `job_runs` row, so no GET has a side effect).
 */
export const DEBUG_ERROR_KINDS = [
  'server-error',
  'db-error',
  'job-error',
  'job-constraint',
  'coded-4xx',
  'masked-message',
] as const;
export type DebugErrorKind = (typeof DEBUG_ERROR_KINDS)[number];
/** The kinds that run a failing scheduled job: `POST /__debug/errors/:kind`. */
export const DEBUG_JOB_KINDS: readonly DebugErrorKind[] = ['job-error', 'job-constraint'];

/** The method the debug route of a kind answers to. */
export function debugErrorMethod(kind: DebugErrorKind): 'GET' | 'POST' {
  return DEBUG_JOB_KINDS.includes(kind) ? 'POST' : 'GET';
}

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
  context_line?: string;
  pre_context?: string[];
  post_context?: string[];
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
  environment?: string;
  server_name?: string;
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
// An IBAN written as one run, in any case (`EG38…`, `eg38…`), or in upper-case groups of four.
const IBAN = /\b[A-Z]{2}\d{2}[A-Z0-9]{11,30}\b/gi;
const IBAN_GROUPED = /\b[A-Z]{2}\d{2}(?: [A-Z0-9]{4}){2,7}(?: [A-Z0-9]{1,4})?\b/g;
/* Postgres quoting a row or a key in its error detail: a CHECK or NOT NULL violation prints the
 * whole row, a unique violation the duplicated value. */
const FAILING_ROW = /Failing row contains \(.*$/gim;
const KEY_VALUE = /Key \(([^)]*)\)=\(.*?\)(?= already exists| is not present|$)/gm;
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
 * text (error messages, breadcrumb messages, tag values), and the row or key value Postgres quotes
 * in a constraint error ("Failing row contains (…)", "Key (national_id)=(…)").
 */
export function maskPersonalText(text: string): string {
  let out = text
    .replace(FAILING_ROW, 'Failing row contains ([row])')
    .replace(KEY_VALUE, 'Key ($1)=([value])')
    .replace(IBAN_GROUPED, '[iban]')
    .replace(IBAN, '[iban]').replace(EMAIL, '[email]').replace(NATIONAL_ID, '[national-id]');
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

/** A URL without its fragment, with its query values dropped and anything personal in its path masked. */
export function scrubUrl(url: string): string {
  const [withoutHash] = url.split('#');
  const [rawBase, query] = (withoutHash ?? '').split('?');
  const base = maskPersonalText(rawBase ?? '');
  return query === undefined ? base : `${base}?${dropQueryValues(query) as string}`;
}

/** Keeps only `{ id, roles }` of the user: no name, no email, no IP. */
export function scrubUser(user: Record<string, unknown> | undefined): { id?: string; roles?: string[] } | undefined {
  if (!user) return undefined;
  const out: { id?: string; roles?: string[] } = {};
  if (typeof user.id === 'string' || typeof user.id === 'number') out.id = String(user.id);
  if (Array.isArray(user.roles)) out.roles = user.roles.filter((r): r is string => typeof r === 'string');
  return out.id === undefined && out.roles === undefined ? undefined : out;
}

/**
 * A breadcrumb with its data dropped, its message kept only when it holds no values — and never a
 * console line's (whatever the app logged).
 */
export function scrubBreadcrumb<B extends ScrubbableBreadcrumb>(breadcrumb: B): B {
  const out: ScrubbableBreadcrumb = { ...breadcrumb };
  delete out.data;
  if (typeof out.message === 'string' && (out.category === 'console' || !breadcrumbMessageIsSafe(out.message))) {
    delete out.message;
  }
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

/**
 * A Prisma error's message (`PrismaClient…Error`) prints the query with its values, or the row
 * Postgres refused: only its first non-empty line goes, masked.
 */
export function firstLineOfPrismaMessage(value: string): string {
  return value.split('\n').map((line) => line.trim()).find(Boolean) ?? '';
}

function scrubStack(holder: StackHolder): StackHolder {
  const out: StackHolder = { ...holder };
  if (typeof out.value === 'string') {
    const value = typeof out.type === 'string' && out.type.startsWith('PrismaClient') ? firstLineOfPrismaMessage(out.value) : out.value;
    out.value = maskPersonalText(value);
  }
  if (out.stacktrace?.frames) {
    out.stacktrace = {
      ...out.stacktrace,
      frames: out.stacktrace.frames.map((frame) => {
        const copy = { ...frame };
        delete copy.vars;
        // The source lines around a frame are our code, but masked like the rest all the same.
        if (typeof copy.context_line === 'string') copy.context_line = maskPersonalText(copy.context_line);
        if (copy.pre_context) copy.pre_context = copy.pre_context.map(maskPersonalText);
        if (copy.post_context) copy.post_context = copy.post_context.map(maskPersonalText);
        return copy;
      }),
    };
  }
  return out;
}

/**
 * Tags we set ourselves whose value is a code, never personal: `reference` is the error screen's
 * code (Next's digest is all digits — the phone rule would mask the very code support searches for).
 */
const UNMASKED_TAGS = new Set(['reference']);

/** The contexts that may leave (runtime facts, no request data); of `response`, the status only. */
const KEPT_CONTEXTS = new Set(['os', 'runtime', 'browser', 'device', 'culture', 'app', 'trace']);

function scrubContexts(contexts: NonNullable<ScrubbableEvent['contexts']>): NonNullable<ScrubbableEvent['contexts']> {
  const out: NonNullable<ScrubbableEvent['contexts']> = {};
  for (const [name, value] of Object.entries(contexts)) {
    if (KEPT_CONTEXTS.has(name)) out[name] = value;
  }
  const status = contexts.response?.status_code;
  if (status !== undefined) out.response = { status_code: status };
  return out;
}

/**
 * `beforeSend` of both SDKs: what leaves for GlitchTip. Pure (returns a new event).
 * - request: no body, no cookies, no headers but `user-agent`, query values dropped (keys kept), the
 *   route template instead of the raw path when tagged;
 * - no local variables in stack frames; no `extra`; only the runtime contexts (os, runtime, browser,
 *   device, culture, app, trace) and the response's status — never `nextjs` (its raw request path);
 * - breadcrumbs without their data, their message only when it holds no values (never a console's);
 * - the user is `{ id, roles }` only; `server_name` is the environment, not the host;
 * - a Prisma error's message cut to its first line;
 * - national IDs, IBANs, emails, phone numbers and quoted rows masked in messages, tag values and URLs.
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
      Object.entries(out.tags).map(([k, v]) => [k, typeof v === 'string' && !UNMASKED_TAGS.has(k) ? maskPersonalText(v) : v]),
    );
  }
  delete out.extra;
  if (out.contexts) out.contexts = scrubContexts(out.contexts);
  // The machine's host name says nothing we need: the environment instead.
  if ('server_name' in out) out.server_name = out.environment ?? 'server';
  if (typeof out.transaction === 'string') out.transaction = maskPersonalText(scrubUrl(out.transaction));
  return out as E;
}

// ── The error boundaries' console line ───────────────────────────────────────────────────────────

const REFERENCE_LINE = /^\[error-ref ([\w-]+)\]$/;

/**
 * Every error boundary logs `console.error('[error-ref <code>]', error)` (`useErrorReference`). The
 * browser picks a crash up from that line instead of touching the boundaries. An error carrying a
 * `digest` came from the server, which reported it already: null, so it isn't sent twice.
 */
export function boundaryErrorFromConsole(args: readonly unknown[]): { error: Error; reference: string } | null {
  const match = typeof args[0] === 'string' ? REFERENCE_LINE.exec(args[0]) : null;
  const error = args[1];
  if (!match?.[1] || !(error instanceof Error)) return null;
  if ((error as Error & { digest?: unknown }).digest) return null;
  return { error, reference: match[1] };
}

// ── The options every SDK init uses ──────────────────────────────────────────────────────────────

export interface ErrorTrackingSettings {
  dsn: string;
  environment: ErrorTrackingEnvironment;
  /** The git SHA or app version, set at build. */
  release: string | undefined;
}

/**
 * What the SDKs (v11 `dataCollection`) may collect on their own: nothing about the user (no IP —
 * the browser sends `infer_ip: "never"`), no cookies, no headers but the user agent, no bodies, no
 * query values, no local variables, no query data. The scrubber removes the same again.
 */
export const ERROR_TRACKING_DATA_COLLECTION = {
  userInfo: false,
  cookies: false,
  httpHeaders: { allow: ['user-agent'] },
  httpBodies: [] as never[],
  urlQueryParams: false,
  stackFrameVariables: false,
  databaseQueryData: false,
  queues: false,
  graphQL: { document: false, variables: false },
  genAI: { inputs: false, outputs: false },
  mcp: { inputs: false, outputs: false },
};

/*
 * Opt in, never opt out (owner, 2026-12-01: error tracking must not change the app). Every SDK
 * default integration is off (`defaultIntegrations: false`) — they patch `http`, `fetch`, the
 * console, timers, `Function.prototype.toString`, add process handlers that change how a crash
 * exits, add tracing headers to outgoing requests. Only these are added back: none of them patches
 * anything; each only shapes the events error tracking itself sends.
 */

/** The integration factories an SDK offers (`@sentry/node` or `@sentry/browser`). */
type IntegrationFactories = Record<string, unknown>;

function pick(sdk: IntegrationFactories, names: readonly string[]): unknown[] {
  return names.map((name) => {
    const factory = sdk[name];
    if (typeof factory !== 'function') throw new Error(`Error tracking: the SDK has no ${name}`);
    return (factory as () => unknown)();
  });
}

/**
 * `@sentry/node` (the API and the web server): linked `cause`s, duplicate suppression, the
 * runtime context (os, node version), and the source lines around a frame (read from disk, and
 * masked by the scrubber). No process handlers: a crash exits exactly as without error tracking.
 */
export const NODE_INTEGRATIONS = ['linkedErrorsIntegration', 'dedupeIntegration', 'nodeContextIntegration', 'contextLinesIntegration'] as const;

/**
 * `@sentry/browser`: uncaught errors and unhandled rejections (`window.onerror`,
 * `onunhandledrejection` — chained, never stopping the browser's own handling), linked `cause`s,
 * duplicate suppression, and the page's URL and user agent. No tracing, breadcrumbs, sessions or
 * wrapped timers and event listeners.
 */
export const BROWSER_INTEGRATIONS = ['globalHandlersIntegration', 'linkedErrorsIntegration', 'dedupeIntegration', 'httpContextIntegration'] as const;

export function nodeIntegrations(sdk: IntegrationFactories): unknown[] {
  return pick(sdk, NODE_INTEGRATIONS);
}

export function browserIntegrations(sdk: IntegrationFactories): unknown[] {
  return pick(sdk, BROWSER_INTEGRATIONS);
}

/**
 * The options both SDKs are initialised with — the only way they are (a guard test in each app
 * fails on an `init(` that doesn't use this). The scrubber runs on every event and breadcrumb; the
 * SDKs collect nothing personal on their own (`dataCollection`); `serverName` is the environment.
 * Tracing and replay stay off: no `tracesSampleRate` (even 0 would turn the span machinery on) and
 * no replay integration.
 */
export function errorTrackingOptions(settings: ErrorTrackingSettings) {
  return {
    dsn: settings.dsn,
    environment: settings.environment,
    ...(settings.release ? { release: settings.release } : {}),
    serverName: settings.environment,
    dataCollection: ERROR_TRACKING_DATA_COLLECTION,
    // Opt in only: the caller passes `integrations` (NODE_INTEGRATIONS / BROWSER_INTEGRATIONS).
    defaultIntegrations: false,
    // No tracing, pinned (an unset rate would let SENTRY_TRACES_SAMPLE_RATE turn it on), and no
    // `sentry-trace` / `baggage` header on any outgoing request.
    tracesSampleRate: 0,
    tracePropagationTargets: [] as string[],
    // No span streaming either (the Node SDK would otherwise add its span-streaming integration).
    traceLifecycle: 'static',
    sendClientReports: false,
    maxBreadcrumbs: 30,
    // On shutdown, wait at most this long for unsent events: GlitchTip being down never holds a
    // deploy or a restart (the Node SDKs read it; the browser ignores it).
    shutdownTimeout: 500,
    beforeSend: scrubEvent,
    beforeBreadcrumb: scrubBreadcrumb,
  } as const;
}

/** Throws unless `options` carry the scrubber and collect nothing personal: called right before `init`. */
export function assertScrubbed(options: {
  beforeSend?: unknown;
  beforeBreadcrumb?: unknown;
  dataCollection?: unknown;
  defaultIntegrations?: unknown;
  tracesSampleRate?: unknown;
  tracePropagationTargets?: unknown;
}): void {
  const d = options.dataCollection as Partial<typeof ERROR_TRACKING_DATA_COLLECTION> | undefined;
  const headers = d?.httpHeaders as { allow?: unknown } | undefined;
  const ok =
    options.defaultIntegrations === false &&
    options.tracesSampleRate === 0 &&
    Array.isArray(options.tracePropagationTargets) &&
    options.tracePropagationTargets.length === 0 &&
    options.beforeSend === scrubEvent &&
    options.beforeBreadcrumb === scrubBreadcrumb &&
    d !== undefined &&
    d.userInfo === false &&
    d.cookies === false &&
    d.urlQueryParams === false &&
    d.stackFrameVariables === false &&
    d.databaseQueryData === false &&
    Array.isArray(d.httpBodies) &&
    d.httpBodies.length === 0 &&
    Array.isArray(headers?.allow) &&
    headers.allow.length === 1 &&
    headers.allow[0] === 'user-agent';
  if (!ok) throw new Error('Error tracking must be initialised with errorTrackingOptions() (the scrubber)');
}
