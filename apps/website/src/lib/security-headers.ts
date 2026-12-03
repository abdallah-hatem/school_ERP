/*
 * The website's security headers (docs/ARCHITECTURE.md → Public website → Security headers). Pure, so
 * they are tested alone; `src/proxy.ts` puts the Content-Security-Policy (fresh nonce) and HSTS on
 * every page, and `next.config.ts` puts the static headers on every response.
 *
 * Narrower than `apps/web`'s: the website talks to nothing but its own origin. No cookies, no
 * analytics, no third-party script, font, image or connection — so even an injected script couldn't
 * send a form's contents elsewhere. A new origin here needs a reason in review.
 */

/** The request header carrying the page's nonce to the render (Next reads it from the CSP itself). */
export const NONCE_HEADER = 'x-nonce';

/** A fresh nonce for one response: 128 random bits, base64. */
export function createNonce(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return btoa(String.fromCharCode(...bytes));
}

/**
 * The page's Content-Security-Policy.
 * - `script-src 'nonce-…' 'strict-dynamic'`: only scripts carrying this response's nonce run (Next
 *   puts it on its own, the streamed reveal included). `'unsafe-eval'` in development only.
 * - `style-src 'unsafe-inline'`: React's `style={…}` attributes can't carry a nonce; styles run no
 *   script.
 * - `img-src 'self' data:`: the school's logo comes through this origin; `data:` for the CSS arch
 *   pattern.
 * - `connect-src 'self'`, plus GlitchTip's origin only in a build with a browser DSN (until T16 moves
 *   the browser's events to a tunnel on this origin).
 * - nothing may frame the site, change its base URL, post its forms elsewhere or load plugins.
 */
export function contentSecurityPolicy(opts: {
  nonce: string;
  dev: boolean;
  /** Our GlitchTip, where the browser posts error events (docs/ERROR_TRACKING.md); null = off. */
  errorTrackingOrigin?: string | null;
}): string {
  const errorTracking = opts.errorTrackingOrigin ? [opts.errorTrackingOrigin] : [];
  const directives: Record<string, string[]> = {
    'default-src': ["'self'"],
    'script-src': ["'self'", `'nonce-${opts.nonce}'`, "'strict-dynamic'", ...(opts.dev ? ["'unsafe-eval'"] : [])],
    'style-src': ["'self'", "'unsafe-inline'"],
    'img-src': ["'self'", 'data:'],
    'font-src': ["'self'"],
    'connect-src': ["'self'", ...errorTracking],
    'frame-src': ["'none'"],
    'frame-ancestors': ["'none'"],
    'base-uri': ["'self'"],
    'form-action': ["'self'"],
    'object-src': ["'none'"],
  };
  return Object.entries(directives)
    .map(([name, values]) => `${name} ${[...new Set(values)].join(' ')}`)
    .join('; ');
}

/**
 * Headers on every response (pages, static files) — next.config.ts. Camera, microphone, geolocation
 * and payment are off: nothing on the site uses them.
 */
export const STATIC_SECURITY_HEADERS: ReadonlyArray<{ key: string; value: string }> = [
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=(), payment=()' },
];

/**
 * `Strict-Transport-Security` for the pages, only when the site's public address is https
 * (`PUBLIC_BASE_URL`): a plain-http dev or CI server never sends it.
 */
export function strictTransportSecurity(publicBaseUrl: string | undefined): string | null {
  if (!publicBaseUrl) return null;
  try {
    return new URL(publicBaseUrl).protocol === 'https:' ? 'max-age=31536000' : null;
  } catch {
    return null;
  }
}
