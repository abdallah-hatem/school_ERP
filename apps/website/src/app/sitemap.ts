import type { MetadataRoute } from 'next';
import { indexingOff, publicBaseUrl } from '@/lib/seo';
import { allOpenJobs, careersSitemap } from '@/modules/careers';

// Read per request: the open jobs change, and PUBLIC_BASE_URL / WEBSITE_NOINDEX are the server's env.
export const dynamic = 'force-dynamic';

/**
 * `/sitemap.xml`: the careers list and every open job, in both languages, each with its `hreflang`
 * pair (spec → The website → SEO). Closed jobs are left out (the ERP lists open ones only). Empty
 * without `PUBLIC_BASE_URL` or while indexing is off (`WEBSITE_NOINDEX`).
 */
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const base = publicBaseUrl(process.env);
  if (!base || indexingOff(process.env)) return [];
  return careersSitemap(process.env, base, await allOpenJobs());
}
