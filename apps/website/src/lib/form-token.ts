import 'server-only';
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

/*
 * The application form's time check (spec → Abuse → Time check, G-12; plan T18). When the form opens
 * it fetches a signed token (`GET /careers/api/form-token`, `no-store`) naming the job and the
 * moment it was issued; the submission carries it back.
 *
 * - Signed with HMAC-SHA-256 under `FORM_TOKEN_SECRET`, the website's own key (≥ 32 characters; never
 *   the ERP's service key). Compared in constant time.
 * - **Under 3 seconds** after it was issued (< 3,000 ms; exactly 3,000 ms is fine) → a bot: the
 *   applicant sees the normal confirmation and nothing is sent (E55).
 * - **Older than 2 hours** (> 7,200 s; exactly 7,200 s is fine), signed for another job, tampered,
 *   malformed or from the future → expired: "This form expired. Your answers are kept — press
 *   Submit again." with a fresh token (E55).
 * - Without a usable secret: in development a random one per process (tokens die with the
 *   process); in production none — the form says it can't send right now, and it is reported.
 *
 * Pure apart from the secret and the clock, both passed in.
 */

export const FORM_TOKEN_MIN_AGE_MS = 3_000;
export const FORM_TOKEN_MAX_AGE_MS = 7_200_000;
export const FORM_TOKEN_SECRET_MIN_LENGTH = 32;

const VERSION = 'v1';
const PUBLIC_ID = /^[a-z0-9]{8}$/;
/** A token is short: version, public id, a millisecond time and a 43-character signature. */
const MAX_TOKEN_LENGTH = 128;

export type FormTokenCheck = { ok: true } | { ok: false; reason: 'too-fast' | 'expired' };

function sign(secret: string, payload: string): string {
  return createHmac('sha256', secret).update(payload).digest('base64url');
}

/** A token for `publicId`, issued at `now` (ms). */
export function issueFormToken(secret: string, publicId: string, now: number): string {
  const payload = `${VERSION}.${publicId}.${Math.trunc(now)}`;
  return `${payload}.${sign(secret, payload)}`;
}

/** Checks a token for `publicId` at `now` (see the top of this file). */
export function verifyFormToken(secret: string, token: unknown, publicId: string, now: number): FormTokenCheck {
  const expired = { ok: false, reason: 'expired' } as const;
  if (typeof token !== 'string' || token.length > MAX_TOKEN_LENGTH) return expired;
  const parts = token.split('.');
  if (parts.length !== 4) return expired;
  const [version, id, issued, signature] = parts as [string, string, string, string];
  if (version !== VERSION || !PUBLIC_ID.test(id) || !/^\d{1,15}$/.test(issued)) return expired;
  const expected = Buffer.from(sign(secret, `${version}.${id}.${issued}`));
  const given = Buffer.from(signature);
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return expired;
  if (id !== publicId) return expired;
  const age = now - Number(issued);
  if (age < 0 || age > FORM_TOKEN_MAX_AGE_MS) return expired;
  if (age < FORM_TOKEN_MIN_AGE_MS) return { ok: false, reason: 'too-fast' };
  return { ok: true };
}

let devSecret: string | null = null;

/**
 * The secret from env: `FORM_TOKEN_SECRET` when it is long enough; otherwise a random one per
 * process outside production, and null in production (no form can be sent).
 */
export function formTokenSecretFrom(env: Record<string, string | undefined>): string | null {
  const secret = env.FORM_TOKEN_SECRET?.trim();
  if (secret && secret.length >= FORM_TOKEN_SECRET_MIN_LENGTH) return secret;
  if (env.NODE_ENV === 'production') return null;
  devSecret ??= randomBytes(32).toString('base64url');
  return devSecret;
}
