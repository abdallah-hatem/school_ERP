import type { MetadataRoute } from 'next';
import { robotsTxt } from '@/shared/lib/seo';

// Read per request: WEBSITE_NOINDEX and PUBLIC_BASE_URL are the server's env, not the build's.
export const dynamic = 'force-dynamic';

/** `/robots.txt`: everything disallowed on dev and testing (`WEBSITE_NOINDEX`); else the pages and the sitemap. */
export default function robots(): MetadataRoute.Robots {
  return robotsTxt(process.env);
}
