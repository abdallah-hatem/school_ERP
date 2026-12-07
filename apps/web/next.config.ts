import type { NextConfig } from 'next';
import { STATIC_SECURITY_HEADERS } from './src/lib/security/security-headers';

/**
 * Test-only pages (`page.e2e.tsx`, e.g. the forced server error of the error-pages smoke spec) are
 * pages only in a build made with `NEXT_PUBLIC_E2E_HOOKS=true` (scripts/smoke.sh). In every other
 * build Next doesn't read them, so those routes can't exist in production.
 */
const E2E_PAGE_EXTENSIONS = process.env.NEXT_PUBLIC_E2E_HOOKS === 'true' ? ['e2e.tsx'] : [];

/**
 * Error tracking's debug page (`page.debug.tsx`, docs/ERROR_TRACKING.md) is a page only in a build
 * made with ERROR_TEST_ROUTES=1 (local or dev). Every other build doesn't read it — the route doesn't
 * exist and the build is exactly as without it.
 */
const DEBUG_PAGE_EXTENSIONS = process.env.ERROR_TEST_ROUTES === '1' ? ['debug.tsx'] : [];

const nextConfig: NextConfig = {
  transpilePackages: ['@school-erp/shared'],
  poweredByHeader: false,
  pageExtensions: ['tsx', 'ts', 'jsx', 'js', ...E2E_PAGE_EXTENSIONS, ...DEBUG_PAGE_EXTENSIONS],
  // Error tracking (docs/ERROR_TRACKING.md), fixed at build time:
  // - a build without a DSN gets it as an empty string, so `if (process.env.NEXT_PUBLIC_SENTRY_DSN)`
  //   in the browser is dead code the build removes — the bundle stays exactly as without error
  //   tracking (unset, Next would leave a run-time lookup);
  // - ERROR_TEST_ROUTES_BUILT says whether this build has the debug page, so the address counts as
  //   a section (core/auth/routes.ts) only in a build that has it.
  env: {
    ...(process.env.NEXT_PUBLIC_SENTRY_DSN ? {} : { NEXT_PUBLIC_SENTRY_DSN: '' }),
    ERROR_TEST_ROUTES_BUILT: DEBUG_PAGE_EXTENSIONS.length > 0 ? '1' : '',
  },
  // Every Server Action — the sign-in one too — may carry at most 3 MB: enough for the uploads that
  // are still actions (the 2 MB employee photo and school logo) and Next's 1 MB default refused
  // them. Larger uploads (a contract's signed copy, its letters) go through the upload Route
  // Handler instead (`src/lib/upload-proxy.ts`): session first, its own cap, streamed to the API.
  // docs/ARCHITECTURE.md → Security → Uploads.
  experimental: {
    serverActions: { bodySizeLimit: '3mb' },
  },
  // On every response. The Content-Security-Policy needs a nonce per page, so the proxy sets it
  // (src/proxy.ts; docs/ARCHITECTURE.md → Security).
  async headers() {
    return [{ source: '/:path*', headers: [...STATIC_SECURITY_HEADERS] }];
  },
  // No locale redirect here: the proxy (src/proxy.ts) prefixes the visitor's language (`lang`
  // cookie, else English — the default since 2026-11-17). A config redirect runs before the proxy
  // and used to force `/` to Arabic.
  // Files (the school logo on the sign-in page, later uploads) are served by the API; the
  // browser only ever talks to this origin. The session cookie travels with the request.
  async rewrites() {
    const api = process.env.BASE_URL;
    return api ? [{ source: '/files/:path*', destination: `${api}/files/:path*` }] : [];
  },
};

/**
 * Source maps for error tracking (docs/ERROR_TRACKING.md → Source maps): only when the build has
 * SENTRY_AUTH_TOKEN and SENTRY_URL (our GlitchTip). The build then makes browser source maps with
 * Turbopack's own debug IDs, and `scripts/upload-sourcemaps.sh` (run by `pnpm build`) uploads them
 * to GlitchTip and deletes them, so no map is ever served or shipped. Without those values the build
 * is unchanged.
 *
 * Why not the Sentry plugin (`withSentryConfig`): with Turbopack it added a second debug-ID line to
 * every chunk after the build, and the sectioned maps it uploaded ended up one line off — every
 * frame resolved to the wrong line (checked against GlitchTip locally, 2026-12-01).
 */
const uploadSourceMaps = Boolean(process.env.SENTRY_AUTH_TOKEN && process.env.SENTRY_URL);

export default uploadSourceMaps
  ? { ...nextConfig, productionBrowserSourceMaps: true, turbopack: { debugIds: true } }
  : nextConfig;
