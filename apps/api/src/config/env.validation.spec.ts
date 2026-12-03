import webPush from 'web-push';
import { validateEnv, vapidFrom, websiteServiceKeysFrom } from './env.validation';

const URL = 'postgresql://u:p@localhost:5442/db';
const SECRET = 'x'.repeat(32);
const BASE = { DATABASE_URL: URL, JWT_ACCESS_SECRET: SECRET };

describe('validateEnv', () => {
  it('fails at boot when DATABASE_URL is missing', () => {
    expect(() => validateEnv({ JWT_ACCESS_SECRET: SECRET })).toThrow(/DATABASE_URL/);
  });

  it('rejects a non-postgres DATABASE_URL', () => {
    expect(() => validateEnv({ ...BASE, DATABASE_URL: 'mysql://x' })).toThrow(/postgresql/);
  });

  it('applies defaults and converts PORT to a number', () => {
    const env = validateEnv({ ...BASE, PORT: '4000' });
    expect(env.PORT).toBe(4000);
    expect(env.NODE_ENV).toBe('development');
    expect(env.JWT_ACCESS_TTL_SECONDS).toBe(900);
    expect(env.REFRESH_REUSE_GRACE_SECONDS).toBe(10);
  });

  it('rejects an invalid PORT and NODE_ENV', () => {
    expect(() => validateEnv({ ...BASE, PORT: '70000' })).toThrow(/PORT/);
    expect(() => validateEnv({ ...BASE, NODE_ENV: 'staging' })).toThrow(/NODE_ENV/);
  });

  it('fails at boot when the JWT secret is missing or short', () => {
    expect(() => validateEnv({ DATABASE_URL: URL })).toThrow(/JWT_ACCESS_SECRET/);
    expect(() => validateEnv({ ...BASE, JWT_ACCESS_SECRET: 'short' })).toThrow(/32 characters/);
  });

  describe('VAPID keys (push alerts, 2026-11-21)', () => {
    // A pair made for this run only (never a committed key).
    const keys = webPush.generateVAPIDKeys();
    const VAPID = {
      VAPID_PUBLIC_KEY: keys.publicKey,
      VAPID_PRIVATE_KEY: keys.privateKey,
      VAPID_SUBJECT: 'mailto:it@example.test',
    };

    it('none set (or empty lines) → push off', () => {
      expect(vapidFrom(validateEnv(BASE))).toBeNull();
      expect(
        vapidFrom(validateEnv({ ...BASE, VAPID_PUBLIC_KEY: '', VAPID_PRIVATE_KEY: '', VAPID_SUBJECT: '' })),
      ).toBeNull();
    });

    it('all three → push on', () => {
      expect(vapidFrom(validateEnv({ ...BASE, ...VAPID }))).toEqual({
        publicKey: VAPID.VAPID_PUBLIC_KEY,
        privateKey: VAPID.VAPID_PRIVATE_KEY,
        subject: VAPID.VAPID_SUBJECT,
      });
    });

    it('some but not all, or a malformed one → fails at boot', () => {
      const { VAPID_SUBJECT: _subject, ...two } = VAPID;
      expect(() => vapidFrom(validateEnv({ ...BASE, ...two }))).toThrow(/set all three or none/);
      expect(() => validateEnv({ ...BASE, ...VAPID, VAPID_SUBJECT: 'it@example.test' })).toThrow(/VAPID_SUBJECT/);
      expect(() => validateEnv({ ...BASE, ...VAPID, VAPID_PUBLIC_KEY: 'short' })).toThrow(/VAPID_PUBLIC_KEY/);
    });
  });

  describe('proxies and rate limits (security hardening)', () => {
    it('defaults: no proxy trusted, Cloudflare off; per-IP ceilings high enough for a school behind one NAT', () => {
      const env = validateEnv(BASE);
      expect(env.TRUST_PROXY).toBeUndefined();
      expect(env.TRUST_CLOUDFLARE).toBeUndefined();
      expect(env).toMatchObject({
        RATE_LIMIT_TTL_SECONDS: 60,
        RATE_LIMIT_GLOBAL: 300,
        RATE_LIMIT_GLOBAL_IP: 1200,
        RATE_LIMIT_AUTH: 10,
        RATE_LIMIT_AUTH_IP: 200,
        RATE_LIMIT_REFRESH: 60,
        RATE_LIMIT_HEAVY: 20,
        RATE_LIMIT_WEBSITE_SUBMISSIONS_TOTAL_PER_HOUR: 600,
        RATE_LIMIT_WEBSITE_READS_PER_IP_PER_MINUTE: 600,
        INTERNAL_REQUEST_TIMEOUT_MS: 60_000,
        INTERNAL_HEADERS_TIMEOUT_MS: 10_000,
      });
    });

    it('reads the values given; a limit below 1 fails at boot', () => {
      const env = validateEnv({ ...BASE, TRUST_PROXY: 'loopback, uniquelocal', TRUST_CLOUDFLARE: 'true', RATE_LIMIT_AUTH: '5' });
      expect(env).toMatchObject({ TRUST_PROXY: 'loopback, uniquelocal', TRUST_CLOUDFLARE: true, RATE_LIMIT_AUTH: 5 });
      expect(() => validateEnv({ ...BASE, RATE_LIMIT_GLOBAL: '0' })).toThrow(/RATE_LIMIT_GLOBAL/);
    });

    it('TRUST_PROXY=true (any client picks its own IP) fails at boot', () => {
      expect(() => validateEnv({ ...BASE, TRUST_PROXY: 'true' })).toThrow(/TRUST_PROXY/);
      expect(() => validateEnv({ ...BASE, TRUST_PROXY: ' TRUE ' })).toThrow(/TRUST_PROXY/);
    });
  });

  describe('the website’s service key (recruitment T8, scenario 32(h))', () => {
    // Shaped like `openssl rand -base64 48`: 64 characters, many different ones.
    const K1 = 'Zk3n0q9Vt1x2Ww8Jr6yLp4Hs7Ua5Bc0Dd2Ee4Ff6Gg8Hh0Ii2Jj4Kk6Ll8Mm0Nn2Oo4Pp6Qq8Rr0Ss2Tt4Uu6V';
    const K2 = 'Ab1Cd2Ef3Gh4Ij5Kl6Mn7Op8Qr9St0Uv1Wx2Yz3Ab4Cd5Ef6Gh7Ij8Kl9Mn0Op1Qr2St3Uv4Wx5Yz6Ab7Cd8E';
    /** 32 bytes, 32 different characters: the least a key may be. */
    const K32 = 'abcdefghijklmnopqrstuvwxyzABCDEF';
    const WITH_PORT = { ...BASE, INTERNAL_PORT: '3002' };
    const messageOf = (env: Record<string, unknown>): string => {
      try {
        validateEnv(env);
      } catch (e) {
        return (e as Error).message;
      }
      return '';
    };

    it('E44 — unset (or empty): no website, the internal routes answer 404', () => {
      expect(websiteServiceKeysFrom(validateEnv(BASE))).toBeNull();
      expect(websiteServiceKeysFrom(validateEnv({ ...BASE, WEBSITE_SERVICE_KEY: '' }))).toBeNull();
    });

    it('the current key, and the next one during a rotation', () => {
      expect(websiteServiceKeysFrom(validateEnv({ ...WITH_PORT, WEBSITE_SERVICE_KEY: K1 }))).toEqual({
        current: K1,
        next: null,
      });
      expect(
        websiteServiceKeysFrom(
          validateEnv({ ...WITH_PORT, WEBSITE_SERVICE_KEY: K1, WEBSITE_SERVICE_KEY_NEXT: K2 }),
        ),
      ).toEqual({ current: K1, next: K2 });
    });

    it('a 16-byte key stops the API at boot; 32 bytes is the least accepted', () => {
      expect(messageOf({ ...WITH_PORT, WEBSITE_SERVICE_KEY: K32.slice(0, 16) })).toMatch(
        /WEBSITE_SERVICE_KEY must be at least 32 bytes/,
      );
      expect(messageOf({ ...WITH_PORT, WEBSITE_SERVICE_KEY: K32.slice(0, 31) })).toMatch(/32 bytes/);
      expect(messageOf({ ...WITH_PORT, WEBSITE_SERVICE_KEY: K32 })).toBe('');
      expect(
        messageOf({ ...WITH_PORT, WEBSITE_SERVICE_KEY: K1, WEBSITE_SERVICE_KEY_NEXT: K32.slice(0, 20) }),
      ).toMatch(/WEBSITE_SERVICE_KEY_NEXT must be at least 32 bytes/);
    });

    it('a placeholder key (one repeated character, or under 16 different ones) stops the API at boot', () => {
      expect(messageOf({ ...WITH_PORT, WEBSITE_SERVICE_KEY: 'x'.repeat(64) })).toMatch(/placeholder/);
      expect(messageOf({ ...WITH_PORT, WEBSITE_SERVICE_KEY: 'abc123'.repeat(10) })).toMatch(/placeholder/);
      expect(
        messageOf({ ...WITH_PORT, WEBSITE_SERVICE_KEY: K1, WEBSITE_SERVICE_KEY_NEXT: 'ab'.repeat(32) }),
      ).toMatch(/WEBSITE_SERVICE_KEY_NEXT looks like a placeholder/);
    });

    it('a next key equal to the current one stops the API at boot', () => {
      expect(
        messageOf({ ...WITH_PORT, WEBSITE_SERVICE_KEY: K1, WEBSITE_SERVICE_KEY_NEXT: K1 }),
      ).toMatch(/WEBSITE_SERVICE_KEY_NEXT is the same as WEBSITE_SERVICE_KEY/);
    });

    it('a key with a space, or a next key without a current one, stops the API at boot', () => {
      expect(messageOf({ ...WITH_PORT, WEBSITE_SERVICE_KEY: `${K1} ${K2}` })).toMatch(/spaces/);
      expect(messageOf({ ...WITH_PORT, WEBSITE_SERVICE_KEY_NEXT: K2 })).toMatch(
        /WEBSITE_SERVICE_KEY_NEXT is set without WEBSITE_SERVICE_KEY/,
      );
    });

    it('the internal listener: required with a key, never the public port', () => {
      expect(messageOf({ ...BASE, WEBSITE_SERVICE_KEY: K1 })).toMatch(/needs INTERNAL_PORT/);
      expect(messageOf({ ...BASE, PORT: '3001', INTERNAL_PORT: '3001' })).toMatch(
        /INTERNAL_PORT must differ from PORT/,
      );
      expect(validateEnv({ ...BASE, INTERNAL_PORT: '3002' }).INTERNAL_PORT).toBe(3002);
      expect(validateEnv({ ...BASE, INTERNAL_PORT: '' }).INTERNAL_PORT).toBeUndefined();
      expect(messageOf({ ...BASE, INTERNAL_PORT: 'abc' })).toMatch(/INTERNAL_PORT/);
      // e2e: both on any free port.
      expect(messageOf({ ...BASE, PORT: '0', INTERNAL_PORT: '0', WEBSITE_SERVICE_KEY: K1 })).toBe('');
    });

    it('the error names the variable, never the value', () => {
      for (const value of ['secret-but-short', 'x'.repeat(64), `${K1} ${K2}`]) {
        const message = messageOf({ ...WITH_PORT, WEBSITE_SERVICE_KEY: value });
        expect(message).toContain('WEBSITE_SERVICE_KEY');
        expect(message).not.toContain(value);
      }
      const same = messageOf({ ...WITH_PORT, WEBSITE_SERVICE_KEY: K1, WEBSITE_SERVICE_KEY_NEXT: K1 });
      expect(same).not.toContain(K1);
    });
  });

  it('reads COOKIE_SECURE as a boolean', () => {
    expect(validateEnv({ ...BASE, COOKIE_SECURE: 'true' }).COOKIE_SECURE).toBe(true);
    expect(validateEnv({ ...BASE, COOKIE_SECURE: 'false' }).COOKIE_SECURE).toBe(false);
    expect(validateEnv(BASE).COOKIE_SECURE).toBeUndefined();
  });
});
