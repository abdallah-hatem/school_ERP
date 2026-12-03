import type { MetadataRoute } from 'next';
import type { WebsiteJobSummary } from '@school-erp/shared';
import { absoluteUrl, indexingOff } from '@/lib/seo';
import { LOCALES, type Locale } from '@/shared/i18n/config';
import { jobPath, listPath } from './jobs';

/**
 * The sitemap's entries (pure; `sitemap.test.ts`): the careers list and each open job, once per
 * language, each naming its other-language pair (`hreflang`). None while indexing is off.
 */
export function careersSitemap(env: Record<string, string | undefined>, base: string, jobs: WebsiteJobSummary[]): MetadataRoute.Sitemap {
  if (indexingOff(env)) return [];
  const entry = (pathFor: (l: Locale) => string, lastModified?: string): MetadataRoute.Sitemap =>
    LOCALES.map((locale) => ({
      url: absoluteUrl(base, pathFor(locale)),
      ...(lastModified ? { lastModified } : {}),
      alternates: {
        languages: Object.fromEntries(LOCALES.map((l) => [l, absoluteUrl(base, pathFor(l))])),
      },
    }));
  return [...entry((l) => listPath(l)), ...jobs.flatMap((job) => entry((l) => jobPath(l, job), job.publishedAt))];
}
