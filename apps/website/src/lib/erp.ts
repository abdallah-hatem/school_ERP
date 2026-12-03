import 'server-only';
import { unstable_cache } from 'next/cache';
import {
  APPLICANT_IP_HEADER,
  WEBSITE_API_BASE,
  WEBSITE_API_ERROR_CODES,
  WEBSITE_APPLICATION_UPLOAD,
  WEBSITE_LOGO_VERSION_HEADER,
  websiteApiErrorSchema,
  websiteApiSuccessSchema,
  websiteApplicationReceivedSchema,
  websiteJobDetailSchema,
  websiteJobsPageSchema,
  websiteSchoolProfileSchema,
  type WebsiteApiErrorCode,
  type WebsiteJobDetail,
  type WebsiteJobsPage,
  type WebsiteSchoolProfile,
} from '@school-erp/shared';

/*
 * The website's one client of the ERP (docs/ARCHITECTURE.md → Public website and the internal
 * service API; spec → The internal API contract). `server-only`: the only file that reads the
 * service key or the ERP's address, and the only one that calls the ERP — a guard test fails on any
 * other (`erp-guard.test.ts`), and the build check (`scripts/check-client-bundle.mjs`) fails when
 * either name reaches a browser chunk.
 *
 * - **Where:** `ERP_INTERNAL_URL` — the API's internal listener by container name on the
 *   environment's Docker network (`http://api:<INTERNAL_PORT>`), never the public hostname. **Key:**
 *   `ERP_SERVICE_KEY`, sent as `Authorization: Service <key>`.
 * - **Who:** `X-Applicant-Ip` on every call a visitor causes (the caller passes the visitor's IP);
 *   none on the website's own reads (`/health/erp`), which the ERP counts as the website's.
 * - **Every answer validated** with the shared, strict zod: a key the contract doesn't name, a wrong
 *   type, a broken envelope → "ERP unavailable" (E53), reported with codes only.
 * - **Timeouts:** 8 s for a read (E52: slower is "careers unavailable"), 60 s for a submission (the
 *   ERP's own request limit).
 * - **Cache:** the GETs go through Next's data cache for 60 s with tags (`ERP_CACHE_TAGS`) — the
 *   same answer for every visitor, as none is per person. `unstable_cache` rather than `fetch`'s own
 *   cache: that one keys on the request's headers, so `X-Applicant-Ip` would give every visitor
 *   their own entry; here the visitor whose request misses is the one the ERP counts. A job's 404 is
 *   cached too, so a scanner repeating an address doesn't reach the ERP each time. The submission
 *   is `no-store`.
 * - **Errors** become an `ErpError` with the contract's code (404 / 409 / 400 / 413 / 429 / 503
 *   `SERVICE_BUSY` with its `Retry-After`), or `ERP_UNAVAILABLE` (not configured, timeout, network,
 *   a bad answer, the key refused, any other answer) — which pages show as "careers unavailable".
 */

/** A read slower than this is "careers unavailable" (E52). */
export const ERP_READ_TIMEOUT_MS = 8_000;
/** A submission's whole request, upload included (the ERP's `INTERNAL_REQUEST_TIMEOUT_MS`). */
export const ERP_SUBMIT_TIMEOUT_MS = 60_000;
/** How long a GET's answer is kept (seconds). */
export const ERP_CACHE_SECONDS = 60;
/** The longest wait the website accepts before retrying a `SERVICE_BUSY` submission once. */
export const ERP_BUSY_RETRY_MAX_SECONDS = 5;
/** A logo larger than this is a bad answer (the ERP sends a PNG of at most 1024 px). */
export const ERP_LOGO_MAX_BYTES = 4 * 1024 * 1024;

/** The data cache's tags: `erp` on everything, then one per kind of answer. */
export const ERP_CACHE_TAGS = {
  all: 'erp',
  school: 'erp:school',
  jobs: 'erp:jobs',
  job: (publicId: string) => `erp:job:${publicId}`,
} as const;

const PUBLIC_ID = /^[a-z0-9]{8}$/;
const LOGO_VERSION = /^[A-Za-z0-9._-]{1,128}$/;
const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

// ── Errors ──────────────────────────────────────────────────────────────────

/** Why the ERP counts as unavailable (logged and reported; never shown). */
export type ErpUnavailableReason = 'not-configured' | 'timeout' | 'network' | 'bad-answer' | 'key-rejected' | 'server-error';

/** What a caller sees: one of the contract's answers, or the ERP unavailable. */
export type ErpErrorCode = Exclude<WebsiteApiErrorCode, 'SERVICE_KEY_INVALID'> | 'ERP_UNAVAILABLE';

/** The HTTP status each contract code comes with; another status with that code is a bad answer. */
const CODE_STATUS: Record<WebsiteApiErrorCode, number> = {
  SERVICE_KEY_INVALID: 401,
  TOO_MANY_REQUESTS: 429,
  JOB_NOT_FOUND: 404,
  JOB_CLOSED: 409,
  VALIDATION_FAILED: 400,
  PRIVACY_NOTICE_CHANGED: 400,
  INVALID_FILE_TYPE: 400,
  FILE_TOO_LARGE: 413,
  NOT_FOUND: 404,
  SERVICE_BUSY: 503,
};

export class ErpError extends Error {
  override readonly name = 'ErpError';
  constructor(
    readonly code: ErpErrorCode,
    /** The status the website answers with (503 for an unavailable ERP). */
    readonly status: number,
    readonly details: {
      reason?: ErpUnavailableReason;
      /** Seconds, from `Retry-After` or `params.count` (429, 503 `SERVICE_BUSY`). */
      retryAfterSeconds?: number;
      /** The contract's `params` (`fields` for a 400). */
      params?: Record<string, string | number>;
      /** The ERP's own status, when it answered. */
      upstreamStatus?: number;
    } = {},
  ) {
    super(code === 'ERP_UNAVAILABLE' ? `ERP unavailable (${details.reason ?? 'unknown'})` : `ERP answered ${code}`);
  }
}

export function isErpError(e: unknown): e is ErpError {
  return e instanceof ErpError;
}

const unavailable = (reason: ErpUnavailableReason, upstreamStatus?: number) =>
  new ErpError('ERP_UNAVAILABLE', 503, { reason, ...(upstreamStatus ? { upstreamStatus } : {}) });

/** `Retry-After` in seconds (a number of seconds; an HTTP date is not used by the ERP), or undefined. */
export function parseRetryAfter(value: string | null): number | undefined {
  if (!value) return undefined;
  const n = Number(value.trim());
  return Number.isFinite(n) && n >= 0 ? Math.ceil(n) : undefined;
}

/** The `ErpError` for a non-success answer (`body` already read as JSON, or undefined). */
export function errorFromAnswer(status: number, headers: Pick<Headers, 'get'>, body: unknown): ErpError {
  const parsed = websiteApiErrorSchema.safeParse(body);
  const code = parsed.success ? parsed.data.error : undefined;
  if (status === 401) return unavailable('key-rejected', status);
  const known = code !== undefined && (WEBSITE_API_ERROR_CODES as readonly string[]).includes(code);
  if (!known || !parsed.success || CODE_STATUS[code as WebsiteApiErrorCode] !== status) {
    return unavailable(status >= 500 ? 'server-error' : 'bad-answer', status);
  }
  const params = parsed.data.params;
  const count = typeof params?.count === 'number' ? params.count : undefined;
  const retryAfterSeconds = parseRetryAfter(headers.get('retry-after')) ?? count;
  return new ErpError(code as ErpErrorCode, status, {
    upstreamStatus: status,
    ...(params ? { params } : {}),
    ...(retryAfterSeconds !== undefined ? { retryAfterSeconds } : {}),
  });
}

// ── Configuration ───────────────────────────────────────────────────────────

export interface ErpConfig {
  baseUrl: string;
  serviceKey: string;
}

/** The ERP's address and key from env, or null when the website has no ERP (a stub profile in dev). */
export function erpConfigFrom(env: Record<string, string | undefined>): ErpConfig | null {
  const url = env.ERP_INTERNAL_URL?.trim();
  const key = env.ERP_SERVICE_KEY?.trim();
  if (!url || !key) return null;
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    return { baseUrl: parsed.origin, serviceKey: key };
  } catch {
    return null;
  }
}

/** Whether this website has an ERP configured (the school profile picks its source by it). */
export function erpConfigured(env: Record<string, string | undefined> = process.env): boolean {
  return erpConfigFrom(env) !== null;
}

// ── The client ──────────────────────────────────────────────────────────────

/** Runs `load` through a cache of `seconds` under `key` with `tags`. */
export type CacheRunner = <T>(key: string[], tags: string[], load: () => Promise<T>) => Promise<T>;

/** What a problem report carries: codes only — never a key, a body, an IP or a visitor's data. */
export interface ErpProblem {
  reason: ErpUnavailableReason;
  route: string;
  upstreamStatus?: number;
}

export interface ErpDeps {
  config: ErpConfig | null;
  fetch: typeof fetch;
  cache: CacheRunner;
  report: (problem: ErpProblem) => void;
  sleep: (ms: number) => Promise<void>;
}

/** A cached outcome: an answer, or the ERP's definitive "no such thing" (cached like an answer). */
type Outcome<T> = { ok: true; data: T } | { ok: false; code: 'JOB_NOT_FOUND' | 'NOT_FOUND' };

interface Validator<T> {
  safeParse(value: unknown): { success: true; data: T } | { success: false };
}

export interface ApplicationUploadInput {
  publicId: string;
  /** The multipart body as the visitor sent it, read within `WEBSITE_APPLICATION_UPLOAD.bodyMaxBytes`. */
  body: Uint8Array;
  /** `multipart/form-data; boundary=…` as the visitor sent it. */
  contentType: string;
  /** Required on a submission (the ERP refuses one without). */
  applicantIp: string;
}

export interface ErpLogo {
  version: string;
  png: Uint8Array;
}

export interface ErpClient {
  /** `GET /school` (cached). */
  school(applicantIp: string | null): Promise<WebsiteSchoolProfile>;
  /** `GET /jobs?page&limit` (cached). */
  jobs(query: { page?: number; limit?: number }, applicantIp: string | null): Promise<WebsiteJobsPage>;
  /** `GET /jobs/:publicId` (cached; its 404 too). */
  job(publicId: string, applicantIp: string | null): Promise<WebsiteJobDetail>;
  /** `GET /school/logo` (not cached here: the logo route keeps the bytes by version), or null without a logo. */
  logo(applicantIp: string | null): Promise<ErpLogo | null>;
  /** `POST /jobs/:publicId/applications`, `no-store`; one retry on `SERVICE_BUSY`. */
  submitApplication(input: ApplicationUploadInput): Promise<{ received: true }>;
  /** `/health/erp`: `GET /school` uncached and without a visitor — the website's own read. */
  ping(): Promise<void>;
}

export function createErpClient(deps: ErpDeps): ErpClient {
  const configOrFail = (route: string): ErpConfig => {
    if (deps.config) return deps.config;
    deps.report({ reason: 'not-configured', route });
    throw unavailable('not-configured');
  };

  /** One request to the ERP; network failures and timeouts become `ERP_UNAVAILABLE`. */
  async function send(
    route: string,
    path: string,
    init: { method: 'GET' | 'POST'; applicantIp: string | null; timeoutMs: number; accept: string; body?: Uint8Array; contentType?: string },
  ): Promise<Response> {
    const config = configOrFail(route);
    const headers: Record<string, string> = {
      Authorization: `Service ${config.serviceKey}`,
      Accept: init.accept,
    };
    if (init.applicantIp) headers[APPLICANT_IP_HEADER] = init.applicantIp;
    if (init.contentType) headers['Content-Type'] = init.contentType;
    try {
      return await deps.fetch(`${config.baseUrl}${WEBSITE_API_BASE}${path}`, {
        method: init.method,
        headers,
        ...(init.body ? { body: init.body as BodyInit } : {}),
        cache: 'no-store',
        redirect: 'error',
        signal: AbortSignal.timeout(init.timeoutMs),
      });
    } catch (e) {
      const reason = e instanceof Error && (e.name === 'TimeoutError' || e.name === 'AbortError') ? 'timeout' : 'network';
      deps.report({ reason, route });
      throw unavailable(reason);
    }
  }

  /** The error for a non-success answer; an unavailable ERP is reported. */
  async function failure(route: string, res: Response): Promise<ErpError> {
    const body: unknown = await res.json().catch(() => undefined);
    const error = errorFromAnswer(res.status, res.headers, body);
    if (error.code === 'ERP_UNAVAILABLE' && error.details.reason) {
      deps.report({ reason: error.details.reason, route, upstreamStatus: res.status });
    }
    return error;
  }

  /** A JSON GET validated against `schema`; a 404 with `notFound` comes back as that outcome. */
  async function getJson<T>(
    route: string,
    path: string,
    schema: Validator<T>,
    applicantIp: string | null,
    notFound?: 'JOB_NOT_FOUND' | 'NOT_FOUND',
  ): Promise<Outcome<T>> {
    const res = await send(route, path, { method: 'GET', applicantIp, timeoutMs: ERP_READ_TIMEOUT_MS, accept: 'application/json' });
    if (!res.ok) {
      const error = await failure(route, res);
      if (notFound && error.code === notFound) return { ok: false, code: notFound };
      throw error;
    }
    const body: unknown = await res.json().catch(() => undefined);
    const parsed = websiteApiSuccessSchema(schema as never).safeParse(body);
    if (!parsed.success) {
      deps.report({ reason: 'bad-answer', route, upstreamStatus: res.status });
      throw unavailable('bad-answer', res.status);
    }
    return { ok: true, data: (parsed.data as unknown as { data: T }).data };
  }

  const unwrap = <T>(outcome: Outcome<T>): T => {
    if (outcome.ok) return outcome.data;
    throw new ErpError(outcome.code, 404, { upstreamStatus: 404 });
  };

  return {
    async school(applicantIp) {
      const route = 'GET /school';
      const outcome = await deps.cache(['erp', 'school'], [ERP_CACHE_TAGS.all, ERP_CACHE_TAGS.school], () =>
        getJson(route, '/school', websiteSchoolProfileSchema, applicantIp),
      );
      return unwrap(outcome);
    },

    async jobs(query, applicantIp) {
      const page = Math.trunc(query.page ?? 1);
      const limit = Math.trunc(query.limit ?? 20);
      const search = new URLSearchParams({ page: String(page), limit: String(limit) });
      const outcome = await deps.cache(['erp', 'jobs', String(page), String(limit)], [ERP_CACHE_TAGS.all, ERP_CACHE_TAGS.jobs], () =>
        getJson('GET /jobs', `/jobs?${search.toString()}`, websiteJobsPageSchema, applicantIp),
      );
      return unwrap(outcome);
    },

    async job(publicId, applicantIp) {
      // Not the shape of a public id: the ERP's answer would be 404 anyway, so it isn't asked.
      if (!PUBLIC_ID.test(publicId)) throw new ErpError('JOB_NOT_FOUND', 404);
      const outcome = await deps.cache(
        ['erp', 'job', publicId],
        [ERP_CACHE_TAGS.all, ERP_CACHE_TAGS.jobs, ERP_CACHE_TAGS.job(publicId)],
        () => getJson('GET /jobs/:publicId', `/jobs/${publicId}`, websiteJobDetailSchema, applicantIp, 'JOB_NOT_FOUND'),
      );
      return unwrap(outcome);
    },

    async logo(applicantIp) {
      const route = 'GET /school/logo';
      const res = await send(route, '/school/logo', { method: 'GET', applicantIp, timeoutMs: ERP_READ_TIMEOUT_MS, accept: 'image/png' });
      if (!res.ok) {
        const error = await failure(route, res);
        if (error.code === 'NOT_FOUND') return null;
        throw error;
      }
      const version = res.headers.get(WEBSITE_LOGO_VERSION_HEADER) ?? '';
      const declared = Number(res.headers.get('content-length') ?? '0');
      const bad = () => {
        deps.report({ reason: 'bad-answer', route, upstreamStatus: res.status });
        return unavailable('bad-answer', res.status);
      };
      if (!LOGO_VERSION.test(version) || !(res.headers.get('content-type') ?? '').startsWith('image/png') || declared > ERP_LOGO_MAX_BYTES) {
        await res.body?.cancel().catch(() => undefined);
        throw bad();
      }
      const png = new Uint8Array(await res.arrayBuffer());
      if (png.byteLength > ERP_LOGO_MAX_BYTES || !PNG_SIGNATURE.every((b, i) => png[i] === b)) throw bad();
      return { version, png };
    },

    async submitApplication(input) {
      const route = 'POST /jobs/:publicId/applications';
      if (!PUBLIC_ID.test(input.publicId)) throw new ErpError('JOB_NOT_FOUND', 404);
      if (input.body.byteLength > WEBSITE_APPLICATION_UPLOAD.bodyMaxBytes) throw new ErpError('FILE_TOO_LARGE', 413);
      for (let attempt = 0; ; attempt++) {
        const res = await send(route, `/jobs/${input.publicId}/applications`, {
          method: 'POST',
          applicantIp: input.applicantIp,
          timeoutMs: ERP_SUBMIT_TIMEOUT_MS,
          accept: 'application/json',
          body: input.body,
          contentType: input.contentType,
        });
        if (res.status === 201) {
          const body: unknown = await res.json().catch(() => undefined);
          const parsed = websiteApiSuccessSchema(websiteApplicationReceivedSchema).safeParse(body);
          if (!parsed.success) {
            deps.report({ reason: 'bad-answer', route, upstreamStatus: res.status });
            throw unavailable('bad-answer', res.status);
          }
          return { received: true };
        }
        const error = await failure(route, res);
        const wait = error.details.retryAfterSeconds ?? ERP_BUSY_RETRY_MAX_SECONDS;
        if (error.code === 'SERVICE_BUSY' && attempt === 0 && wait <= ERP_BUSY_RETRY_MAX_SECONDS) {
          await deps.sleep(wait * 1000);
          continue;
        }
        throw error;
      }
    },

    async ping() {
      unwrap(await getJson('GET /school (health)', '/school', websiteSchoolProfileSchema, null));
    },
  };
}

// ── The process's client ────────────────────────────────────────────────────

const MISSING_CACHE = 'incrementalCache missing';

/**
 * Next's data cache (`unstable_cache`), 60 s, tagged. Where there is none (a unit test, a script),
 * the load runs as is; the callers that run outside a request (the proxy) keep their own memo.
 */
export const nextDataCache: CacheRunner = (key, tags, load) =>
  unstable_cache(load, key, { revalidate: ERP_CACHE_SECONDS, tags })().catch((e: unknown) => {
    if (e instanceof Error && !(e instanceof ErpError) && e.message.includes(MISSING_CACHE)) return load();
    throw e;
  });

/** One log line per problem (codes only), then error tracking when it is on. */
export function reportErpProblem(problem: ErpProblem): void {
  console.error(JSON.stringify({ level: 'error', msg: 'erp unavailable', ...problem }));
  const dsn = process.env.SENTRY_DSN ?? process.env.NEXT_PUBLIC_SENTRY_DSN;
  if (!dsn || process.env.NEXT_RUNTIME !== 'nodejs') return;
  import('@sentry/node')
    .then((Sentry) => {
      if (!Sentry.isInitialized()) return;
      Sentry.withScope((scope) => {
        scope.setTags({
          erp_reason: problem.reason,
          erp_route: problem.route,
          ...(problem.upstreamStatus ? { erp_status: String(problem.upstreamStatus) } : {}),
        });
        Sentry.captureMessage(`ERP unavailable: ${problem.reason}`, 'error');
      });
    })
    .catch(() => undefined); // reporting never affects the page
}

let client: ErpClient | null = null;

/** The website's ERP client, configured from env on first use. */
export function erp(): ErpClient {
  client ??= createErpClient({
    config: erpConfigFrom(process.env),
    fetch: (input, init) => fetch(input, init),
    cache: nextDataCache,
    report: reportErpProblem,
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  });
  return client;
}
