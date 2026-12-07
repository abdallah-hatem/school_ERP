import { describe, expect, it } from 'vitest';
import {
  FORM_TOKEN_MAX_AGE_MS,
  FORM_TOKEN_MIN_AGE_MS,
  formTokenSecretFrom,
  issueFormToken,
  verifyFormToken,
} from './form-token';

/*
 * The form token's time check (spec → Abuse → Time check, G-12; plan T18 edge case E55): under
 * 3,000 ms a bot, exactly 3,000 ms fine; over 7,200 s expired, exactly 7,200 s fine; tampered,
 * another job's, malformed or from the future — expired.
 */

const SECRET = 'a-form-token-secret-of-at-least-32-characters';
const JOB = 'ab12cd34';
const ISSUED = Date.UTC(2026, 11, 4, 9, 0, 0);
const token = issueFormToken(SECRET, JOB, ISSUED);

describe('form token', () => {
  it('E55: sent at 2,999 ms → a bot; at 3,000 ms → fine', () => {
    expect(FORM_TOKEN_MIN_AGE_MS).toBe(3_000);
    expect(verifyFormToken(SECRET, token, JOB, ISSUED + 2_999)).toEqual({ ok: false, reason: 'too-fast' });
    expect(verifyFormToken(SECRET, token, JOB, ISSUED + 3_000)).toEqual({ ok: true });
  });

  it('E55: at 7,200 s → fine; at 7,201 s → expired', () => {
    expect(FORM_TOKEN_MAX_AGE_MS).toBe(7_200_000);
    expect(verifyFormToken(SECRET, token, JOB, ISSUED + 7_200_000)).toEqual({ ok: true });
    expect(verifyFormToken(SECRET, token, JOB, ISSUED + 7_201_000)).toEqual({ ok: false, reason: 'expired' });
    expect(verifyFormToken(SECRET, token, JOB, ISSUED + 7_200_001)).toEqual({ ok: false, reason: 'expired' });
  });

  it('E55: tampered → expired (time moved, job changed, signature changed, another key)', () => {
    const now = ISSUED + 60_000;
    const [v, id, at, sig] = token.split('.') as [string, string, string, string];
    expect(verifyFormToken(SECRET, `${v}.${id}.${Number(at) - 3_600_000}.${sig}`, JOB, now)).toEqual({ ok: false, reason: 'expired' });
    expect(verifyFormToken(SECRET, `${v}.zz99yy88.${at}.${sig}`, 'zz99yy88', now)).toEqual({ ok: false, reason: 'expired' });
    expect(verifyFormToken(SECRET, `${v}.${id}.${at}.${sig.slice(0, -1)}${sig.endsWith('A') ? 'B' : 'A'}`, JOB, now)).toEqual({
      ok: false,
      reason: 'expired',
    });
    expect(verifyFormToken(`${SECRET}-other`, token, JOB, now)).toEqual({ ok: false, reason: 'expired' });
  });

  it('a token for another job, a malformed one, none, or one from the future → expired', () => {
    const now = ISSUED + 60_000;
    expect(verifyFormToken(SECRET, issueFormToken(SECRET, 'zz99yy88', ISSUED), JOB, now)).toEqual({ ok: false, reason: 'expired' });
    for (const bad of ['', 'x', 'v1.ab12cd34.1.', `${token}.extra`, 'v2.ab12cd34.1.abc', 'x'.repeat(500), undefined, 42]) {
      expect(verifyFormToken(SECRET, bad, JOB, now)).toEqual({ ok: false, reason: 'expired' });
    }
    expect(verifyFormToken(SECRET, token, JOB, ISSUED - 1)).toEqual({ ok: false, reason: 'expired' });
  });

  it('the secret: FORM_TOKEN_SECRET when ≥ 32 characters; else a random one per process in development, none in production', () => {
    expect(formTokenSecretFrom({ FORM_TOKEN_SECRET: SECRET, NODE_ENV: 'production' })).toBe(SECRET);
    expect(formTokenSecretFrom({ FORM_TOKEN_SECRET: 'short', NODE_ENV: 'production' })).toBeNull();
    expect(formTokenSecretFrom({ NODE_ENV: 'production' })).toBeNull();
    const dev = formTokenSecretFrom({ NODE_ENV: 'development' });
    expect(dev).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(formTokenSecretFrom({ NODE_ENV: 'development' })).toBe(dev);
  });
});
