import {
  applicantKey,
  backstopLimits,
  emailKey,
  parseApplicantIp,
  SlidingWindows,
  WEBSITE_TOTAL_KEY,
  WEBSITE_WINDOW_MS,
  websiteWindows,
  type WebsiteRateLimits,
} from './website-rate-limit.pure';

/*
 * The `website` bucket's rules (plan T9, E51; spec → Abuse; scenario 16). Fixed instants: the
 * windows slide over the last 60 minutes, never the clock hour (G-12).
 */

const LIMITS: WebsiteRateLimits = { submissionsTotalPerHour: 600, readsPerIpPerMinute: 600 };
const T0 = Date.UTC(2027, 9, 14, 7, 0, 0); // 14 Oct 2027, 10:00 Cairo (summer time, UTC+3)
const MIN = 60_000;

describe('X-Applicant-Ip must be one real IP address', () => {
  it('absent → none (a read the website makes for itself)', () => {
    expect(parseApplicantIp(undefined)).toEqual({ ok: true, ip: null });
  });

  it('one IPv4 or IPv6 address is taken (trimmed)', () => {
    for (const ip of ['41.234.12.9', ' 41.234.12.9 ', '2001:db8::7', '::ffff:41.234.12.9', '::1']) {
      expect(parseApplicantIp(ip)).toEqual({ ok: true, ip: ip.trim() });
    }
  });

  it('anything else is not an IP: empty, a list, a port, a zone id, a name, the header twice, too long', () => {
    for (const bad of ['', '   ', '41.234.12.9, 10.0.0.1', '41.234.12.9:443', 'fe80::1%eth0', 'localhost', '999.1.1.1', `1.1.1.1${' '.repeat(50)}x`]) {
      expect([bad, parseApplicantIp(bad).ok]).toEqual([bad, false]);
    }
    expect(parseApplicantIp(['41.234.12.9', '41.234.12.10']).ok).toBe(false);
  });
});

describe('who an applicant IP counts as', () => {
  it('IPv4 as itself, also when sent IPv4-mapped', () => {
    expect(applicantKey('41.234.12.9')).toBe('41.234.12.9');
    expect(applicantKey('::ffff:41.234.12.9')).toBe('41.234.12.9');
    expect(applicantKey('::ffff:2bea:c09')).toBe('43.234.12.9');
  });

  it('IPv6 by its /64: addresses one network hands out count together, however they are written', () => {
    const a = applicantKey('2001:db8:1:2::1');
    expect(a).toBe('2001:db8:1:2::/64');
    expect(applicantKey('2001:0DB8:0001:0002:ffff:ffff:ffff:ffff')).toBe(a);
    expect(applicantKey('2001:db8:1:2:0:0:0:abcd')).toBe(a);
    expect(applicantKey('2001:db8:1:3::1')).not.toBe(a);
    expect(applicantKey('::1')).toBe('0:0:0:0::/64');
    expect(applicantKey('64:ff9b::192.0.2.33')).toBe('64:ff9b:0:0::/64');
  });
});

describe('the backstop is twice the website’s own settings (G-22)', () => {
  it('60 / hour per IP → 120; 3 / hour per IP + email → 6', () => {
    expect(backstopLimits({ perIpPerHour: 60, perIpEmailPerHour: 3 })).toEqual({ perIp: 120, perIpEmail: 6 });
    expect(backstopLimits({ perIpPerHour: 1000, perIpEmailPerHour: 20 })).toEqual({ perIp: 2000, perIpEmail: 40 });
  });
});

describe('the email in an IP + email key', () => {
  it('matched like duplicates (case, spaces) and never kept in clear', () => {
    const key = emailKey('  Nour@Mail.com ');
    expect(key).toBe(emailKey('nour@mail.com'));
    expect(key).toMatch(/^[0-9a-f]{32}$/);
    expect(key).not.toContain('nour');
    expect(emailKey('   ')).toBeNull();
  });
});

describe('sliding windows', () => {
  const submit = (w: SlidingWindows, ip: string, at: number, perIp = 120) =>
    w.hit(websiteWindows.submission(ip, perIp, LIMITS), at);

  it('per_ip_backstop_121st_in_a_sliding_hour_is_429_with_the_seconds_until_the_oldest_leaves', () => {
    const w = new SlidingWindows();
    // 120 submissions from one IP between 10:00 and 10:59.
    for (let i = 0; i < 120; i++) expect(submit(w, '41.1.1.1', T0 + Math.floor((i * 59 * MIN) / 120))).toBeNull();
    // At 10:59:30 the 121st is refused: the oldest (10:00:00) leaves at 11:00:00 — 30 s.
    expect(submit(w, '41.1.1.1', T0 + 59.5 * MIN)).toBe(30);
    // Not the clock hour: at 10:59:59.999 the 10:00:00 one is still inside the last 60 minutes…
    expect(submit(w, '41.1.1.1', T0 + 60 * MIN - 1)).toBe(1);
    // …at 11:00:00.000 it has left → room for exactly one.
    expect(submit(w, '41.1.1.1', T0 + 60 * MIN)).toBeNull();
    expect(submit(w, '41.1.1.1', T0 + 60 * MIN + 1)).not.toBeNull();
  });

  it('a_refused_request_is_not_counted: one abusive IP never uses up the total, so never causes a 429 for others', () => {
    const w = new SlidingWindows();
    for (let i = 0; i < 120; i++) expect(submit(w, 'abuser', T0 + i)).toBeNull();
    for (let i = 0; i < 1000; i++) expect(submit(w, 'abuser', T0 + 200 + i)).not.toBeNull();
    expect(w.count('website:submit:all', T0 + 2000)).toBe(120);
    // The other 480 of the 600 / hour total are still there for everyone else.
    for (let ip = 0; ip < 4; ip++) {
      for (let i = 0; i < 120; i++) expect(submit(w, `applicant-${ip}`, T0 + 3000 + i)).toBeNull();
    }
    expect(w.count('website:submit:all', T0 + 4000)).toBe(600);
  });

  it('E51 — the 601st stored application in an hour from all applicants together → 429', () => {
    const w = new SlidingWindows();
    for (let ip = 0; ip < 5; ip++) {
      for (let i = 0; i < 120; i++) expect(submit(w, `10.0.${ip}.1`, T0 + ip * MIN + i)).toBeNull();
    }
    const wait = submit(w, '10.0.9.9', T0 + 10 * MIN);
    // Room again when the oldest (T0) leaves: 50 minutes later.
    expect(wait).toBe(50 * 60);
    // That IP's own count was not touched by the refusal.
    expect(w.count('website:submit:ip:10.0.9.9', T0 + 10 * MIN)).toBe(0);
  });

  it('a request counts in all its windows or in none (a full total leaves the per-IP count alone)', () => {
    const w = new SlidingWindows();
    const limits = { ...LIMITS, submissionsTotalPerHour: 2 };
    expect(w.hit(websiteWindows.submission('a', 120, limits), T0)).toBeNull();
    expect(w.hit(websiteWindows.submission('b', 120, limits), T0)).toBeNull();
    expect(w.hit(websiteWindows.submission('c', 120, limits), T0)).not.toBeNull();
    expect(w.count('website:submit:ip:c', T0)).toBe(0);
  });

  it('scenario 16 — 25 people on one school Wi-Fi in 50 minutes are all accepted; a 4th submission per IP + email at the website’s 3 is still fine here (6)', () => {
    const w = new SlidingWindows();
    for (let i = 0; i < 25; i++) expect(submit(w, '41.33.2.1', T0 + i * 2 * MIN)).toBeNull();
    const email = emailKey('nour@mail.com')!;
    for (let i = 0; i < 6; i++) expect(w.hit(websiteWindows.submissionEmail('41.9.9.9', email, 6), T0 + i)).toBeNull();
    expect(w.hit(websiteWindows.submissionEmail('41.9.9.9', email, 6), T0 + 10)).not.toBeNull();
    // The same email from another IP, and another email from the same IP: their own counts.
    expect(w.hit(websiteWindows.submissionEmail('41.9.9.8', email, 6), T0 + 11)).toBeNull();
    expect(w.hit(websiteWindows.submissionEmail('41.9.9.9', emailKey('sara@mail.com')!, 6), T0 + 12)).toBeNull();
  });

  it('reads: per applicant per minute, the website’s own reads apart; 601st in a minute → 429', () => {
    const w = new SlidingWindows();
    for (let i = 0; i < 600; i++) expect(w.hit(websiteWindows.read('41.1.1.1', LIMITS), T0 + i * 50)).toBeNull();
    expect(w.hit(websiteWindows.read('41.1.1.1', LIMITS), T0 + 30_000)).toBe(30);
    expect(w.hit(websiteWindows.read('41.1.1.2', LIMITS), T0 + 30_000)).toBeNull();
    expect(w.hit(websiteWindows.read(null, LIMITS), T0 + 30_000)).toBeNull();
    expect(WEBSITE_WINDOW_MS.reads).toBe(MIN);
  });

  it('peek_counts_nothing: the look before the body is read refuses a full window but uses up no place', () => {
    const w = new SlidingWindows();
    for (let i = 0; i < 1000; i++) expect(w.peek(websiteWindows.submission('41.1.1.1', 2, LIMITS), T0 + i)).toBeNull();
    expect(w.count('website:submit:ip:41.1.1.1', T0 + 1000)).toBe(0);
    expect(w.count(WEBSITE_TOTAL_KEY, T0 + 1000)).toBe(0);
    submit(w, '41.1.1.1', T0 + 1001, 2);
    submit(w, '41.1.1.1', T0 + 1002, 2);
    expect(w.peek(websiteWindows.submission('41.1.1.1', 2, LIMITS), T0 + 1003)).not.toBeNull();
  });

  it('S1 — a_submission_refused_at_the_email_window_uses_up_nothing: per IP, per IP + email and total are counted together or not at all', () => {
    const w = new SlidingWindows();
    const email = emailKey('nour@mail.com');
    const counted = () => websiteWindows.submissionCounted('41.1.1.1', email, { perIp: 120, perIpEmail: 6 }, LIMITS);
    for (let i = 0; i < 6; i++) expect(w.hit(counted(), T0 + i)).toBeNull();
    for (let i = 0; i < 20; i++) expect(w.hit(counted(), T0 + 100 + i)).not.toBeNull();
    expect(w.count('website:submit:ip:41.1.1.1', T0 + 200)).toBe(6);
    expect(w.count(WEBSITE_TOTAL_KEY, T0 + 200)).toBe(6);
    // No email (a body without one): per IP and total only.
    expect(websiteWindows.submissionCounted('41.1.1.1', null, { perIp: 120, perIpEmail: 6 }, LIMITS).map((c) => c.key)).toEqual([
      'website:submit:ip:41.1.1.1',
      WEBSITE_TOTAL_KEY,
    ]);
  });

  it('S2 — a_refund_gives_the_total_place_back: only stored applications use up the total', () => {
    const w = new SlidingWindows();
    const limits = { ...LIMITS, submissionsTotalPerHour: 3 };
    for (let i = 0; i < 600; i++) {
      const at = T0 + i;
      expect(w.hit([websiteWindows.submissionTotal(limits)], at)).toBeNull();
      w.refund(WEBSITE_TOTAL_KEY, at); // a 404, 409, 400… stored nothing
    }
    expect(w.count(WEBSITE_TOTAL_KEY, T0 + 600)).toBe(0);
    for (let i = 0; i < 3; i++) expect(w.hit([websiteWindows.submissionTotal(limits)], T0 + 700 + i)).toBeNull();
    expect(w.hit([websiteWindows.submissionTotal(limits)], T0 + 800)).not.toBeNull();
    // A refund for an instant never counted changes nothing.
    w.refund(WEBSITE_TOTAL_KEY, T0 + 12345);
    expect(w.count(WEBSITE_TOTAL_KEY, T0 + 900)).toBe(3);
  });

  it('a limit lowered mid-window: the wait is until enough of the oldest left', () => {
    const w = new SlidingWindows();
    for (let i = 0; i < 10; i++) expect(submit(w, 'x', T0 + i * MIN, 10)).toBeNull();
    // Now the limit is 4: room when the 7th oldest (T0 + 6 min) leaves, at T0 + 66 min.
    expect(submit(w, 'x', T0 + 20 * MIN, 4)).toBe(46 * 60);
  });

  it('idle keys are forgotten (memory stays bounded)', () => {
    const w = new SlidingWindows();
    for (let i = 0; i < 500; i++) w.hit(websiteWindows.read(`ip-${i}`, LIMITS), T0);
    expect(w.size()).toBe(500);
    for (let i = 0; i < 1000; i++) w.hit(websiteWindows.read('late', LIMITS), T0 + 2 * MIN + i);
    expect(w.size()).toBeLessThanOrEqual(2);
  });
});
