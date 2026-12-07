import { describe, expect, it, vi } from 'vitest';
import { createErpHealth } from '@/lib/erp/erp-health';
import { ErpError } from '@/lib/erp/erp';
import { SUBMISSION_TOTAL_KEY, SubmissionLimiter } from '@/lib/security/rate-limit';
import {
  APPLICATION_BODY_MAX_BYTES,
  APPLICATION_READ_DEADLINE_MS,
  APPLICATION_READ_IDLE_MS,
  checkDeclaredLength,
  outcomeOf,
  readApplicationBody,
  sendApplication,
} from './submission';

/*
 * The submission plumbing T18's route builds on: `Content-Length` before reading, the body within
 * the cap, the windows counted all or none, `X-Applicant-Ip` on the forward, and the total settled
 * by the ERP's answer (only a 201 keeps its place). Also `/health/erp`'s held check.
 */

const LIMITS = { perIpPerHour: 60, perIpEmailPerHour: 3 };
const MULTIPART = 'multipart/form-data; boundary=x';

describe('submission: before reading', () => {
  it('multipart only (415); no length (411); over 5 MB + 64 KB (413); exactly the cap is fine (E57)', () => {
    const h = (headers: Record<string, string>) => checkDeclaredLength(new Headers(headers));
    expect(h({ 'content-type': 'application/json', 'content-length': '10' })).toEqual({ ok: false, status: 415 });
    expect(h({ 'content-type': MULTIPART })).toEqual({ ok: false, status: 411 });
    expect(h({ 'content-type': MULTIPART, 'content-length': 'abc' })).toEqual({ ok: false, status: 411 });
    expect(h({ 'content-type': MULTIPART, 'content-length': String(7 * 1024 * 1024) })).toEqual({ ok: false, status: 413 });
    expect(h({ 'content-type': MULTIPART, 'content-length': String(APPLICATION_BODY_MAX_BYTES + 1) })).toEqual({ ok: false, status: 413 });
    expect(h({ 'content-type': MULTIPART, 'content-length': String(APPLICATION_BODY_MAX_BYTES) })).toEqual({ ok: true });
    expect(APPLICATION_BODY_MAX_BYTES).toBe(5 * 1024 * 1024 + 64 * 1024);
  });

  it('a body that grows past the cap stops being read (too-large); within it, every byte', async () => {
    let pulled = 0;
    const big = new ReadableStream<Uint8Array>({
      pull(c) {
        pulled++;
        if (pulled > 200) c.close();
        else c.enqueue(new Uint8Array(1024 * 1024));
      },
    });
    expect(await readApplicationBody(big)).toEqual({ ok: false, reason: 'too-large' });
    expect(pulled).toBeLessThan(10);
    const small = await readApplicationBody(new Blob(['hello']).stream());
    expect(small.ok && new TextDecoder().decode(small.bytes)).toBe('hello');
  });

  it('a sender that stalls is given up on at the deadline (timeout), 60 s by default', async () => {
    expect(APPLICATION_READ_DEADLINE_MS).toBe(60_000);
    let cancelled = false;
    const stalled = new ReadableStream<Uint8Array>({
      start(c) {
        c.enqueue(new Uint8Array(10));
      },
      pull: () => new Promise(() => undefined),
      cancel() {
        cancelled = true;
      },
    });
    const started = Date.now();
    expect(await readApplicationBody(stalled, 50)).toEqual({ ok: false, reason: 'timeout' });
    expect(Date.now() - started).toBeLessThan(2_000);
    expect(cancelled).toBe(true);
  });

  it('a sender that drips a byte and then goes quiet is given up on after 10 s without one (idle), long before the deadline', async () => {
    expect(APPLICATION_READ_IDLE_MS).toBe(10_000);
    let sent = 0;
    let cancelled = false;
    const dripping = new ReadableStream<Uint8Array>(
      {
        async pull(c) {
          sent++;
          if (sent <= 3) {
            await new Promise((r) => setTimeout(r, 20));
            c.enqueue(new Uint8Array(1));
          } else await new Promise(() => undefined);
        },
        cancel() {
          cancelled = true;
        },
      },
      { highWaterMark: 0 },
    );
    const started = Date.now();
    // Each byte comes within the idle limit (20 ms < 100 ms), then none: stopped at the idle limit.
    expect(await readApplicationBody(dripping, 60_000, 100)).toEqual({ ok: false, reason: 'timeout' });
    expect(Date.now() - started).toBeLessThan(2_000);
    expect(sent).toBeGreaterThan(3);
    expect(cancelled).toBe(true);
  });
});

describe('submission: sending through the limits', () => {
  const input = {
    publicId: 'ab12cd34',
    body: new Uint8Array([1, 2, 3]),
    contentType: MULTIPART,
    applicantIp: '41.33.2.1',
    submissionId: '6f1c1b1e-7c39-4c55-9d43-0b8b8a3c6d10',
    email: 'sara@x.com',
    limits: LIMITS,
  };

  function setup(answer: () => Promise<{ received: true }>, total = 300) {
    const limiter = new SubmissionLimiter(total, () => 1_000_000);
    const submitApplication = vi.fn(answer);
    const send = (over: Partial<typeof input> = {}) =>
      sendApplication({ ...input, ...over }, { client: () => ({ submitApplication }), limiter: () => limiter });
    return { limiter, submitApplication, send };
  }

  it('forwards the bytes with the visitor’s IP and the submission id; a 201 keeps its place in the total', async () => {
    const { limiter, submitApplication, send } = setup(async () => ({ received: true }));
    expect(await send()).toEqual({ ok: true });
    expect(submitApplication).toHaveBeenCalledWith({
      publicId: 'ab12cd34',
      body: input.body,
      contentType: MULTIPART,
      applicantIp: '41.33.2.1',
      submissionId: input.submissionId,
    });
    expect(limiter.totalCount()).toBe(1);
  });

  it.each([
    ['JOB_NOT_FOUND', 404],
    ['JOB_CLOSED', 409],
    ['VALIDATION_FAILED', 400],
    ['FILE_TOO_LARGE', 413],
    ['ERP_UNAVAILABLE', 503],
    ['SERVICE_BUSY', 503],
  ] as const)('the ERP answers %s: its code comes back, its place in the total is given back', async (code, status) => {
    const { limiter, send } = setup(async () => {
      throw new ErpError(code, status, { params: { fields: 'email' } });
    });
    expect(await send()).toEqual({ ok: false, code, params: { fields: 'email' } });
    expect(limiter.totalCount()).toBe(0);
  });

  it('over the website’s own limit: TOO_MANY_REQUESTS with seconds, the ERP never asked', async () => {
    const { send, submitApplication } = setup(async () => ({ received: true }));
    for (let i = 0; i < 3; i++) await send();
    const refused = await send();
    expect(refused).toMatchObject({ ok: false, code: 'TOO_MANY_REQUESTS', retryAfterSeconds: expect.any(Number) });
    expect(submitApplication).toHaveBeenCalledTimes(3);
  });

  it('the ERP’s own 429 and SERVICE_BUSY carry their seconds', async () => {
    const busy = setup(async () => {
      throw new ErpError('SERVICE_BUSY', 503, { retryAfterSeconds: 5 });
    });
    expect(await busy.send()).toEqual({ ok: false, code: 'SERVICE_BUSY', retryAfterSeconds: 5 });
  });

  it.each(['ERP_UNAVAILABLE', 'SERVICE_BUSY', 'PRIVACY_NOTICE_CHANGED'] as const)(
    'G-25: %s gives back all three counts — an outage, or the school’s own notice change, never uses up an applicant’s tries',
    async (code) => {
      const { limiter, send } = setup(async () => {
        throw new ErpError(code, 503);
      });
      for (let i = 0; i < 10; i++) expect(await send()).toMatchObject({ ok: false, code });
      expect(limiter.countOf(SUBMISSION_TOTAL_KEY)).toBe(0);
      expect(outcomeOf(code)).toBe('not-reached');
    },
  );

  it.each([
    ['VALIDATION_FAILED', 400],
    ['JOB_CLOSED', 409],
    ['FILE_TOO_LARGE', 413],
  ] as const)('the applicant’s own %s still counts per IP and per IP + email', async (code, status) => {
    const { limiter, send } = setup(async () => {
      throw new ErpError(code, status);
    });
    for (let i = 0; i < 3; i++) expect(await send()).toMatchObject({ ok: false, code });
    // The fourth try with the same email is the website's own 429; the total was given back each time.
    expect(await send()).toMatchObject({ ok: false, code: 'TOO_MANY_REQUESTS' });
    expect(limiter.countOf(SUBMISSION_TOTAL_KEY)).toBe(0);
    expect(outcomeOf(code)).toBe('refused');
  });

  it('a programming error is not swallowed, and still gives its place back', async () => {
    const { send, limiter } = setup(async () => {
      throw new TypeError('bug');
    });
    await expect(send()).rejects.toThrow('bug');
    expect(limiter.totalCount()).toBe(0);
  });
});

describe('/health/erp', () => {
  it('ok / unavailable, held 10 s (a monitor or a scanner reaches the ERP at most every 10 s)', async () => {
    let t = 0;
    const ping = vi.fn<() => Promise<void>>().mockResolvedValueOnce(undefined).mockRejectedValue(new ErpError('ERP_UNAVAILABLE', 503));
    const check = createErpHealth(() => ({ ping }), () => t);
    expect(await check()).toBe(true);
    expect(await check()).toBe(true);
    expect(ping).toHaveBeenCalledTimes(1);
    t += 10_000;
    expect(await check()).toBe(false);
    expect(ping).toHaveBeenCalledTimes(2);
  });
});
