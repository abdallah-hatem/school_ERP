import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SUBMISSIONS_TOTAL_PER_HOUR,
  emailKey,
  HOUR_MS,
  MINUTE_MS,
  retryAfterMinutes,
  SlidingWindows,
  SubmissionLimiter,
  submissionsTotalFrom,
  VisitorLimiter,
} from './rate-limit';
import { normalizeIp, visitorIp, visitorKey } from './visitor-ip';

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
  it('the last X-Forwarded-For hop (what the nearest proxy saw), never the ones the caller wrote', () => {
    expect(visitorIp(new Headers({ 'x-forwarded-for': '6.6.6.6, 41.33.2.1' }), {})).toBe('41.33.2.1');
    expect(visitorIp(new Headers({ 'x-forwarded-for': '::ffff:127.0.0.1' }), {})).toBe('127.0.0.1');
    expect(visitorIp(new Headers(), {})).toBeNull();
    expect(visitorIp(new Headers({ 'x-forwarded-for': 'evil' }), {})).toBeNull();
  });

  it('CF-Connecting-IP only behind Cloudflare (TRUST_CLOUDFLARE=1)', () => {
    const h = new Headers({ 'cf-connecting-ip': '41.33.2.1', 'x-forwarded-for': '172.70.1.1' });
    expect(visitorIp(h, {})).toBe('172.70.1.1');
    expect(visitorIp(h, { TRUST_CLOUDFLARE: '1' })).toBe('41.33.2.1');
    expect(visitorIp(new Headers({ 'cf-connecting-ip': '1.1.1.1, 2.2.2.2', 'x-forwarded-for': '172.70.1.1' }), { TRUST_CLOUDFLARE: '1' })).toBe('172.70.1.1');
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
    l.settle(a.ticket, false); // a 404 / 409 / 400 / 413 / 5xx
    expect(l.totalCount()).toBe(1);
    const c = l.admit('3.3.3.3', 'c@x.com', LIMITS);
    expect('ticket' in c).toBe(true);
    if ('ticket' in c) l.settle(c.ticket, true);
    l.settle(b.ticket, true);
    expect(l.totalCount()).toBe(2);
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
