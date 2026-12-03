import { describe, expect, it } from 'vitest';
import { contentSecurityPolicy, createNonce, STATIC_SECURITY_HEADERS, strictTransportSecurity } from './security-headers';

/*
 * The website's headers (docs/ARCHITECTURE.md → Public website → Security headers): a nonce CSP
 * narrower than the ERP's — its own origin only — plus the static headers and HSTS on https.
 */

function directives(csp: string): Record<string, string[]> {
  return Object.fromEntries(
    csp.split('; ').map((d) => {
      const [name, ...values] = d.split(' ');
      return [name!, values];
    }),
  );
}

describe('contentSecurityPolicy', () => {
  const prod = directives(contentSecurityPolicy({ nonce: 'abc123', dev: false }));

  it('runs only scripts carrying the response’s nonce (and what they load)', () => {
    expect(prod['script-src']).toEqual(["'self'", "'nonce-abc123'", "'strict-dynamic'"]);
    expect(prod['script-src']).not.toContain("'unsafe-inline'");
  });

  it('talks to its own origin only: no external origin in any directive', () => {
    expect(prod['default-src']).toEqual(["'self'"]);
    expect(prod['connect-src']).toEqual(["'self'"]);
    expect(prod['img-src']).toEqual(["'self'", 'data:']);
    expect(prod['font-src']).toEqual(["'self'"]);
    for (const [name, values] of Object.entries(prod)) {
      expect(values.filter((v) => /^(https?:|wss?:|\*)/.test(v)), name).toEqual([]);
    }
  });

  it('can’t be framed, rebased, post its forms elsewhere or load plugins', () => {
    expect(prod['frame-ancestors']).toEqual(["'none'"]);
    expect(prod['frame-src']).toEqual(["'none'"]);
    expect(prod['form-action']).toEqual(["'self'"]);
    expect(prod['base-uri']).toEqual(["'self'"]);
    expect(prod['object-src']).toEqual(["'none'"]);
  });

  it('unsafe-eval only in development', () => {
    expect(directives(contentSecurityPolicy({ nonce: 'n', dev: true }))['script-src']).toContain("'unsafe-eval'");
    expect(prod['script-src']).not.toContain("'unsafe-eval'");
  });

  it('adds GlitchTip’s origin to connect-src only when error tracking is on', () => {
    const on = directives(contentSecurityPolicy({ nonce: 'n', dev: false, errorTrackingOrigin: 'https://errors.example.com' }));
    expect(on['connect-src']).toEqual(["'self'", 'https://errors.example.com']);
    expect(directives(contentSecurityPolicy({ nonce: 'n', dev: false, errorTrackingOrigin: null }))['connect-src']).toEqual(["'self'"]);
  });
});

describe('createNonce', () => {
  it('is 128 random bits, new every time', () => {
    const a = createNonce();
    expect(Buffer.from(a, 'base64')).toHaveLength(16);
    expect(createNonce()).not.toBe(a);
  });
});

describe('static headers', () => {
  it('nosniff, a referrer policy, no framing, no camera / microphone / location / payment', () => {
    const h = Object.fromEntries(STATIC_SECURITY_HEADERS.map(({ key, value }) => [key, value]));
    expect(h).toEqual({
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'strict-origin-when-cross-origin',
      'X-Frame-Options': 'DENY',
      'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=()',
    });
  });
});

describe('strictTransportSecurity', () => {
  it('only when the public address is https', () => {
    expect(strictTransportSecurity('https://careers.example.com')).toBe('max-age=31536000');
    expect(strictTransportSecurity('http://localhost:4182')).toBeNull();
    expect(strictTransportSecurity(undefined)).toBeNull();
    expect(strictTransportSecurity('not a url')).toBeNull();
  });
});
