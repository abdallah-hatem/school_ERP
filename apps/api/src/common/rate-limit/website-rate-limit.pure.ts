import { createHash } from 'node:crypto';
import { isIP } from 'node:net';
import { normalizeApplicantEmail } from '@school-erp/shared';

/*
 * The `website` rate-limit bucket's rules (docs/ARCHITECTURE.md → Security → Rate limits; spec →
 * Abuse; plan T9, E51). Pure: the clock is passed in, so every window is tested on fixed instants.
 *
 * The website's server makes every call to the internal API, so the caller's own address is the
 * website container's — one address for every applicant. The website names the applicant in
 * `X-Applicant-Ip`, which is believed only on a request whose service key already passed
 * (`ServiceKeyGuard` runs before `RateLimitGuard`). This bucket is the ERP's **backstop** behind
 * the website's own, stricter limits — it never fires before them in normal use:
 *
 * - submissions per applicant IP: **twice** `recruitment.limits.perIpPerHour` (120 / hour by default)
 *   — every submission that reaches the ERP, valid or not;
 * - submissions per applicant IP + email: **twice** `recruitment.limits.perIpEmailPerHour` (6 / hour);
 * - **stored applications** in total: `RATE_LIMIT_WEBSITE_SUBMISSIONS_TOTAL_PER_HOUR` (600 / hour) —
 *   it protects the disk, so only a submission answered 201 keeps its place (lead, 2026-12-03): a
 *   404, 409, 400, 413 or 5xx gives it back (`refund`), and garbage never uses it up;
 * - reads per applicant IP when the website names one, else the website's own count:
 *   `RATE_LIMIT_WEBSITE_READS_PER_IP_PER_MINUTE` (600 / minute).
 *
 * A submission is checked in two phases. **Before its body is read**, the per-IP and total windows
 * are only looked at (`peek`): a full one refuses at once, nothing counts. **Once the JSON part is
 * read** (so the email is known), all its windows — per IP, per IP + email, total — are counted in
 * one `hit`, all or none: a request refused at the email window uses up nothing. (A body refused
 * before its JSON part could be read — over the cap, cut off — counts in the per-IP window only.)
 *
 * Every window is **sliding** (the last 60 minutes, not the clock hour; G-12). A refused request is
 * not counted, so one applicant over their own limit never uses up the total, and never causes a
 * 429 for anyone else. An IPv6 applicant is counted by their /64 (one household or phone gets a
 * whole /64 and could rotate within it).
 */

export const WEBSITE_WINDOW_MS = { submissions: 60 * 60_000, reads: 60_000 } as const;

/** The env limits (`AppConfig.websiteRateLimit`). */
export interface WebsiteRateLimits {
  /** Stored applications per sliding hour, all applicants together. */
  submissionsTotalPerHour: number;
  /** Reads per sliding minute, per applicant IP (or the website's own without one). */
  readsPerIpPerMinute: number;
}

/** The G-22 settings the backstop doubles (Settings → Recruitment). */
export interface WebsiteSubmissionSettings {
  perIpPerHour: number;
  perIpEmailPerHour: number;
}

/** The backstop is this many times the website's own limit. */
export const WEBSITE_BACKSTOP_FACTOR = 2;

const MAX_IP_LENGTH = 45;

/**
 * `X-Applicant-Ip` as sent: absent → `null` (a read the website makes for itself); one IPv4 or IPv6
 * address → that address; anything else — empty, a list (`1.2.3.4, 5.6.7.8`), a port, a zone id
 * (`fe80::1%eth0`), a name, the header twice — is not an IP (400).
 */
export function parseApplicantIp(
  raw: string | string[] | undefined,
): { ok: true; ip: string | null } | { ok: false } {
  if (raw === undefined) return { ok: true, ip: null };
  if (Array.isArray(raw)) return { ok: false };
  const value = raw.trim();
  if (!value || value.length > MAX_IP_LENGTH || value.includes('%')) return { ok: false };
  return isIP(value) === 0 ? { ok: false } : { ok: true, ip: value };
}

/** An IPv6 address's eight groups (a valid address only: `isIP` checked it). */
function ipv6Groups(ip: string): number[] {
  let address = ip.toLowerCase();
  // An IPv4 tail (`::ffff:1.2.3.4`, `64:ff9b::1.2.3.4`) is its last two groups.
  const tail = /(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(address);
  if (tail) {
    const [a, b, c, d] = tail.slice(1).map(Number) as [number, number, number, number];
    address = `${address.slice(0, tail.index)}${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`;
  }
  const [head = '', rest] = address.split('::');
  const parse = (part: string) => (part ? part.split(':').map((g) => parseInt(g, 16)) : []);
  const left = parse(head);
  if (rest === undefined) return left;
  const right = parse(rest);
  return [...left, ...new Array<number>(8 - left.length - right.length).fill(0), ...right];
}

/**
 * Who an applicant IP counts as: an IPv4 address as itself (`::ffff:1.2.3.4` too); an IPv6 address
 * by its /64 (`2001:db8:1:2::/64`), so addresses one network hands out count together.
 */
export function applicantKey(ip: string): string {
  const v = ip.trim();
  if (isIP(v) === 4) return v;
  const groups = ipv6Groups(v);
  const mapped = groups.slice(0, 5).every((g) => g === 0) && groups[5] === 0xffff;
  if (mapped) {
    const [hi = 0, lo = 0] = groups.slice(6);
    return [hi >> 8, hi & 0xff, lo >> 8, lo & 0xff].join('.');
  }
  return `${groups
    .slice(0, 4)
    .map((g) => g.toString(16))
    .join(':')}::/64`;
}

/**
 * The email part of an IP + email key: matched like duplicates are (`normalizeApplicantEmail`) and
 * hashed, so no applicant's email sits in memory keys or logs. Null for an empty one (not counted).
 */
export function emailKey(email: string): string | null {
  const normalized = normalizeApplicantEmail(email);
  return normalized ? createHash('sha256').update(normalized).digest('hex').slice(0, 32) : null;
}

/** The backstop per applicant IP and per IP + email: twice the website's own setting. */
export function backstopLimits(settings: WebsiteSubmissionSettings): { perIp: number; perIpEmail: number } {
  return {
    perIp: settings.perIpPerHour * WEBSITE_BACKSTOP_FACTOR,
    perIpEmail: settings.perIpEmailPerHour * WEBSITE_BACKSTOP_FACTOR,
  };
}

/** One count a request is checked against. */
export interface WindowCheck {
  key: string;
  limit: number;
  windowMs: number;
}

/**
 * Sliding-window counters in memory (one API process per school, like the other buckets). Each key
 * keeps the instants of the requests it counted within its window. `hit` checks every window of a
 * request and counts it in all of them only when none is full.
 */
export class SlidingWindows {
  private readonly hits = new Map<string, { windowMs: number; at: number[] }>();
  private checksSinceSweep = 0;

  /**
   * Counts the request in every window, or in none: null when it may go ahead; else the whole
   * seconds to wait until the fullest window has room again (at least 1).
   */
  hit(checks: readonly WindowCheck[], now: number): number | null {
    const wait = this.peek(checks, now);
    if (wait !== null) return wait;
    for (const check of checks) this.entry(check).at.push(now);
    return null;
  }

  /** What `hit` would answer, counting nothing. */
  peek(checks: readonly WindowCheck[], now: number): number | null {
    this.maybeSweep(now);
    let wait = 0;
    for (const check of checks) {
      const at = this.live(check, now);
      if (at.length >= check.limit) {
        // Room again when enough of the oldest have left: the one `limit` places from the newest.
        const freedBy = at[at.length - check.limit] ?? at[0] ?? now;
        wait = Math.max(wait, freedBy + check.windowMs - now);
      }
    }
    return wait > 0 ? Math.max(1, Math.ceil(wait / 1000)) : null;
  }

  /** Gives back one place `hit` counted for `key` at `at` (a submission that stored nothing). */
  refund(key: string, at: number): void {
    const entry = this.hits.get(key);
    if (!entry) return;
    const i = entry.at.lastIndexOf(at);
    if (i >= 0) entry.at.splice(i, 1);
  }

  /** How many requests `key` has counted within its window at `now` (tests). */
  count(key: string, now: number): number {
    const entry = this.hits.get(key);
    return entry ? entry.at.filter((t) => t > now - entry.windowMs).length : 0;
  }

  /** The number of keys held (tests: the sweep forgets idle ones). */
  size(): number {
    return this.hits.size;
  }

  private entry(check: WindowCheck): { windowMs: number; at: number[] } {
    let entry = this.hits.get(check.key);
    if (!entry) {
      entry = { windowMs: check.windowMs, at: [] };
      this.hits.set(check.key, entry);
    }
    return entry;
  }

  /** The key's instants still inside its window (older ones dropped). */
  private live(check: WindowCheck, now: number): number[] {
    const entry = this.hits.get(check.key);
    if (!entry) return [];
    const from = now - check.windowMs;
    let drop = 0;
    while (drop < entry.at.length && (entry.at[drop] ?? 0) <= from) drop++;
    if (drop) entry.at.splice(0, drop);
    return entry.at;
  }

  /** Every 1,000 checks, forgets the keys with nothing left in their window. */
  private maybeSweep(now: number): void {
    if (++this.checksSinceSweep < 1000) return;
    this.checksSinceSweep = 0;
    for (const [key, entry] of this.hits) {
      const last = entry.at[entry.at.length - 1];
      if (last === undefined || last <= now - entry.windowMs) this.hits.delete(key);
    }
  }
}

/** The total's key (stored applications, everyone together). */
export const WEBSITE_TOTAL_KEY = 'website:submit:all';

/** The windows a request is checked against. */
export const websiteWindows = {
  read(applicant: string | null, limits: WebsiteRateLimits): WindowCheck[] {
    return [
      {
        key: applicant ? `website:read:ip:${applicant}` : 'website:read:own',
        limit: limits.readsPerIpPerMinute,
        windowMs: WEBSITE_WINDOW_MS.reads,
      },
    ];
  },
  /** Per applicant IP. */
  submissionIp(applicant: string, perIp: number): WindowCheck {
    return { key: `website:submit:ip:${applicant}`, limit: perIp, windowMs: WEBSITE_WINDOW_MS.submissions };
  },
  /** Stored applications, everyone together (given back unless the answer is a 201). */
  submissionTotal(limits: WebsiteRateLimits): WindowCheck {
    return { key: WEBSITE_TOTAL_KEY, limit: limits.submissionsTotalPerHour, windowMs: WEBSITE_WINDOW_MS.submissions };
  },
  /** Per IP and in total (the windows looked at before the body is read). */
  submission(applicant: string, perIp: number, limits: WebsiteRateLimits): WindowCheck[] {
    return [websiteWindows.submissionIp(applicant, perIp), websiteWindows.submissionTotal(limits)];
  },
  submissionEmail(applicant: string, emailKey: string, perIpEmail: number): WindowCheck[] {
    return [
      {
        key: `website:submit:ip-email:${applicant}|${emailKey}`,
        limit: perIpEmail,
        windowMs: WEBSITE_WINDOW_MS.submissions,
      },
    ];
  },
  /** Once the JSON part is read: per IP, per IP + email (when there is an email) and in total, together. */
  submissionCounted(
    applicant: string,
    emailKey: string | null,
    backstop: { perIp: number; perIpEmail: number },
    limits: WebsiteRateLimits,
  ): WindowCheck[] {
    return [
      websiteWindows.submissionIp(applicant, backstop.perIp),
      ...(emailKey ? websiteWindows.submissionEmail(applicant, emailKey, backstop.perIpEmail) : []),
      websiteWindows.submissionTotal(limits),
    ];
  },
};
