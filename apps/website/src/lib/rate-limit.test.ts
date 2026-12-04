import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SUBMISSIONS_TOTAL_PER_HOUR,
  emailKey,
  HOUR_MS,
  MINUTE_MS,
  retryAfterMinutes,
  SlidingWindows,
  SUBMISSION_TOTAL_KEY,
  SubmissionLimiter,
  submissionsTotalFrom,
  UPLOAD_SLOTS,
  UploadSlots,
  VisitorLimiter,
} from './rate-limit';
import { normalizeIp, trustCloudflare, visitorIp, visitorKey } from './visitor-ip';

/*
 * The website's own rate limits (docs/ARCHITECTURE.md → the T16 notes; spec → Abuse, G-12, G-22):
 * sliding windows; per IP (IPv6 by /64), per IP + email, and a total that counts stored
 * applications only; a refusal uses up nothing.
 */

const LIMITS = { perIpPerHour: 60, perIpEmailPerHour: 3 };

function clock(start = 1_700_000_000_000) {
  let t = start;
  return { now: () => t, advance: (ms: number) => (t += ms) };
}

describe('visitor IP', () => {
  const PROXY = { TRUST_PROXY: '1' };

  it('behind Traefik (TRUST_PROXY=1): the last X-Forwarded-For hop (what Traefik saw), never the ones the caller wrote', () => {
    expect(visitorIp(new Headers({ 'x-forwarded-for': '6.6.6.6, 41.33.2.1' }), PROXY)).toBe('41.33.2.1');
    expect(visitorIp(new Headers({ 'x-forwarded-for': '::ffff:127.0.0.1' }), PROXY)).toBe('127.0.0.1');
    expect(visitorIp(new Headers(), PROXY)).toBeNull();
    expect(visitorIp(new Headers({ 'x-forwarded-for': 'evil' }), PROXY)).toBeNull();
  });

  it('without TRUST_PROXY: X-Forwarded-For is ignored, the socket’s peer is used', () => {
    const h = new Headers({ 'x-forwarded-for': '6.6.6.6', 'x-website-peer-ip': '::ffff:41.33.2.1' });
    expect(visitorIp(h, {})).toBe('41.33.2.1');
    expect(visitorIp(new Headers({ 'x-forwarded-for': '6.6.6.6' }), {})).toBeNull();
    expect(visitorIp(h, { TRUST_PROXY: '0' })).toBe('41.33.2.1');
  });

  it('CF-Connecting-IP only behind Cloudflare (TRUST_CLOUDFLARE=true or 1, as the API spells it)', () => {
    const h = new Headers({ 'cf-connecting-ip': '41.33.2.1', 'x-forwarded-for': '172.70.1.1' });
    expect(visitorIp(h, PROXY)).toBe('172.70.1.1');
    expect(visitorIp(h, { ...PROXY, TRUST_CLOUDFLARE: '1' })).toBe('41.33.2.1');
    expect(visitorIp(h, { ...PROXY, TRUST_CLOUDFLARE: 'true' })).toBe('41.33.2.1');
    expect(
      visitorIp(new Headers({ 'cf-connecting-ip': '1.1.1.1, 2.2.2.2', 'x-forwarded-for': '172.70.1.1' }), { ...PROXY, TRUST_CLOUDFLARE: '1' }),
    ).toBe('172.70.1.1');
  });

  it('TRUST_CLOUDFLARE: `true` and `1` are on, unset or empty is off; any other value refuses to start', () => {
    expect(trustCloudflare({ TRUST_CLOUDFLARE: 'true' })).toBe(true);
    expect(trustCloudflare({ TRUST_CLOUDFLARE: '1' })).toBe(true);
    expect(trustCloudflare({})).toBe(false);
    expect(trustCloudflare({ TRUST_CLOUDFLARE: '' })).toBe(false);
    for (const bad of ['yes', 'TRUE', '0', 'false', 'on']) {
      expect(() => trustCloudflare({ TRUST_CLOUDFLARE: bad })).toThrow(`not "${bad}"`);
      // Never trusted meanwhile.
      expect(visitorIp(new Headers({ 'cf-connecting-ip': '41.33.2.1' }), { TRUST_CLOUDFLARE: bad })).toBeNull();
    }
  });

  it('one address only: a list, a port, a zone id or a name is none', () => {
    for (const bad of ['1.2.3.4:80', 'fe80::1%eth0', 'localhost', '', '1.2.3.4, 5.6.7.8']) expect(normalizeIp(bad)).toBeNull();
    expect(normalizeIp(' 2001:db8::1 ')).toBe('2001:db8::1');
  });

  it('keyed as the ERP keys it: IPv4 as itself, IPv6 by its /64', () => {
    expect(visitorKey('41.33.2.1')).toBe('41.33.2.1');
    expect(visitorKey('::ffff:41.33.2.1')).toBe('41.33.2.1');
    expect(visitorKey('2001:db8:1:2:aaaa::1')).toBe('2001:db8:1:2::/64');
    expect(visitorKey('2001:db8:1:2:bbbb:cccc:dddd:eeee')).toBe('2001:db8:1:2::/64');
    expect(visitorKey('2001:db8:1:3::1')).not.toBe(visitorKey('2001:db8:1:2::1'));
  });
});

describe('sliding windows', () => {
  it('the last hour, not the clock hour: room again when the oldest leaves, with the seconds to wait', () => {
    const w = new SlidingWindows();
    const check = [{ key: 'k', limit: 2, windowMs: HOUR_MS }];
    const t0 = 1_000_000;
    expect(w.hit(check, t0)).toBeNull();
    expect(w.hit(check, t0 + 10 * MINUTE_MS)).toBeNull();
    expect(w.hit(check, t0 + 59 * MINUTE_MS)).toBe(60);
    expect(w.hit(check, t0 + HOUR_MS)).toBeNull();
  });

  it('the wait is rounded up to whole minutes for the page', () => {
    expect(retryAfterMinutes(1)).toBe(1);
    expect(retryAfterMinutes(60)).toBe(1);
    expect(retryAfterMinutes(61)).toBe(2);
  });

  it('idle keys are forgotten', () => {
    const w = new SlidingWindows();
    for (let i = 0; i < 999; i++) w.hit([{ key: `k${i}`, limit: 5, windowMs: MINUTE_MS }], 0);
    w.peek([], 2 * MINUTE_MS);
    expect(w.size()).toBe(0);
  });
});

describe('submission limiter', () => {
  it('61st submission within a sliding hour from one IP → refused; an hour later → room (E56)', () => {
    const c = clock();
    const l = new SubmissionLimiter(1000, c.now);
    for (let i = 0; i < 60; i++) {
      expect('ticket' in l.admit('41.33.2.1', `a${i}@x.com`, LIMITS)).toBe(true);
      c.advance(1000);
    }
    expect(l.admit('41.33.2.1', 'new@x.com', LIMITS)).toMatchObject({ retryAfterSeconds: expect.any(Number) });
    expect(l.peek('41.33.2.1', LIMITS)).not.toBeNull();
    c.advance(HOUR_MS);
    expect('ticket' in l.admit('41.33.2.1', 'new@x.com', LIMITS)).toBe(true);
  });

  it('the setting changed to 80: the 61st goes ahead', () => {
    const l = new SubmissionLimiter(1000, clock().now);
    for (let i = 0; i < 60; i++) l.admit('1.1.1.1', `a${i}@x.com`, LIMITS);
    expect('ticket' in l.admit('1.1.1.1', 'b@x.com', { ...LIMITS, perIpPerHour: 80 })).toBe(true);
  });

  it('4th with the same email from one IP → refused; the email matched as the ERP matches it', () => {
    const l = new SubmissionLimiter(1000, clock().now);
    for (const email of ['Sara@X.com', 'sara@x.com', ' sara@x.com ']) expect('ticket' in l.admit('1.1.1.1', email, LIMITS)).toBe(true);
    expect('retryAfterSeconds' in l.admit('1.1.1.1', 'SARA@x.com', LIMITS)).toBe(true);
    expect('ticket' in l.admit('2.2.2.2', 'sara@x.com', LIMITS)).toBe(true);
  });

  it('an IPv6 visitor is one visitor across their /64', () => {
    const l = new SubmissionLimiter(1000, clock().now);
    for (let i = 0; i < 3; i++) l.admit(`2001:db8:1:2::${i + 1}`, 'same@x.com', LIMITS);
    expect('retryAfterSeconds' in l.admit('2001:db8:1:2:ffff::9', 'same@x.com', LIMITS)).toBe(true);
    expect('ticket' in l.admit('2001:db8:1:3::1', 'same@x.com', LIMITS)).toBe(true);
  });

  it('a refusal uses up nothing: refused at the email window, the IP and total windows unchanged', () => {
    const l = new SubmissionLimiter(1000, clock().now);
    for (let i = 0; i < 3; i++) l.admit('1.1.1.1', 'a@x.com', LIMITS);
    const before = l.totalCount();
    for (let i = 0; i < 20; i++) expect('retryAfterSeconds' in l.admit('1.1.1.1', 'a@x.com', LIMITS)).toBe(true);
    expect(l.totalCount()).toBe(before);
    // Still 57 places for this IP with other emails.
    for (let i = 0; i < 57; i++) expect('ticket' in l.admit('1.1.1.1', `o${i}@x.com`, LIMITS)).toBe(true);
  });

  it('the total counts stored applications only: anything but a 201 gives its place back', () => {
    const l = new SubmissionLimiter(2, clock().now);
    const a = l.admit('1.1.1.1', 'a@x.com', LIMITS);
    const b = l.admit('2.2.2.2', 'b@x.com', LIMITS);
    if (!('ticket' in a) || !('ticket' in b)) throw new Error('admitted');
    expect('retryAfterSeconds' in l.admit('3.3.3.3', 'c@x.com', LIMITS)).toBe(true);
    l.settle(a.ticket, 'refused'); // a 404 / 409 / 400 / 413 / the ERP's 429
    expect(l.totalCount()).toBe(1);
    const c = l.admit('3.3.3.3', 'c@x.com', LIMITS);
    expect('ticket' in c).toBe(true);
    if ('ticket' in c) l.settle(c.ticket, 'stored');
    l.settle(b.ticket, 'stored');
    expect(l.totalCount()).toBe(2);
  });

  it('G-25: the ERP unavailable or busy gives back all three counts; the applicant’s own error keeps the per-IP ones', () => {
    const l = new SubmissionLimiter(1000, clock().now);
    const ip = '1.1.1.1';
    const ipKey = (t: { keys: readonly string[] }) => t.keys[0] ?? '';
    const emailKeyOf = (t: { keys: readonly string[] }) => t.keys[1] ?? '';
    const a = l.admit(ip, 'a@x.com', LIMITS);
    if (!('ticket' in a)) throw new Error('admitted');
    expect(a.ticket.keys).toHaveLength(3);
    l.settle(a.ticket, 'not-reached');
    expect(l.countOf(ipKey(a.ticket))).toBe(0);
    expect(l.countOf(emailKeyOf(a.ticket))).toBe(0);
    expect(l.countOf(SUBMISSION_TOTAL_KEY)).toBe(0);
    const b = l.admit(ip, 'a@x.com', LIMITS);
    if (!('ticket' in b)) throw new Error('admitted');
    l.settle(b.ticket, 'refused');
    expect(l.countOf(ipKey(b.ticket))).toBe(1);
    expect(l.countOf(emailKeyOf(b.ticket))).toBe(1);
    expect(l.countOf(SUBMISSION_TOTAL_KEY)).toBe(0);
    // An outage never uses up an applicant's three tries.
    for (let i = 0; i < 10; i++) {
      const t = l.admit(ip, 'c@x.com', LIMITS);
      if (!('ticket' in t)) throw new Error(`refused on try ${i}`);
      l.settle(t.ticket, 'not-reached');
    }
  });

  it('one visitor over their own limit never causes a 429 for anyone else', () => {
    const l = new SubmissionLimiter(70, clock().now);
    for (let i = 0; i < 200; i++) l.admit('6.6.6.6', `spam${i}@x.com`, LIMITS);
    expect(l.totalCount()).toBe(60);
    expect('ticket' in l.admit('41.33.2.1', 'real@x.com', LIMITS)).toBe(true);
  });

  it('before the body is read: looked at only, nothing counted', () => {
    const l = new SubmissionLimiter(1000, clock().now);
    for (let i = 0; i < 100; i++) expect(l.peek('1.1.1.1', LIMITS)).toBeNull();
    expect(l.totalCount()).toBe(0);
  });

  it('an unreadable body counts per IP only', () => {
    const l = new SubmissionLimiter(1000, clock().now);
    for (let i = 0; i < 60; i++) l.countUnreadable('1.1.1.1', LIMITS);
    expect(l.totalCount()).toBe(0);
    expect(l.peek('1.1.1.1', LIMITS)).not.toBeNull();
  });

  it('the total from WEBSITE_SUBMISSIONS_TOTAL_PER_HOUR, 300 by default', () => {
    expect(submissionsTotalFrom({})).toBe(DEFAULT_SUBMISSIONS_TOTAL_PER_HOUR);
    expect(DEFAULT_SUBMISSIONS_TOTAL_PER_HOUR).toBe(300);
    expect(submissionsTotalFrom({ WEBSITE_SUBMISSIONS_TOTAL_PER_HOUR: '500' })).toBe(500);
    expect(submissionsTotalFrom({ WEBSITE_SUBMISSIONS_TOTAL_PER_HOUR: 'lots' })).toBe(300);
  });

  it('no email is kept in a key: it is hashed', () => {
    expect(emailKey('Sara@X.com')).toMatch(/^[0-9a-f]{32}$/);
    expect(emailKey('Sara@X.com')).toBe(emailKey('sara@x.com'));
    expect(emailKey('')).toBeNull();
  });
});

describe('upload slots', () => {
  it('10 uploads in the process: the 11th is a 503 with Retry-After; one released makes room', () => {
    const slots = new UploadSlots();
    const taken = Array.from({ length: UPLOAD_SLOTS.total }, (_, i) => slots.take(`10.0.0.${i}`));
    expect(taken.every((t) => t.ok)).toBe(true);
    expect(slots.take('10.0.1.1')).toEqual({ ok: false, status: 503, retryAfterSeconds: UPLOAD_SLOTS.retryAfterSeconds });
    const first = taken[0];
    if (first?.ok) first.release();
    expect(slots.take('10.0.1.1').ok).toBe(true);
  });

  it('2 per visitor (an IPv6 /64 as one): the 3rd is a 429; releasing twice gives back one', () => {
    const slots = new UploadSlots();
    const a = slots.take('2001:db8:1:2::1');
    const b = slots.take('2001:db8:1:2::2');
    expect(slots.take('2001:db8:1:2::3')).toMatchObject({ ok: false, status: 429 });
    expect(slots.take('2001:db8:1:3::1').ok).toBe(true);
    if (a.ok) {
      a.release();
      a.release();
    }
    expect(slots.size()).toBe(2);
    expect(slots.take('2001:db8:1:2::3').ok).toBe(true);
    expect(b.ok).toBe(true);
  });
});

describe('visitor limiter', () => {
  it('limit per window per visitor; an IPv6 /64 is one visitor', () => {
    const c = clock();
    const l = new VisitorLimiter('t', 2, MINUTE_MS, c.now);
    expect(l.hit('2001:db8::1')).toBeNull();
    expect(l.hit('2001:db8::2')).toBeNull();
    expect(l.hit('2001:db8::3')).toBe(60);
    expect(l.hit('1.1.1.1')).toBeNull();
    c.advance(MINUTE_MS);
    expect(l.hit('2001:db8::3')).toBeNull();
  });
});
