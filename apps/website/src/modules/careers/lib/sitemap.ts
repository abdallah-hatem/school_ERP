import type { WebsiteJobSummary } from '@school-erp/shared';
import { isErpError } from '@/lib/erp/erp';
import { absoluteUrl, indexingOff } from '@/shared/lib/seo';
import { LOCALES, type Locale } from '@/shared/i18n/config';
import { jobPath, listPath } from './jobs';

/** One `<url>` of the sitemap: its address, when it last changed, and its language pairs (`hreflang`). */
export interface SitemapEntry {
  url: string;
  lastModified?: string;
  /** `en`, `ar` and `x-default` (the school's default language) → absolute address. */
  languages: Record<string, string>;
}

/**
 * The sitemap's entries (pure; `sitemap.test.ts`): the careers list and each open job, once per
 * language, each naming its pairs (`hreflang` en, ar and x-default, as the pages do). None while
 * indexing is off.
 */
export function careersSitemap(
  env: Record<string, string | undefined>,
  base: string,
  defaultLocale: Locale,
  jobs: WebsiteJobSummary[],
): SitemapEntry[] {
  if (indexingOff(env)) return [];
  const entry = (pathFor: (l: Locale) => string, lastModified?: string): SitemapEntry[] =>
    LOCALES.map((locale) => ({
      url: absoluteUrl(base, pathFor(locale)),
      ...(lastModified ? { lastModified } : {}),
      languages: {
        ...Object.fromEntries(LOCALES.map((l) => [l, absoluteUrl(base, pathFor(l))])),
        'x-default': absoluteUrl(base, pathFor(defaultLocale)),
      },
    }));
  return [...entry((l) => listPath(l)), ...jobs.flatMap((job) => entry((l) => jobPath(l, job), job.publishedAt))];
}

const XML_ESCAPES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' };
const xml = (value: string) => value.replace(/[&<>"']/g, (c) => XML_ESCAPES[c]!);

/** The entries as `sitemap.xml` (sitemaps.org, with `xhtml:link` language pairs). */
export function sitemapXml(entries: SitemapEntry[]): string {
  const urls = entries.map((e) =>
    [
      '<url>',
      `<loc>${xml(e.url)}</loc>`,
      ...Object.entries(e.languages).map(([lang, href]) => `<xhtml:link rel="alternate" hreflang="${xml(lang)}" href="${xml(href)}" />`),
      ...(e.lastModified ? [`<lastmod>${xml(e.lastModified)}</lastmod>`] : []),
      '</url>',
    ].join('\n'),
  );
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">',
    ...urls,
    '</urlset>',
    '',
  ].join('\n');
}

/** How long a crawler waits before asking again while the ERP is down, without a hint from it. */
export const SITEMAP_RETRY_AFTER_SECONDS = 300;

/**
 * `/sitemap.xml`'s answer. Empty without `PUBLIC_BASE_URL` or while indexing is off. While the ERP
 * is down: 503 with `Retry-After`, so a crawler comes back later instead of reading a 500 (or an
 * empty list) as "no jobs". Any other failure is thrown.
 */
export async function sitemapResponse(deps: {
  env: Record<string, string | undefined>;
  base: string | null;
  defaultLocale: () => Promise<Locale>;
  openJobs: () => Promise<WebsiteJobSummary[]>;
}): Promise<Response> {
  const xmlResponse = (body: string) =>
    new Response(body, { status: 200, headers: { 'Content-Type': 'application/xml; charset=utf-8', 'Cache-Control': 'no-store' } });
  if (!deps.base || indexingOff(deps.env)) return xmlResponse(sitemapXml([]));
  let jobs: WebsiteJobSummary[];
  let defaultLocale: Locale;
  try {
    [jobs, defaultLocale] = await Promise.all([deps.openJobs(), deps.defaultLocale()]);
  } catch (e) {
    if (!isErpError(e)) throw e;
    const seconds = e.details.retryAfterSeconds ?? SITEMAP_RETRY_AFTER_SECONDS;
    return new Response('The careers list is unavailable for now. Please try again later.\n', {
      status: 503,
      headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Retry-After': String(seconds), 'Cache-Control': 'no-store' },
    });
  }
  return xmlResponse(sitemapXml(careersSitemap(deps.env, deps.base, defaultLocale, jobs)));
}
