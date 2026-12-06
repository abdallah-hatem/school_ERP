import { describe, expect, it, vi } from 'vitest';
import {
  createErpClient,
  ERP_CACHE_SECONDS,
  ERP_CACHE_TAGS,
  ERP_LOGO_MAX_BYTES,
  ERP_MAX_AGE_MS,
  ERP_READ_TIMEOUT_MS,
  ERP_SUBMIT_TIMEOUT_MS,
  erpConfigFrom,
  ErpError,
  errorFromAnswer,
  type CacheRunner,
  type ErpDeps,
  type ErpProblem,
} from './erp';

/*
 * The ERP client (`lib/erp/erp.ts`): every answer validated with the shared contract (a wrong shape
 * fails closed; a key the contract doesn't name is dropped — an API newer than this website may add
 * fields within v1, owner 2026-12-05), each contract error mapped, the timeouts, the data cache's keys and tags, the key
 * and `X-Applicant-Ip` on the wire, the submission `no-store` with its id and one retry on
 * SERVICE_BUSY, and no cached answer served past its age limit through an outage.
 */

const KEY = 'k'.repeat(16) + 'abcdefghijklmnopqrstuvwxyz012345';
const CONFIG = { baseUrl: 'http://api:4100', serviceKey: KEY };

const SCHOOL = {
  name: { en: 'Test School', ar: 'مدرسة' },
  defaultLanguage: 'en',
  logo: { version: 'abc123' },
  address: { en: null, ar: null },
  careersIntro: { en: 'Hi', ar: null },
  privacyNotice: { en: 'Notice', ar: 'إشعار', version: 2, retentionMonths: 12 },
  captcha: { enabled: false },
  limits: { submissionsPerIpPerHour: 60, submissionsPerIpEmailPerHour: 3 },
};

const JOB_SUMMARY = {
  publicId: 'ab12cd34',
  slug: 'math-teacher',
  title: { en: 'Math teacher', ar: 'معلم رياضيات' },
  department: { en: 'Teaching', ar: 'تدريس' },
  stage: null,
  otherStages: [],
  employmentType: 'FULL_TIME',
  openings: 2,
  deadline: '2026-12-31',
  publishedAt: '2026-12-01T08:00:00.000Z',
};

const JOB = {
  ...JOB_SUMMARY,
  status: 'OPEN',
  description: { en: 'Teach', ar: null },
  requirements: { en: null, ar: null },
  questions: [],
  closedAt: null,
};

const ok = (data: unknown, status = 200) => Response.json({ success: true, statusCode: status, data }, { status });
const err = (status: number, error: string, params?: Record<string, string | number>, headers?: Record<string, string>) =>
  Response.json({ success: false, statusCode: status, error, message: 'x', ...(params ? { params } : {}) }, { status, headers });

/** A data cache that keeps answers by key and records each entry's tags. */
function memoryCache() {
  const entries = new Map<string, unknown>();
  const tags = new Map<string, string[]>();
  const runner: CacheRunner = async (key, t, load) => {
    const k = key.join('|');
    if (entries.has(k)) return entries.get(k) as never;
    const value = await load();
    entries.set(k, value);
    tags.set(k, t);
    return value;
  };
  return { runner, tags, entries };
}

/**
 * A stand-in for Next 16's `unstable_cache` as it behaves through an outage: a miss loads (its error
 * thrown, nothing kept); an entry past `revalidate` is served as is while a refresh runs in the
 * background — a refresh that fails is swallowed and the old entry stays, for ever.
 */
function next16Cache(now: () => number) {
  const entries = new Map<string, { value: unknown; storedAt: number }>();
  let refreshes = 0;
  const runner: CacheRunner = async (key, _tags, load) => {
    const k = key.join('|');
    const entry = entries.get(k);
    if (!entry) {
      const value = await load();
      entries.set(k, { value, storedAt: now() });
      return value;
    }
    if (now() - entry.storedAt >= ERP_CACHE_SECONDS * 1000) {
      refreshes++;
      void load()
        .then((value) => entries.set(k, { value, storedAt: now() }))
        .catch(() => undefined);
    }
    return entry.value as never;
  };
  return { runner, entries, refreshes: () => refreshes };
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
const SUBMISSION_ID = '6f1c1b1e-7c39-4c55-9d43-0b8b8a3c6d10';

function setup(answer: (url: string, init: RequestInit) => Response | Promise<Response>, overrides: Partial<ErpDeps> = {}) {
  const calls: { url: string; init: RequestInit }[] = [];
  const problems: ErpProblem[] = [];
  const cache = memoryCache();
  const fetchFn = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, init: init ?? {} });
    return answer(url, init ?? {});
  });
  const sleep = vi.fn(async () => undefined);
  const client = createErpClient({
    config: CONFIG,
    fetch: fetchFn as unknown as typeof fetch,
    cache: cache.runner,
    report: (p) => problems.push(p),
    sleep,
    now: Date.now,
    ...overrides,
  });
  const header = (i: number, name: string) => new Headers(calls[i]?.init.headers).get(name);
  return { client, calls, problems, cache, sleep, header };
}

describe('erp: configuration', () => {
  it('needs both the internal address and the key; the address must be http(s)', () => {
    expect(erpConfigFrom({ ERP_INTERNAL_URL: 'http://api:4100/', ERP_SERVICE_KEY: KEY })).toEqual(CONFIG);
    expect(erpConfigFrom({ ERP_INTERNAL_URL: 'http://api:4100' })).toBeNull();
    expect(erpConfigFrom({ ERP_SERVICE_KEY: KEY })).toBeNull();
    expect(erpConfigFrom({ ERP_INTERNAL_URL: 'ftp://api', ERP_SERVICE_KEY: KEY })).toBeNull();
    expect(erpConfigFrom({ ERP_INTERNAL_URL: 'not a url', ERP_SERVICE_KEY: KEY })).toBeNull();
  });

  it('without a configuration every call is ERP_UNAVAILABLE (not-configured), reported, nothing fetched', async () => {
    const { client, calls, problems } = setup(() => ok(SCHOOL), { config: null });
    await expect(client.school(null)).rejects.toMatchObject({ code: 'ERP_UNAVAILABLE', details: { reason: 'not-configured' } });
    expect(calls).toHaveLength(0);
    expect(problems).toEqual([{ reason: 'not-configured', route: 'GET /school' }]);
  });
});

describe('erp: the request on the wire', () => {
  it('the internal base path, `Authorization: Service <key>`, `X-Applicant-Ip` when a visitor caused it', async () => {
    const { client, calls, header } = setup(() => ok(SCHOOL));
    await client.school('41.33.2.1');
    expect(calls[0]?.url).toBe('http://api:4100/internal/website/v1/school');
    expect(header(0, 'authorization')).toBe(`Service ${KEY}`);
    expect(header(0, 'x-applicant-ip')).toBe('41.33.2.1');
    expect(calls[0]?.init.redirect).toBe('error');
  });

  it('no `X-Applicant-Ip` on the website’s own read (the health check)', async () => {
    const { client, header } = setup(() => ok(SCHOOL));
    await client.ping();
    expect(header(0, 'x-applicant-ip')).toBeNull();
    expect(header(0, 'authorization')).toBe(`Service ${KEY}`);
  });

  it('the jobs page and job addresses', async () => {
    const { client, calls } = setup((url) => (url.includes('/jobs?') ? ok({ items: [JOB_SUMMARY], total: 1, page: 2, limit: 10 }) : ok(JOB)));
    await client.jobs({ page: 2, limit: 10 }, '1.2.3.4');
    await client.job('ab12cd34', '1.2.3.4');
    expect(calls.map((c) => c.url)).toEqual([
      'http://api:4100/internal/website/v1/jobs?page=2&limit=10',
      'http://api:4100/internal/website/v1/jobs/ab12cd34',
    ]);
  });

  it('an address that can’t be a public id is a 404 without asking the ERP', async () => {
    const { client, calls } = setup(() => ok(JOB));
    for (const id of ['../school', 'AB12CD34', 'ab12cd3', 'ab12cd345', '']) {
      await expect(client.job(id, null)).rejects.toMatchObject({ code: 'JOB_NOT_FOUND', status: 404 });
    }
    expect(calls).toHaveLength(0);
  });
});

describe('erp: validation fails closed on a wrong shape, drops what it doesn’t know', () => {
  it('a key the contract doesn’t name is dropped, not refused — at the top and deep inside (a newer API added it)', async () => {
    const { client, problems } = setup(() => ok({ ...SCHOOL, addedLater: 'x', limits: { ...SCHOOL.limits, perIpPerMinute: 1 } }));
    expect(await client.school(null)).toEqual(SCHOOL);
    const question = { id: '0b9f6f6e-4f0a-4c1b-9a43-1f6d1c0f3b7e', label: { en: 'a', ar: 'b' }, type: 'YES_NO', required: true };
    const job = { ...JOB, salaryBand: 'B', questions: [{ ...question, weight: 3 }] };
    expect(await setup(() => ok(job)).client.job('ab12cd34', null)).toEqual({ ...JOB, questions: [question] });
    const page = { items: [{ ...JOB_SUMMARY, campus: { en: 'x', ar: 'y' } }], total: 1, page: 1, limit: 20, cursor: 'z' };
    expect((await setup(() => ok(page)).client.jobs({}, null)).items).toEqual([JOB_SUMMARY]);
    expect(problems).toEqual([]);
  });

  it('a missing field the contract needs is ERP_UNAVAILABLE (bad-answer), reported (E53)', async () => {
    const noTitle = Object.fromEntries(Object.entries(JOB).filter(([key]) => key !== 'title'));
    const { client, problems } = setup(() => ok(noTitle));
    await expect(client.job('ab12cd34', null)).rejects.toMatchObject({ code: 'ERP_UNAVAILABLE', status: 503, details: { reason: 'bad-answer' } });
    expect(problems).toEqual([{ reason: 'bad-answer', route: 'GET /jobs/:publicId', upstreamStatus: 200 }]);
  });

  it('a jobs page with a wrong type, no envelope, or not JSON at all fails', async () => {
    const bad = [
      ok({ items: [{ ...JOB_SUMMARY, openings: '2' }], total: 1, page: 1, limit: 20 }),
      Response.json({ items: [], total: 0, page: 1, limit: 20 }),
      new Response('<html>oops</html>', { status: 200 }),
    ];
    for (const res of bad) {
      await expect(setup(() => res.clone()).client.jobs({}, null)).rejects.toMatchObject({ code: 'ERP_UNAVAILABLE' });
    }
  });

  it('a valid answer passes through as the contract’s shape', async () => {
    expect(await setup(() => ok(SCHOOL)).client.school(null)).toEqual(SCHOOL);
    expect(await setup(() => ok(JOB)).client.job('ab12cd34', null)).toEqual(JOB);
  });
});

describe('erp: errors mapped to the contract’s codes', () => {
  it.each([
    [404, 'JOB_NOT_FOUND'],
    [404, 'NOT_FOUND'],
    [409, 'JOB_CLOSED'],
    [400, 'VALIDATION_FAILED'],
    [400, 'PRIVACY_NOTICE_CHANGED'],
    [400, 'INVALID_FILE_TYPE'],
    [413, 'FILE_TOO_LARGE'],
  ])('%i %s → that code and status', (status, code) => {
    const e = errorFromAnswer(status, new Headers(), { success: false, statusCode: status, error: code, message: 'x', params: { fields: 'email' } });
    expect(e).toBeInstanceOf(ErpError);
    expect(e).toMatchObject({ code, status, details: { params: { fields: 'email' } } });
  });

  it('429 TOO_MANY_REQUESTS carries its seconds: `Retry-After` first, else `params.count`', () => {
    const body = { success: false, statusCode: 429, error: 'TOO_MANY_REQUESTS', message: 'x', params: { count: 120 } };
    expect(errorFromAnswer(429, new Headers({ 'retry-after': '90' }), body).details.retryAfterSeconds).toBe(90);
    expect(errorFromAnswer(429, new Headers(), body)).toMatchObject({ code: 'TOO_MANY_REQUESTS', status: 429, details: { retryAfterSeconds: 120 } });
  });

  it('503 SERVICE_BUSY carries `Retry-After`', () => {
    const e = errorFromAnswer(503, new Headers({ 'Retry-After': '5' }), { success: false, statusCode: 503, error: 'SERVICE_BUSY', message: 'x' });
    expect(e).toMatchObject({ code: 'SERVICE_BUSY', status: 503, details: { retryAfterSeconds: 5 } });
  });

  it('401 (the key refused) is never shown as such: ERP_UNAVAILABLE (key-rejected)', () => {
    const e = errorFromAnswer(401, new Headers(), { success: false, statusCode: 401, error: 'SERVICE_KEY_INVALID', message: 'x' });
    expect(e).toMatchObject({ code: 'ERP_UNAVAILABLE', status: 503, details: { reason: 'key-rejected' } });
  });

  it('a code with the wrong status, an unknown code, a 500 or no envelope → ERP_UNAVAILABLE', () => {
    const env = (status: number, error: string) => ({ success: false, statusCode: status, error, message: 'x' });
    expect(errorFromAnswer(500, new Headers(), env(500, 'JOB_CLOSED')).details.reason).toBe('server-error');
    expect(errorFromAnswer(418, new Headers(), env(418, 'TEAPOT')).details.reason).toBe('bad-answer');
    expect(errorFromAnswer(500, new Headers(), env(500, 'INTERNAL_ERROR')).details.reason).toBe('server-error');
    expect(errorFromAnswer(502, new Headers(), 'Bad gateway').details.reason).toBe('server-error');
    for (const e of [errorFromAnswer(404, new Headers(), undefined), errorFromAnswer(400, new Headers(), env(400, 'JOB_CLOSED'))]) {
      expect(e.code).toBe('ERP_UNAVAILABLE');
    }
  });

  it('a job’s 404 through the client: JOB_NOT_FOUND, not reported (an ordinary answer)', async () => {
    const { client, problems } = setup(() => err(404, 'JOB_NOT_FOUND'));
    await expect(client.job('ab12cd34', null)).rejects.toMatchObject({ code: 'JOB_NOT_FOUND', status: 404 });
    expect(problems).toEqual([]);
  });

  it('the key refused through the client: reported with codes only — never the key', async () => {
    const { client, problems } = setup(() => err(401, 'SERVICE_KEY_INVALID'));
    await expect(client.school('1.2.3.4')).rejects.toMatchObject({ code: 'ERP_UNAVAILABLE' });
    expect(problems).toEqual([{ reason: 'key-rejected', route: 'GET /school', upstreamStatus: 401 }]);
    expect(JSON.stringify(problems)).not.toContain(KEY);
    expect(JSON.stringify(problems)).not.toContain('1.2.3.4');
  });
});

describe('erp: unreachable and slow', () => {
  it('a network failure → ERP_UNAVAILABLE (network)', async () => {
    const { client, problems } = setup(() => {
      throw new TypeError('fetch failed');
    });
    await expect(client.school(null)).rejects.toMatchObject({ code: 'ERP_UNAVAILABLE', details: { reason: 'network' } });
    expect(problems[0]?.reason).toBe('network');
  });

  it('every read has an 8 s timeout; slower → ERP_UNAVAILABLE (timeout) (E52)', async () => {
    const spy = vi.spyOn(AbortSignal, 'timeout');
    const { client, calls } = setup(() => ok(SCHOOL));
    await client.school(null);
    expect(spy).toHaveBeenCalledWith(ERP_READ_TIMEOUT_MS);
    expect(calls[0]?.init.signal).toBeInstanceOf(AbortSignal);
    spy.mockRestore();

    const slow = setup(() => {
      throw new DOMException('The operation was aborted due to timeout', 'TimeoutError');
    });
    await expect(slow.client.jobs({}, null)).rejects.toMatchObject({ code: 'ERP_UNAVAILABLE', details: { reason: 'timeout' } });
    expect(slow.problems).toEqual([{ reason: 'timeout', route: 'GET /jobs' }]);
  });
});

describe('erp: the data cache (GETs, 60 s, tags)', () => {
  it('the school, a jobs page and a job: each under its key with its tags', async () => {
    const { client, cache } = setup((url) =>
      url.endsWith('/school') ? ok(SCHOOL) : url.includes('/jobs?') ? ok({ items: [], total: 0, page: 1, limit: 20 }) : ok(JOB),
    );
    await client.school(null);
    await client.jobs({}, null);
    await client.job('ab12cd34', null);
    expect(Object.fromEntries(cache.tags)).toEqual({
      'erp|school': [ERP_CACHE_TAGS.all, ERP_CACHE_TAGS.school],
      'erp|jobs|1|20': [ERP_CACHE_TAGS.all, ERP_CACHE_TAGS.jobs],
      'erp|job|ab12cd34': [ERP_CACHE_TAGS.all, ERP_CACHE_TAGS.jobs, 'erp:job:ab12cd34'],
    });
  });

  it('the cache key never holds the visitor: two visitors share one answer, the ERP asked once', async () => {
    const { client, calls } = setup(() => ok(SCHOOL));
    await client.school('1.1.1.1');
    await client.school('2.2.2.2');
    expect(calls).toHaveLength(1);
  });

  it('a job’s 404 is cached too (a scanner repeating an address doesn’t reach the ERP again)', async () => {
    const { client, calls } = setup(() => err(404, 'JOB_NOT_FOUND'));
    await expect(client.job('ab12cd34', null)).rejects.toMatchObject({ code: 'JOB_NOT_FOUND' });
    await expect(client.job('ab12cd34', null)).rejects.toMatchObject({ code: 'JOB_NOT_FOUND' });
    expect(calls).toHaveLength(1);
  });

  it('an unavailable ERP is never cached: the next request asks again', async () => {
    let n = 0;
    const { client, calls } = setup(() => (n++ === 0 ? err(500, 'INTERNAL_ERROR') : ok(SCHOOL)));
    await expect(client.school(null)).rejects.toMatchObject({ code: 'ERP_UNAVAILABLE' });
    expect(await client.school(null)).toEqual(SCHOOL);
    expect(calls).toHaveLength(2);
  });

  it('jobs paging is clamped to the contract’s range before it becomes a cache key', async () => {
    const { client, calls, cache } = setup(() => ok({ items: [], total: 0, page: 1, limit: 50 }));
    await client.jobs({ page: 0, limit: 500 }, null);
    await client.jobs({ page: -7, limit: 51 }, null);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe('http://api:4100/internal/website/v1/jobs?page=1&limit=50');
    await client.jobs({ page: 99_999, limit: 0 }, null).catch(() => undefined);
    await client.jobs({ page: Number.NaN, limit: Number.NaN }, null).catch(() => undefined);
    expect([...cache.entries.keys()]).toEqual(['erp|jobs|1|50', 'erp|jobs|1000|1', 'erp|jobs|1|20']);
  });

  it('the health check and the logo skip the cache', async () => {
    const { client, cache } = setup(() => ok(SCHOOL));
    await client.ping();
    expect(cache.entries.size).toBe(0);
  });
});

describe('erp: an outage behind Next 16’s data cache (stale served, refresh errors swallowed)', () => {
  const JOBS_PAGE = { items: [JOB_SUMMARY], total: 1, page: 1, limit: 20 };

  function outage() {
    let t = 1_700_000_000_000;
    let up = true;
    const cache = next16Cache(() => t);
    const answers = (url: string) => {
      if (!up) throw new TypeError('fetch failed');
      return url.endsWith('/school') ? ok(SCHOOL) : url.includes('/jobs?') ? ok(JOBS_PAGE) : ok(JOB);
    };
    const s = setup(answers, { cache: cache.runner, now: () => t });
    return { ...s, cache, advance: (ms: number) => (t += ms), down: () => (up = false), back: () => (up = true) };
  }

  it('the limits: an hour for the school profile, 10 minutes for jobs and job pages', () => {
    expect(ERP_MAX_AGE_MS).toEqual({ school: 60 * 60_000, jobs: 10 * 60_000 });
  });

  it('jobs and a job page: served stale up to 10 minutes after the ERP last answered, then ERP_UNAVAILABLE (stale)', async () => {
    const o = outage();
    await o.client.jobs({}, null);
    await o.client.job('ab12cd34', null);
    o.down();
    o.advance(ERP_MAX_AGE_MS.jobs);
    expect((await o.client.jobs({}, null)).items).toHaveLength(1);
    expect((await o.client.job('ab12cd34', null)).publicId).toBe('ab12cd34');
    await flush();
    expect(o.cache.refreshes()).toBeGreaterThan(0);
    o.advance(1);
    await expect(o.client.jobs({}, null)).rejects.toMatchObject({ code: 'ERP_UNAVAILABLE', details: { reason: 'stale' } });
    await expect(o.client.job('ab12cd34', null)).rejects.toMatchObject({ code: 'ERP_UNAVAILABLE', details: { reason: 'stale' } });
    expect(o.problems).toContainEqual({ reason: 'stale', route: 'GET /jobs' });
    expect(o.problems).toContainEqual({ reason: 'stale', route: 'GET /jobs/:publicId' });
  });

  it('a cached job 404 ages the same way (a job opened during the outage isn’t hidden for ever)', async () => {
    let t = 1_700_000_000_000;
    let up = true;
    const cache = next16Cache(() => t);
    const { client } = setup(
      () => {
        if (!up) throw new TypeError('fetch failed');
        return err(404, 'JOB_NOT_FOUND');
      },
      { cache: cache.runner, now: () => t },
    );
    await expect(client.job('ab12cd34', null)).rejects.toMatchObject({ code: 'JOB_NOT_FOUND' });
    up = false;
    t += ERP_MAX_AGE_MS.jobs + 1;
    await expect(client.job('ab12cd34', null)).rejects.toMatchObject({ code: 'ERP_UNAVAILABLE', details: { reason: 'stale' } });
  });

  it('the school profile: served up to an hour after the ERP last answered, then ERP_UNAVAILABLE (stale)', async () => {
    const o = outage();
    const first = await o.client.schoolWithTime(null);
    o.down();
    o.advance(ERP_MAX_AGE_MS.school);
    const stale = await o.client.schoolWithTime(null);
    expect(stale.profile).toEqual(SCHOOL);
    expect(stale.fetchedAt).toBe(first.fetchedAt);
    await flush();
    o.advance(1);
    await expect(o.client.school(null)).rejects.toMatchObject({ code: 'ERP_UNAVAILABLE', details: { reason: 'stale' } });
  });

  it('when the ERP answers again, the refresh replaces the old answer and the age starts over', async () => {
    const o = outage();
    await o.client.jobs({}, null);
    o.down();
    o.advance(ERP_MAX_AGE_MS.jobs + 1);
    await expect(o.client.jobs({}, null)).rejects.toMatchObject({ code: 'ERP_UNAVAILABLE' });
    await flush();
    o.back();
    await expect(o.client.jobs({}, null)).rejects.toMatchObject({ code: 'ERP_UNAVAILABLE' });
    await flush();
    expect((await o.client.jobs({}, null)).items).toHaveLength(1);
  });
});

describe('erp: the logo', () => {
  const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
  const logo = (headers: Record<string, string>, body: Uint8Array = PNG) =>
    new Response(body as BodyInit, { status: 200, headers: { 'content-type': 'image/png', ...headers } });

  it('the bytes and the version the ERP says they are', async () => {
    const { client, header } = setup(() => logo({ 'x-logo-version': 'v1abc' }));
    expect(await client.logo('1.2.3.4')).toEqual({ version: 'v1abc', png: PNG });
    expect(header(0, 'x-applicant-ip')).toBe('1.2.3.4');
  });

  it('no logo (404 NOT_FOUND) → null', async () => {
    expect(await setup(() => err(404, 'NOT_FOUND')).client.logo(null)).toBeNull();
  });

  it('not a PNG, no version, a version that isn’t a token, or too large → ERP_UNAVAILABLE', async () => {
    const bad = [
      logo({ 'x-logo-version': 'v1' }, new Uint8Array([1, 2, 3])),
      logo({}),
      logo({ 'x-logo-version': '../../etc' }),
      logo({ 'x-logo-version': 'v1', 'content-type': 'image/svg+xml' }),
      logo({ 'x-logo-version': 'v1', 'content-length': String(5 * 1024 * 1024) }),
    ];
    for (const res of bad) await expect(setup(() => res).client.logo(null)).rejects.toMatchObject({ code: 'ERP_UNAVAILABLE' });
  });

  it('read within 4 MB whatever the length says: a body that grows past it stops being read', async () => {
    let pulled = 0;
    const stream = new ReadableStream<Uint8Array>({
      start(c) {
        c.enqueue(PNG);
      },
      pull(c) {
        pulled++;
        if (pulled > 100) c.close();
        else c.enqueue(new Uint8Array(1024 * 1024));
      },
    });
    const res = new Response(stream, { status: 200, headers: { 'content-type': 'image/png', 'x-logo-version': 'v1' } });
    const { client, problems } = setup(() => res);
    await expect(client.logo(null)).rejects.toMatchObject({ code: 'ERP_UNAVAILABLE', details: { reason: 'bad-answer' } });
    expect(pulled).toBeLessThanOrEqual(Math.ceil(ERP_LOGO_MAX_BYTES / (1024 * 1024)) + 2);
    expect(problems).toEqual([{ reason: 'bad-answer', route: 'GET /school/logo', upstreamStatus: 200 }]);
  });

  it('a logo that stalls is given up on within the read timeout', async () => {
    const real = AbortSignal.timeout.bind(AbortSignal);
    let n = 0;
    // The first timeout is the request's; the second, the body read's — already run out.
    const spy = vi.spyOn(AbortSignal, 'timeout').mockImplementation((ms) => (++n === 2 ? AbortSignal.abort() : real(ms)));
    const stalled = new ReadableStream<Uint8Array>({ pull: () => new Promise(() => undefined) });
    const res = new Response(stalled, { status: 200, headers: { 'content-type': 'image/png', 'x-logo-version': 'v1' } });
    const { client, problems } = setup(() => res);
    await expect(client.logo(null)).rejects.toMatchObject({ code: 'ERP_UNAVAILABLE', details: { reason: 'timeout' } });
    expect(spy).toHaveBeenNthCalledWith(2, ERP_READ_TIMEOUT_MS);
    expect(problems).toEqual([{ reason: 'timeout', route: 'GET /school/logo' }]);
    spy.mockRestore();
  });
});

describe('erp: the submission', () => {
  const body = new TextEncoder().encode('--b\r\n...\r\n--b--\r\n');
  const input = {
    publicId: 'ab12cd34',
    body,
    contentType: 'multipart/form-data; boundary=b',
    applicantIp: '41.33.2.1',
    submissionId: SUBMISSION_ID,
  };

  it('POSTs the bytes as sent, with the content type, the key, `X-Applicant-Ip` and `Idempotency-Key`, `no-store`, a 75 s timeout', async () => {
    const spy = vi.spyOn(AbortSignal, 'timeout');
    const { client, calls, header, cache } = setup(() => ok({ received: true }, 201));
    expect(await client.submitApplication(input)).toEqual({ received: true });
    expect(calls[0]?.url).toBe('http://api:4100/internal/website/v1/jobs/ab12cd34/applications');
    expect(calls[0]?.init.method).toBe('POST');
    expect(calls[0]?.init.cache).toBe('no-store');
    expect(calls[0]?.init.body).toBe(body);
    expect(header(0, 'content-type')).toBe('multipart/form-data; boundary=b');
    expect(header(0, 'x-applicant-ip')).toBe('41.33.2.1');
    expect(header(0, 'authorization')).toBe(`Service ${KEY}`);
    expect(header(0, 'idempotency-key')).toBe(SUBMISSION_ID);
    expect(ERP_SUBMIT_TIMEOUT_MS).toBe(75_000);
    expect(spy).toHaveBeenCalledWith(ERP_SUBMIT_TIMEOUT_MS);
    expect(cache.entries.size).toBe(0);
    spy.mockRestore();
  });

  it('retries once on 503 SERVICE_BUSY after its Retry-After; a second busy answer comes back', async () => {
    let n = 0;
    const once = setup(() => (n++ === 0 ? err(503, 'SERVICE_BUSY', undefined, { 'Retry-After': '5' }) : ok({ received: true }, 201)));
    expect(await once.client.submitApplication(input)).toEqual({ received: true });
    expect(once.sleep).toHaveBeenCalledWith(5000);
    expect(once.calls).toHaveLength(2);
    // The retry is the same submission: the same id, so the ERP stores it once at most.
    expect(once.header(1, 'idempotency-key')).toBe(SUBMISSION_ID);

    const twice = setup(() => err(503, 'SERVICE_BUSY', undefined, { 'Retry-After': '5' }));
    await expect(twice.client.submitApplication(input)).rejects.toMatchObject({ code: 'SERVICE_BUSY', details: { retryAfterSeconds: 5 } });
    expect(twice.calls).toHaveLength(2);
  });

  it('each refusal comes back as its code (409, 400 with fields, 413, 429)', async () => {
    await expect(setup(() => err(409, 'JOB_CLOSED')).client.submitApplication(input)).rejects.toMatchObject({ code: 'JOB_CLOSED' });
    await expect(setup(() => err(400, 'VALIDATION_FAILED', { fields: 'email' })).client.submitApplication(input)).rejects.toMatchObject({
      code: 'VALIDATION_FAILED',
      details: { params: { fields: 'email' } },
    });
    await expect(setup(() => err(413, 'FILE_TOO_LARGE')).client.submitApplication(input)).rejects.toMatchObject({ code: 'FILE_TOO_LARGE' });
    await expect(setup(() => err(429, 'TOO_MANY_REQUESTS', { count: 30 })).client.submitApplication(input)).rejects.toMatchObject({
      code: 'TOO_MANY_REQUESTS',
      details: { retryAfterSeconds: 30 },
    });
  });

  it('a 201 that isn’t `{ received: true }` is ERP_UNAVAILABLE; one with a field added later is still received', async () => {
    for (const data of [{ received: false }, {}, { ok: true }]) {
      await expect(setup(() => ok(data, 201)).client.submitApplication(input)).rejects.toMatchObject({ code: 'ERP_UNAVAILABLE' });
    }
    await expect(setup(() => ok({ received: true, id: 'x' }, 201)).client.submitApplication(input)).resolves.toEqual({ received: true });
  });

  it('a body over 5 MB + 64 KB or a bad public id never leaves the website', async () => {
    const { client, calls } = setup(() => ok({ received: true }, 201));
    await expect(client.submitApplication({ ...input, body: new Uint8Array(5 * 1024 * 1024 + 64 * 1024 + 1) })).rejects.toMatchObject({
      code: 'FILE_TOO_LARGE',
    });
    await expect(client.submitApplication({ ...input, publicId: '../x' })).rejects.toMatchObject({ code: 'JOB_NOT_FOUND' });
    expect(calls).toHaveLength(0);
  });

  it('a submission id that isn’t a UUID is a programming error, never sent', async () => {
    const { client, calls } = setup(() => ok({ received: true }, 201));
    for (const submissionId of ['', 'abc', `${SUBMISSION_ID}x`]) {
      await expect(client.submitApplication({ ...input, submissionId })).rejects.toThrow('submissionId must be a UUID');
    }
    expect(calls).toHaveLength(0);
  });
});
