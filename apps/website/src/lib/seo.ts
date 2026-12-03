import type { Metadata } from 'next';
import { LOCALES, type Locale } from '@/shared/i18n/config';

/*
 * The website's SEO rules (docs/ARCHITECTURE.md → Public website → SEO), pure so they are tested
 * alone (`seo.test.ts`). The env is passed in; the pages pass `process.env`.
 *
 * - **Addresses** come from `PUBLIC_BASE_URL` (the site's public address), never from the request's
 *   `Host` header, which a caller writes. So the later move from `careers.<domain>` to
 *   `<domain>/careers` is a change of this one value. Without it (a developer's machine) the pages
 *   carry no canonical or `hreflang` and the sitemap lists nothing — never a guessed host.
 * - **`WEBSITE_NOINDEX=1`** (dev and testing): every page `noindex`, `X-Robots-Tag: noindex` on every
 *   page response (`src/proxy.ts`), and robots.txt disallows everything.
 * - **A closed job** is `noindex` (and out of the sitemap, which lists open jobs only).
 */

type Env = Record<string, string | undefined>;

/** `PUBLIC_BASE_URL` as an address prefix (`https://careers.example.com`, no trailing slash), or null. */
export function publicBaseUrl(env: Env): string | null {
  const raw = env.PUBLIC_BASE_URL?.trim();
  if (!raw) return null;
  try {
    const url = new URL(raw);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
    if (url.username || url.password || url.search || url.hash) return null;
    return `${url.origin}${url.pathname.replace(/\/+$/, '')}`;
  } catch {
    return null;
  }
}

/** Whether every page is kept out of search engines (`WEBSITE_NOINDEX=1`: dev and testing). */
export function indexingOff(env: Env): boolean {
  const v = env.WEBSITE_NOINDEX?.trim().toLowerCase();
  return v === '1' || v === 'true';
}

/** `base` + a site path (`/en/careers`). */
export function absoluteUrl(base: string, path: string): string {
  return `${base}${path.startsWith('/') ? path : `/${path}`}`;
}

/**
 * A page's canonical address and its `hreflang` pairs: one address per language, plus `x-default`
 * (the school's default language), all absolute. `pathFor(locale)` is the page's path in that
 * language. Null without `PUBLIC_BASE_URL`.
 */
export function pageAlternates(
  env: Env,
  locale: Locale,
  defaultLocale: Locale,
  pathFor: (locale: Locale) => string,
): NonNullable<Metadata['alternates']> | null {
  const base = publicBaseUrl(env);
  if (!base) return null;
  const languages: Record<string, string> = {};
  for (const l of LOCALES) languages[l] = absoluteUrl(base, pathFor(l));
  languages['x-default'] = absoluteUrl(base, pathFor(defaultLocale));
  return { canonical: absoluteUrl(base, pathFor(locale)), languages };
}

/** The robots meta a page needs: `noindex` when indexing is off or the page is a closed job; else none (indexable). */
export function robotsMeta(env: Env, opts: { closed?: boolean } = {}): Metadata['robots'] | undefined {
  if (indexingOff(env) || opts.closed) return { index: false, follow: !indexingOff(env) };
  return undefined;
}

/** robots.txt: everything disallowed while indexing is off; else the pages, the sitemap's address. */
export function robotsTxt(env: Env): {
  rules: { userAgent: string; allow?: string; disallow?: string | string[] };
  sitemap?: string;
} {
  if (indexingOff(env)) return { rules: { userAgent: '*', disallow: '/' } };
  const base = publicBaseUrl(env);
  return {
    rules: {
      userAgent: '*',
      allow: '/',
      disallow: ['/health', '/error-reports', '/debug/'],
    },
    ...(base ? { sitemap: absoluteUrl(base, '/sitemap.xml') } : {}),
  };
}
