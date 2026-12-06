import { describe, expect, it, vi } from 'vitest';
import { APPLY_PARTS, type ApplyAnswer } from './apply-contract';
import { handleApply, handleFormToken, isSameOrigin, reportOnce, type ApplyDeps } from './apply';
import { ErpError, type ApplicationUploadInput } from '@/lib/erp/erp';
import { issueFormToken } from './form-token';
import { HOUR_MS, SUBMISSION_TOTAL_KEY, SubmissionLimiter, UploadSlots, VisitorLimiter } from '@/lib/security/rate-limit';
import { SOCKET_PEER_HEADER } from '@/lib/security/visitor-ip';

/*
 * The apply route handler (plan T18): one test per edge case (E54âE59) and per rule it carries â
 * the order of `modules/careers/apply/submission.ts` (length â peek â slot â read â the form's checks â send), the
 * upload slot given back in a `finally`, the submission id forwarded (G-26) and the counts settled
 * by the ERP's answer (G-25). The ERP is a fake; the limiter, slots and token are the real ones on a
 * fixed clock.
 */

const SECRET = 'a-form-token-secret-of-at-least-32-characters';
const JOB = 'ab12cd34';
const HOST = 'careers.example.test';
const ORIGIN = `https://${HOST}`;
const IP = '203.0.113.7';
const START = Date.UTC(2026, 11, 4, 9, 0, 0);
const SUBMISSION_ID = '0b9c8f0e-3c2a-4f7e-9a51-2d6f1e0c7b11';
const QUESTION = '7d0f3c1a-55b2-4b8e-9f3d-1c2b3a4d5e6f';
const PDF = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37, 0x0a]);

function application(over: Record<string, unknown> = {}) {
  return {
    fullName: 'Mariam Adel',
    phone: '010 1234 5678',
    email: 'mariam@example.com',
    nationalId: null,
    note: null,
    answers: [{ questionId: QUESTION, value: true }],
    consent: true,
    privacyNoticeVersion: 3,
    language: 'en',
    ...over,
  };
}

interface Built {
  body: Uint8Array;
  contentType: string;
}

async function multipart(parts: {
  application?: unknown;
  cv?: Uint8Array | null;
  cvName?: string;
  token?: string;
  submissionId?: string;
  honeypot?: string;
}): Promise<Built> {
  const form = new FormData();
  form.append(APPLY_PARTS.application, typeof parts.application === 'string' ? parts.application : JSON.stringify(parts.application ?? application()));
  if (parts.cv !== null) form.append(APPLY_PARTS.cv, new Blob([(parts.cv ?? PDF) as BlobPart], { type: 'application/pdf' }), parts.cvName ?? 'cv.pdf');
  form.append(APPLY_PARTS.formToken, parts.token ?? issueFormToken(SECRET, JOB, START - 10_000));
  form.append(APPLY_PARTS.submissionId, parts.submissionId ?? SUBMISSION_ID);
  form.append(APPLY_PARTS.honeypot, parts.honeypot ?? '');
  const encoded = new Response(form);
  return { body: new Uint8Array(await encoded.arrayBuffer()), contentType: encoded.headers.get('content-type')! };
}

function request(built: Built, headers: Record<string, string> = {}, body?: ReadableStream<Uint8Array>): Request {
  return new Request(`http://127.0.0.1:3000/careers/api/jobs/${JOB}/apply`, {
    method: 'POST',
    headers: {
      host: HOST,
      origin: ORIGIN,
      'sec-fetch-site': 'same-origin',
      'content-type': built.contentType,
      'content-length': String(built.body.byteLength),
      [SOCKET_PEER_HEADER]: IP,
      ...headers,
    },
    body: body ?? (built.body as BodyInit),
    // Node needs this for a stream body.
    ...(body ? { duplex: 'half' } : {}),
  } as RequestInit);
}

function setup(over: Partial<ApplyDeps> & { submit?: (input: ApplicationUploadInput) => Promise<{ received: true }>; perIp?: number } = {}) {
  let now = START;
  const limiter = new SubmissionLimiter(300, () => now);
  const slots = new UploadSlots();
  const submit = vi.fn(over.submit ?? (async () => ({ received: true as const })));
  const deps: ApplyDeps = {
    env: { NODE_ENV: 'test', FORM_TOKEN_SECRET: SECRET },
    now: () => now,
    limits: async () => ({ perIpPerHour: over.perIp ?? 60, perIpEmailPerHour: 3 }),
    freshNotice: async () => ({ en: 'New notice', ar: 'Ø¥Ø´Ø¹Ø§Ø± Ø¬Ø¯ÙØ¯', version: 4 }),
    limiter: () => limiter,
    slots: () => slots,
    client: () => ({ submitApplication: submit }),
    readDeadlineMs: 1_000,
    readIdleMs: 500,
    report: vi.fn(),
    ...over,
  };
  return {
    deps,
    limiter,
    slots,
    submit,
    advance: (ms: number) => {
      now += ms;
    },
    async send(parts: Parameters<typeof multipart>[0] = {}, headers: Record<string, string> = {}) {
      const res = await handleApply(request(await multipart(parts), headers), JOB, deps);
      return { status: res.status, answer: (await res.json()) as ApplyAnswer, headers: res.headers };
    },
  };
}

describe('apply: a submission that goes through', () => {
  it('forwards only the application and the CV, with the visitorâs IP and the submission id (G-26); 200 received', async () => {
    const s = setup();
    const res = await s.send({ cvName: 'Mariam Adel - CV (final).pdf' });
    expect(res).toMatchObject({ status: 200, answer: { result: 'received' } });
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(s.submit).toHaveBeenCalledTimes(1);
    const input = s.submit.mock.calls[0]![0];
    expect(input).toMatchObject({ publicId: JOB, applicantIp: IP, submissionId: SUBMISSION_ID });
    const forwarded = await new Response(input.body as BodyInit, { headers: { 'content-type': input.contentType } }).formData();
    expect([...forwarded.keys()]).toEqual(['application', 'cv']);
    // The CV under a name of the website's own, never the visitor's.
    expect((forwarded.get('cv') as File).name).toBe('cv.pdf');
    expect(JSON.parse(forwarded.get('application') as string)).toMatchObject({ email: 'mariam@example.com', consent: true });
    expect(s.slots.size()).toBe(0);
    // A 201 keeps every count (G-25).
    expect(s.limiter.totalCount()).toBe(1);
  });

  it('G-26: a retry of the same submit carries the same id', async () => {
    const s = setup();
    await s.send();
    await s.send();
    expect(s.submit.mock.calls.map((c) => c[0].submissionId)).toEqual([SUBMISSION_ID, SUBMISSION_ID]);
  });
});

describe('apply: the abuse checks', () => {
  it('E54: the honeypot filled â the confirmation; nothing sent to the ERP', async () => {
    const s = setup();
    expect((await s.send({ honeypot: 'https://spam.example' })).answer).toEqual({ result: 'received' });
    expect(s.submit).not.toHaveBeenCalled();
  });

  it('E54/E55: sent 1 s after the token (and at 2,999 ms) â the confirmation; nothing sent', async () => {
    const s = setup();
    expect((await s.send({ token: issueFormToken(SECRET, JOB, START - 1_000) })).answer).toEqual({ result: 'received' });
    expect((await s.send({ token: issueFormToken(SECRET, JOB, START - 2_999) })).answer).toEqual({ result: 'received' });
    expect(s.submit).not.toHaveBeenCalled();
    // Exactly 3,000 ms is a person.
    expect((await s.send({ token: issueFormToken(SECRET, JOB, START - 3_000) })).answer).toEqual({ result: 'received' });
    expect(s.submit).toHaveBeenCalledTimes(1);
  });

  it('E55: at 7,200 s â sent; at 7,201 s or tampered â "Form expired" with a fresh token, nothing sent', async () => {
    const s = setup();
    await s.send({ token: issueFormToken(SECRET, JOB, START - 7_200_000) });
    expect(s.submit).toHaveBeenCalledTimes(1);
    const old = await s.send({ token: issueFormToken(SECRET, JOB, START - 7_201_000) });
    expect(old.status).toBe(400);
    expect(old.answer).toMatchObject({ result: 'form-expired' });
    const fresh = (old.answer as { token: string }).token;
    expect(fresh.split('.')[2]).toBe(String(START));
    const tampered = await s.send({ token: `${fresh.slice(0, -2)}xx` });
    expect(tampered.answer).toMatchObject({ result: 'form-expired' });
    expect(s.submit).toHaveBeenCalledTimes(1);
    // The fresh token works once 3 s have passed.
    s.advance(3_000);
    expect((await s.send({ token: fresh })).answer).toEqual({ result: 'received' });
    expect(s.submit).toHaveBeenCalledTimes(2);
  });

  it('E55: "Form expired" counts per IP — the 61st expired submission within the hour → 429, no free tokens', async () => {
    const s = setup();
    const stale = issueFormToken(SECRET, JOB, START - 7_201_000);
    for (let i = 0; i < 60; i++) expect((await s.send({ token: stale })).answer).toMatchObject({ result: 'form-expired' });
    const res = await s.send({ token: stale });
    expect(res.status).toBe(429);
    expect(res.answer).toMatchObject({ result: 'too-many' });
    expect(s.submit).not.toHaveBeenCalled();
    // Per IP only: the total stays for stored applications.
    expect(s.limiter.totalCount()).toBe(0);
  });

  it('E56: the 61st submission within a sliding hour from one IP â 429 with the minutes; nothing sent', async () => {
    const s = setup();
    for (let i = 0; i < 60; i++) {
      s.advance(1_000);
      await s.send({ application: application({ email: `a${i}@example.com` }) });
    }
    expect(s.submit).toHaveBeenCalledTimes(60);
    const res = await s.send({ application: application({ email: 'a61@example.com' }) });
    expect(res.status).toBe(429);
    expect(res.answer).toEqual({ result: 'too-many', minutes: 60 });
    expect(Number(res.headers.get('retry-after'))).toBeGreaterThan(3_500);
    expect(s.submit).toHaveBeenCalledTimes(60);
    // Sliding: once the first (counted at +1 s) has left the window, one more goes through.
    s.advance(HOUR_MS - 59_000);
    expect((await s.send({ application: application({ email: 'a62@example.com' }) })).answer).toEqual({ result: 'received' });
  });

  it('E56: the 4th with the same email from one IP within the hour â 429', async () => {
    const s = setup();
    for (let i = 0; i < 3; i++) expect((await s.send()).answer).toEqual({ result: 'received' });
    const res = await s.send({ application: application({ email: ' MARIAM@example.com ' }) });
    expect(res.status).toBe(429);
    expect(s.submit).toHaveBeenCalledTimes(3);
    // Another email from the same IP still goes.
    expect((await s.send({ application: application({ email: 'other@example.com' }) })).answer).toEqual({ result: 'received' });
  });

  it('E56: the setting changed to 80 â the 61st is sent', async () => {
    const s = setup({ perIp: 80 });
    for (let i = 0; i < 61; i++) await s.send({ application: application({ email: `b${i}@example.com` }) });
    expect(s.submit).toHaveBeenCalledTimes(61);
  });

  it('E56: per IP from CF-Connecting-IP only behind Cloudflare (TRUST_CLOUDFLARE=1)', async () => {
    const plain = setup();
    for (let i = 0; i < 3; i++) await plain.send({}, { 'cf-connecting-ip': `198.51.100.${i}` });
    // Not behind Cloudflare: the header is anyone's words; the three are one visitor (the socket's).
    expect((await plain.send({}, { 'cf-connecting-ip': '198.51.100.9' })).status).toBe(429);

    const behind = setup({ env: { NODE_ENV: 'test', FORM_TOKEN_SECRET: SECRET, TRUST_CLOUDFLARE: '1' } });
    for (let i = 0; i < 4; i++) expect((await behind.send({}, { 'cf-connecting-ip': `198.51.100.${i}` })).answer).toEqual({ result: 'received' });
    expect(behind.submit.mock.calls.map((c) => c[0].applicantIp)).toEqual(['198.51.100.0', '198.51.100.1', '198.51.100.2', '198.51.100.3']);
  });

  it('E57: Content-Length of 7 MB â 413 before the body is read', async () => {
    const s = setup();
    let pulled = false;
    const body = new ReadableStream<Uint8Array>(
      {
        pull() {
          pulled = true;
          throw new Error('read');
        },
      },
      { highWaterMark: 0 },
    );
    const built = await multipart({});
    const res = await handleApply(request(built, { 'content-length': String(7 * 1024 * 1024) }, body), JOB, s.deps);
    expect(res.status).toBe(413);
    expect(await res.json()).toEqual({ result: 'cv', problem: 'size' });
    expect(pulled).toBe(false);
    expect(s.slots.size()).toBe(0);
    expect(s.submit).not.toHaveBeenCalled();
  });

  it('E58: a cross-origin POST â 403, nothing read or sent', async () => {
    const s = setup();
    expect((await s.send({}, { origin: 'https://evil.example', 'sec-fetch-site': 'cross-site' })).status).toBe(403);
    expect((await s.send({}, { origin: 'https://evil.example', 'sec-fetch-site': '' })).status).toBe(403);
    expect((await s.send({}, { origin: 'null' })).status).toBe(403);
    expect(s.submit).not.toHaveBeenCalled();
  });

  it('isSameOrigin: the requestâs own host or PUBLIC_BASE_URL; no Origin, another site or a same-site page â refused', () => {
    const h = (headers: Record<string, string>) => new Headers({ host: HOST, ...headers });
    expect(isSameOrigin(h({ origin: ORIGIN }), {})).toBe(true);
    expect(isSameOrigin(h({ origin: `http://${HOST}`, 'sec-fetch-site': 'same-origin' }), {})).toBe(true);
    expect(isSameOrigin(h({ origin: 'https://careers.school.example' }), { PUBLIC_BASE_URL: 'https://careers.school.example' })).toBe(true);
    expect(isSameOrigin(h({}), {})).toBe(false);
    expect(isSameOrigin(h({ origin: ORIGIN, 'sec-fetch-site': 'same-site' }), {})).toBe(false);
    expect(isSameOrigin(h({ origin: 'https://evil.example' }), { PUBLIC_BASE_URL: ORIGIN.replace('careers', 'x') })).toBe(false);
    expect(isSameOrigin(h({ origin: 'javascript:alert(1)' }), {})).toBe(false);
  });
});

describe('apply: the order of modules/careers/apply/submission.ts, and the slot', () => {
  it('a full per-IP window â 429 at the peek: no slot taken, the body never read', async () => {
    const s = setup({ perIp: 10 });
    for (let i = 0; i < 10; i++) await s.send({ application: application({ email: `c${i}@example.com` }) });
    const take = vi.spyOn(s.slots, 'take');
    let pulled = false;
    const body = new ReadableStream<Uint8Array>(
      {
        pull() {
          pulled = true;
          throw new Error('read');
        },
      },
      { highWaterMark: 0 },
    );
    const res = await handleApply(request(await multipart({}), {}, body), JOB, s.deps);
    expect(res.status).toBe(429);
    expect(take).not.toHaveBeenCalled();
    expect(pulled).toBe(false);
  });

  it('the upload slot is given back when the ERP call throws (finally)', async () => {
    const s = setup({
      submit: async () => {
        throw new Error('boom');
      },
    });
    await expect(s.send()).rejects.toThrow('boom');
    expect(s.slots.size()).toBe(0);
  });

  it('the third upload at once from one visitor â 429; the eleventh in the process â 503 with Retry-After', async () => {
    const s = setup();
    const held = [s.slots.take(IP), s.slots.take(IP)];
    expect((await s.send()).status).toBe(429);
    for (const slot of held) if (slot.ok) slot.release();
    for (let i = 0; i < 10; i++) s.slots.take(`192.0.2.${i}`);
    const busy = await s.send();
    expect(busy.status).toBe(503);
    expect(busy.headers.get('retry-after')).toBe('5');
    expect(busy.answer).toEqual({ result: 'unavailable' });
  });

  it('a body that stalls past the deadline â 408, counted per IP only', async () => {
    const s = setup();
    const stalled = new ReadableStream<Uint8Array>({ pull: () => new Promise(() => undefined) });
    const res = await handleApply(request(await multipart({}), {}, stalled), JOB, s.deps);
    expect(res.status).toBe(408);
    expect(s.limiter.countOf(`submit:ip:${IP}`)).toBe(1);
    expect(s.limiter.totalCount()).toBe(0);
    expect(s.slots.size()).toBe(0);
  });

  it('an upload that drips a byte and then goes quiet → 408 at the idle limit, long before the deadline; the slot given back', async () => {
    const s = setup({ readDeadlineMs: 60_000, readIdleMs: 50 });
    let pulls = 0;
    const dripping = new ReadableStream<Uint8Array>(
      {
        async pull(c) {
          pulls++;
          if (pulls === 1) c.enqueue(new Uint8Array(1));
          else await new Promise(() => undefined);
        },
      },
      { highWaterMark: 0 },
    );
    const started = Date.now();
    const res = await handleApply(request(await multipart({}), {}, dripping), JOB, s.deps);
    expect(res.status).toBe(408);
    expect(Date.now() - started).toBeLessThan(5_000);
    expect(s.slots.size()).toBe(0);
    expect(s.limiter.countOf(`submit:ip:${IP}`)).toBe(1);
  });

  it('the school profile unavailable â 503, nothing read', async () => {
    const s = setup({
      limits: async () => {
        throw new ErpError('ERP_UNAVAILABLE', 503, { reason: 'timeout' });
      },
    });
    expect(await s.send()).toMatchObject({ status: 503, answer: { result: 'unavailable' } });
  });

  it('no FORM_TOKEN_SECRET in production â 503, reported', async () => {
    const s = setup({ env: { NODE_ENV: 'production' } });
    expect((await s.send()).status).toBe(503);
    expect(s.deps.report).toHaveBeenCalledWith('FORM_TOKEN_SECRET missing');
  });
});

describe('apply: the formâs own checks', () => {
  it('fields the shared schema refuses â 400 with their names; per IP and per IP + email counted, the total given back', async () => {
    const s = setup();
    const res = await s.send({ application: application({ fullName: 'M', phone: 'abc', consent: false }) });
    expect(res.status).toBe(400);
    expect(res.answer).toEqual({ result: 'fields', fields: expect.arrayContaining(['fullName', 'phone', 'consent']) as string[] });
    expect(s.submit).not.toHaveBeenCalled();
    expect(s.limiter.countOf(`submit:ip:${IP}`)).toBe(1);
    expect(s.limiter.totalCount()).toBe(0);
  });

  it('a CV that isnât a PDF or a ZIP by its first bytes â 400 (type); none â 400; over 5 MB â 413', async () => {
    const s = setup();
    expect((await s.send({ cv: new TextEncoder().encode('MZ\x90\x00 not a pdf'), cvName: 'cv.pdf' })).answer).toEqual({ result: 'cv', problem: 'type' });
    expect((await s.send({ cv: null })).answer).toEqual({ result: 'cv', problem: 'type' });
    const docx = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00]);
    expect((await s.send({ cv: docx, cvName: 'cv.docx', application: application({ email: 'x@example.com' }) })).answer).toEqual({
      result: 'received',
    });
    expect(s.submit).toHaveBeenCalledTimes(1);
    const input = s.submit.mock.calls[0]![0];
    const forwarded = await new Response(input.body as BodyInit, { headers: { 'content-type': input.contentType } }).formData();
    expect((forwarded.get('cv') as File).name).toBe('cv.docx');
  });

  it('a submission id that isnât a UUID â refused, nothing sent', async () => {
    const s = setup();
    expect((await s.send({ submissionId: 'not-a-uuid' })).status).toBe(400);
    expect(s.submit).not.toHaveBeenCalled();
  });
});

describe('apply: the ERPâs answers (F2) and how the counts settle (G-25)', () => {
  const refusing = (code: ConstructorParameters<typeof ErpError>[0], status: number, details: ConstructorParameters<typeof ErpError>[2] = {}) =>
    setup({
      submit: async () => {
        throw new ErpError(code, status, details);
      },
    });

  it('E59: 409 JOB_CLOSED â "stopped accepting" (closed); per IP and per IP + email kept, the total given back', async () => {
    const s = refusing('JOB_CLOSED', 409);
    expect(await s.send()).toMatchObject({ status: 409, answer: { result: 'closed' } });
    expect(s.limiter.countOf(`submit:ip:${IP}`)).toBe(1);
    expect(s.limiter.totalCount()).toBe(0);
  });

  it('404 JOB_NOT_FOUND â closed too (the job is gone)', async () => {
    expect(await refusing('JOB_NOT_FOUND', 404).send()).toMatchObject({ status: 404, answer: { result: 'closed' } });
  });

  it('400 VALIDATION_FAILED â the fields the ERP named', async () => {
    const s = refusing('VALIDATION_FAILED', 400, { params: { fields: `phone,answers.${QUESTION}` } });
    expect((await s.send()).answer).toEqual({ result: 'fields', fields: ['phone', `answers.${QUESTION}`] });
  });

  it('400 PRIVACY_NOTICE_CHANGED → the current notice (past the cache), to tick again; the school’s change, so all three counts given back', async () => {
    const s = refusing('PRIVACY_NOTICE_CHANGED', 400);
    expect((await s.send()).answer).toEqual({ result: 'notice-changed', notice: { en: 'New notice', ar: 'Ø¥Ø´Ø¹Ø§Ø± Ø¬Ø¯ÙØ¯', version: 4 } });
    // Lead, 2026-12-04: a notice changed under the applicant never uses up their tries.
    expect(s.limiter.countOf(`submit:ip:${IP}`)).toBe(0);
    expect(s.limiter.countOf(SUBMISSION_TOTAL_KEY)).toBe(0);
    for (let i = 0; i < 5; i++) expect((await s.send()).answer).toMatchObject({ result: 'notice-changed' });
  });

  it('400 INVALID_FILE_TYPE / 413 FILE_TOO_LARGE â under the CV field', async () => {
    expect((await refusing('INVALID_FILE_TYPE', 400).send()).answer).toEqual({ result: 'cv', problem: 'type' });
    expect(await refusing('FILE_TOO_LARGE', 413).send()).toMatchObject({ status: 413, answer: { result: 'cv', problem: 'size' } });
  });

  it('the ERPâs own 429 â too many, its seconds as minutes', async () => {
    const res = await refusing('TOO_MANY_REQUESTS', 429, { retryAfterSeconds: 61 }).send();
    expect(res).toMatchObject({ status: 429, answer: { result: 'too-many', minutes: 2 } });
  });

  it('G-25: the ERP unavailable or busy â "couldnât send"; all three counts given back', async () => {
    for (const [code, status] of [
      ['ERP_UNAVAILABLE', 503],
      ['SERVICE_BUSY', 503],
    ] as const) {
      const s = refusing(code, status, { retryAfterSeconds: 5 });
      const res = await s.send();
      expect(res).toMatchObject({ status: 503, answer: { result: 'unavailable' } });
      expect(s.limiter.countOf(`submit:ip:${IP}`)).toBe(0);
      expect(s.limiter.totalCount()).toBe(0);
      expect(s.limiter.countOf(SUBMISSION_TOTAL_KEY)).toBe(0);
    }
  });
});

describe('form token route', () => {
  const tokenRequest = (job: string, ip = IP) =>
    new Request(`http://127.0.0.1:3000/careers/api/form-token?job=${job}`, { headers: { [SOCKET_PEER_HEADER]: ip } });

  it('a token for the job, no-store; 30 per visitor per 10 minutes, the 31st â 429', async () => {
    let now = START;
    const limiter = new VisitorLimiter('form-token', 30, 10 * 60_000, () => now);
    const deps = { env: { NODE_ENV: 'test', FORM_TOKEN_SECRET: SECRET }, now: () => now, limiter: () => limiter, report: vi.fn() };
    const res = handleFormToken(tokenRequest(JOB), deps);
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    const { token } = (await res.json()) as { token: string };
    expect(token.startsWith(`v1.${JOB}.${START}.`)).toBe(true);
    for (let i = 0; i < 29; i++) handleFormToken(tokenRequest(JOB), deps);
    const over = handleFormToken(tokenRequest(JOB), deps);
    expect(over.status).toBe(429);
    expect(await over.json()).toEqual({ result: 'too-many', minutes: 10 });
    expect(handleFormToken(tokenRequest(JOB, '192.0.2.1'), deps).status).toBe(200);
    now += 10 * 60_000;
    expect(handleFormToken(tokenRequest(JOB), deps).status).toBe(200);
  });

  it('not a public id â 400; no secret in production â 503, reported', () => {
    const limiter = new VisitorLimiter('form-token', 30, 600_000);
    const report = vi.fn();
    expect(handleFormToken(tokenRequest('NOPE'), { env: { FORM_TOKEN_SECRET: SECRET }, now: Date.now, limiter: () => limiter, report }).status).toBe(400);
    expect(handleFormToken(tokenRequest(JOB), { env: { NODE_ENV: 'production' }, now: Date.now, limiter: () => limiter, report }).status).toBe(503);
    expect(report).toHaveBeenCalledWith('FORM_TOKEN_SECRET missing');
  });
});

describe('reportOnce', () => {
  it('each message once per process: a second, different problem is still reported', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const seen = new Set<string>();
    reportOnce('FORM_TOKEN_SECRET missing', seen);
    reportOnce('FORM_TOKEN_SECRET missing', seen);
    reportOnce('apply: no visitor IP', seen);
    expect(error.mock.calls.map((c) => (JSON.parse(c[0] as string) as { msg: string }).msg)).toEqual([
      'FORM_TOKEN_SECRET missing',
      'apply: no visitor IP',
    ]);
    error.mockRestore();
  });
});
