import { requestVisitorIp } from '@/lib/security/request-visitor';
import { getSchoolProfile } from '@/lib/erp/school-profile';
import { publicBaseUrl } from '@/shared/lib/seo';
import { allOpenJobs, sitemapResponse } from '@/modules/careers';

// Read per request: the open jobs change, and PUBLIC_BASE_URL / WEBSITE_NOINDEX are the server's env.
export const dynamic = 'force-dynamic';

/**
 * `/sitemap.xml`: the careers list and every open job, in both languages, each with its `hreflang`
 * pairs (spec → The website → SEO). Closed jobs are left out (the ERP lists open ones only). Empty
 * without `PUBLIC_BASE_URL` or while indexing is off (`WEBSITE_NOINDEX`); 503 with `Retry-After`
 * while the ERP is down. A route rather than `app/sitemap.ts`, which can only answer 500 then.
 */
export async function GET(): Promise<Response> {
  return sitemapResponse({
    env: process.env,
    base: publicBaseUrl(process.env),
    defaultLocale: async () => (await getSchoolProfile(await requestVisitorIp())).defaultLanguage,
    openJobs: allOpenJobs,
  });
}
