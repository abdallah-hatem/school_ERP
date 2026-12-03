import { createHash } from 'node:crypto';
import { normalizeApplicantEmail } from '@school-erp/shared';
import { visitorKey } from './visitor-ip';

/*
 * The website's own rate limits (docs/ARCHITECTURE.md → Public website → Abuse and the T16 notes;
 * spec → Abuse, G-12, G-22), in memory — one website process per school, like the API. The ERP's
 * `website` bucket is a backstop at twice these; the website's limits fire first.
 *
 * - Every window is **sliding** (the last 60 minutes, not the clock hour).
 * - A visitor is keyed by IP, an IPv6 one by its /64 (`visitorKey`).
 * - Submissions: per IP and per IP + email from the school profile's settings (60 and 3 by
 *   default), and a total for everyone (`WEBSITE_SUBMISSIONS_TOTAL_PER_HOUR`, 300) that counts
 *   **stored applications only** — a submission keeps its place only when the ERP answered 201.
 * - **The ERP's failure is not the applicant's** (G-25): when the ERP was unavailable or busy
 *   (`ERP_UNAVAILABLE`, `SERVICE_BUSY`) all three counts are given back, so trying again costs the
 *   applicant nothing. The applicant's own errors (400, 409, 413, and 404) still count per IP and
 *   per IP + email.
 * - Checked in two phases, as the ERP does: before the body is read the per-IP and total windows are
 *   only looked at (`peek`); once the email is known every window is counted in **one all-or-none
 *   step** (`admit`) — a refusal uses up nothing, so one visitor over their limit never uses up the
 *   total or causes a 429 for anyone else. A body that can't be read counts per IP only.
 */

export const HOUR_MS = 60 * 60_000;
export const MINUTE_MS = 60_000;

/** One count a request is checked against. */
export interface WindowCheck {
  key: string;
  limit: number;
  windowMs: number;
}

/**
 * Sliding-window counters. Each key keeps the instants of the requests it counted within its
 * window. The clock is passed in, so every window is tested on fixed instants.
 */
export class SlidingWindows {
  private readonly hits = new Map<string, { windowMs: number; at: number[] }>();
  private checksSinceSweep = 0;

  /** Counts the request in every window, or in none: null when it may go ahead, else seconds to wait (≥ 1). */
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

  /** Gives back one place counted for `key` at `at`. */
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

/** The whole minutes a visitor is told to wait ("Try again in N minutes"), rounded up (G-12). */
export function retryAfterMinutes(seconds: number): number {
  return Math.max(1, Math.ceil(seconds / 60));
}

/**
 * The email part of an IP + email key: matched as the ERP matches duplicates and hashed, so no
 * applicant's email sits in memory keys or logs. Null for an empty one.
 */
export function emailKey(email: string): string | null {
  const normalized = normalizeApplicantEmail(email);
  return normalized ? createHash('sha256').update(normalized).digest('hex').slice(0, 32) : null;
}

/** The submission limits per visitor: the school profile's G-22 settings. */
export interface SubmissionLimits {
  perIpPerHour: number;
  perIpEmailPerHour: number;
}

/** The default total of stored applications per sliding hour (spec → Abuse). */
export const DEFAULT_SUBMISSIONS_TOTAL_PER_HOUR = 300;

/** `WEBSITE_SUBMISSIONS_TOTAL_PER_HOUR`, or the default for a missing or invalid value. */
export function submissionsTotalFrom(env: Record<string, string | undefined>): number {
  const n = Number(env.WEBSITE_SUBMISSIONS_TOTAL_PER_HOUR);
  return Number.isInteger(n) && n > 0 ? n : DEFAULT_SUBMISSIONS_TOTAL_PER_HOUR;
}

/** A counted submission: settle it once the ERP has answered. */
export interface SubmissionTicket {
  readonly at: number;
  /** The windows it was counted in (per IP, per IP + email, total). */
  readonly keys: readonly string[];
}

/**
 * How a counted submission ended: `stored` (201) keeps every count; `refused` (the applicant's own
 * error, or the ERP's rate limit) gives back the total only; `not-reached` (the ERP unavailable or
 * busy, G-25) gives back all three.
 */
export type SubmissionOutcome = 'stored' | 'refused' | 'not-reached';

export const SUBMISSION_TOTAL_KEY = 'submit:all';

/**
 * The submission windows (see the top of this file). One per website process (`submissionLimiter`);
 * tests make their own with a fixed clock.
 */
export class SubmissionLimiter {
  constructor(
    private readonly totalPerHour: number,
    private readonly now: () => number = Date.now,
    private readonly windows = new SlidingWindows(),
  ) {}

  private ip(visitor: string, limits: SubmissionLimits): WindowCheck {
    return { key: `submit:ip:${visitorKey(visitor)}`, limit: limits.perIpPerHour, windowMs: HOUR_MS };
  }

  private email(visitor: string, email: string, limits: SubmissionLimits): WindowCheck {
    return { key: `submit:ip-email:${visitorKey(visitor)}|${email}`, limit: limits.perIpEmailPerHour, windowMs: HOUR_MS };
  }

  private total(): WindowCheck {
    return { key: SUBMISSION_TOTAL_KEY, limit: this.totalPerHour, windowMs: HOUR_MS };
  }

  /** Before the body is read: the per-IP and total windows looked at, nothing counted. Seconds to wait, or null. */
  peek(visitor: string, limits: SubmissionLimits): number | null {
    return this.windows.peek([this.ip(visitor, limits), this.total()], this.now());
  }

  /** A body that couldn't be read (over the cap, cut off): counts in the per-IP window only. */
  countUnreadable(visitor: string, limits: SubmissionLimits): void {
    this.windows.hit([this.ip(visitor, limits)], this.now());
  }

  /**
   * Once the email is known: per IP, per IP + email and total counted together, or none of them.
   * `{ ticket }` to settle after the ERP's answer, or `{ retryAfterSeconds }`.
   */
  admit(
    visitor: string,
    email: string,
    limits: SubmissionLimits,
  ): { ticket: SubmissionTicket } | { retryAfterSeconds: number } {
    const at = this.now();
    const key = emailKey(email);
    const checks = [this.ip(visitor, limits), ...(key ? [this.email(visitor, key, limits)] : []), this.total()];
    const wait = this.windows.hit(checks, at);
    return wait === null ? { ticket: { at, keys: checks.map((c) => c.key) } } : { retryAfterSeconds: wait };
  }

  /** After the ERP's answer (see `SubmissionOutcome`). */
  settle(ticket: SubmissionTicket, outcome: SubmissionOutcome): void {
    if (outcome === 'stored') return;
    const keys = outcome === 'not-reached' ? ticket.keys : [SUBMISSION_TOTAL_KEY];
    for (const key of keys) this.windows.refund(key, ticket.at);
  }

  /** A key's count now (tests). */
  countOf(key: string): number {
    return this.windows.count(key, this.now());
  }

  /** The total's count now (tests). */
  totalCount(): number {
    return this.windows.count(SUBMISSION_TOTAL_KEY, this.now());
  }
}

let limiter: SubmissionLimiter | null = null;

/** The process's submission limiter (its total from env). */
export function submissionLimiter(): SubmissionLimiter {
  limiter ??= new SubmissionLimiter(submissionsTotalFrom(process.env));
  return limiter;
}

/**
 * A plain per-visitor window (the error-report tunnel, later the pages and form tokens): `limit`
 * requests per `windowMs`, keyed by visitor (IPv6 by its /64). Seconds to wait, or null.
 */
export class VisitorLimiter {
  constructor(
    private readonly name: string,
    private readonly limit: number,
    private readonly windowMs: number,
    private readonly now: () => number = Date.now,
    private readonly windows = new SlidingWindows(),
  ) {}

  hit(visitor: string | null): number | null {
    const key = `${this.name}:${visitor ? visitorKey(visitor) : 'unknown'}`;
    return this.windows.hit([{ key, limit: this.limit, windowMs: this.windowMs }], this.now());
  }
}

/**
 * Process-wide and per-visitor limits on something held while it runs — the error tunnel's
 * reports a minute (`windowMs`), checked together, all or none.
 */
export class VisitorAndTotalLimiter {
  constructor(
    private readonly name: string,
    private readonly perVisitor: number,
    private readonly total: number,
    private readonly windowMs: number,
    private readonly now: () => number = Date.now,
    private readonly windows = new SlidingWindows(),
  ) {}

  hit(visitor: string | null): number | null {
    return this.windows.hit(
      [
        { key: `${this.name}:${visitor ? visitorKey(visitor) : 'unknown'}`, limit: this.perVisitor, windowMs: this.windowMs },
        { key: `${this.name}:all`, limit: this.total, windowMs: this.windowMs },
      ],
      this.now(),
    );
  }
}

/** Uploads held in memory at once: in the whole process, and per visitor (an IPv6 /64 as one). */
export const UPLOAD_SLOTS = { total: 10, perVisitor: 2, retryAfterSeconds: 5 } as const;

export type UploadSlot = { ok: true; release: () => void } | { ok: false; status: 503 | 429; retryAfterSeconds: number };

/**
 * Upload slots (each upload may hold 5 MB + 64 KB in memory until the ERP answers): at most 10 in
 * the process — the 11th is a 503 `SERVICE_BUSY` with `Retry-After`, as the ERP answers — and 2 per
 * visitor (a 429). Taken before the body is read, given back when the request ends.
 */
export class UploadSlots {
  private inFlight = 0;
  private readonly perVisitor = new Map<string, number>();

  constructor(private readonly limits: { total: number; perVisitor: number; retryAfterSeconds: number } = UPLOAD_SLOTS) {}

  take(visitor: string): UploadSlot {
    const key = visitorKey(visitor);
    const mine = this.perVisitor.get(key) ?? 0;
    if (mine >= this.limits.perVisitor) return { ok: false, status: 429, retryAfterSeconds: this.limits.retryAfterSeconds };
    if (this.inFlight >= this.limits.total) return { ok: false, status: 503, retryAfterSeconds: this.limits.retryAfterSeconds };
    this.inFlight++;
    this.perVisitor.set(key, mine + 1);
    let released = false;
    return {
      ok: true,
      release: () => {
        if (released) return;
        released = true;
        this.inFlight--;
        const left = (this.perVisitor.get(key) ?? 1) - 1;
        if (left > 0) this.perVisitor.set(key, left);
        else this.perVisitor.delete(key);
      },
    };
  }

  /** Uploads held now (tests). */
  size(): number {
    return this.inFlight;
  }
}

let slots: UploadSlots | null = null;

/** The process's upload slots. */
export function uploadSlots(): UploadSlots {
  slots ??= new UploadSlots();
  return slots;
}
