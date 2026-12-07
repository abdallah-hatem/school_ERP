import { resolve } from 'node:path';
import type { NextConfig } from 'next';
import { STATIC_SECURITY_HEADERS } from './src/lib/security/security-headers';

/*
 * The school's public website (docs/ARCHITECTURE.md → Public website). Built as a standalone server
 * (`.next/standalone`) for its Docker image (deploy/docker/Dockerfile.website): compiled output and
 * the traced production dependencies only, never the source.
 */
const nextConfig: NextConfig = {
  output: 'standalone',
  // The monorepo root (next runs in apps/website), so the standalone output traces the workspace's
  // shared package and pnpm's store.
  outputFileTracingRoot: resolve(process.cwd(), '../..'),
  transpilePackages: ['@school-erp/shared'],
  poweredByHeader: false,
  // Error tracking (docs/ERROR_TRACKING.md), fixed at build time: a build without a DSN gets it as
  // an empty string, so the browser's `if (process.env.NEXT_PUBLIC_SENTRY_DSN)` is dead code the
  // build removes — the bundle stays exactly as without error tracking.
  env: {
    ...(process.env.NEXT_PUBLIC_SENTRY_DSN ? {} : { NEXT_PUBLIC_SENTRY_DSN: '' }),
  },
  // On every response; the Content-Security-Policy (a nonce per page) and HSTS come from the proxy.
  async headers() {
    return [{ source: '/:path*', headers: [...STATIC_SECURITY_HEADERS] }];
  },
  // Browsers and crawlers that ask for /favicon.ico without reading the page get the site's icon
  // (app/icon.svg, A1's shield) instead of Next's default not-found page.
  // The school's logo at one address per version (`lib/erp/school-logo.ts`), served by
  // app/school-logo/[version] — a route segment can't hold `school-logo-<version>.png` itself.
  async rewrites() {
    return [
      { source: '/favicon.ico', destination: '/icon.svg' },
      { source: '/school-logo-:version.png', destination: '/school-logo/:version' },
    ];
  },
};

export default nextConfig;
